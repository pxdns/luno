//! Chain building, signature checks, validity, constraints and hostname
//! matching (RFC 5280 / RFC 6125 subset).

use crate::x509::{Cert, KeyKind, SigAlg};
use luno_crypto::{ecdsa, hash::Alg, rsa};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyError {
    BadSignature,
    Expired,
    NotYetValid,
    NoPathToRoot,
    NotCa(String),
    PathLenExceeded,
    WrongUsage,
    HostnameMismatch,
    ChainTooLong,
}

impl std::fmt::Display for VerifyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

/// Verifies `sig` over `msg` with `key` using `alg`.
pub fn verify_signature(key: &KeyKind, alg: SigAlg, msg: &[u8], sig: &[u8]) -> bool {
    match (key, alg) {
        (KeyKind::Rsa(k), SigAlg::RsaPkcs1Sha256 | SigAlg::RsaPkcs1Sha384) => {
            let h = if alg == SigAlg::RsaPkcs1Sha256 {
                Alg::Sha256
            } else {
                Alg::Sha384
            };
            rsa::PublicKey::from_pkcs1(k).is_some_and(|k| k.verify_pkcs1(h, msg, sig))
        }
        (KeyKind::Rsa(k), SigAlg::RsaPssSha256 | SigAlg::RsaPssSha384) => {
            let h = if alg == SigAlg::RsaPssSha256 {
                Alg::Sha256
            } else {
                Alg::Sha384
            };
            rsa::PublicKey::from_pkcs1(k).is_some_and(|k| k.verify_pss(h, msg, sig))
        }
        (KeyKind::P256(k) | KeyKind::P384(k), SigAlg::EcdsaSha256 | SigAlg::EcdsaSha384) => {
            let (curve, h) = (
                if matches!(key, KeyKind::P256(_)) {
                    ecdsa::CurveId::P256
                } else {
                    ecdsa::CurveId::P384
                },
                if alg == SigAlg::EcdsaSha256 {
                    Alg::Sha256
                } else {
                    Alg::Sha384
                },
            );
            ecdsa::Curve::new(curve).verify(k, &h.digest(msg), sig)
        }
        _ => false,
    }
}

fn check_time(c: &Cert, now: i64) -> Result<(), VerifyError> {
    if now < c.not_before {
        Err(VerifyError::NotYetValid)
    } else if now > c.not_after {
        Err(VerifyError::Expired)
    } else {
        Ok(())
    }
}

fn can_sign_certs(c: &Cert) -> Result<(), VerifyError> {
    if !c.is_ca {
        return Err(VerifyError::NotCa("basicConstraints cA is not true".into()));
    }
    if let Some(ku) = &c.key_usage
        && ku.first().is_none_or(|b| b & 0x04 == 0)
    {
        return Err(VerifyError::NotCa("keyUsage lacks keyCertSign".into()));
    }
    Ok(())
}

/// Validates that `leaf` chains through `intermediates` to one of `anchors`
/// at time `now` (Unix seconds) and is valid for `host`.
pub fn verify_server_chain(
    leaf: &Cert,
    intermediates: &[Cert],
    anchors: &[Cert],
    host: &str,
    now: i64,
) -> Result<(), VerifyError> {
    check_time(leaf, now)?;
    if leaf.server_auth == Some(false) {
        return Err(VerifyError::WrongUsage);
    }
    if !host_matches(leaf, host) {
        return Err(VerifyError::HostnameMismatch);
    }
    let mut cur = leaf;
    let mut chain_cas: Vec<&Cert> = vec![];
    for _ in 0..8 {
        // Reached a trust anchor?
        if let Some(a) = anchors.iter().find(|a| a.subject == cur.issuer) {
            // Self-check on cur's signature by this anchor.
            if verify_signature(&a.key, cur.sig_alg, &cur.tbs, &cur.sig) {
                can_sign_certs(a)?;
                chain_cas.push(a);
                return check_path_len(&chain_cas);
            }
        }
        if anchors.iter().any(|a| a.der == cur.der) && cur.der != leaf.der {
            return check_path_len(&chain_cas);
        }
        let mut bad = None;
        let mut next = None;
        for i in intermediates.iter().filter(|i| i.subject == cur.issuer) {
            if !verify_signature(&i.key, cur.sig_alg, &cur.tbs, &cur.sig) {
                bad = Some(VerifyError::BadSignature);
                continue;
            }
            if let Err(e) = check_time(i, now).and_then(|_| can_sign_certs(i)) {
                bad = Some(e);
                continue;
            }
            next = Some(i);
            break;
        }
        match next {
            Some(i) => {
                chain_cas.push(i);
                cur = i;
            }
            None => return Err(bad.unwrap_or(VerifyError::NoPathToRoot)),
        }
    }
    Err(VerifyError::ChainTooLong)
}

/// `cas` is ordered from the CA nearest the leaf up to the anchor.
fn check_path_len(cas: &[&Cert]) -> Result<(), VerifyError> {
    for (i, ca) in cas.iter().enumerate() {
        if let Some(max) = ca.path_len
            && i as u32 > max
        {
            return Err(VerifyError::PathLenExceeded);
        }
    }
    Ok(())
}

pub fn host_matches(c: &Cert, host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if let Some(ip) = parse_ip(&host) {
        return c.ip_addrs.contains(&ip);
    }
    c.dns_names.iter().any(|p| dns_match(p, &host))
}

