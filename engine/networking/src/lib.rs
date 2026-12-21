//! HTTP/1.1 client built on `std::net` only.
//!
//! Implemented: DNS, TCP connect with timeouts, request serialisation,
//! `Content-Length` / chunked / read-until-close bodies, redirects (each hop
//! re-checked), size limits, charset decoding (UTF-8, ISO-8859-1), and a
//! policy that refuses private/loopback addresses *after* DNS resolution
//! (so a hostname cannot rebind to an internal address).
//!
//! https:// uses luno-tls. Not implemented yet: HTTP/2, HTTP/3, cookies, cache, compression, proxies, CORS.

use luno_security::Url;
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

pub const MAX_HEADER_BYTES: usize = 64 * 1024;
pub const MAX_REDIRECTS: usize = 10;
pub const USER_AGENT: &str = "luno/0.1";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NetError {
    BadUrl(String),
    UnsupportedScheme(String),
    Tls(String),
    Dns(String),
    Blocked(String),
    Connect(String),
    Timeout,
    Io(String),
    Protocol(String),
    TooLarge(usize),
    TooManyRedirects,
}

impl std::fmt::Display for NetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        use NetError::*;
        match self {
            BadUrl(m) => write!(f, "bad URL: {m}"),
            UnsupportedScheme(s) => write!(f, "{s}:// is not a network scheme"),
            Tls(m) => write!(f, "secure connection failed: {m}"),
            Dns(m) => write!(f, "could not resolve host: {m}"),
            Blocked(m) => write!(f, "blocked: {m}"),
            Connect(m) => write!(f, "connection failed: {m}"),
            Timeout => write!(f, "timed out"),
            Io(m) => write!(f, "network error: {m}"),
            Protocol(m) => write!(f, "invalid HTTP response: {m}"),
            TooLarge(n) => write!(f, "response larger than {n} bytes"),
            TooManyRedirects => write!(f, "too many redirects"),
        }
    }
}
impl std::error::Error for NetError {}

#[derive(Debug, Clone)]
pub struct Options {
    pub connect_timeout: Duration,
    /// Total time budget for one request including redirects.
    pub total_timeout: Duration,
    pub max_body: usize,
    pub max_redirects: usize,
    /// When false, loopback / private / link-local addresses are refused.
    pub allow_private: bool,
    pub headers: Vec<(String, String)>,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            connect_timeout: Duration::from_secs(10),
            total_timeout: Duration::from_secs(30),
            max_body: 10 * 1024 * 1024,
            max_redirects: MAX_REDIRECTS,
            allow_private: false,
            headers: vec![],
        }
    }
}

#[derive(Debug, Clone)]
pub struct Response {
    pub url: Url,
    pub status: u16,
    pub reason: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
    pub fn charset(&self) -> Option<String> {
        let ct = self.header("content-type")?.to_ascii_lowercase();
        let i = ct.find("charset=")?;
        Some(
            ct[i + 8..]
                .split(';')
                .next()?
                .trim()
                .trim_matches('"')
                .to_string(),
        )
    }
    /// Body decoded as text: UTF-8, or ISO-8859-1 / windows-1252 (treated as
    /// Latin-1) when declared. Invalid UTF-8 is replaced, never panics.
    pub fn text(&self) -> String {
        match self.charset().as_deref() {
            Some("iso-8859-1" | "latin1" | "windows-1252" | "us-ascii") => {
                self.body.iter().map(|&b| b as char).collect()
            }
            _ => String::from_utf8_lossy(&self.body).into_owned(),
        }
    }
}

pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            v.is_loopback()
                || v.is_private()
                || v.is_link_local()
                || v.is_unspecified()
                || v.is_broadcast()
                || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xC0) == 64) // CGNAT 100.64/10
        }
        IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() {
                return is_private(IpAddr::V4(m));
            }
            let s = v.segments();
            v.is_loopback()
                || v.is_unspecified()
                || (s[0] & 0xFE00) == 0xFC00 // unique local
                || (s[0] & 0xFFC0) == 0xFE80 // link-local
        }
    }
}

