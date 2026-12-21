//! Strict-enough X.509 v3 parsing for web PKI validation.

use luno_crypto::der::{self, Tlv};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SigAlg {
    RsaPkcs1Sha256,
    RsaPkcs1Sha384,
    RsaPssSha256,
    RsaPssSha384,
    EcdsaSha256,
    EcdsaSha384,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyKind {
    /// RSAPublicKey DER
    Rsa(Vec<u8>),
    /// Uncompressed SEC1 point
    P256(Vec<u8>),
    P384(Vec<u8>),
}

#[derive(Debug, Clone)]
pub struct Cert {
    pub der: Vec<u8>,
    pub tbs: Vec<u8>,
    pub subject: Vec<u8>,
    pub issuer: Vec<u8>,
    pub not_before: i64,
    pub not_after: i64,
    pub key: KeyKind,
    pub sig_alg: SigAlg,
    pub sig: Vec<u8>,
    pub is_ca: bool,
    pub path_len: Option<u32>,
    /// None = extension absent. Bit 5 (0x04 in first byte) is keyCertSign.
    pub key_usage: Option<Vec<u8>>,
    pub dns_names: Vec<String>,
    pub ip_addrs: Vec<Vec<u8>>,
    /// None = absent; Some(true) when serverAuth or anyEKU is present.
    pub server_auth: Option<bool>,
}

const OID_SHA256_RSA: &[u8] = &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b];
const OID_SHA384_RSA: &[u8] = &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0c];
const OID_RSA_ENC: &[u8] = &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];
const OID_ECDSA_SHA256: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02];
const OID_ECDSA_SHA384: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x03];
const OID_EC_KEY: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
const OID_P256: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
const OID_P384: &[u8] = &[0x2b, 0x81, 0x04, 0x00, 0x22];
const OID_BASIC: &[u8] = &[0x55, 0x1d, 0x13];
const OID_KU: &[u8] = &[0x55, 0x1d, 0x0f];
const OID_SAN: &[u8] = &[0x55, 0x1d, 0x11];
const OID_EKU: &[u8] = &[0x55, 0x1d, 0x25];
const OID_SERVER_AUTH: &[u8] = &[0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01];
const OID_ANY_EKU: &[u8] = &[0x55, 0x1d, 0x25, 0x00];
/// Extensions we understand enough to ignore safely when marked critical.
const OID_SKI: &[u8] = &[0x55, 0x1d, 0x0e];
const OID_AKI: &[u8] = &[0x55, 0x1d, 0x23];

fn parse_alg(t: &Tlv) -> Option<SigAlg> {
    let ch = der::children(t.value)?;
    let oid = ch.first()?;
    if oid.tag != der::OID {
        return None;
    }
    match oid.value {
        v if v == OID_SHA256_RSA => Some(SigAlg::RsaPkcs1Sha256),
        v if v == OID_SHA384_RSA => Some(SigAlg::RsaPkcs1Sha384),
        v if v == OID_ECDSA_SHA256 => Some(SigAlg::EcdsaSha256),
        v if v == OID_ECDSA_SHA384 => Some(SigAlg::EcdsaSha384),
        _ => None,
    }
}

/// Unix seconds from days-since-epoch civil date (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn parse_time(t: &Tlv) -> Option<i64> {
    let s = std::str::from_utf8(t.value).ok()?;
    let (year, rest) = match t.tag {
        0x17 if s.len() == 13 => {
            let yy: i64 = s[..2].parse().ok()?;
            (if yy >= 50 { 1900 + yy } else { 2000 + yy }, &s[2..])
        }
        0x18 if s.len() == 15 => (s[..4].parse().ok()?, &s[4..]),
        _ => return None,
    };
    if !rest.ends_with('Z') || !rest[..rest.len() - 1].bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n = |i: usize| rest[i..i + 2].parse::<i64>().ok();
    let (mo, d, h, mi, se) = (n(0)?, n(2)?, n(4)?, n(6)?, n(8)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return None;
    }
    Some(days_from_civil(year, mo, d) * 86400 + h * 3600 + mi * 60 + se)
}

fn parse_spki(t: &Tlv) -> Option<KeyKind> {
    let ch = der::children(t.value)?;
    if ch.len() != 2 || ch[0].tag != der::SEQ || ch[1].tag != der::BITSTR {
        return None;
    }
    let alg = der::children(ch[0].value)?;
    let oid = alg.first()?;
    let bits = ch[1].value;
    if bits.first() != Some(&0) {
        return None;
    }
    let key = &bits[1..];
    if oid.value == OID_RSA_ENC {
        Some(KeyKind::Rsa(key.to_vec()))
    } else if oid.value == OID_EC_KEY {
        let curve = alg.get(1)?;
        if curve.tag != der::OID {
            return None;
        }
        if curve.value == OID_P256 {
            Some(KeyKind::P256(key.to_vec()))
        } else if curve.value == OID_P384 {
            Some(KeyKind::P384(key.to_vec()))
        } else {
            None
        }
    } else {
        None
    }
}

