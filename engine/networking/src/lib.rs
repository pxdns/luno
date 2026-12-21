//! HTTP/1.1 client built on `std::net` only.
//!
//! Implemented: DNS, TCP connect with timeouts, request serialisation,
//! `Content-Length` / chunked / read-until-close bodies, redirects (each hop
//! re-checked), size limits, charset decoding (UTF-8, ISO-8859-1), and a
//! policy that refuses private/loopback addresses *after* DNS resolution
//! (so a hostname cannot rebind to an internal address).
//!
//! https:// uses luno-tls. Not implemented yet: HTTP/2, HTTP/3, cookies, cache, compression, proxies, CORS.

pub mod cache;
pub mod cookies;
pub mod cors;
mod decode;
pub mod doh;
mod h2;
pub mod sink;
pub use sink::{BodySink, Download, VecSink, parse_sha256, sha256_file, suggested_filename};
pub mod hpack;

use luno_security::Url;
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::{Mutex, OnceLock};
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
    Cancelled,
    TooManyRedirects,
}

impl std::fmt::Display for NetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        use NetError::*;
        match self {
            BadUrl(m) => write!(f, "bad URL: {m}"),
            Cancelled => write!(f, "cancelled"),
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
    /// Extra trusted root certificates (DER), in addition to the system store.
    pub extra_roots: Vec<Vec<u8>>,
    /// Use HTTP(S)_PROXY / NO_PROXY from the environment (like Chrome's system proxy).
    pub use_env_proxy: bool,
    /// URL of the page that initiated this request; `None` means the user
    /// typed it (all cookies are eligible). Drives SameSite.
    pub initiator: Option<String>,
    /// A top-level navigation (true) or a subresource/script request (false).
    pub top_level: bool,
    /// Offer HTTP/2 via ALPN on https connections.
    pub http2: bool,
    /// DNS-over-HTTPS endpoint (e.g. `https://dns.example/dns-query`). When
    /// set, hostnames are resolved through it instead of the OS resolver.
    /// Ignored when an HTTP proxy is used (the proxy resolves).
    pub doh: Option<String>,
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
            extra_roots: vec![],
            use_env_proxy: true,
            initiator: None,
            top_level: true,
            http2: true,
            doh: None,
        }
    }
}

