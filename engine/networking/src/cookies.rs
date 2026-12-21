//! Cookie jar (RFC 6265bis subset) and HTTP date parsing.
//!
//! Public suffixes (`co.uk`, `github.io`, ...) come from the `psl` crate's
//! embedded list; cookies cannot be scoped to them. SameSite is enforced per
//! request via [`CookieCtx`].

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cookie {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub host_only: bool,
    pub path: String,
    pub expires: Option<i64>,
    pub secure: bool,
    pub http_only: bool,
    pub same_site: String,
    pub created: i64,
}

/// Registrable domain (eTLD+1) of a host, or the host itself when it has none
/// (IP addresses, `localhost`, bare suffixes).
pub fn site_of(host: &str) -> String {
    let h = host
        .trim_matches(['[', ']'])
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if h.parse::<std::net::IpAddr>().is_ok() {
        return h;
    }
    psl::domain_str(&h).map_or(h.clone(), str::to_string)
}

/// What kind of request is asking for cookies (RFC 6265bis "same-site").
#[derive(Clone, Copy, Debug)]
pub struct CookieCtx {
    /// The request's site equals the initiating page's site (or there is no initiator).
    pub same_site: bool,
    /// A top-level navigation (address bar, link click), not a subresource.
    pub top_level_nav: bool,
}

impl CookieCtx {
    pub const USER_NAVIGATION: CookieCtx = CookieCtx {
        same_site: true,
        top_level_nav: true,
    };
}

pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Parses RFC 1123 / RFC 850 style HTTP dates into Unix seconds.
pub fn parse_http_date(s: &str) -> Option<i64> {
    const MONTHS: [&str; 12] = [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ];
    let (mut day, mut mon, mut year, mut time) = (None, None, None, None);
    for tok in s.split([' ', ',', '-']).filter(|t| !t.is_empty()) {
        if time.is_none() && tok.contains(':') {
            let p: Vec<i64> = tok.split(':').filter_map(|x| x.parse().ok()).collect();
            if p.len() >= 2 && p.len() <= 3 {
                time = Some((p[0], p[1], p.get(2).copied().unwrap_or(0)));
                continue;
            }
        }
        if mon.is_none()
            && tok.len() >= 3
            && let Some(i) = MONTHS.iter().position(|m| tok[..3].eq_ignore_ascii_case(m))
        {
            mon = Some(i as i64 + 1);
            continue;
        }
        if let Ok(n) = tok.parse::<i64>() {
            if day.is_none() && tok.len() <= 2 {
                day = Some(n);
            } else if year.is_none() {
                year = Some(if tok.len() <= 2 {
                    if n >= 70 { 1900 + n } else { 2000 + n }
                } else {
                    n
                });
            }
        }
    }
    let ((h, mi, se), mo, d, y) = (time?, mon?, day?, year?);
    if !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 || y < 1601 {
        return None;
    }
    Some(days_from_civil(y, mo, d) * 86400 + h * 3600 + mi * 60 + se)
}

#[derive(Default)]
pub struct Jar {
    pub cookies: Vec<Cookie>,
}

pub const MAX_PER_DOMAIN: usize = 50;
pub const MAX_TOTAL: usize = 3000;

fn is_ip(h: &str) -> bool {
    h.trim_matches(['[', ']'])
        .parse::<std::net::IpAddr>()
        .is_ok()
}

fn domain_match(host: &str, domain: &str) -> bool {
    host == domain
        || (host.ends_with(domain) && host.as_bytes()[host.len() - domain.len() - 1] == b'.')
}

fn path_match(req: &str, cookie: &str) -> bool {
    req == cookie
        || (req.starts_with(cookie)
            && (cookie.ends_with('/') || req.as_bytes()[cookie.len()] == b'/'))
}

fn default_path(req_path: &str) -> String {
    match req_path.rfind('/') {
        Some(0) | None => "/".into(),
        Some(i) => req_path[..i].to_string(),
    }
}

