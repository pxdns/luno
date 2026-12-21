//! In-memory HTTP cache (RFC 9111 subset) and HSTS store (RFC 6797).
//!
//! Cache: GET 200 responses, freshness from Cache-Control max-age / Expires /
//! heuristic Last-Modified, validators (ETag, Last-Modified) for 304
//! revalidation. Not cached: no-store, Set-Cookie responses, Vary other than
//! Accept-Encoding, bodies over 2 MB. HSTS has no preload list.

use crate::Response;
use crate::cookies::parse_http_date;
use std::collections::HashMap;

pub const MAX_ENTRIES: usize = 256;
pub const MAX_ENTRY_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_TOTAL_BYTES: usize = 32 * 1024 * 1024;

#[derive(Clone)]
pub struct Entry {
    pub resp: Response,
    pub stored: i64,
    pub lifetime: i64,
    pub no_cache: bool,
}

#[derive(Default)]
pub struct Cache {
    pub map: HashMap<String, Entry>,
    bytes: usize,
}

pub struct Directives {
    pub max_age: Option<i64>,
    pub no_store: bool,
    pub no_cache: bool,
}

pub fn directives(cc: &str) -> Directives {
    let mut d = Directives {
        max_age: None,
        no_store: false,
        no_cache: false,
    };
    for t in cc.split(',') {
        let t = t.trim().to_ascii_lowercase();
        match t.split_once('=') {
            Some(("max-age", v)) => d.max_age = v.trim_matches('"').parse().ok(),
            None if t == "no-store" => d.no_store = true,
            None if t == "no-cache" => d.no_cache = true,
            _ => {}
        }
    }
    d
}

/// Returns the freshness lifetime if the response may be stored.
pub fn cacheable(r: &Response) -> Option<(i64, bool)> {
    if r.status != 200 || r.body.len() > MAX_ENTRY_BYTES || r.header("set-cookie").is_some() {
        return None;
    }
    if let Some(v) = r.header("vary")
        && v.split(',')
            .any(|t| !t.trim().eq_ignore_ascii_case("accept-encoding"))
    {
        return None;
    }
    let d = directives(r.header("cache-control").unwrap_or(""));
    if d.no_store {
        return None;
    }
    let date = r.header("date").and_then(parse_http_date);
    let lifetime = if let Some(m) = d.max_age {
        m
    } else if let Some(exp) = r.header("expires") {
        // an invalid Expires means "already expired"
        match (parse_http_date(exp), date) {
            (Some(e), Some(dt)) => e - dt,
            _ => 0,
        }
    } else if let (Some(lm), Some(dt)) = (r.header("last-modified").and_then(parse_http_date), date)
    {
        ((dt - lm) / 10).clamp(0, 86400) // heuristic: 10% of age, at most a day
    } else {
        0
    };
    let validators = r.header("etag").is_some() || r.header("last-modified").is_some();
    if lifetime <= 0 && !validators {
        return None;
    }
    Some((lifetime.max(0), d.no_cache))
}

impl Cache {
    pub fn get(&self, key: &str) -> Option<&Entry> {
        self.map.get(key)
    }

    pub fn is_fresh(e: &Entry, now: i64) -> bool {
        let age = e
            .resp
            .header("age")
            .and_then(|a| a.parse::<i64>().ok())
            .unwrap_or(0);
        !e.no_cache && (now - e.stored) + age < e.lifetime
    }

    pub fn put(&mut self, key: String, resp: Response, now: i64) {
        let Some((lifetime, no_cache)) = cacheable(&resp) else {
            self.remove(&key);
            return;
        };
        self.remove(&key);
        self.bytes += resp.body.len();
        self.map.insert(
            key,
            Entry {
                resp,
                stored: now,
                lifetime,
                no_cache,
            },
        );
        while self.map.len() > MAX_ENTRIES || self.bytes > MAX_TOTAL_BYTES {
            let Some(oldest) = self
                .map
                .iter()
                .min_by_key(|(_, e)| e.stored)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            self.remove(&oldest);
        }
    }