pub fn get(url: &str, opts: &Options) -> Result<Response, NetError> {
    let mut cur = Url::parse(url).map_err(|e| NetError::BadUrl(format!("{e:?}")))?;
    let deadline = Instant::now() + opts.total_timeout;
    for _ in 0..=opts.max_redirects {
        let resp = request_once(&cur, opts, deadline)?;
        if matches!(resp.status, 301 | 302 | 303 | 307 | 308)
            && let Some(loc) = resp.header("location")
        {
            cur = cur
                .join(loc.trim())
                .map_err(|e| NetError::BadUrl(format!("redirect: {e:?}")))?;
            continue;
        }
        return Ok(resp);
    }
    Err(NetError::TooManyRedirects)
}

fn check_text(s: &str, what: &str) -> Result<(), NetError> {
    if s.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err(NetError::BadUrl(format!("control character in {what}")));
    }
    Ok(())
}

fn remaining(deadline: Instant) -> Result<Duration, NetError> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|d| !d.is_zero())
        .ok_or(NetError::Timeout)
}

fn map_io(e: std::io::Error) -> NetError {
    use std::io::ErrorKind::*;
    match e.kind() {
        TimedOut | WouldBlock => NetError::Timeout,
        _ => NetError::Io(e.to_string()),
    }
}

fn request_once(url: &Url, opts: &Options, deadline: Instant) -> Result<Response, NetError> {
    match url.scheme.as_str() {
        "http" | "https" => {}
        s => return Err(NetError::UnsupportedScheme(s.into())),
    }
    let host = url.host.clone();
    if host.is_empty() {
        return Err(NetError::BadUrl("no host".into()));
    }
    let https = url.scheme == "https";
    let port = url.effective_port().unwrap_or(if https { 443 } else { 80 });
    check_text(&host, "host")?;
    check_text(&url.path, "path")?;
    let query = url.query.as_deref().unwrap_or("");
    check_text(query, "query")?;
    if url.path.contains(' ') || query.contains(' ') {
        return Err(NetError::BadUrl("space in path or query".into()));
    }
    for (k, v) in &opts.headers {
        check_text(k, "header name")?;
        check_text(v, "header value")?;
    }

    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let addrs: Vec<SocketAddr> = (bare, port)
        .to_socket_addrs()
        .map_err(|e| NetError::Dns(format!("{host}: {e}")))?
        .collect();
    if addrs.is_empty() {
        return Err(NetError::Dns(host));
    }
    // Policy applies to every resolved address, so a mixed answer cannot slip
    // an internal address through.
    if !opts.allow_private
        && let Some(a) = addrs.iter().find(|a| is_private(a.ip()))
    {
        return Err(NetError::Blocked(format!(
            "{host} resolves to private address {}",
            a.ip()
        )));
    }
    let mut last = None;
    let mut stream = None;
    for a in &addrs {
        let t = opts.connect_timeout.min(remaining(deadline)?);
        match TcpStream::connect_timeout(a, t) {
            Ok(s) => {
                stream = Some(s);
                break;
            }
            Err(e) => last = Some(e),
        }
    }
    let stream = stream.ok_or_else(|| {
        let e = last.expect("addrs non-empty");
        if matches!(
            e.kind(),
            std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
        ) {
            NetError::Timeout
        } else {
            NetError::Connect(e.to_string())
        }
    })?;
    let _ = stream.set_nodelay(true);

    let mut target = if url.path.is_empty() {
        "/".to_string()
    } else {
        url.path.clone()
    };
    if !target.starts_with('/') {
        target.insert(0, '/');
    }
    if !query.is_empty() {
        target.push('?');
        target.push_str(query);
    }
    let host_hdr = if Some(port) == luno_security::default_port(&url.scheme) {
        host.clone()
    } else {
        format!("{host}:{port}")
    };
    let mut req = format!(
        "GET {target} HTTP/1.1\r\nHost: {host_hdr}\r\nUser-Agent: {USER_AGENT}\r\nAccept: text/html,*/*;q=0.8\r\nAccept-Encoding: identity\r\nConnection: close\r\n"
    );
    for (k, v) in &opts.headers {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str("\r\n");
    stream
        .set_write_timeout(Some(remaining(deadline)?))
        .map_err(map_io)?;

    let conn: Box<dyn Conn> = if https {
        let anchors = anchors()?;
        stream
            .set_read_timeout(Some(remaining(deadline)?))
            .map_err(map_io)?;
        let cfg = luno_tls::client::Config {
            anchors,
            now: luno_tls::client::unix_now(),
            alpn: &["http/1.1"],
        };
        let bare_host = host.trim_start_matches('[').trim_end_matches(']');
        let tls = luno_tls::client::TlsStream::connect(stream, bare_host, &cfg)
            .map_err(|e| NetError::Tls(e.0))?;
        Box::new(tls)
    } else {
        Box::new(stream)
    };
    let mut conn = conn;
    conn.write_all(req.as_bytes()).map_err(map_io)?;
    let mut r = Reader {
        s: conn,
        buf: Vec::new(),
        pos: 0,
        deadline,
    };
    let (status, reason, headers) = read_head(&mut r)?;
    let body = read_body(&mut r, status, &headers, opts.max_body)?;
    Ok(Response {
        url: url.clone(),
        status,
        reason,
        headers,
        body,
    })
}

trait Conn: Read + Write {
    fn set_timeout(&self, t: Duration) -> std::io::Result<()>;
}
impl Conn for TcpStream {
    fn set_timeout(&self, t: Duration) -> std::io::Result<()> {
        self.set_read_timeout(Some(t))
    }
}
impl Conn for luno_tls::client::TlsStream<TcpStream> {
    fn set_timeout(&self, t: Duration) -> std::io::Result<()> {
        self.get_ref().set_read_timeout(Some(t))
    }
}

fn anchors() -> Result<&'static [luno_tls::x509::Cert], NetError> {
    static A: OnceLock<Result<Vec<luno_tls::x509::Cert>, String>> = OnceLock::new();
    A.get_or_init(luno_tls::client::load_system_anchors)
        .as_deref()
        .map_err(|e| NetError::Tls(e.clone()))
}