fn parse_ip(h: &str) -> Option<Vec<u8>> {
    let h = h.trim_start_matches('[').trim_end_matches(']');
    match h.parse::<std::net::IpAddr>().ok()? {
        std::net::IpAddr::V4(v) => Some(v.octets().to_vec()),
        std::net::IpAddr::V6(v) => Some(v.octets().to_vec()),
    }
}

fn dns_match(pattern: &str, host: &str) -> bool {
    let pattern = pattern.trim_end_matches('.');
    if let Some(suffix) = pattern.strip_prefix("*.") {
        // One whole leftmost label; at least two labels must remain so
        // "*.com" never matches.
        if suffix.matches('.').count() < 1 || suffix.contains('*') {
            return false;
        }
        return match host.split_once('.') {
            Some((label, rest)) => !label.is_empty() && rest == suffix,
            None => false,
        };
    }
    !pattern.contains('*') && pattern == host
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pem;

    fn c(p: &str) -> Cert {
        Cert::parse(&pem::certificates(p)[0]).unwrap()
    }
    fn pki() -> (Cert, Cert, Cert) {
        (
            c(include_str!("testdata/leaf.pem")),
            c(include_str!("testdata/inter.pem")),
            c(include_str!("testdata/root.pem")),
        )
    }
    const NOW: i64 = 1_800_000_000; // Jan 2027, inside every test cert's validity

    #[test]
    fn valid_chain_and_names() {
        let (leaf, inter, root) = pki();
        let ok = |h: &str| {
            verify_server_chain(
                &leaf,
                std::slice::from_ref(&inter),
                std::slice::from_ref(&root),
                h,
                NOW,
            )
        };
        assert_eq!(ok("example.test"), Ok(()));
        assert_eq!(ok("EXAMPLE.test."), Ok(()));
        assert_eq!(ok("a.wild.test"), Ok(()));
        assert_eq!(ok("192.0.2.7"), Ok(()));
        for bad in [
            "evil.test",
            "wild.test",
            "a.b.wild.test",
            "xexample.test",
            "192.0.2.8",
            "sub.example.test",
        ] {
            assert_eq!(ok(bad), Err(VerifyError::HostnameMismatch), "{bad}");
        }
    }

    #[test]
    fn missing_or_wrong_issuer_fails() {
        let (leaf, inter, root) = pki();
        assert_eq!(
            verify_server_chain(&leaf, &[], std::slice::from_ref(&root), "example.test", NOW),
            Err(VerifyError::NoPathToRoot)
        );
        assert_eq!(
            verify_server_chain(
                &leaf,
                std::slice::from_ref(&inter),
                &[],
                "example.test",
                NOW
            ),
            Err(VerifyError::NoPathToRoot)
        );
        // a different anchor with the right name but different key must not validate
        let mut fake_root = root.clone();
        fake_root.key = leaf.key.clone();
        assert!(verify_server_chain(&leaf, &[inter], &[fake_root], "example.test", NOW).is_err());
    }

    #[test]
    fn time_window_enforced() {
        let (leaf, inter, root) = pki();
        let run = |t| {
            verify_server_chain(
                &leaf,
                std::slice::from_ref(&inter),
                std::slice::from_ref(&root),
                "example.test",
                t,
            )
        };
        assert_eq!(run(leaf.not_before - 1), Err(VerifyError::NotYetValid));
        assert_eq!(run(leaf.not_after + 1), Err(VerifyError::Expired));
        assert_eq!(run(leaf.not_before), Ok(()));
    }

    #[test]
    fn tampered_certificate_fails_signature() {
        let (leaf, inter, root) = pki();
        let mut bad = leaf.clone();
        bad.dns_names.push("evil.test".into()); // parsed fields don't matter; tbs does
        let mut tbs = bad.tbs.clone();
        let n = tbs.len() - 20;
        tbs[n] ^= 1;
        bad.tbs = tbs;
        assert_eq!(
            verify_server_chain(&bad, &[inter], &[root], "example.test", NOW),
            Err(VerifyError::BadSignature)
        );
    }

    #[test]
    fn non_ca_cannot_issue() {
        let root = c(include_str!("testdata/root.pem"));
        let notca = c(include_str!("testdata/notca.pem"));
        let victim = c(include_str!("testdata/victim.pem"));
        // sanity: notca itself is fine as a leaf
        assert_eq!(
            verify_server_chain(&notca, &[], std::slice::from_ref(&root), "notca.test", NOW),
            Ok(())
        );
        let r = verify_server_chain(&victim, &[notca], &[root], "victim.test", NOW);
        assert!(matches!(r, Err(VerifyError::NotCa(_))), "{r:?}");
    }

    #[test]
    fn unknown_critical_extension_rejected_at_parse() {
        let crit = pem::certificates(include_str!("testdata/crit.pem"));
        assert!(Cert::parse(&crit[0]).is_err());
    }

    #[test]
    fn wildcard_rules() {
        assert!(dns_match("*.example.com", "a.example.com"));
        assert!(!dns_match("*.example.com", "example.com"));
        assert!(!dns_match("*.example.com", "a.b.example.com"));
        assert!(!dns_match("*.com", "example.com"));
        assert!(!dns_match("a*.example.com", "ab.example.com"));
        assert!(!dns_match("*.example.com", ".example.com"));
    }
}
