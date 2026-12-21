//! DNS over HTTPS (RFC 8484, GET with `?dns=`) and the DNS wire format
//! (RFC 1035) it carries. Resolves A and AAAA; answers are cached in-process
//! for their TTL (clamped to 5..=300 s). The resolver's own hostname is
//! looked up with the system resolver (bootstrap), so point it at a literal
//! IP or accept that one lookup per process lifetime leaks to the OS.

use crate::{NetError, Options, get};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const A: u16 = 1;
pub const AAAA: u16 = 28;

type DnsCache = HashMap<(String, String), (Instant, Vec<IpAddr>)>;
static CACHE: Mutex<Option<DnsCache>> = Mutex::new(None);

/// Encodes a standard single-question query (id 0 as RFC 8484 recommends).
pub fn build_query(name: &str, qtype: u16) -> Result<Vec<u8>, NetError> {
    let mut q = vec![0, 0, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0];
    let name = name.trim_end_matches('.');
    if name.is_empty() || name.len() > 253 {
        return Err(NetError::Dns(format!("bad name {name:?}")));
    }
    for label in name.split('.') {
        if label.is_empty() || label.len() > 63 || !label.is_ascii() {
            return Err(NetError::Dns(format!("bad name {name:?}")));
        }
        q.push(label.len() as u8);
        q.extend_from_slice(label.as_bytes());
    }
    q.push(0);
    q.extend_from_slice(&qtype.to_be_bytes());
    q.extend_from_slice(&1u16.to_be_bytes()); // IN
    Ok(q)
}

fn b64url(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        if c.len() > 1 {
            out.push(T[(n >> 6) as usize & 63] as char);
        }
        if c.len() > 2 {
            out.push(T[n as usize & 63] as char);
        }
    }
    out
}

/// Skips an encoded name (labels or a compression pointer); returns the
/// position after it.
fn skip_name(m: &[u8], mut p: usize) -> Option<usize> {
    loop {
        let l = *m.get(p)? as usize;
        match l {
            0 => return Some(p + 1),
            _ if l & 0xC0 == 0xC0 => {
                m.get(p + 1)?;
                return Some(p + 2);
            }
            _ if l & 0xC0 != 0 => return None,
            _ => p += 1 + l,
        }
    }
}

/// Parses a response to a query of `qtype`: returns the addresses and the
/// smallest TTL among them. NXDOMAIN / SERVFAIL etc. are errors; an empty
/// NOERROR answer is `Ok` with no addresses.
pub fn parse_response(m: &[u8], qtype: u16) -> Result<(Vec<IpAddr>, u32), NetError> {
    let err = |s: &str| NetError::Dns(s.to_string());
    if m.len() < 12 {
        return Err(err("short DNS message"));
    }
    let flags = u16::from_be_bytes([m[2], m[3]]);
    if flags & 0x8000 == 0 {
        return Err(err("not a response"));
    }
    if flags & 0x0200 != 0 {
        return Err(err("truncated DNS response"));
    }
    match flags & 0xF {
        0 => {}
        3 => return Err(err("no such domain")),
        c => return Err(NetError::Dns(format!("DNS server error (rcode {c})"))),
    }
    let (qd, an) = (
        u16::from_be_bytes([m[4], m[5]]) as usize,
        u16::from_be_bytes([m[6], m[7]]) as usize,
    );
    let mut p = 12;
    for _ in 0..qd {
        p = skip_name(m, p).ok_or_else(|| err("bad question"))? + 4;
    }
    let (mut out, mut ttl) = (vec![], u32::MAX);
    for _ in 0..an.min(64) {
        p = skip_name(m, p).ok_or_else(|| err("bad answer name"))?;
        let h = m.get(p..p + 10).ok_or_else(|| err("short answer"))?;
        let (t, class) = (
            u16::from_be_bytes([h[0], h[1]]),
            u16::from_be_bytes([h[2], h[3]]),
        );
        let tt = u32::from_be_bytes([h[4], h[5], h[6], h[7]]);
        let len = u16::from_be_bytes([h[8], h[9]]) as usize;
        let d = m
            .get(p + 10..p + 10 + len)
            .ok_or_else(|| err("short rdata"))?;
        p += 10 + len;
        if class != 1 || t != qtype {
            continue; // CNAME hops etc.
        }
        match (t, d.len()) {
            (A, 4) => out.push(IpAddr::V4(Ipv4Addr::new(d[0], d[1], d[2], d[3]))),
            (AAAA, 16) => {
                let mut b = [0u8; 16];
                b.copy_from_slice(d);
                out.push(IpAddr::V6(Ipv6Addr::from(b)));
            }
            _ => return Err(err("bad address length")),
        }
        ttl = ttl.min(tt);
    }
    let ttl = if out.is_empty() { 0 } else { ttl };
    Ok((out, ttl))
}