impl Jar {
    /// Applies one `Set-Cookie` header received from `host`/`path` over https or http.
    /// Returns false when the cookie was rejected.
    pub fn set_from_header(
        &mut self,
        header: &str,
        host: &str,
        req_path: &str,
        https: bool,
        now: i64,
    ) -> bool {
        let host = host.to_ascii_lowercase();
        let mut parts = header.split(';');
        let first = parts.next().unwrap_or("");
        let Some((n, v)) = first.split_once('=') else {
            return false;
        };
        let (name, value) = (n.trim(), v.trim());
        if name.is_empty()
            || name.len() + value.len() > 4096
            || first.bytes().any(|b| (b < 0x20 && b != b'\t') || b == 0x7f)
        {
            return false;
        }
        let (mut domain, mut path, mut expires, mut max_age) = (None, None, None, None);
        let (mut secure, mut http_only, mut same_site) = (false, false, String::new());
        for attr in parts {
            let (k, v) = attr
                .split_once('=')
                .map_or((attr.trim(), ""), |(k, v)| (k.trim(), v.trim()));
            match k.to_ascii_lowercase().as_str() {
                "domain" => domain = Some(v.trim_start_matches('.').to_ascii_lowercase()),
                "path" => path = Some(v.to_string()),
                "expires" => expires = parse_http_date(v),
                "max-age" => max_age = v.parse::<i64>().ok(),
                "secure" => secure = true,
                "httponly" => http_only = true,
                "samesite" => same_site = v.to_ascii_lowercase(),
                _ => {}
            }
        }
        let (domain, host_only) = match domain {
            Some(d) if !d.is_empty() => {
                if is_ip(&host) || !d.contains('.') || !domain_match(&host, &d) {
                    return false;
                }
                // A cookie must not be scoped to a public suffix (co.uk, github.io).
                if d != host && psl::suffix_str(&d) == Some(d.as_str()) {
                    return false;
                }
                (d, false)
            }
            _ => (host.clone(), true),
        };
        let path = match path {
            Some(p) if p.starts_with('/') => p,
            _ => default_path(req_path),
        };
        if secure && !https {
            return false; // plain-http origins cannot set Secure cookies
        }
        if same_site == "none" && !secure {
            return false;
        }
        if name.starts_with("__Secure-") && !(secure && https) {
            return false;
        }
        if name.starts_with("__Host-") && !(secure && https && host_only && path == "/") {
            return false;
        }
        let expires = match (max_age, expires) {
            (Some(m), _) => Some(now.saturating_add(m)),
            (None, e) => e,
        };
        // "Leave Secure cookies alone": plain http cannot overwrite a Secure cookie.
        if !https
            && self.cookies.iter().any(|c| {
                c.secure
                    && c.name == name
                    && (domain_match(&domain, &c.domain) || domain_match(&c.domain, &domain))
            })
        {
            return false;
        }
        self.cookies.retain(|c| {
            !(c.name == name && c.domain == domain && c.path == path && c.host_only == host_only)
        });
        if expires.is_some_and(|e| e <= now) {
            return true; // deletion
        }
        self.cookies.push(Cookie {
            name: name.into(),
            value: value.into(),
            domain: domain.clone(),
            host_only,
            path,
            expires,
            secure,
            http_only,
            same_site,
            created: now,
        });
        // evict oldest beyond limits
        while self.cookies.iter().filter(|c| c.domain == domain).count() > MAX_PER_DOMAIN {
            let i = self
                .cookies
                .iter()
                .enumerate()
                .filter(|(_, c)| c.domain == domain)
                .min_by_key(|(_, c)| c.created)
                .map(|(i, _)| i)
                .unwrap();
            self.cookies.remove(i);
        }
        if self.cookies.len() > MAX_TOTAL {
            let i = self
                .cookies
                .iter()
                .enumerate()
                .min_by_key(|(_, c)| c.created)
                .map(|(i, _)| i)
                .unwrap();
            self.cookies.remove(i);
        }
        true
    }