struct Reader {
    s: Box<dyn Conn>,
    buf: Vec<u8>,
    pos: usize,
    deadline: Instant,
}

impl Reader {
    /// Reads more bytes; Ok(0) means EOF.
    fn fill(&mut self) -> Result<usize, NetError> {
        self.s
            .set_timeout(remaining(self.deadline)?)
            .map_err(map_io)?;
        let mut tmp = [0u8; 8192];
        let n = self.s.read(&mut tmp).map_err(map_io)?;
        if self.pos > 0 && self.pos == self.buf.len() {
            self.buf.clear();
            self.pos = 0;
        }
        self.buf.extend_from_slice(&tmp[..n]);
        Ok(n)
    }
    fn line(&mut self, limit: usize) -> Result<String, NetError> {
        loop {
            if let Some(i) = self.buf[self.pos..].iter().position(|&b| b == b'\n') {
                let raw = &self.buf[self.pos..self.pos + i];
                let raw = raw.strip_suffix(b"\r").unwrap_or(raw);
                let s = String::from_utf8_lossy(raw).into_owned();
                self.pos += i + 1;
                return Ok(s);
            }
            if self.buf.len() - self.pos > limit {
                return Err(NetError::Protocol("line too long".into()));
            }
            if self.fill()? == 0 {
                return Err(NetError::Protocol("connection closed early".into()));
            }
        }
    }
    fn take(&mut self, n: usize, out: &mut Vec<u8>) -> Result<(), NetError> {
        let mut need = n;
        while need > 0 {
            if self.pos == self.buf.len() && self.fill()? == 0 {
                return Err(NetError::Protocol("body truncated".into()));
            }
            let k = need.min(self.buf.len() - self.pos);
            out.extend_from_slice(&self.buf[self.pos..self.pos + k]);
            self.pos += k;
            need -= k;
        }
        Ok(())
    }
}

