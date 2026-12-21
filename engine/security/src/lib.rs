//! URL parsing and web-origin primitives. The origin is the root of luno's
//! security model for web content *and* for web-originated AI capability requests.

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Url {
    pub scheme: String,
    pub host: String,
    pub port: Option<u16>,
    pub path: String,
    pub query: Option<String>,
    pub fragment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UrlError {
    Empty,
    NoScheme,
    BadHost,
    BadPort,
}

pub fn default_port(scheme: &str) -> Option<u16> {
    match scheme {
        "http" | "ws" => Some(80),
        "https" | "wss" => Some(443),
        "ftp" => Some(21),
        _ => None,
    }
}

impl Url {
    /// Builds a `file://` URL from a filesystem path. Windows paths become
    /// `file:///C:/dir/x.html` (verbatim `\\?\` prefix and backslashes handled).
    pub fn from_file_path(path: &std::path::Path) -> String {
        let raw = path.to_string_lossy();
        let raw = raw.strip_prefix(r"\\?\").unwrap_or(&raw).replace('\\', "/");
        if raw.starts_with('/') {
            format!("file://{raw}")
        } else {
            format!("file:///{raw}")
        }
    }

    /// The filesystem path of a `file` URL, undoing the leading slash that
    /// precedes a Windows drive letter.
    pub fn file_system_path(&self) -> String {
        let b = self.path.as_bytes();
        if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' {
            self.path[1..].to_string()
        } else {
            self.path.clone()
        }
    }

    pub fn parse(input: &str) -> Result<Url, UrlError> {
        let s = input.trim();
        if s.is_empty() {
            return Err(UrlError::Empty);
        }
        let (scheme, rest) = s.split_once(':').ok_or(UrlError::NoScheme)?;
        if scheme.is_empty()
            || !scheme.chars().next().unwrap().is_ascii_alphabetic()
            || !scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
        {
            return Err(UrlError::NoScheme);
        }
        let scheme = scheme.to_ascii_lowercase();
        let (rest, fragment) = match rest.split_once('#') {
            Some((a, b)) => (a, Some(b.to_string())),
            None => (rest, None),
        };
        let (rest, query) = match rest.split_once('?') {
            Some((a, b)) => (a, Some(b.to_string())),
            None => (rest, None),
        };
        if let Some(auth_and_path) = rest.strip_prefix("//") {
            let (authority, path) = match auth_and_path.find('/') {
                Some(i) => (&auth_and_path[..i], &auth_and_path[i..]),
                None => (auth_and_path, "/"),
            };
            // Strip userinfo: it must never influence the origin.
            let hostport = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
            let (host, port) = split_host_port(hostport)?;
            if host.is_empty() && scheme != "file" {
                return Err(UrlError::BadHost);
            }
            Ok(Url {
                scheme,
                host: host.to_ascii_lowercase(),
                port,
                path: path.to_string(),
                query,
                fragment,
            })
        } else {
            // about:blank, data:, mailto:, javascript: ... -> opaque path
            Ok(Url {
                scheme,
                host: String::new(),
                port: None,
                path: rest.to_string(),
                query,
                fragment,
            })
        }
    }

    pub fn effective_port(&self) -> Option<u16> {
        self.port.or_else(|| default_port(&self.scheme))
    }

    pub fn origin(&self) -> Origin {
        match self.scheme.as_str() {
            "http" | "https" | "ws" | "wss" if !self.host.is_empty() => Origin::Tuple {
                scheme: self.scheme.clone(),
                host: self.host.clone(),
                port: self.effective_port().unwrap_or(0),
            },
            _ => Origin::Opaque,
        }
    }
}

impl Url {
    /// Resolve `rel` against this URL (RFC 3986 section 5, simplified).
    pub fn join(&self, rel: &str) -> Result<Url, UrlError> {
        let rel = rel.trim();
        let first = rel.find([':', '/', '?', '#']);
        if let Some(i) = first
            && rel.as_bytes()[i] == b':'
            && Url::parse(rel).is_ok()
        {
            return Url::parse(rel);
        }
        if rel.starts_with("//") {
            return Url::parse(&format!("{}:{rel}", self.scheme));
        }
        let mut u = self.clone();
        let (rest, frag) = match rel.split_once('#') {
            Some((a, b)) => (a, Some(b.to_string())),
            None => (rel, None),
        };
        let (path, query) = match rest.split_once('?') {
            Some((a, b)) => (a, Some(b.to_string())),
            None => (rest, None),
        };
        u.fragment = frag;
        if path.is_empty() {
            if rest.is_empty() && rel.starts_with('#') {
                return Ok(u); // keep query
            }
            u.query = query;
            return Ok(u);
        }
        let merged = if path.starts_with('/') {
            path.to_string()
        } else {
            let dir = &self.path[..self.path.rfind('/').map_or(0, |i| i + 1)];
            format!("{}{}", if dir.is_empty() { "/" } else { dir }, path)
        };
        u.path = normalize_path(&merged);
        u.query = query;
        Ok(u)
    }
}

fn normalize_path(p: &str) -> String {
    let mut out: Vec<&str> = Vec::new();
    let trailing = p.ends_with('/') || p.ends_with("/.") || p.ends_with("/..");
    for seg in p.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                out.pop();
            }
            s => out.push(s),
        }
    }
    let mut r = format!("/{}", out.join("/"));
    if trailing && !r.ends_with('/') {
        r.push('/');
    }
    r
}