impl Cert {
    pub fn parse(der_bytes: &[u8]) -> Result<Cert, String> {
        Self::parse_inner(der_bytes).ok_or_else(|| "malformed or unsupported certificate".into())
    }

    fn parse_inner(input: &[u8]) -> Option<Cert> {
        let (cert, rest) = der::expect(input, der::SEQ)?;
        if !rest.is_empty() {
            return None;
        }
        let top = der::children(cert.value)?;
        if top.len() != 3
            || top[0].tag != der::SEQ
            || top[1].tag != der::SEQ
            || top[2].tag != der::BITSTR
        {
            return None;
        }
        let tbs = top[0];
        let sig_alg = parse_alg(&top[1])?;
        if top[2].value.first() != Some(&0) {
            return None;
        }
        let sig = top[2].value[1..].to_vec();
        let f = der::children(tbs.value)?;
        let mut i = 0;
        if f.get(i)?.tag == 0xa0 {
            // version must be v3 (2)
            let (v, _) = der::expect(f[i].value, der::INT)?;
            if v.value != [2] {
                return None;
            }
            i += 1;
        } else {
            return None;
        }
        i += 1; // serial
        let inner_alg = f.get(i)?;
        if parse_alg(inner_alg)? != sig_alg || inner_alg.raw[2..] != top[1].raw[2..] {
            return None; // signature algorithm fields must match
        }
        i += 1;
        let issuer = f.get(i)?;
        if issuer.tag != der::SEQ {
            return None;
        }
        i += 1;
        let val = der::children(f.get(i)?.value)?;
        if val.len() != 2 {
            return None;
        }
        let (not_before, not_after) = (parse_time(&val[0])?, parse_time(&val[1])?);
        i += 1;
        let subject = f.get(i)?;
        if subject.tag != der::SEQ {
            return None;
        }
        i += 1;
        let key = parse_spki(f.get(i)?)?;
        i += 1;

        let mut c = Cert {
            der: input.to_vec(),
            tbs: tbs.raw.to_vec(),
            subject: subject.raw.to_vec(),
            issuer: issuer.raw.to_vec(),
            not_before,
            not_after,
            key,
            sig_alg,
            sig,
            is_ca: false,
            path_len: None,
            key_usage: None,
            dns_names: vec![],
            ip_addrs: vec![],
            server_auth: None,
        };
        for t in &f[i..] {
            match t.tag {
                0xa1 | 0xa2 => {} // unique IDs
                0xa3 => {
                    let (exts, rest) = der::expect(t.value, der::SEQ)?;
                    if !rest.is_empty() {
                        return None;
                    }
                    c.parse_extensions(exts.value)?;
                }
                _ => return None,
            }
        }
        Some(c)
    }

    fn parse_extensions(&mut self, body: &[u8]) -> Option<()> {
        let mut seen: Vec<Vec<u8>> = vec![];
        for e in der::children(body)? {
            if e.tag != der::SEQ {
                return None;
            }
            let f = der::children(e.value)?;
            let oid = f.first().filter(|o| o.tag == der::OID)?;
            if seen.iter().any(|s| s == oid.value) {
                return None; // duplicate extension
            }
            seen.push(oid.value.to_vec());
            let (critical, val) = match f.len() {
                2 => (false, f[1]),
                3 => (f[1].tag == 0x01 && f[1].value == [0xff], f[2]),
                _ => return None,
            };
            if val.tag != der::OCTSTR {
                return None;
            }
            let v = val.value;
            match oid.value {
                o if o == OID_BASIC => {
                    let (s, _) = der::expect(v, der::SEQ)?;
                    for t in der::children(s.value)? {
                        match t.tag {
                            0x01 => self.is_ca = t.value == [0xff],
                            der::INT => {
                                let n = der::uint(&t)?;
                                if n.len() > 3 {
                                    return None;
                                }
                                self.path_len =
                                    Some(n.iter().fold(0u32, |a, &b| (a << 8) | b as u32));
                            }
                            _ => return None,
                        }
                    }
                }
                o if o == OID_KU => {
                    let (b, _) = der::expect(v, der::BITSTR)?;
                    self.key_usage = Some(b.value.get(1..)?.to_vec());
                }
                o if o == OID_SAN => {
                    let (s, _) = der::expect(v, der::SEQ)?;
                    for n in der::children(s.value)? {
                        match n.tag {
                            0x82 => self.dns_names.push(
                                String::from_utf8(n.value.to_vec())
                                    .ok()?
                                    .to_ascii_lowercase(),
                            ),
                            0x87 if n.value.len() == 4 || n.value.len() == 16 => {
                                self.ip_addrs.push(n.value.to_vec())
                            }
                            _ => {}
                        }
                    }
                }
                o if o == OID_EKU => {
                    let (s, _) = der::expect(v, der::SEQ)?;
                    let ok = der::children(s.value)?
                        .iter()
                        .any(|u| u.value == OID_SERVER_AUTH || u.value == OID_ANY_EKU);
                    self.server_auth = Some(ok);
                }
                o if o == OID_SKI || o == OID_AKI => {}
                _ if critical && !is_known_noncritical_ok(oid.value) => return None,
                _ => {}
            }
        }
        Some(())
    }
}