/// How the response travelled: shown to the user as provenance.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ConnInfo {
    /// "HTTP/1.1" or "h2".
    pub http: String,
    /// "TLS 1.3", "TLS 1.2" or None for plain http.
    pub tls: Option<String>,
    /// Negotiated cipher suite, e.g. "TLS13_AES_128_GCM_SHA256".
    pub cipher: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Response {
    pub url: Url,
    pub status: u16,
    pub reason: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub conn: ConnInfo,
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

#[derive(Debug, Default)]
pub struct Resume {
    /// Keep `<dest>.part` on error/cancel so the transfer can continue.
    pub keep_part: bool,
    /// Set by the call: bytes on disk so far.
    pub offset: u64,
    /// Set by the call: ETag/Last-Modified to send as If-Range.
    pub validator: Option<String>,
}

#[derive(Debug, Clone)]
pub struct DownloadInfo {
    pub status: u16,
    pub url: Url,
    pub bytes: u64,
    /// A sanitised file name suggested by the server or URL.
    pub filename: String,
    pub saved: bool,
    /// How the final response travelled (protocol, TLS version, cipher).
    pub conn: ConnInfo,
}

/// One browsing session's network state: cookies, HTTP cache and HSTS.
/// The free function [`get`] uses a throwaway `Client`, so agent fetches
/// never share cookies with the user's browsing.
#[derive(Default)]
pub struct Client {
    jar: Mutex<cookies::Jar>,
    cache: Mutex<cache::Cache>,
    hsts: Mutex<cache::Hsts>,
    /// Fixed clock for tests (Unix seconds).
    pub clock: Option<i64>,
}

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn get(url: &str, opts: &Options) -> Result<Response, NetError> {
    Client::default().get(url, opts)
}

fn origin_of(u: &Url) -> (String, String, Option<u16>) {
    (
        u.scheme.clone(),
        u.host.to_ascii_lowercase(),
        u.effective_port(),
    )
}

impl Client {
    pub fn new() -> Client {
        Client::default()
    }
    fn now(&self) -> i64 {
        self.clock.unwrap_or_else(unix_now)
    }
    pub fn export_cookies(&self) -> String {
        self.jar.lock().unwrap().export(self.now())
    }
    pub fn import_cookies(&self, text: &str) {
        self.jar.lock().unwrap().import(text, self.now());
    }
    pub fn cookie_count(&self) -> usize {
        self.jar.lock().unwrap().cookies.len()
    }
    pub fn export_cache(&self) -> Vec<u8> {
        self.cache.lock().unwrap().export(self.now())
    }
    pub fn import_cache(&self, data: &[u8]) {
        self.cache.lock().unwrap().import(data, self.now());
    }
    pub fn export_hsts(&self) -> String {
        self.hsts.lock().unwrap().export(self.now())
    }
    pub fn import_hsts(&self, text: &str) {
        self.hsts.lock().unwrap().import(text, self.now());
    }
    pub fn clear_cache(&self) {
        *self.cache.lock().unwrap() = cache::Cache::default();
    }
    /// Drops any cached copy of `url` (used by reload and navigation).
    pub fn forget(&self, url: &str) {
        if let Ok(mut u) = Url::parse(url) {
            u.fragment = None;
            self.cache.lock().unwrap().remove(&u.to_string());
        }
    }

    pub fn get(&self, url: &str, opts: &Options) -> Result<Response, NetError> {
        self.fetch(url, opts, None)
    }

    /// Streams a successful response to `dest` (via `dest.part`, renamed on
    /// success) without holding it in memory. Non-2xx answers save nothing and
    /// are reported through `DownloadInfo::saved == false`.
    pub fn download(
        &self,
        url: &str,
        dest: &std::path::Path,
        max_bytes: usize,
        opts: &Options,
        progress: Box<dyn FnMut(u64, Option<u64>) -> bool + Send>,
    ) -> Result<DownloadInfo, NetError> {
        self.download_resumable(url, dest, max_bytes, opts, progress, &mut Resume::default())
    }

    /// Like [`Client::download`], but an interrupted or paused transfer can
    /// continue. With `resume.keep_part`, errors (including cancellation)
    /// leave `<dest>.part` in place and record the validator; a later call
    /// with the same `Resume` sends `Range` + `If-Range` and appends. If the
    /// server ignores the range or the file changed it restarts from zero.
    pub fn download_resumable(
        &self,
        url: &str,
        dest: &std::path::Path,
        max_bytes: usize,
        opts: &Options,
        progress: Box<dyn FnMut(u64, Option<u64>) -> bool + Send>,
        resume: &mut Resume,
    ) -> Result<DownloadInfo, NetError> {
        let mut sink = Download::new(dest, max_bytes, progress);
        let part = sink.part.clone();
        let have = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        let mut opts = opts.clone();
        match (have, resume.validator.clone()) {
            (n, Some(v)) if n > 0 && resume.keep_part => {
                sink = sink.resuming(n);
                opts.headers.push(("Range".into(), format!("bytes={n}-")));
                opts.headers.push(("If-Range".into(), v));
            }
            _ => {
                let _ = std::fs::remove_file(&part);
            }
        }
        let result = self.fetch(url, &opts, Some(&mut sink));
        resume.validator = sink.validator.clone().or(resume.validator.take());
        resume.offset = sink.finish();
        let resp = match result {
            Ok(r) => r,
            Err(e) => {
                if !(resume.keep_part && resume.validator.is_some()) {
                    let _ = std::fs::remove_file(&part);
                }
                return Err(e);
            }
        };
        let saved = (200..300).contains(&resp.status);
        let bytes = sink.finish();
        if saved {
            let _ = std::fs::remove_file(dest);
            if let Err(e) = std::fs::rename(&part, dest) {
                let _ = std::fs::remove_file(&part);
                return Err(NetError::Io(format!("saving {}: {e}", dest.display())));
            }
        } else {
            let _ = std::fs::remove_file(&part);
            resume.offset = 0;
            resume.validator = None;
        }
        Ok(DownloadInfo {
            status: resp.status,
            filename: suggested_filename(resp.header("content-disposition"), &resp.url.path),
            conn: resp.conn.clone(),
            url: resp.url,
            bytes,
            saved,
        })
    }

    fn fetch(
        &self,
        url: &str,
        opts: &Options,
        mut sink: Option<&mut (dyn BodySink + '_)>,
    ) -> Result<Response, NetError> {
        let use_cache = sink.is_none();
        let mut cur = Url::parse(url).map_err(|e| NetError::BadUrl(format!("{e:?}")))?;
        let first_origin = origin_of(&cur);
        let deadline = Instant::now() + opts.total_timeout;
        let mut hdrs = opts.headers.clone();
        for _ in 0..=opts.max_redirects {
            // HSTS: upgrade before anything touches the network.
            if cur.scheme == "http" && self.hsts.lock().unwrap().applies(&cur.host, self.now()) {
                cur.scheme = "https".into();
                if cur.port == Some(80) {
                    cur.port = None;
                }
            }
            // Credentials never follow a redirect to another origin.
            if origin_of(&cur) != first_origin {
                hdrs.retain(|(k, _)| {
                    !k.eq_ignore_ascii_case("authorization") && !k.eq_ignore_ascii_case("cookie")
                });
            }
            let mut key_url = cur.clone();
            key_url.fragment = None;
            let key = key_url.to_string();
            let mut extra = hdrs.clone();
            let now = self.now();
            let mut stale = false;
            if use_cache && (cur.scheme == "https" || cur.scheme == "http") {
                let cache = self.cache.lock().unwrap();
                if let Some(e) = cache.get(&key) {
                    if cache::Cache::is_fresh(e, now) {
                        let mut r = e.resp.clone();
                        r.url = cur.clone();
                        return Ok(r);
                    }
                    if let Some(t) = e.resp.header("etag") {
                        extra.push(("If-None-Match".into(), t.to_string()));
                        stale = true;
                    }
                    if let Some(t) = e.resp.header("last-modified") {
                        extra.push(("If-Modified-Since".into(), t.to_string()));
                        stale = true;
                    }
                }
            }
            let https = cur.scheme == "https";
            let ctx = cookies::CookieCtx {
                same_site: opts.initiator.as_deref().is_none_or(|i| {
                    Url::parse(i)
                        .is_ok_and(|u| cookies::site_of(&u.host) == cookies::site_of(&cur.host))
                }),
                top_level_nav: opts.top_level,
            };
            if let Some(c) = self
                .jar
                .lock()
                .unwrap()
                .header_for(&cur.host, &cur.path, https, now, ctx)
            {
                extra.push(("Cookie".into(), c));
            }
            let resp = request_once(&cur, opts, deadline, &extra, sink.as_deref_mut())?;
            let now = self.now();
            {
                let mut jar = self.jar.lock().unwrap();
                for (k, v) in &resp.headers {
                    if k.eq_ignore_ascii_case("set-cookie") {
                        jar.set_from_header(v, &cur.host, &cur.path, https, now);
                    }
                }
            }
            if https
                && !cur.host.parse::<IpAddr>().is_ok()
                && let Some(v) = resp.header("strict-transport-security")
            {
                self.hsts.lock().unwrap().record(&cur.host, v, now);
            }
            if resp.status == 304
                && stale
                && use_cache
                && let Some(mut r) = self.cache.lock().unwrap().refresh(&key, &resp, now)
            {
                r.url = cur.clone();
                return Ok(r);
            }
            if resp.status == 200 && use_cache {
                self.cache.lock().unwrap().put(key, resp.clone(), now);
            }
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

fn request_once(
    url: &Url,
    opts: &Options,
    deadline: Instant,
    extra: &[(String, String)],
    mut stream_to: Option<&mut (dyn BodySink + '_)>,
) -> Result<Response, NetError> {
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
    for (k, v) in extra {
        check_text(k, "header name")?;
        check_text(v, "header value")?;
    }

    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let local_name =
        bare.eq_ignore_ascii_case("localhost") || bare.parse::<IpAddr>().is_ok_and(is_private);
    let proxy = if opts.use_env_proxy && !local_name {
        env_proxy(https, bare)
    } else {
        None
    };
    if proxy.is_some() && !opts.allow_private && bare.eq_ignore_ascii_case("localhost") {
        return Err(NetError::Blocked("localhost".into()));
    }
    let (conn_host, conn_port) = match &proxy {
        Some((h, p)) => (h.as_str(), *p),
        None => (bare, port),
    };
    let addrs: Vec<SocketAddr> = match &opts.doh {
        Some(server) if proxy.is_none() && !local_name && conn_host.parse::<IpAddr>().is_err() => {
            doh::resolve(server, conn_host, opts)?
                .into_iter()
                .map(|ip| SocketAddr::new(ip, conn_port))
                .collect()
        }
        _ => (conn_host, conn_port)
            .to_socket_addrs()
            .map_err(|e| NetError::Dns(format!("{conn_host}: {e}")))?
            .collect(),
    };
    if addrs.is_empty() {
        return Err(NetError::Dns(host));
    }
    // Policy applies to every resolved address, so a mixed answer cannot slip
    // an internal address through. When a proxy is used, the proxy resolves
    // the target, so only literal addresses can be checked here.
    if !opts.allow_private
        && proxy.is_none()
        && let Some(a) = addrs.iter().find(|a| is_private(a.ip()))
    {
        return Err(NetError::Blocked(format!(
            "{host} resolves to private address {}",
            a.ip()
        )));
    }
    if !opts.allow_private && proxy.is_some() && bare.parse::<IpAddr>().is_ok_and(is_private) {
        return Err(NetError::Blocked(format!("{host} is a private address")));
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
    let mut stream = stream.ok_or_else(|| {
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
    let host_hdr_connect = format!("{host}:{port}");
    let host_hdr = if Some(port) == luno_security::default_port(&url.scheme) {
        host.clone()
    } else {
        format!("{host}:{port}")
    };
    if proxy.is_some() && !https {
        target = format!("http://{host_hdr}{target}");
    }
    let accept_encoding = if stream_to.is_some() {
        "identity"
    } else {
        "gzip, deflate, br"
    };
    let mut req = format!(
        "GET {target} HTTP/1.1\r\nHost: {host_hdr}\r\nUser-Agent: {USER_AGENT}\r\nAccept: text/html,*/*;q=0.8\r\nAccept-Encoding: {accept_encoding}\r\nConnection: close\r\n"
    );
    for (k, v) in extra {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str("\r\n");
    stream
        .set_write_timeout(Some(remaining(deadline)?))
        .map_err(map_io)?;

    if https && proxy.is_some() {
        stream
            .set_read_timeout(Some(remaining(deadline)?))
            .map_err(map_io)?;
        stream
            .write_all(
                format!("CONNECT {host_hdr_connect} HTTP/1.1\r\nHost: {host_hdr_connect}\r\nUser-Agent: {USER_AGENT}\r\n\r\n")
                    .as_bytes(),
            )
            .map_err(map_io)?;
        let mut head = Vec::new();
        let mut b = [0u8; 1];
        while !head.ends_with(b"\r\n\r\n") {
            if head.len() > MAX_HEADER_BYTES || stream.read(&mut b).map_err(map_io)? == 0 {
                return Err(NetError::Connect("proxy closed during CONNECT".into()));
            }
            head.push(b[0]);
        }
        let line = String::from_utf8_lossy(&head);
        let status = line.split_whitespace().nth(1).unwrap_or("");
        if status != "200" {
            return Err(NetError::Connect(format!(
                "proxy refused CONNECT: {}",
                line.lines().next().unwrap_or("")
            )));
        }
    }
    let mut is_h2 = false;
    let mut info = ConnInfo {
        http: "HTTP/1.1".into(),
        ..Default::default()
    };
    let conn: Box<dyn Conn> = if https {
        stream
            .set_read_timeout(Some(remaining(deadline)?))
            .map_err(map_io)?;
        let name = rustls::pki_types::ServerName::try_from(bare.to_string())
            .map_err(|e| NetError::BadUrl(format!("host name: {e}")))?;
        let mut c = rustls::ClientConnection::new(tls_config(&opts.extra_roots, opts.http2)?, name)
            .map_err(|e| NetError::Tls(e.to_string()))?;
        // Drive the handshake now so certificate errors surface as such.
        while c.is_handshaking() {
            c.complete_io(&mut stream).map_err(|e| {
                if e.kind() == std::io::ErrorKind::InvalidData {
                    NetError::Tls(e.to_string())
                } else {
                    map_io(e)
                }
            })?;
        }
        is_h2 = c.alpn_protocol() == Some(b"h2".as_slice());
        info.tls = c.protocol_version().map(|v| match v {
            rustls::ProtocolVersion::TLSv1_3 => "TLS 1.3".to_string(),
            rustls::ProtocolVersion::TLSv1_2 => "TLS 1.2".to_string(),
            other => format!("{other:?}"),
        });
        info.cipher = c
            .negotiated_cipher_suite()
            .map(|s| format!("{:?}", s.suite()));
        Box::new(rustls::StreamOwned::new(c, stream))
    } else {
        Box::new(stream)
    };
    let mut conn = conn;
    let mut mem = VecSink {
        buf: Vec::new(),
        max: opts.max_body,
    };
    let streaming = stream_to.is_some();
    let sink: &mut dyn BodySink = match stream_to.as_mut() {
        Some(s) => &mut **s,
        None => &mut mem,
    };
    let (status, reason, mut headers) = if is_h2 {
        let mut hv: Vec<(String, String)> = vec![
            ("user-agent".into(), USER_AGENT.into()),
            ("accept".into(), "text/html,*/*;q=0.8".into()),
            ("accept-encoding".into(), accept_encoding.into()),
        ];
        hv.extend(extra.iter().cloned());
        let r = h2::get(&mut *conn, &host_hdr, &target, "https", &hv, sink, deadline)?;
        (r.status, String::new(), r.headers)
    } else {
        conn.write_all(req.as_bytes()).map_err(map_io)?;
        let mut r = Reader {
            s: conn,
            buf: Vec::new(),
            pos: 0,
            deadline,
        };
        let (status, reason, headers) = read_head(&mut r)?;
        sink.begin(status, &headers)?;
        read_body(&mut r, status, &headers, sink)?;
        (status, reason, headers)
    };
    let mut body = mem.buf;
    if !streaming
        && let Some(enc) = headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("content-encoding"))
            .map(|(_, v)| v.clone())
    {
        body = decode::decode(&enc, body, opts.max_body)?;
        headers.retain(|(k, _)| {
            !k.eq_ignore_ascii_case("content-encoding") && !k.eq_ignore_ascii_case("content-length")
        });
    }
    if is_h2 {
        info.http = "h2".into();
    }
    Ok(Response {
        url: url.clone(),
        status,
        reason,
        headers,
        body,
        conn: info,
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
type RustlsStream = rustls::StreamOwned<rustls::ClientConnection, TcpStream>;
impl Conn for RustlsStream {
    fn set_timeout(&self, t: Duration) -> std::io::Result<()> {
        self.sock.set_read_timeout(Some(t))
    }
}

fn tls_config(
    extra: &[Vec<u8>],
    http2: bool,
) -> Result<std::sync::Arc<rustls::ClientConfig>, NetError> {
    use std::sync::Arc;
    static BASE: OnceLock<Result<rustls::RootCertStore, String>> = OnceLock::new();
    let base = BASE.get_or_init(|| {
        let mut store = rustls::RootCertStore::empty();
        let loaded = rustls_native_certs::load_native_certs();
        let (ok, _bad) = store.add_parsable_certificates(loaded.certs);
        if let Ok(f) = std::env::var("LUNO_CA_FILE")
            && let Ok(bytes) = std::fs::read(&f)
        {
            let text = String::from_utf8_lossy(&bytes);
            for block in text.split("-----BEGIN CERTIFICATE-----").skip(1) {
                if let Some(b64) = block.split("-----END").next()
                    && let Some(der) = base64(b64)
                {
                    let _ = store.add(rustls::pki_types::CertificateDer::from(der));
                }
            }
        }
        if ok == 0 && store.is_empty() {
            Err("no trusted root certificates found on this system".to_string())
        } else {
            Ok(store)
        }
    });
    let mut roots = base.clone().map_err(NetError::Tls)?;
    for der in extra {
        roots
            .add(rustls::pki_types::CertificateDer::from(der.clone()))
            .map_err(|e| NetError::Tls(format!("bad extra root: {e}")))?;
    }
    // The ring provider has no post-quantum key exchange (Chrome offers X25519MLKEM768); noted in ROADMAP.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut cfg = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| NetError::Tls(e.to_string()))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    cfg.alpn_protocols = if http2 {
        vec![b"h2".to_vec(), b"http/1.1".to_vec()]
    } else {
        vec![b"http/1.1".to_vec()]
    };
    Ok(Arc::new(cfg))
}

/// Minimal base64 decoder for PEM bodies.
fn base64(s: &str) -> Option<Vec<u8>> {
    let (mut out, mut acc, mut bits) = (Vec::new(), 0u32, 0);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b' ' | b'\t' | b'\r' | b'\n' => continue,
            _ => return None,
        };
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// `HTTPS_PROXY` / `HTTP_PROXY` for a target, honouring `NO_PROXY`.
fn env_proxy(https: bool, host: &str) -> Option<(String, u16)> {
    let get = |k: &str| {
        std::env::var(k)
            .or_else(|_| std::env::var(k.to_ascii_lowercase()))
            .ok()
            .filter(|v| !v.is_empty())
    };
    let raw = if https {
        get("HTTPS_PROXY")
    } else {
        get("HTTP_PROXY")
    }?;
    let no = get("NO_PROXY").unwrap_or_default();
    let h = host.to_ascii_lowercase();
    for rule in no
        .split(',')
        .map(|r| r.trim().trim_start_matches('.').to_ascii_lowercase())
    {
        if rule == "*" || (!rule.is_empty() && (h == rule || h.ends_with(&format!(".{rule}")))) {
            return None;
        }
    }
    let u = Url::parse(&raw).ok()?;
    if u.scheme != "http" || u.host.is_empty() {
        return None; // https:// proxies are not supported
    }
    Some((u.host.clone(), u.effective_port().unwrap_or(80)))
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
        let n = match self.s.read(&mut tmp) {
            Ok(n) => n,
            // Many servers close TLS without close_notify. Length-framed
            // bodies detect truncation themselves ("body truncated"), so a
            // bare close is treated as end of stream, as browsers do.
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => 0,
            Err(e) => return Err(map_io(e)),
        };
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
    fn take(&mut self, n: usize, out: &mut dyn BodySink) -> Result<(), NetError> {
        let mut need = n;
        while need > 0 {
            if self.pos == self.buf.len() && self.fill()? == 0 {
                return Err(NetError::Protocol("body truncated".into()));
            }
            let k = need.min(self.buf.len() - self.pos);
            out.write(&self.buf[self.pos..self.pos + k])?;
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
    out: &mut dyn BodySink,
) -> Result<(), NetError> {
    let h = |n: &str| {
        headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(n))
            .map(|(_, v)| v.as_str())
    };
    if (100..200).contains(&status) || status == 204 || status == 304 {
        return Ok(());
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
                return Ok(());
            }
            if out.written().saturating_add(size) > out.limit() {
                return Err(NetError::TooLarge(out.limit()));
            }
            r.take(size, out)?;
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
        if n > out.limit() {
            return Err(NetError::TooLarge(out.limit()));
        }
        r.take(n, out)?;
        return Ok(());
    }
    // read until close
    loop {
        if r.pos < r.buf.len() {
            out.write(&r.buf[r.pos..])?;
            r.pos = r.buf.len();
        }
        if r.fill()? == 0 {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests;