    /// Serialises the cache for the on-disk copy (length-prefixed binary,
    /// magic `LUNOC1`). Entries already past their lifetime that cannot be
    /// revalidated are skipped.
    pub fn export(&self, now: i64) -> Vec<u8> {
        fn put(out: &mut Vec<u8>, b: &[u8]) {
            out.extend_from_slice(&(b.len() as u32).to_le_bytes());
            out.extend_from_slice(b);
        }
        let mut out = b"LUNOC1".to_vec();
        for (key, e) in &self.map {
            let stale = !Self::is_fresh(e, now);
            if stale && e.resp.header("etag").is_none() && e.resp.header("last-modified").is_none()
            {
                continue;
            }
            put(&mut out, key.as_bytes());
            put(&mut out, e.resp.url.to_string().as_bytes());
            out.extend_from_slice(&e.resp.status.to_le_bytes());
            put(&mut out, e.resp.reason.as_bytes());
            out.extend_from_slice(&e.stored.to_le_bytes());
            out.extend_from_slice(&e.lifetime.to_le_bytes());
            out.push(e.no_cache as u8);
            out.extend_from_slice(&(e.resp.headers.len() as u32).to_le_bytes());
            for (k, v) in &e.resp.headers {
                put(&mut out, k.as_bytes());
                put(&mut out, v.as_bytes());
            }
            put(&mut out, &e.resp.body);
        }
        out
    }

    /// Loads an exported cache. Corrupt or truncated data yields whatever
    /// whole entries preceded the damage; limits are re-applied on insert.
    pub fn import(&mut self, data: &[u8], now: i64) {
        struct R<'a>(&'a [u8]);
        impl<'a> R<'a> {
            fn take(&mut self, n: usize) -> Option<&'a [u8]> {
                if self.0.len() < n {
                    return None;
                }
                let (a, b) = self.0.split_at(n);
                self.0 = b;
                Some(a)
            }
            fn u32(&mut self) -> Option<usize> {
                Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?) as usize)
            }
            fn bytes(&mut self) -> Option<&'a [u8]> {
                let n = self.u32()?;
                if n > MAX_ENTRY_BYTES + 65536 {
                    return None;
                }
                self.take(n)
            }
            fn string(&mut self) -> Option<String> {
                String::from_utf8(self.bytes()?.to_vec()).ok()
            }
        }
        let Some(rest) = data.strip_prefix(b"LUNOC1") else {
            return;
        };
        let mut r = R(rest);
        let one = |r: &mut R| -> Option<(String, Entry)> {
            let key = r.string()?;
            let url = luno_security::Url::parse(&r.string()?).ok()?;
            let status = u16::from_le_bytes(r.take(2)?.try_into().ok()?);
            let reason = r.string()?;
            let stored = i64::from_le_bytes(r.take(8)?.try_into().ok()?);
            let lifetime = i64::from_le_bytes(r.take(8)?.try_into().ok()?);
            let no_cache = r.take(1)?[0] != 0;
            let n = r.u32()?;
            if n > 512 {
                return None;
            }
            let mut headers = Vec::with_capacity(n);
            for _ in 0..n {
                headers.push((r.string()?, r.string()?));
            }
            let body = r.bytes()?.to_vec();
            Some((
                key,
                Entry {
                    resp: Response {
                        url,
                        status,
                        reason,
                        headers,
                        body,
                        conn: Default::default(),
                    },
                    stored,
                    lifetime,
                    no_cache,
                },
            ))
        };
        while !r.0.is_empty() {
            let Some((key, e)) = one(&mut r) else { break };
            // A stored time in the future means a clock change: distrust it.
            if e.stored > now || e.resp.body.len() > MAX_ENTRY_BYTES {
                continue;
            }
            self.bytes += e.resp.body.len();
            if let Some(old) = self.map.insert(key, e) {
                self.bytes -= old.resp.body.len();
            }
            while self.map.len() > MAX_ENTRIES || self.bytes > MAX_TOTAL_BYTES {
                let Some(oldest) = self
                    .map
                    .iter()
                    .min_by_key(|(_, e)| e.stored)
                    .map(|(k, _)| k.clone())
                else {
                    break;
                };
                self.remove(&oldest);
            }
        }
    }

    pub fn remove(&mut self, key: &str) {
        if let Some(e) = self.map.remove(key) {
            self.bytes -= e.resp.body.len();
        }
    }

    /// A 304 refreshes the stored entry's lifetime and headers.
    pub fn refresh(&mut self, key: &str, fresh: &Response, now: i64) -> Option<Response> {
        let e = self.map.get_mut(key)?;
        for (k, v) in &fresh.headers {
            if matches!(
                k.to_ascii_lowercase().as_str(),
                "content-length" | "content-encoding" | "transfer-encoding"
            ) {
                continue;
            }
            e.resp.headers.retain(|(ek, _)| !ek.eq_ignore_ascii_case(k));
            e.resp.headers.push((k.clone(), v.clone()));
        }
        e.stored = now;
        if let Some((l, nc)) = cacheable(&e.resp.clone()) {
            e.lifetime = l;
            e.no_cache = nc;
        }
        Some(e.resp.clone())
    }
}