    pub fn header_for(
        &mut self,
        host: &str,
        path: &str,
        https: bool,
        now: i64,
        ctx: CookieCtx,
    ) -> Option<String> {
        self.cookies.retain(|c| c.expires.is_none_or(|e| e > now));
        let host = host.to_ascii_lowercase();
        let mut m: Vec<&Cookie> = self
            .cookies
            .iter()
            .filter(|c| {
                (if c.host_only {
                    host == c.domain
                } else {
                    domain_match(&host, &c.domain)
                }) && path_match(path, &c.path)
                    && (!c.secure || https)
                    && (ctx.same_site
                        || match c.same_site.as_str() {
                            "none" => true,
                            "strict" => false,
                            // missing or "lax": only top-level navigations
                            _ => ctx.top_level_nav,
                        })
            })
            .collect();
        if m.is_empty() {
            return None;
        }
        m.sort_by(|a, b| {
            b.path
                .len()
                .cmp(&a.path.len())
                .then(a.created.cmp(&b.created))
        });
        Some(
            m.iter()
                .map(|c| format!("{}={}", c.name, c.value))
                .collect::<Vec<_>>()
                .join("; "),
        )
    }

    /// Persistent cookies as tab-separated lines (session cookies are not saved).
    pub fn export(&self, now: i64) -> String {
        let mut out = String::new();
        for c in self
            .cookies
            .iter()
            .filter(|c| c.expires.is_some_and(|e| e > now))
        {
            out.push_str(&format!(
                "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                c.domain,
                c.host_only as u8,
                c.path,
                c.secure as u8,
                c.http_only as u8,
                c.expires.unwrap(),
                c.created,
                c.same_site,
                c.name,
                c.value
            ));
        }
        out
    }