fn split_host_port(hp: &str) -> Result<(&str, Option<u16>), UrlError> {
    if let Some(v6) = hp.strip_prefix('[') {
        let (h, rest) = v6.split_once(']').ok_or(UrlError::BadHost)?;
        return match rest.strip_prefix(':') {
            Some(p) => Ok((h, Some(p.parse().map_err(|_| UrlError::BadPort)?))),
            None if rest.is_empty() => Ok((h, None)),
            None => Err(UrlError::BadHost),
        };
    }
    match hp.rsplit_once(':') {
        Some((h, p)) if !p.is_empty() => Ok((h, Some(p.parse().map_err(|_| UrlError::BadPort)?))),
        Some((h, _)) => Ok((h, None)),
        None => Ok((hp, None)),
    }
}

impl fmt::Display for Url {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:", self.scheme)?;
        if !self.host.is_empty() || self.scheme == "file" {
            write!(f, "//{}", self.host)?;
            if let Some(p) = self.port.filter(|p| Some(*p) != default_port(&self.scheme)) {
                write!(f, ":{p}")?;
            }
        }
        write!(f, "{}", self.path)?;
        if let Some(q) = &self.query {
            write!(f, "?{q}")?;
        }
        if let Some(h) = &self.fragment {
            write!(f, "#{h}")?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Origin {
    Tuple {
        scheme: String,
        host: String,
        port: u16,
    },
    /// Never same-origin with anything, including itself.
    Opaque,
}

impl Origin {
    pub fn same_origin(&self, other: &Origin) -> bool {
        matches!((self, other), (Origin::Tuple { .. }, Origin::Tuple { .. })) && self == other
    }
    pub fn is_secure_context(&self) -> bool {
        match self {
            Origin::Tuple { scheme, host, .. } => {
                scheme == "https"
                    || scheme == "wss"
                    || host == "localhost"
                    || host == "127.0.0.1"
                    || host == "::1"
            }
            Origin::Opaque => false,
        }
    }
    pub fn host(&self) -> Option<&str> {
        match self {
            Origin::Tuple { host, .. } => Some(host),
            Origin::Opaque => None,
        }
    }
}

impl fmt::Display for Origin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Origin::Tuple { scheme, host, port } => {
                write!(f, "{scheme}://{host}")?;
                if Some(*port) != default_port(scheme) {
                    write!(f, ":{port}")?;
                }
                Ok(())
            }
            Origin::Opaque => f.write_str("null"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalizes() {
        let u = Url::parse("HTTPS://User:pw@Example.COM:443/a/b?x=1#frag").unwrap();
        assert_eq!(u.host, "example.com");
        assert_eq!(u.to_string(), "https://example.com/a/b?x=1#frag");
        assert_eq!(u.origin().to_string(), "https://example.com");
    }

    #[test]
    fn userinfo_cannot_spoof_origin() {
        let u = Url::parse("https://good.com@evil.com/").unwrap();
        assert_eq!(u.origin().host(), Some("evil.com"));
    }

    #[test]
    fn same_origin_rules() {
        let a = Url::parse("https://a.com/x").unwrap().origin();
        let b = Url::parse("https://a.com:443/y").unwrap().origin();
        let c = Url::parse("http://a.com/").unwrap().origin();
        let d = Url::parse("https://a.com:8443/").unwrap().origin();
        assert!(a.same_origin(&b));
        assert!(!a.same_origin(&c));
        assert!(!a.same_origin(&d));
        let o = Url::parse("data:text/html,hi").unwrap().origin();
        assert!(!o.same_origin(&o), "opaque origins are unique");
    }

    #[test]
    fn rejects_bad_input() {
        assert_eq!(Url::parse(""), Err(UrlError::Empty));
        assert_eq!(Url::parse("nocolon"), Err(UrlError::NoScheme));
        assert_eq!(Url::parse("http://a.com:99999/"), Err(UrlError::BadPort));
        assert_eq!(Url::parse("http:///x"), Err(UrlError::BadHost));
    }

    #[test]
    fn join_relative() {
        let b = Url::parse("https://a.com/x/y/z.html?q=1#f").unwrap();
        let j = |r: &str| b.join(r).unwrap().to_string();
        assert_eq!(j("w.html"), "https://a.com/x/y/w.html");
        assert_eq!(j("../up"), "https://a.com/x/up");
        assert_eq!(j("../../../../../root"), "https://a.com/root");
        assert_eq!(j("/abs?k=v#h"), "https://a.com/abs?k=v#h");
        assert_eq!(j("//cdn.com/lib.js"), "https://cdn.com/lib.js");
        assert_eq!(j("?n=2"), "https://a.com/x/y/z.html?n=2");
        assert_eq!(j("#top"), "https://a.com/x/y/z.html?q=1#top");
        assert_eq!(j("http://other.org/"), "http://other.org/");
        assert_eq!(j("javascript:alert(1)"), "javascript:alert(1)");
        assert_eq!(j("./"), "https://a.com/x/y/");
    }

    #[test]
    fn secure_context() {
        assert!(
            Url::parse("https://a.com")
                .unwrap()
                .origin()
                .is_secure_context()
        );
        assert!(
            Url::parse("http://localhost:3000")
                .unwrap()
                .origin()
                .is_secure_context()
        );
        assert!(
            !Url::parse("http://a.com")
                .unwrap()
                .origin()
                .is_secure_context()
        );
    }
}