#[derive(Default)]
pub struct Hsts {
    /// host -> (expiry, includeSubDomains)
    pub hosts: HashMap<String, (i64, bool)>,
}

impl Hsts {
    /// `host\texpiry\tincludeSubDomains` per line; expired hosts are dropped.
    pub fn export(&self, now: i64) -> String {
        let mut out = String::new();
        for (h, (exp, sub)) in &self.hosts {
            if *exp > now {
                out.push_str(&format!("{h}\t{exp}\t{}\n", *sub as u8));
            }
        }
        out
    }

    pub fn import(&mut self, text: &str, now: i64) {
        for line in text.lines().take(10_000) {
            let mut f = line.split('\t');
            let (Some(h), Some(e), Some(s)) = (f.next(), f.next(), f.next()) else {
                continue;
            };
            if let Ok(exp) = e.parse::<i64>()
                && exp > now
                && !h.is_empty()
            {
                self.hosts.insert(h.to_ascii_lowercase(), (exp, s == "1"));
            }
        }
    }

    pub fn record(&mut self, host: &str, header: &str, now: i64) {
        let (mut max_age, mut sub) = (None, false);
        for d in header.split(';') {
            let d = d.trim();
            if let Some((k, v)) = d.split_once('=') {
                if k.trim().eq_ignore_ascii_case("max-age") {
                    max_age = v.trim().trim_matches('"').parse::<i64>().ok();
                }
            } else if d.eq_ignore_ascii_case("includeSubDomains") {
                sub = true;
            }
        }
        let host = host.to_ascii_lowercase();
        match max_age {
            Some(0) => {
                self.hosts.remove(&host);
            }
            Some(m) if m > 0 => {
                self.hosts.insert(host, (now.saturating_add(m), sub));
            }
            _ => {}
        }
    }