    pub fn import(&mut self, text: &str, now: i64) {
        for l in text.lines() {
            let f: Vec<&str> = l.splitn(10, '\t').collect();
            if f.len() != 10 {
                continue;
            }
            let (Ok(exp), Ok(created)) = (f[5].parse::<i64>(), f[6].parse::<i64>()) else {
                continue;
            };
            if exp <= now || f[8].is_empty() {
                continue;
            }
            self.cookies.push(Cookie {
                domain: f[0].into(),
                host_only: f[1] == "1",
                path: f[2].into(),
                secure: f[3] == "1",
                http_only: f[4] == "1",
                expires: Some(exp),
                created,
                same_site: f[7].into(),
                name: f[8].into(),
                value: f[9].into(),
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOW: i64 = 1_800_000_000;

    #[test]
    fn dates() {
        assert_eq!(parse_http_date("Thu, 01 Jan 1970 00:00:00 GMT"), Some(0));
        assert_eq!(
            parse_http_date("Tue, 19 Jan 2038 03:14:08 GMT"),
            Some(2147483648)
        );
        assert_eq!(
            parse_http_date("Sunday, 06-Nov-94 08:49:37 GMT"),
            Some(784111777)
        );
        assert_eq!(parse_http_date("garbage"), None);
    }

    #[test]
    fn basic_set_and_send_with_path_and_domain_rules() {
        let mut j = Jar::default();
        assert!(j.set_from_header("a=1; Path=/app", "www.example.com", "/", true, NOW));
        assert!(j.set_from_header(
            "b=2; Domain=example.com",
            "www.example.com",
            "/y",
            true,
            NOW
        ));
        assert!(j.set_from_header("c=3", "www.example.com", "/", true, NOW));
        assert_eq!(
            j.header_for(
                "www.example.com",
                "/app/x",
                true,
                NOW,
                CookieCtx::USER_NAVIGATION
            )
            .unwrap(),
            "a=1; b=2; c=3"
        );
        assert_eq!(
            j.header_for(
                "www.example.com",
                "/other",
                true,
                NOW,
                CookieCtx::USER_NAVIGATION
            )
            .unwrap(),
            "b=2; c=3"
        );
        // subdomain gets domain cookie only; host-only cookie does not leak
        assert_eq!(
            j.header_for(
                "api.example.com",
                "/",
                true,
                NOW,
                CookieCtx::USER_NAVIGATION
            )
            .unwrap(),
            "b=2"
        );
        assert_eq!(
            j.header_for("example.org", "/", true, NOW, CookieCtx::USER_NAVIGATION),
            None
        );
        // "/app" must not match "/application"
        assert_eq!(
            j.header_for(
                "www.example.com",
                "/application",
                true,
                NOW,
                CookieCtx::USER_NAVIGATION
            )
            .unwrap(),
            "b=2; c=3"
        );
    }

    #[test]
    fn public_suffix_scoping_is_refused() {
        let mut j = Jar::default();
        assert!(!j.set_from_header("a=1; Domain=co.uk", "shop.example.co.uk", "/", true, NOW));
        assert!(!j.set_from_header("a=1; Domain=github.io", "user.github.io", "/", true, NOW));
        assert!(j.set_from_header(
            "a=1; Domain=example.co.uk",
            "shop.example.co.uk",
            "/",
            true,
            NOW
        ));
        // a host that *is* a suffix may set a host-only cookie on itself
        assert!(j.set_from_header("h=1; Domain=github.io", "github.io", "/", true, NOW));
        assert_eq!(site_of("www.example.co.uk"), "example.co.uk");
        assert_eq!(site_of("a.b.github.io"), "b.github.io");
        assert_eq!(site_of("localhost"), "localhost");
        assert_eq!(site_of("127.0.0.1"), "127.0.0.1");
    }

    #[test]
    fn samesite_is_enforced_per_request_kind() {
        let mut j = Jar::default();
        j.set_from_header("lax=1; SameSite=Lax", "example.com", "/", true, NOW);
        j.set_from_header("def=1", "example.com", "/", true, NOW);
        j.set_from_header("strict=1; SameSite=Strict", "example.com", "/", true, NOW);
        j.set_from_header(
            "none=1; SameSite=None; Secure",
            "example.com",
            "/",
            true,
            NOW,
        );
        let get = |j: &mut Jar, same_site, top_level_nav| {
            j.header_for(
                "example.com",
                "/",
                true,
                NOW,
                CookieCtx {
                    same_site,
                    top_level_nav,
                },
            )
            .unwrap_or_default()
        };
        assert_eq!(get(&mut j, true, false), "lax=1; def=1; strict=1; none=1");
        assert_eq!(get(&mut j, false, true), "lax=1; def=1; none=1"); // cross-site link click
        assert_eq!(get(&mut j, false, false), "none=1"); // cross-site subresource
    }

    #[test]
    fn default_path_comes_from_request_path() {
        let mut j = Jar::default();
        assert!(j.set_from_header("d=1", "example.com", "/x/y", true, NOW));
        assert_eq!(j.cookies[0].path, "/x");
        assert!(
            j.header_for("example.com", "/x/z", true, NOW, CookieCtx::USER_NAVIGATION)
                .is_some()
        );
        assert!(
            j.header_for("example.com", "/", true, NOW, CookieCtx::USER_NAVIGATION)
                .is_none()
        );
    }

    #[test]
    fn rejects_bad_domains_and_secure_rules() {
        let mut j = Jar::default();
        assert!(!j.set_from_header("a=1; Domain=other.com", "example.com", "/", true, NOW));
        assert!(!j.set_from_header("a=1; Domain=com", "example.com", "/", true, NOW));
        assert!(!j.set_from_header("a=1; Domain=127.0.0.1", "127.0.0.1", "/", true, NOW));
        assert!(!j.set_from_header("a=1; Secure", "example.com", "/", false, NOW));
        assert!(!j.set_from_header("__Secure-a=1", "example.com", "/", true, NOW));
        assert!(j.set_from_header("__Secure-a=1; Secure", "example.com", "/", true, NOW));
        assert!(!j.set_from_header(
            "__Host-a=1; Secure; Domain=example.com",
            "example.com",
            "/",
            true,
            NOW
        ));
        assert!(j.set_from_header("__Host-b=1; Secure; Path=/", "example.com", "/", true, NOW));
        assert!(!j.set_from_header("s=1; SameSite=None", "example.com", "/", true, NOW));
        assert!(!j.set_from_header("noequals", "example.com", "/", true, NOW));
        assert!(!j.set_from_header(
            &format!("big={}", "x".repeat(5000)),
            "example.com",
            "/",
            true,
            NOW
        ));
    }

    #[test]
    fn secure_only_over_https_and_not_overwritten_by_http() {
        let mut j = Jar::default();
        assert!(j.set_from_header("t=1; Secure", "example.com", "/", true, NOW));
        assert_eq!(
            j.header_for("example.com", "/", false, NOW, CookieCtx::USER_NAVIGATION),
            None
        );
        assert_eq!(
            j.header_for("example.com", "/", true, NOW, CookieCtx::USER_NAVIGATION)
                .unwrap(),
            "t=1"
        );
        assert!(!j.set_from_header("t=evil", "example.com", "/", false, NOW));
        assert_eq!(
            j.header_for("example.com", "/", true, NOW, CookieCtx::USER_NAVIGATION)
                .unwrap(),
            "t=1"
        );
    }

    #[test]
    fn expiry_max_age_and_deletion() {
        let mut j = Jar::default();
        j.set_from_header("a=1; Max-Age=100", "example.com", "/", true, NOW);
        j.set_from_header(
            "b=1; Expires=Thu, 01 Jan 2026 00:00:00 GMT",
            "example.com",
            "/",
            true,
            NOW,
        );
        assert_eq!(
            j.header_for(
                "example.com",
                "/",
                true,
                NOW + 50,
                CookieCtx::USER_NAVIGATION
            )
            .unwrap(),
            "a=1"
        );
        assert_eq!(
            j.header_for(
                "example.com",
                "/",
                true,
                NOW + 101,
                CookieCtx::USER_NAVIGATION
            ),
            None
        );
        j.set_from_header("c=1", "example.com", "/", true, NOW);
        j.set_from_header("c=; Max-Age=0", "example.com", "/", true, NOW);
        assert_eq!(
            j.header_for("example.com", "/", true, NOW, CookieCtx::USER_NAVIGATION),
            None
        );
    }

    #[test]
    fn replace_same_cookie_and_per_domain_limit() {
        let mut j = Jar::default();
        j.set_from_header("a=1", "example.com", "/", true, NOW);
        j.set_from_header("a=2", "example.com", "/", true, NOW + 1);
        assert_eq!(
            j.header_for(
                "example.com",
                "/",
                true,
                NOW + 2,
                CookieCtx::USER_NAVIGATION
            )
            .unwrap(),
            "a=2"
        );
        for i in 0..80 {
            j.set_from_header(&format!("k{i}=v"), "example.com", "/", true, NOW + 10 + i);
        }
        assert!(j.cookies.len() <= MAX_PER_DOMAIN);
    }

    #[test]
    fn export_import_roundtrip_skips_session_and_expired() {
        let mut j = Jar::default();
        j.set_from_header(
            "keep=1; Max-Age=1000; Secure; HttpOnly",
            "example.com",
            "/",
            true,
            NOW,
        );
        j.set_from_header("session=1", "example.com", "/", true, NOW);
        j.set_from_header("gone=1; Max-Age=10", "example.com", "/", true, NOW);
        let text = j.export(NOW + 100);
        assert_eq!(text.lines().count(), 1);
        let mut k = Jar::default();
        k.import(&text, NOW + 100);
        assert_eq!(
            k.header_for(
                "example.com",
                "/",
                true,
                NOW + 100,
                CookieCtx::USER_NAVIGATION
            )
            .unwrap(),
            "keep=1"
        );
        assert!(k.cookies[0].secure && k.cookies[0].http_only);
        k.import("garbage\nx\ty", NOW);
    }
}