/// Extensions that are safe to ignore even when marked critical: none
/// beyond those handled above. Unknown critical extensions must fail.
fn is_known_noncritical_ok(_oid: &[u8]) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pem;

    fn load(name: &str) -> Cert {
        let p = match name {
            "root" => include_str!("testdata/root.pem"),
            "inter" => include_str!("testdata/inter.pem"),
            "leaf" => include_str!("testdata/leaf.pem"),
            _ => unreachable!(),
        };
        Cert::parse(&pem::certificates(p)[0]).unwrap()
    }

    #[test]
    fn parses_openssl_generated_certificates() {
        let leaf = load("leaf");
        assert!(!leaf.is_ca);
        assert_eq!(leaf.dns_names, vec!["example.test", "*.wild.test"]);
        assert_eq!(leaf.ip_addrs, vec![vec![192, 0, 2, 7]]);
        assert_eq!(leaf.server_auth, Some(true));
        assert!(matches!(leaf.key, KeyKind::P384(_)));
        assert_eq!(leaf.sig_alg, SigAlg::RsaPkcs1Sha384);
        let inter = load("inter");
        assert!(inter.is_ca);
        assert_eq!(inter.path_len, Some(0));
        assert!(matches!(inter.key, KeyKind::Rsa(_)));
        let root = load("root");
        assert!(root.is_ca && root.subject == root.issuer);
        assert_eq!(inter.issuer, root.subject);
        assert!(leaf.not_before < leaf.not_after);
    }

    #[test]
    fn time_conversion() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2000, 3, 1), 11017);
        let t = Tlv {
            tag: 0x17,
            value: b"700101000000Z",
            raw: b"",
        };
        assert_eq!(parse_time(&t), Some(0));
        let t = Tlv {
            tag: 0x18,
            value: b"20380119031408Z",
            raw: b"",
        };
        assert_eq!(parse_time(&t), Some(2147483648));
        let bad = Tlv {
            tag: 0x17,
            value: b"701301000000Z",
            raw: b"",
        };
        assert_eq!(parse_time(&bad), None);
    }

    #[test]
    fn garbage_is_rejected_not_panicked() {
        assert!(Cert::parse(&[]).is_err());
        assert!(Cert::parse(&[0x30, 0x03, 0x02, 0x01, 0x00]).is_err());
        let der = &pem::certificates(include_str!("testdata/leaf.pem"))[0];
        // truncation and byte flips must never panic
        for n in (0..der.len()).step_by(7) {
            let _ = Cert::parse(&der[..n]);
        }
        for i in (0..der.len()).step_by(5) {
            let mut t = der.clone();
            t[i] ^= 0xff;
            let _ = Cert::parse(&t);
        }
    }
}

#[cfg(test)]
mod system_store {
    use super::*;
    use crate::pem;

    /// Parses the machine's real root bundle when present. Roots using
    /// algorithms we don't implement (e.g. P-521) are skipped, but the large
    /// majority must parse, otherwise the parser is too strict for the web.
    #[test]
    fn most_system_roots_parse() {
        let Ok(text) = std::fs::read_to_string("/etc/ssl/certs/ca-certificates.crt") else {
            eprintln!("no system bundle; skipped");
            return;
        };
        let all = pem::certificates(&text);
        let ok = all.iter().filter(|d| Cert::parse(d).is_ok()).count();
        eprintln!("system roots parsed: {ok}/{}", all.len());
        assert!(
            all.len() > 50 && ok * 100 >= all.len() * 85,
            "{ok}/{}",
            all.len()
        );
    }
}