fn query(
    server: &str,
    name: &str,
    qtype: u16,
    opts: &Options,
) -> Result<(Vec<IpAddr>, u32), NetError> {
    let q = build_query(name, qtype)?;
    let sep = if server.contains('?') { '&' } else { '?' };
    let url = format!("{server}{sep}dns={}", b64url(&q));
    // The resolver request must not itself use DoH, and uses the same
    // network policy knobs (proxy, roots, timeouts) as the caller.
    let mut o = opts.clone();
    o.doh = None;
    // The resolver endpoint is application configuration (not page-supplied),
    // so it may be a LAN/loopback resolver; answers are still policy-checked.
    o.allow_private = true;
    o.headers = vec![("Accept".into(), "application/dns-message".into())];
    o.max_body = 64 * 1024;
    let r = get(&url, &o)?;
    if r.status != 200 {
        return Err(NetError::Dns(format!("DoH server answered {}", r.status)));
    }
    if !r.header("content-type").is_some_and(|c| {
        c.to_ascii_lowercase()
            .starts_with("application/dns-message")
    }) {
        return Err(NetError::Dns(
            "DoH server sent a non-DNS content type".into(),
        ));
    }
    parse_response(&r.body, qtype)
}

/// Resolves `host` through the DoH server at `server`.
pub fn resolve(server: &str, host: &str, opts: &Options) -> Result<Vec<IpAddr>, NetError> {
    let key = (server.to_string(), host.to_ascii_lowercase());
    let now = Instant::now();
    if let Some(map) = CACHE.lock().unwrap().as_ref()
        && let Some((exp, ips)) = map.get(&key)
        && *exp > now
    {
        return Ok(ips.clone());
    }
    let (mut ips, mut ttl) = query(server, host, A, opts)?;
    // IPv6 is best-effort: a failing AAAA lookup must not hide good A records.
    if let Ok((v6, t6)) = query(server, host, AAAA, opts)
        && !v6.is_empty()
    {
        ttl = if ips.is_empty() { t6 } else { ttl.min(t6) };
        ips.extend(v6);
    }
    if ips.is_empty() {
        return Err(NetError::Dns(format!("{host}: no addresses")));
    }
    let ttl = u64::from(ttl).clamp(5, 300);
    let mut g = CACHE.lock().unwrap();
    let map = g.get_or_insert_with(HashMap::new);
    if map.len() > 512 {
        map.retain(|_, (e, _)| *e > now);
    }
    map.insert(key, (now + Duration::from_secs(ttl), ips.clone()));
    Ok(ips)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_wire_format_and_base64url() {
        let q = build_query("www.example.com", A).unwrap();
        // RFC 8484 section 4.1.1 example query, id 0.
        assert_eq!(b64url(&q), "AAABAAABAAAAAAAAA3d3dwdleGFtcGxlA2NvbQAAAQAB");
        assert!(build_query("a..b", A).is_err());
        assert!(build_query(&"a".repeat(64), A).is_err());
        assert!(build_query("", A).is_err());
    }

    fn reply(rcode: u8, answers: &[(u16, u32, &[u8])]) -> Vec<u8> {
        let mut m = vec![
            0,
            0,
            0x81,
            0x80 | rcode,
            0,
            1,
            0,
            answers.len() as u8,
            0,
            0,
            0,
            0,
        ];
        m.extend_from_slice(&[1, b'a', 0, 0, 1, 0, 1]);
        for (t, ttl, d) in answers {
            m.extend_from_slice(&[0xC0, 12]);
            m.extend_from_slice(&t.to_be_bytes());
            m.extend_from_slice(&[0, 1]);
            m.extend_from_slice(&ttl.to_be_bytes());
            m.extend_from_slice(&(d.len() as u16).to_be_bytes());
            m.extend_from_slice(d);
        }
        m
    }

    #[test]
    fn parses_answers_skipping_cnames() {
        let m = reply(
            0,
            &[
                (5, 99, b"\x01x\x00"),
                (A, 60, &[1, 2, 3, 4]),
                (A, 30, &[5, 6, 7, 8]),
            ],
        );
        let (ips, ttl) = parse_response(&m, A).unwrap();
        assert_eq!(
            ips,
            vec![
                "1.2.3.4".parse::<IpAddr>().unwrap(),
                "5.6.7.8".parse().unwrap()
            ]
        );
        assert_eq!(ttl, 30);
        let v6 = [0x20, 1, 0xd, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
        let (ips, _) = parse_response(&reply(0, &[(AAAA, 10, &v6)]), AAAA).unwrap();
        assert_eq!(ips, vec!["2001:db8::1".parse::<IpAddr>().unwrap()]);
    }

    #[test]
    fn rejects_errors_and_garbage() {
        assert!(parse_response(&reply(3, &[]), A).is_err());
        assert!(parse_response(&reply(2, &[]), A).is_err());
        assert!(parse_response(&[0; 5], A).is_err());
        let mut q = reply(0, &[(A, 1, &[1, 2, 3, 4])]);
        q[2] = 0x01; // QR clear
        assert!(parse_response(&q, A).is_err());
        let mut t = reply(0, &[]);
        t[2] |= 0x02; // TC
        assert!(parse_response(&t, A).is_err());
        assert!(parse_response(&reply(0, &[(A, 1, &[1, 2, 3])]), A).is_err());
        // every truncation of a valid message fails or parses, never panics
        let m = reply(0, &[(A, 1, &[1, 2, 3, 4])]);
        for n in 0..m.len() {
            let _ = parse_response(&m[..n], A);
        }
        // pointer loops are not followed
        let mut l = reply(0, &[]);
        l.truncate(12);
        l.extend_from_slice(&[0xC0, 12, 0, 1, 0, 1]);
        let _ = parse_response(&l, A);
    }
}