type Head = (u16, String, Vec<(String, String)>);

fn read_head(r: &mut Reader) -> Result<Head, NetError> {
    let status_line = r.line(MAX_HEADER_BYTES)?;
    let mut parts = status_line.splitn(3, ' ');
    let ver = parts.next().unwrap_or("");
    if !(ver == "HTTP/1.1" || ver == "HTTP/1.0") {
        return Err(NetError::Protocol(format!(
            "bad status line {status_line:?}"
        )));
    }
    let status: u16 = parts
        .next()
        .and_then(|s| s.parse().ok())
        .filter(|s| (100..=599).contains(s))
        .ok_or_else(|| NetError::Protocol(format!("bad status code in {status_line:?}")))?;
    let reason = parts.next().unwrap_or("").to_string();
    let mut headers: Vec<(String, String)> = Vec::new();
    let mut total = status_line.len();
    loop {
        let l = r.line(MAX_HEADER_BYTES)?;
        if l.is_empty() {
            break;
        }
        total += l.len() + 2;
        if total > MAX_HEADER_BYTES {
            return Err(NetError::Protocol("headers too large".into()));
        }
        if l.starts_with([' ', '\t']) {
            // obsolete line folding: append to previous value
            if let Some(last) = headers.last_mut() {
                last.1.push(' ');
                last.1.push_str(l.trim());
                continue;
            }
            return Err(NetError::Protocol(
                "header continuation without header".into(),
            ));
        }
        let (k, v) = l
            .split_once(':')
            .ok_or_else(|| NetError::Protocol(format!("bad header {l:?}")))?;
        if k.is_empty() || k.contains(' ') {
            return Err(NetError::Protocol(format!("bad header name {k:?}")));
        }
        headers.push((k.to_string(), v.trim().to_string()));
    }
    Ok((status, reason, headers))
}

fn read_body(
    r: &mut Reader,
    status: u16,
    headers: &[(String, String)],
    max: usize,
) -> Result<Vec<u8>, NetError> {
    let h = |n: &str| {
        headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(n))
            .map(|(_, v)| v.as_str())
    };
    let mut out = Vec::new();
    if (100..200).contains(&status) || status == 204 || status == 304 {
        return Ok(out);
    }
    if let Some(te) = h("transfer-encoding") {
        if !te.to_ascii_lowercase().trim().ends_with("chunked") {
            return Err(NetError::Protocol(format!(
                "unsupported Transfer-Encoding {te:?}"
            )));
        }
        loop {
            let l = r.line(1024)?;
            let size_s = l.split(';').next().unwrap_or("").trim();
            let size = usize::from_str_radix(size_s, 16)
                .map_err(|_| NetError::Protocol(format!("bad chunk size {size_s:?}")))?;
            if size == 0 {
                // trailers
                while !r.line(MAX_HEADER_BYTES)?.is_empty() {}
                return Ok(out);
            }
            if out.len().saturating_add(size) > max {
                return Err(NetError::TooLarge(max));
            }
            r.take(size, &mut out)?;
            if !r.line(8)?.is_empty() {
                return Err(NetError::Protocol("missing CRLF after chunk".into()));
            }
        }
    }
    if let Some(cl) = h("content-length") {
        let n: usize = cl
            .trim()
            .parse()
            .map_err(|_| NetError::Protocol(format!("bad Content-Length {cl:?}")))?;
        if n > max {
            return Err(NetError::TooLarge(max));
        }
        r.take(n, &mut out)?;
        return Ok(out);
    }
    // read until close
    loop {
        if r.pos < r.buf.len() {
            out.extend_from_slice(&r.buf[r.pos..]);
            r.pos = r.buf.len();
        }
        if out.len() > max {
            return Err(NetError::TooLarge(max));
        }
        if r.fill()? == 0 {
            return Ok(out);
        }
    }
}

#[cfg(test)]
mod tests;