    pub fn applies(&self, host: &str, now: i64) -> bool {
        let host = host.to_ascii_lowercase();
        if host.parse::<std::net::IpAddr>().is_ok() || host.starts_with('[') {
            return false;
        }
        let mut h = host.as_str();
        loop {
            if let Some((exp, sub)) = self.hosts.get(h)
                && *exp > now
                && (h.len() == host.len() || *sub)
            {
                return true;
            }
            match h.split_once('.') {
                Some((_, rest)) => h = rest,
                None => return false,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use luno_security::Url;

    fn resp(headers: &[(&str, &str)], body: &str) -> Response {
        Response {
            conn: Default::default(),
            url: Url::parse("http://x.test/").unwrap(),
            status: 200,
            reason: "OK".into(),
            headers: headers
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            body: body.as_bytes().to_vec(),
        }
    }

    #[test]
    fn freshness_rules() {
        let r = resp(&[("Cache-Control", "max-age=60")], "a");
        assert_eq!(cacheable(&r), Some((60, false)));
        assert_eq!(
            cacheable(&resp(&[("Cache-Control", "no-store")], "a")),
            None
        );
        assert_eq!(cacheable(&resp(&[], "a")), None);
        assert_eq!(
            cacheable(&resp(
                &[("Cache-Control", "max-age=60"), ("Set-Cookie", "a=b")],
                "a"
            )),
            None
        );
        assert_eq!(
            cacheable(&resp(
                &[("Cache-Control", "max-age=60"), ("Vary", "Cookie")],
                "a"
            )),
            None
        );
        assert!(
            cacheable(&resp(
                &[("Cache-Control", "max-age=60"), ("Vary", "Accept-Encoding")],
                "a"
            ))
            .is_some()
        );
        // validators only: stored but immediately stale
        assert_eq!(
            cacheable(&resp(&[("ETag", "\"1\"")], "a")),
            Some((0, false))
        );
        assert_eq!(
            cacheable(&resp(&[("Cache-Control", "no-cache, max-age=60")], "a")),
            Some((60, true))
        );
        let exp = resp(
            &[
                ("Date", "Thu, 01 Jan 2026 00:00:00 GMT"),
                ("Expires", "Thu, 01 Jan 2026 01:00:00 GMT"),
            ],
            "a",
        );
        assert_eq!(cacheable(&exp), Some((3600, false)));
        let heur = resp(
            &[
                ("Date", "Thu, 01 Jan 2026 00:00:00 GMT"),
                ("Last-Modified", "Wed, 01 Jan 2025 00:00:00 GMT"),
            ],
            "a",
        );
        assert_eq!(cacheable(&heur), Some((86400, false))); // capped at a day
    }

    #[test]
    fn store_fresh_stale_and_eviction() {
        let mut c = Cache::default();
        c.put(
            "k".into(),
            resp(&[("Cache-Control", "max-age=60")], "body"),
            1000,
        );
        let e = c.get("k").unwrap();
        assert!(Cache::is_fresh(e, 1059) && !Cache::is_fresh(e, 1060));
        c.put(
            "nc".into(),
            resp(&[("Cache-Control", "no-cache, max-age=60")], "b"),
            1000,
        );
        assert!(!Cache::is_fresh(c.get("nc").unwrap(), 1001));
        // non-cacheable put evicts a previous entry for the key
        c.put(
            "k".into(),
            resp(&[("Cache-Control", "no-store")], "x"),
            1001,
        );
        assert!(c.get("k").is_none());
        for i in 0..(MAX_ENTRIES + 20) {
            c.put(
                format!("e{i}"),
                resp(&[("Cache-Control", "max-age=60")], "z"),
                2000 + i as i64,
            );
        }
        assert!(c.map.len() <= MAX_ENTRIES);
    }

    #[test]
    fn refresh_on_304() {
        let mut c = Cache::default();
        c.put(
            "k".into(),
            resp(&[("ETag", "\"1\""), ("Cache-Control", "max-age=1")], "body"),
            1000,
        );
        let r304 = resp(&[("Cache-Control", "max-age=100")], "");
        let r = c.refresh("k", &r304, 2000).unwrap();
        assert_eq!(r.body, b"body");
        assert!(Cache::is_fresh(c.get("k").unwrap(), 2050));
    }

    #[test]
    fn hsts_rules() {
        let mut h = Hsts::default();
        h.record("Example.com", "max-age=100; includeSubDomains", 1000);
        assert!(h.applies("example.com", 1050));
        assert!(h.applies("a.b.example.com", 1050));
        assert!(!h.applies("example.com", 1100));
        assert!(!h.applies("example.org", 1050));
        h.record("plain.test", "max-age=100", 1000);
        assert!(h.applies("plain.test", 1001) && !h.applies("sub.plain.test", 1001));
        h.record("plain.test", "max-age=0", 1002);
        assert!(!h.applies("plain.test", 1003));
        h.record("1.2.3.4", "max-age=100", 1000);
        assert!(!h.applies("1.2.3.4", 1001));
        h.record("bad.test", "max-age=abc", 1000);
        assert!(!h.applies("bad.test", 1001));
    }
}
