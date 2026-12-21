//! `luno shell`: the browser window shell, served on loopback.
//!
//! The chrome (sidebar, tabs, command bar, new-tab page) is HTML/CSS/JS in
//! `ui/shell`; all state lives in the real `luno_browser::Browser` model and
//! every change goes through it. Page content is shown as luno's *reader view*
//! (visible text + accessibility outline) because the layout/render engine does
//! not exist yet. This is not a native window; see docs/ROADMAP.md.
//!
//! Security: loopback only; a random per-launch token (cookie, `SameSite=Strict`,
//! plus required custom header on API writes); strict `Host` check against DNS
//! rebinding; request size caps.

use luno_browser::command_bar::{self, Command, Target};
use luno_browser::{Browser, Orientation, SpaceId, TabId, TabKind, TabState};
use luno_json::Json;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const INDEX: &str = include_str!("../../ui/shell/index.html");
const CSS: &str = include_str!("../../ui/shell/shell.css");
const JS: &str = include_str!("../../ui/shell/shell.js");
const MAX_BODY: usize = 300 * 1024;
/// Largest request body accepted at all; only `/api/upload` may exceed `MAX_BODY`.
const MAX_UPLOAD: usize = 8 * 1024 * 1024;
const MAX_FONT: usize = 4 * 1024 * 1024;
const MAX_UPLOAD_FILES: usize = 300;
const MAX_APPEARANCE: usize = 256 * 1024;
const GALAXY_JS: &str = include_str!("../../site/assets/galaxy.js");
const GALAXY_UI_JS: &str = include_str!("../../ui/shell/galaxy-ui.js");
const GALAXY_CSS: &str = include_str!("../../ui/shell/galaxy.css");
const EXTRAS_JS: &str = include_str!("../../ui/shell/extras.js");
const DOWNLOADS_JS: &str = include_str!("../../ui/shell/downloads.js");
const NATIVE_HTML: &str = include_str!("../../ui/shell/native.html");
const NATIVE_JS: &str = include_str!("../../ui/shell/native.js");
const ORBIT_JS: &str = include_str!("../../ui/shell/orbit.js");
const ORBIT_UI_JS: &str = include_str!("../../ui/shell/orbit-ui.js");
const ISLAND_JS: &str = include_str!("../../ui/shell/island.js");
const ISLAND_CSS: &str = include_str!("../../ui/shell/island.css");
const DOWNLOADS_CSS: &str = include_str!("../../ui/shell/downloads.css");
const EXTRAS_CSS: &str = include_str!("../../ui/shell/extras.css");
const ICONS_JS: &str = include_str!("../../ui/shell/icons.js");
const APPEARANCE_JS: &str = include_str!("../../ui/shell/appearance.js");
const APPEARANCE_CSS: &str = include_str!("../../ui/shell/appearance.css");
const MARK_DARK: &str = include_str!("../../docs/assets/brand/luno-mark-dark.svg");
const MARK_LIGHT: &str = include_str!("../../docs/assets/brand/luno-mark-light.svg");
const APP_ICON: &str = include_str!("../../docs/assets/brand/luno-app-icon.svg");
const MAX_PAGE_BYTES: u64 = 5 * 1024 * 1024;

type NetCache = Arc<Mutex<HashMap<String, (Instant, Option<Json>)>>>;

pub struct Shell {
    pub browser: Browser,
    token: String,
    port: u16,
    assets: PathBuf,
    config: PathBuf,
    /// Background page fetches: URL -> (started, None while loading).
    net: NetCache,
    client: Arc<luno_networking::Client>,
    downloads: crate::downloads::Downloads,
    clipboard: crate::clipboard::Clipboard,
}

fn token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut s = String::new();
    for i in 0..2u64 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(i);
        h.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos()),
        );
        s.push_str(&format!("{:016x}", h.finish()));
    }
    s
}

pub fn run(port: u16, assets: PathBuf, config: PathBuf, files: &[String]) -> Result<(), String> {
    let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let saved = std::fs::read_to_string(config.join("workspace.json"));
    let mut browser = match saved.as_deref().map(Browser::restore_workspace) {
        Ok(Ok(b)) => b,
        Ok(Err(e)) => {
            eprintln!("luno: ignoring unreadable workspace.json: {e}");
            Browser::new("Default")
        }
        Err(_) => Browser::new("Default"),
    };
    let home = browser.active_space;
    if let Some(sp) = browser.spaces.iter_mut().find(|s| s.id == home)
        && sp.color == "#6b7280"
    {
        sp.color = "#4da593".into();
        sp.icon = "home".into();
    }
    for f in files {
        let abs = std::fs::canonicalize(f).map_err(|e| format!("{f}: {e}"))?;
        browser
            .open_tab(home, &luno_security::Url::from_file_path(&abs))
            .map_err(|e| e.to_string())?;
    }
    if files.is_empty() && browser.space_tabs(home).map_or(true, <[_]>::is_empty) {
        browser
            .open_tab(home, "about:newtab")
            .map_err(|e| e.to_string())?;
    }
    let downloads_file = config.join("downloads.json");
    let clipboard_file = config.join("clipboard.json");
    let mut sh = Shell {
        browser,
        token: token(),
        port,
        assets,
        config,
        net: Arc::default(),
        client: Arc::new(luno_networking::Client::new()),
        downloads: crate::downloads::Downloads::open(downloads_file),
        clipboard: crate::clipboard::Clipboard::open(
            Some(clipboard_file),
            crate::clipboard::Backend::detect(),
        ),
    };
    if let Ok(t) = std::fs::read_to_string(sh.config.join("cookies.txt")) {
        sh.client.import_cookies(&t);
    }
    if let Ok(t) = std::fs::read_to_string(sh.config.join("hsts.txt")) {
        sh.client.import_hsts(&t);
    }
    if let Ok(b) = std::fs::read(sh.config.join("http-cache.bin")) {
        sh.client.import_cache(&b);
    }
    sh.fill_all_titles();
    println!(
        "luno shell listening on http://127.0.0.1:{port}/?t={}",
        sh.token
    );
    println!("(loopback only; the token is required. Ctrl-C to stop)");
    std::io::stdout().flush().ok();
    for conn in listener.incoming().flatten() {
        let _ = sh.serve(conn);
    }
    Ok(())
}

struct Req {
    method: String,
    path: String,
    query: String,
    host: Option<String>,
    cookie_ok: bool,
    custom: bool,
    body: Vec<u8>,
    token_in_query: bool,
}

fn read_req(s: &mut TcpStream, token: &str) -> Option<Req> {
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut buf = Vec::new();
    let mut tmp = [0u8; 4096];
    let end = loop {
        let n = s.read(&mut tmp).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break p + 4;
        }
        if buf.len() > 16 * 1024 {
            return None;
        }
    };
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let mut lines = head.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let method = first.next()?.to_string();
    let target = first.next()?;
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let (mut host, mut cookie_ok, mut custom, mut len) = (None, false, false, 0usize);
    for l in lines {
        let Some((k, v)) = l.split_once(':') else {
            continue;
        };
        let v = v.trim();
        match k.to_ascii_lowercase().as_str() {
            "host" => host = Some(v.to_string()),
            "cookie" => cookie_ok = v.split(';').any(|c| c.trim() == format!("luno_t={token}")),
            "x-luno" => custom = v == "1",
            "content-length" => len = v.parse().ok()?,
            _ => {}
        }
    }
    if len > MAX_UPLOAD {
        return None;
    }
    let mut body = buf[end..].to_vec();
    while body.len() < len {
        let n = s.read(&mut tmp).ok()?;
        if n == 0 {
            return None;
        }
        body.extend_from_slice(&tmp[..n]);
    }
    body.truncate(len);
    let token_in_query = query.split('&').any(|p| p == format!("t={token}"));
    Some(Req {
        method,
        path: path.to_string(),
        query: query.to_string(),
        host,
        cookie_ok,
        custom,
        body,
        token_in_query,
    })
}

fn respond(s: &mut TcpStream, code: u16, ctype: &str, extra: &str, body: &[u8]) {
    let reason = match code {
        200 => "OK",
        302 => "Found",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n\
         Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; \
         style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; \
         connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com; frame-ancestors 'none'\r\n\
         Connection: close\r\n{extra}\r\n",
        body.len()
    );
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body);
}

/// Returns `(extension, mime)` when `bytes` start with a signature allowed for `kind`.
fn sniff(kind: &str, b: &[u8]) -> Option<(&'static str, &'static str)> {
    if kind == "font" {
        return match b.get(..4)? {
            b"wOF2" => Some(("woff2", "font/woff2")),
            b"wOFF" => Some(("woff", "font/woff")),
            b"OTTO" => Some(("otf", "font/otf")),
            [0, 1, 0, 0] | b"true" => Some(("ttf", "font/ttf")),
            _ => None,
        };
    }
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some(("png", "image/png"))
    } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("jpg", "image/jpeg"))
    } else if b.len() > 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some(("webp", "image/webp"))
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some(("gif", "image/gif"))
    } else {
        None
    }
}

fn mime_for(ext: &str) -> &'static str {
    match ext {
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "application/octet-stream",
    }
}

fn fnv1a64(data: &[u8]) -> u64 {
    data.iter().fold(0xcbf2_9ce4_8422_2325, |h, &b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}

/// Maps `fonts/<16 hex>.<ext>` or `images/...` to a file under `<config>/uploads`.
/// Anything else (traversal, other extensions, odd names) is rejected.
fn upload_path(config: &std::path::Path, rel: &str) -> Option<PathBuf> {
    let (dir, name) = rel.split_once('/')?;
    let (stem, ext) = name.split_once('.')?;
    let ok_ext = match dir {
        "fonts" => matches!(ext, "woff2" | "woff" | "ttf" | "otf"),
        "images" => matches!(ext, "png" | "jpg" | "webp" | "gif"),
        _ => false,
    };
    (ok_ext
        && stem.len() == 16
        && stem
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()))
    .then(|| config.join("uploads").join(dir).join(name))
}

fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                    out.push(v);
                    i += 2;
                } else {
                    out.push(b'%');
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

impl Shell {
    /// Save the workspace (Spaces, tabs, folders, layouts) atomically.
    fn persist(&self) {
        let _ = std::fs::create_dir_all(&self.config);
        let tmp = self.config.join("workspace.json.tmp");
        if std::fs::write(&tmp, self.browser.save_workspace()).is_ok() {
            let _ = std::fs::rename(&tmp, self.config.join("workspace.json"));
        }
    }

    /// Give a file tab its page `<title>` when it has none yet.
    fn fill_title(&mut self, t: TabId) {
        let Ok(tab) = self.browser.tab(t).cloned() else {
            return;
        };
        if !tab.title.is_empty() || tab.kind != TabKind::Web {
            return;
        }
        let v = self.page_view(&tab);
        if v.str_field("kind") == Some("reader")
            && let Some(title) = v.str_field("title").filter(|x| !x.is_empty())
        {
            let _ = self.browser.set_title(t, title);
        }
    }

    fn fill_all_titles(&mut self) {
        let ids: Vec<TabId> = self
            .browser
            .spaces
            .iter()
            .filter(|s| !s.locked)
            .flat_map(|s| s.tabs.iter().map(|t| t.id))
            .collect();
        for id in ids {
            self.fill_title(id);
        }
    }

    fn host_ok(&self, h: &Option<String>) -> bool {
        matches!(h.as_deref(), Some(h) if h == format!("127.0.0.1:{}", self.port) || h == format!("localhost:{}", self.port))
    }

    fn serve(&mut self, mut s: TcpStream) -> Option<()> {
        let r = read_req(&mut s, &self.token)?;
        if !self.host_ok(&r.host) {
            respond(&mut s, 403, "text/plain", "", b"bad host");
            return None;
        }
        let authed = r.cookie_ok;
        if matches!(r.path.as_str(), "/" | "/native") && r.method == "GET" {
            if !(authed || r.token_in_query) {
                respond(
                    &mut s,
                    403,
                    "text/plain",
                    "",
                    b"missing token: open the URL printed by `luno shell`",
                );
                return None;
            }
            let cookie = format!(
                "Set-Cookie: luno_t={}; Path=/; HttpOnly; SameSite=Strict\r\n",
                self.token
            );
            respond(
                &mut s,
                200,
                "text/html; charset=utf-8",
                &cookie,
                if r.path == "/" { INDEX } else { NATIVE_HTML }.as_bytes(),
            );
            return Some(());
        }
        if !authed {
            respond(&mut s, 403, "text/plain", "", b"forbidden");
            return None;
        }
        if r.body.len() > MAX_BODY && r.path != "/api/upload" {
            respond(&mut s, 400, "text/plain", "", b"body too large");
            return None;
        }
        match (r.method.as_str(), r.path.as_str()) {
            ("GET", "/shell.css") => respond(&mut s, 200, "text/css", "", CSS.as_bytes()),
            ("GET", "/shell.js") => respond(&mut s, 200, "text/javascript", "", JS.as_bytes()),
            ("GET", "/galaxy.js") => {
                respond(&mut s, 200, "text/javascript", "", GALAXY_JS.as_bytes())
            }
            ("GET", "/galaxy-ui.js") => {
                respond(&mut s, 200, "text/javascript", "", GALAXY_UI_JS.as_bytes())
            }
            ("GET", "/extras.js") => {
                respond(&mut s, 200, "text/javascript", "", EXTRAS_JS.as_bytes())
            }
            ("GET", "/downloads.js") => {
                respond(&mut s, 200, "text/javascript", "", DOWNLOADS_JS.as_bytes())
            }
            ("GET", "/api/import/chrome") => {
                let j = crate::chrome_import::json().to_string();
                respond(&mut s, 200, "application/json", "", j.as_bytes());
            }
            ("GET", "/api/media") => {
                let t = crate::nowplaying::current();
                let body = Json::obj([
                    (
                        "supported",
                        Json::Str(crate::nowplaying::supported().into()),
                    ),
                    (
                        "track",
                        t.map_or(Json::Null, |t| {
                            Json::obj([
                                ("source", Json::Str(t.source)),
                                ("title", Json::Str(t.title)),
                                ("artist", Json::Str(t.artist)),
                                ("playing", Json::Bool(t.playing)),
                            ])
                        }),
                    ),
                ])
                .to_string();
                respond(&mut s, 200, "application/json", "", body.as_bytes())
            }
            ("GET", "/native.js") => {
                respond(&mut s, 200, "text/javascript", "", NATIVE_JS.as_bytes())
            }
            ("GET", "/orbit.js") => {
                respond(&mut s, 200, "text/javascript", "", ORBIT_JS.as_bytes())
            }
            ("GET", "/orbit-ui.js") => {
                respond(&mut s, 200, "text/javascript", "", ORBIT_UI_JS.as_bytes())
            }
            ("GET", "/island.js") => {
                respond(&mut s, 200, "text/javascript", "", ISLAND_JS.as_bytes())
            }
            ("GET", "/island.css") => respond(&mut s, 200, "text/css", "", ISLAND_CSS.as_bytes()),
            ("GET", "/downloads.css") => {
                respond(&mut s, 200, "text/css", "", DOWNLOADS_CSS.as_bytes())
            }
            ("GET", "/extras.css") => respond(&mut s, 200, "text/css", "", EXTRAS_CSS.as_bytes()),
            ("GET", p) if p.starts_with("/uploads/") => self.serve_upload(&mut s, &p[9..]),
            ("POST", "/api/upload") | ("POST", "/api/upload/delete") if !r.custom => {
                respond(&mut s, 403, "text/plain", "", b"missing X-Luno header");
                return None;
            }
            ("POST", "/api/upload") => {
                let kind = r
                    .query
                    .split('&')
                    .find_map(|p| p.strip_prefix("kind="))
                    .unwrap_or("");
                let (code, j) = match self.save_upload(kind, &r.body) {
                    Ok(f) => (200, Json::obj([("file", Json::Str(f))])),
                    Err(e) => (400, Json::obj([("error", Json::Str(e))])),
                };
                respond(
                    &mut s,
                    code,
                    "application/json",
                    "",
                    j.to_string().as_bytes(),
                );
            }
            ("POST", "/api/upload/delete") => {
                let (code, j) = match self.delete_upload(&r.body) {
                    Ok(()) => (200, Json::obj([("ok", true.into())])),
                    Err(e) => (400, Json::obj([("error", Json::Str(e))])),
                };
                respond(
                    &mut s,
                    code,
                    "application/json",
                    "",
                    j.to_string().as_bytes(),
                );
            }
            ("GET", "/galaxy.css") => respond(&mut s, 200, "text/css", "", GALAXY_CSS.as_bytes()),
            ("GET", "/icons.js") => {
                respond(&mut s, 200, "text/javascript", "", ICONS_JS.as_bytes())
            }
            ("GET", "/appearance.js") => {
                respond(&mut s, 200, "text/javascript", "", APPEARANCE_JS.as_bytes())
            }
            ("GET", "/appearance.css") => {
                respond(&mut s, 200, "text/css", "", APPEARANCE_CSS.as_bytes())
            }
            ("GET", "/brand/mark-dark.svg") => {
                respond(&mut s, 200, "image/svg+xml", "", MARK_DARK.as_bytes())
            }
            ("GET", "/brand/mark-light.svg") => {
                respond(&mut s, 200, "image/svg+xml", "", MARK_LIGHT.as_bytes())
            }
            ("GET", "/brand/app-icon.svg") => {
                respond(&mut s, 200, "image/svg+xml", "", APP_ICON.as_bytes())
            }
            ("GET", "/api/appearance") => {
                let j = std::fs::read_to_string(self.config.join("appearance.json"))
                    .ok()
                    .filter(|t| Json::parse(t).is_ok())
                    .unwrap_or_else(|| "{}".into());
                respond(&mut s, 200, "application/json", "", j.as_bytes());
            }
            ("POST", "/api/appearance") => {
                if !r.custom {
                    respond(&mut s, 403, "text/plain", "", b"missing X-Luno header");
                    return None;
                }
                match self.save_appearance(&r.body) {
                    Ok(()) => respond(&mut s, 200, "application/json", "", b"{\"ok\":true}"),
                    Err(e) => {
                        let j = Json::obj([("error", Json::Str(e))]).to_string();
                        respond(&mut s, 400, "application/json", "", j.as_bytes());
                    }
                }
            }
            ("GET", "/api/state") => {
                let j = self.state().to_string();
                respond(&mut s, 200, "application/json", "", j.as_bytes());
            }
            ("GET", "/api/search") => {
                let q = r
                    .query
                    .split('&')
                    .find_map(|p| p.strip_prefix("q="))
                    .map(url_decode)
                    .unwrap_or_default();
                let j = self.search(&q).to_string();
                respond(&mut s, 200, "application/json", "", j.as_bytes());
            }
            ("POST", "/api/do") => {
                if !r.custom {
                    respond(&mut s, 403, "text/plain", "", b"missing X-Luno header");
                    return None;
                }
                let out = match std::str::from_utf8(&r.body)
                    .ok()
                    .and_then(|b| Json::parse(b).ok())
                {
                    Some(req) => match self.apply(&req) {
                        Ok(()) => {
                            self.persist();
                            self.state()
                        }
                        Err(e) => Json::obj([("error", Json::Str(e))]),
                    },
                    None => Json::obj([("error", Json::Str("bad request".into()))]),
                };
                respond(
                    &mut s,
                    200,
                    "application/json",
                    "",
                    out.to_string().as_bytes(),
                );
            }
            ("GET", p) if p.starts_with("/assets/") => self.serve_asset(&mut s, &p[8..]),
            _ => respond(&mut s, 404, "text/plain", "", b"not found"),
        }
        Some(())
    }

    /// Persist appearance settings atomically. Only structurally valid JSON
    /// objects with a numeric `version` are accepted; the client sanitizes
    /// colors and SVG before rendering anything from it.
    fn save_appearance(&self, body: &[u8]) -> Result<(), String> {
        if body.len() > MAX_APPEARANCE {
            return Err("appearance data too large".into());
        }
        let text = std::str::from_utf8(body).map_err(|_| "not UTF-8".to_string())?;
        let j = Json::parse(text).map_err(|e| e.to_string())?;
        if !matches!(j, Json::Obj(_)) || j.get("version").and_then(Json::as_u64).is_none() {
            return Err("expected an object with a numeric version".into());
        }
        std::fs::create_dir_all(&self.config).map_err(|e| e.to_string())?;
        let tmp = self.config.join("appearance.json.tmp");
        std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, self.config.join("appearance.json")).map_err(|e| e.to_string())
    }

    /// Stores an uploaded font or image under `<config>/uploads/<fonts|images>/`.
    /// The type comes from the file's magic bytes, never from its name, and the
    /// stored name is a content hash, so the client chooses no path.
    fn save_upload(&self, kind: &str, body: &[u8]) -> Result<String, String> {
        let (dir, limit) = match kind {
            "font" => ("fonts", MAX_FONT),
            "image" => ("images", MAX_UPLOAD),
            _ => return Err("kind must be font or image".into()),
        };
        if body.is_empty() || body.len() > limit {
            return Err(format!(
                "file must be between 1 byte and {} MB",
                limit >> 20
            ));
        }
        let (ext, _) = sniff(kind, body).ok_or_else(|| {
            if kind == "font" {
                "not a font file (expected WOFF2, WOFF, TTF or OTF)".to_string()
            } else {
                "not an image file (expected PNG, JPEG, WebP or GIF)".to_string()
            }
        })?;
        let folder = self.config.join("uploads").join(dir);
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let name = format!("{:016x}.{ext}", fnv1a64(body));
        let path = folder.join(&name);
        if !path.exists() {
            let count = std::fs::read_dir(&folder).map_or(0, |d| d.count());
            if count >= MAX_UPLOAD_FILES {
                return Err("too many uploaded files; remove some first".into());
            }
            let tmp = folder.join(format!("{name}.tmp"));
            std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
            std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
        }
        Ok(format!("{dir}/{name}"))
    }

    fn delete_upload(&self, body: &[u8]) -> Result<(), String> {
        let text = std::str::from_utf8(body).map_err(|_| "not UTF-8".to_string())?;
        let j = Json::parse(text).map_err(|e| e.to_string())?;
        let rel = j.str_field("file").ok_or("missing file")?;
        let path = upload_path(&self.config, rel).ok_or("bad file name")?;
        match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }

    fn serve_upload(&self, s: &mut TcpStream, rel: &str) {
        let Some(path) = upload_path(&self.config, rel) else {
            return respond(s, 404, "text/plain", "", b"not found");
        };
        let ext = rel.rsplit('.').next().unwrap_or("");
        let mime = mime_for(ext);
        match std::fs::read(path) {
            Ok(b) => respond(s, 200, mime, "", &b),
            Err(_) => respond(s, 404, "text/plain", "", b"not found"),
        }
    }

    fn serve_asset(&self, s: &mut TcpStream, rel: &str) {
        let ok_dir = matches!(rel.split('/').next(), Some("newtab" | "backgrounds"));
        let clean = rel.split('/').all(|c| {
            !c.is_empty()
                && c != ".."
                && c != "."
                && c.chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || "-_.".contains(ch))
        });
        if !ok_dir || !clean || !rel.ends_with(".jpg") {
            return respond(s, 404, "text/plain", "", b"not found");
        }
        match std::fs::read(self.assets.join(rel)) {
            Ok(b) => respond(s, 200, "image/jpeg", "", &b),
            Err(_) => respond(s, 404, "text/plain", "", b"not found"),
        }
    }

    // ---------- state ----------
    /// Remote pages are fetched on a background thread so a slow server can
    /// never freeze the shell; the UI polls while a page reports "loading".
    fn space_info(&self, id: SpaceId) -> (u64, String) {
        let name = self
            .browser
            .spaces
            .iter()
            .find(|s| s.id == id)
            .map_or("Space".to_string(), |s| s.name.clone());
        (id, name)
    }

    fn space_of_tab(&self, t: TabId) -> (u64, String) {
        let id = self
            .browser
            .spaces
            .iter()
            .find(|s| s.tabs.iter().any(|x| x.id == t))
            .map_or(self.browser.active_space, |s| s.id);
        self.space_info(id)
    }

    fn remote_view(&self, url: &str, space: (u64, String)) -> Json {
        const MAX_LOADING: usize = 8;
        let kind = |k: &str| ("kind", Json::Str(k.into()));
        let mut net = self.net.lock().unwrap();
        // A cached result stays until the user navigates or reloads, so a page
        // being read never flips back to "loading" on its own.
        if let Some((_, state)) = net.get(url) {
            return match state {
                Some(v) => v.clone(),
                None => Json::obj([kind("loading")]),
            };
        }
        if net.values().filter(|(_, s)| s.is_none()).count() >= MAX_LOADING {
            return Json::obj([
                kind("error"),
                (
                    "message",
                    Json::Str("Too many pages are loading at once.".into()),
                ),
            ]);
        }
        if net.len() > 64 {
            net.retain(|_, (at, s)| s.is_none() || at.elapsed() < Duration::from_secs(300));
        }
        net.insert(url.to_string(), (Instant::now(), None));
        drop(net);
        let (shared, url) = (Arc::clone(&self.net), url.to_string());
        let (client, config) = (Arc::clone(&self.client), self.config.clone());
        let downloads = self.downloads.clone();
        std::thread::spawn(move || {
            // The user's own browsing may reach private/LAN addresses.
            let opts = luno_networking::Options {
                allow_private: true,
                max_body: MAX_PAGE_BYTES as usize,
                total_timeout: Duration::from_secs(20),
                // Opt-in DNS over HTTPS (no settings UI yet).
                doh: std::env::var("LUNO_DOH").ok().filter(|v| !v.is_empty()),
                ..Default::default()
            };
            let result = client.get(&url, &opts);
            save_private(
                &config.join("cookies.txt"),
                client.export_cookies().as_bytes(),
            );
            save_private(&config.join("hsts.txt"), client.export_hsts().as_bytes());
            save_private(&config.join("http-cache.bin"), &client.export_cache());
            let to_download = |why: &str| {
                let dir = crate::downloads::download_dir(&config);
                downloads.start(Arc::clone(&client), dir, space.clone(), url.clone());
                Json::obj([
                    ("kind", Json::Str("download".into())),
                    ("message", Json::Str(why.into())),
                ])
            };
            let view = match result {
                Ok(r) if is_attachment(&r) => {
                    to_download("This address is a file, not a web page.")
                }
                Err(luno_networking::NetError::TooLarge(_)) => {
                    to_download("This is larger than luno shows as a page.")
                }
                Ok(r) => {
                    let doc = luno_html::parse(&r.text());
                    let tree = luno_a11y::build(&doc);
                    Json::obj([
                        ("kind", Json::Str("reader".into())),
                        ("title", Json::Str(doc.title())),
                        ("text", Json::Str(doc.visible_text(doc.root()))),
                        ("outline", Json::Str(tree.outline())),
                        ("status", Json::Num(r.status as f64)),
                        ("secure", Json::Bool(url.starts_with("https://"))),
                    ])
                }
                Err(e) => Json::obj([
                    ("kind", Json::Str("error".into())),
                    ("message", Json::Str(format!("Can't load {url}: {e}"))),
                ]),
            };
            shared
                .lock()
                .unwrap()
                .insert(url, (Instant::now(), Some(view)));
        });
        Json::obj([kind("loading")])
    }

    fn page_view(&self, t: &luno_browser::Tab) -> Json {
        let kind = |k: &str| ("kind", Json::Str(k.into()));
        if t.kind == TabKind::Terminal {
            return Json::obj([kind("terminal")]);
        }
        let err = |m: String| Json::obj([kind("error"), ("message", Json::Str(m))]);
        if t.url == "about:newtab" {
            return Json::obj([kind("newtab")]);
        }
        if t.url == "about:blank" {
            return Json::obj([kind("blank")]);
        }
        let Some(path) = t.url.strip_prefix("file://") else {
            if t.url.starts_with("http://") || t.url.starts_with("https://") {
                return self.remote_view(&t.url, self.space_of_tab(t.id));
            }
            return err(format!("Can't load {}: unsupported address.", t.url));
        };
        let path = url_decode(path);
        match std::fs::metadata(&path) {
            Ok(m) if m.is_file() && m.len() <= MAX_PAGE_BYTES => {}
            Ok(_) => return err(format!("{path}: not a regular file or larger than 5 MB")),
            Err(e) => return err(format!("{path}: {e}")),
        }
        let Ok(src) = std::fs::read_to_string(&path) else {
            return err(format!("{path}: not readable as UTF-8 text"));
        };
        let doc = luno_html::parse(&src);
        let tree = luno_a11y::build(&doc);
        Json::obj([
            kind("reader"),
            ("title", Json::Str(doc.title())),
            ("text", Json::Str(doc.visible_text(doc.root()))),
            ("outline", Json::Str(tree.outline())),
        ])
    }

    /// The stored title, or the fetched page's <title> once a remote load finished.
    fn display_title(&self, t: &luno_browser::Tab) -> String {
        if t.url.starts_with("http")
            && let Some((_, Some(v))) = self.net.lock().unwrap().get(&t.url)
            && let Some(title) = v.str_field("title")
            && !title.trim().is_empty()
        {
            return title.to_string();
        }
        t.title.clone()
    }

    fn tab_json(&self, t: &luno_browser::Tab) -> Json {
        let state = match t.state {
            TabState::Active => "active",
            TabState::Idle => "idle",
            TabState::Sleeping => "sleeping",
            TabState::Archived => "archived",
        };
        Json::obj([
            ("id", Json::Num(t.id as f64)),
            ("url", Json::Str(t.url.clone())),
            ("title", Json::Str(self.display_title(t))),
            ("pinned", Json::Bool(t.pinned)),
            (
                "folder",
                t.folder.map_or(Json::Null, |f| Json::Num(f as f64)),
            ),
            ("state", Json::Str(state.into())),
            ("terminal", Json::Bool(t.kind == TabKind::Terminal)),
            ("canBack", Json::Bool(t.history_index > 0)),
            (
                "canForward",
                Json::Bool(t.history_index + 1 < t.history.len()),
            ),
        ])
    }

    fn state(&self) -> Json {
        let b = &self.browser;
        self.downloads
            .set_locked(b.spaces.iter().filter(|s| s.locked).map(|s| s.id).collect());
        let spaces = b.spaces.iter().filter(|s| !s.archived).map(|s| {
            let tabs: Vec<Json> = if s.locked {
                vec![]
            } else {
                s.tabs.iter().map(|t| self.tab_json(t)).collect()
            };
            Json::obj([
                ("id", Json::Num(s.id as f64)),
                ("name", Json::Str(s.name.clone())),
                ("color", Json::Str(s.color.clone())),
                ("icon", Json::Str(s.icon.clone())),
                ("locked", Json::Bool(s.locked)),
                (
                    "active",
                    s.active_tab.map_or(Json::Null, |t| Json::Num(t as f64)),
                ),
                (
                    "folders",
                    Json::arr(s.folders.iter().map(|f| {
                        Json::obj([
                            ("id", Json::Num(f.id as f64)),
                            ("name", Json::Str(f.name.clone())),
                        ])
                    })),
                ),
                ("tabs", Json::Arr(tabs)),
                (
                    "split",
                    match (&s.layout, s.locked) {
                        (Some(l), false) => Json::obj([
                            (
                                "orientation",
                                Json::Str(
                                    match l.orientation {
                                        Orientation::Horizontal => "horizontal",
                                        Orientation::Vertical => "vertical",
                                        Orientation::Grid => "grid",
                                    }
                                    .into(),
                                ),
                            ),
                            (
                                "panes",
                                Json::arr(l.panes.iter().map(|p| Json::Num(*p as f64))),
                            ),
                        ]),
                        _ => Json::Null,
                    },
                ),
            ])
        });
        // Page views for the active space's visible tabs only.
        let mut views = Vec::new();
        if let Ok(sp) = b.space(b.active_space)
            && !sp.locked
        {
            let mut want: Vec<TabId> = sp.active_tab.into_iter().collect();
            if let Some(l) = &sp.layout {
                want.extend(l.panes.iter().copied());
            }
            want.sort_unstable();
            want.dedup();
            for id in want {
                if let Some(t) = sp.tabs.iter().find(|t| t.id == id) {
                    views.push((id.to_string(), self.page_view(t)));
                }
            }
        }
        let archived = b.spaces.iter().filter(|s| s.archived).map(|s| {
            Json::obj([
                ("id", Json::Num(s.id as f64)),
                ("name", Json::Str(s.name.clone())),
                ("icon", Json::Str(s.icon.clone())),
                ("color", Json::Str(s.color.clone())),
            ])
        });
        Json::obj([
            ("archived", Json::arr(archived)),
            ("space", Json::Num(b.active_space as f64)),
            ("spaces", Json::arr(spaces)),
            ("views", Json::Obj(views)),
            ("downloads", self.downloads.json()),
            (
                "clipboard",
                Json::parse(&self.clipboard.json()).unwrap_or(Json::Null),
            ),
            ("blocker", Json::Bool(b.blocker_enabled)),
            ("version", Json::Str(env!("CARGO_PKG_VERSION").into())),
            (
                "photos",
                Json::arr(self.photo_names().into_iter().map(Json::Str)),
            ),
            (
                "wallpapers",
                Json::arr(
                    [
                        "baikal",
                        "misty-lake-eagle",
                        "frozen-waterfall",
                        "lofoten",
                        "moraine-lake",
                    ]
                    .map(|n| Json::Str(n.into())),
                ),
            ),
        ])
    }

    fn photo_names(&self) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(self.assets.join("backgrounds"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter_map(|n| n.strip_suffix(".jpg").map(str::to_string))
            .collect();
        v.sort();
        v
    }

    fn search(&self, q: &str) -> Json {
        let hits = command_bar::search(&self.browser, q, 12);
        Json::arr(hits.into_iter().map(|h| {
            let (kind, id) = match &h.target {
                Target::Command(c) => ("command", format!("{c:?}")),
                Target::Tab(_, t) => ("tab", t.to_string()),
                Target::Space(s) => ("space", s.to_string()),
                Target::Bookmark(u) | Target::History(u) => ("url", u.clone()),
                Target::Setting(s) => ("setting", (*s).to_string()),
            };
            Json::obj([
                ("kind", Json::Str(kind.into())),
                ("id", Json::Str(id)),
                ("title", Json::Str(h.title)),
                ("subtitle", Json::Str(h.subtitle)),
            ])
        }))
    }

    // ---------- operations ----------
    fn apply(&mut self, req: &Json) -> Result<(), String> {
        let op = req.str_field("op").ok_or("missing op")?;
        let num = |k: &str| {
            req.get(k)
                .and_then(Json::as_u64)
                .ok_or(format!("missing {k}"))
        };
        let text = |k: &str| {
            req.str_field(k)
                .map(str::to_string)
                .ok_or(format!("missing {k}"))
        };
        let flag = |k: &str| req.get(k).and_then(Json::as_bool).unwrap_or(false);
        let e = |r: luno_browser::Result<()>| r.map_err(|e| e.to_string());
        let sp = self.browser.active_space;
        match op {
            "new_tab" => self
                .browser
                .open_tab(sp, "about:newtab")
                .map(|_| ())
                .map_err(|e| e.to_string()),
            "new_terminal" => self
                .browser
                .open_terminal_tab(sp)
                .map(|_| ())
                .map_err(|e| e.to_string()),
            "focus" => {
                let t = num("tab")?;
                e(self.browser.focus_tab(t))?;
                self.fill_title(t);
                Ok(())
            }
            "close" => e(self.browser.close_tab(num("tab")?)),
            "reopen" => self
                .browser
                .reopen_closed_tab(sp)
                .map(|_| ())
                .map_err(|e| e.to_string()),
            "download" => {
                let url = normalize_input(&text("url")?);
                if !(url.starts_with("http://") || url.starts_with("https://")) {
                    return Err("Only http and https addresses can be downloaded.".into());
                }
                let dir = crate::downloads::download_dir(&self.config);
                let space = self.space_info(sp);
                self.downloads
                    .start(Arc::clone(&self.client), dir, space, url);
                Ok(())
            }
            "pause_download" => {
                self.downloads.pause(num("id")?);
                Ok(())
            }
            "resume_download" => {
                let dir = crate::downloads::download_dir(&self.config);
                self.downloads
                    .resume(Arc::clone(&self.client), dir, num("id")?);
                Ok(())
            }
            "keep_download" => {
                let dir = crate::downloads::download_dir(&self.config);
                Ok(self.downloads.keep(num("id")?, &dir)?)
            }
            "discard_download" => Ok(self.downloads.discard(num("id")?)?),
            "move_download" => {
                let dir = crate::downloads::download_dir(&self.config);
                let target = num("space")?;
                if !self
                    .browser
                    .spaces
                    .iter()
                    .any(|s| s.id == target && !s.locked)
                {
                    return Err("No such Space, or it is locked.".into());
                }
                Ok(self
                    .downloads
                    .move_to_space(num("id")?, &dir, self.space_info(target))?)
            }
            "cancel_download" => {
                self.downloads.cancel(num("id")?);
                Ok(())
            }
            "verify_download" => {
                self.downloads.verify(num("id")?, &text("hash")?)?;
                Ok(())
            }
            "media_cmd" => crate::nowplaying::control(&text("cmd")?),
            "clip_enable" => {
                self.clipboard.set_enabled(flag("on"));
                Ok(())
            }
            "clip_copy" => Ok(self.clipboard.copy(num("id")?)?),
            "clip_pin" => {
                self.clipboard.pin(num("id")?);
                Ok(())
            }
            "clip_delete" => {
                self.clipboard.delete(num("id")?);
                Ok(())
            }
            "clip_clear" => {
                self.clipboard.clear(flag("all"));
                Ok(())
            }
            "clear_downloads" => {
                self.downloads.clear_finished();
                Ok(())
            }
            "reload" => {
                let t = num("tab")?;
                if let Ok(tab) = self.browser.tab(t) {
                    self.net.lock().unwrap().remove(&tab.url);
                    self.client.forget(&tab.url);
                }
                Ok(())
            }
            "navigate" => {
                let t = num("tab")?;
                let input = text("url")?;
                let url = normalize_input(&input);
                self.net.lock().unwrap().remove(&url); // navigating always refetches
                self.client.forget(&url);
                e(self.browser.navigate(t, &url))?;
                if let Some(tab) = self.browser.tab(t).ok().cloned() {
                    let title = match self.page_view(&tab).str_field("kind") {
                        Some("reader") => self
                            .page_view(&tab)
                            .str_field("title")
                            .unwrap_or("")
                            .to_string(),
                        _ => String::new(),
                    };
                    if !title.is_empty() {
                        let _ = self.browser.set_title(t, &title);
                    }
                }
                Ok(())
            }
            "back" => self
                .browser
                .go_back(num("tab")?)
                .map(|_| ())
                .map_err(|e| e.to_string()),
            "forward" => self
                .browser
                .go_forward(num("tab")?)
                .map(|_| ())
                .map_err(|e| e.to_string()),
            "pin" => e(self.browser.set_pinned(
                num("tab")?,
                req.get("pinned").and_then(Json::as_bool).unwrap_or(true),
            )),
            "sleep" => e(self.browser.sleep_tab(num("tab")?)),
            "duplicate" => self
                .browser
                .duplicate_tab(num("tab")?)
                .map(|_| ())
                .map_err(|e| e.to_string()),
            "new_folder" => self
                .browser
                .create_folder(sp, &text("name")?)
                .map(|_| ())
                .map_err(|e| e.to_string()),
            "to_folder" => {
                let f = req.get("folder").and_then(Json::as_u64);
                e(self.browser.move_to_folder(num("tab")?, f))
            }
            "new_space" => {
                let name = text("name")?;
                let colors = [
                    "#4da593", "#d9774e", "#7c8ce0", "#c9a24a", "#b66fa8", "#5a9fd0", "#d0626f",
                    "#8c9a5b",
                ];
                let c = colors[self.browser.spaces.len() % colors.len()];
                let id = self.browser.create_space(name.trim(), "circle", c);
                if let Err(err) = self.style_space(id, req) {
                    // never leave a half-created Space behind
                    self.browser.spaces.retain(|s| s.id != id);
                    return Err(err);
                }
                let _ = self.browser.open_tab(id, "about:newtab");
                e(self.browser.switch_space(id))
            }
            "switch_space" => e(self.browser.switch_space(num("space")? as SpaceId)),
            "lock_space" => e(self.browser.lock_space(num("space")?)),
            "unlock_space" => e(self.browser.unlock_space(num("space")?)),
            "split" => {
                let tabs: Vec<TabId> = req
                    .get("tabs")
                    .and_then(Json::as_array)
                    .ok_or("missing tabs")?
                    .iter()
                    .filter_map(Json::as_u64)
                    .collect();
                let o = match req.str_field("orientation") {
                    Some("vertical") => Orientation::Vertical,
                    Some("grid") => Orientation::Grid,
                    _ => Orientation::Horizontal,
                };
                e(self.browser.set_split(sp, &tabs, o))
            }
            "clear_split" => e(self.browser.clear_split(sp)),
            "toggle_blocker" => {
                self.browser.blocker_enabled = !self.browser.blocker_enabled;
                Ok(())
            }
            "command" => {
                let name = text("name")?;
                self.run_command(&name)
            }
            "rename_space" => {
                let n = text("name")?;
                if n.trim().is_empty() || n.chars().count() > 40 {
                    return Err("Space names must be 1-40 characters".into());
                }
                e(self.browser.rename_space(num("space")?, n.trim()))
            }
            "space_style" => {
                let id = num("space")?;
                e(self.browser.space(id).map(|_| ()))?;
                self.style_space(id, req)
            }
            "move_space" => {
                let id = num("space")?;
                let to = num("index")? as usize;
                let from = self
                    .browser
                    .spaces
                    .iter()
                    .position(|s| s.id == id)
                    .ok_or("no such space")?;
                let sp = self.browser.spaces.remove(from);
                self.browser
                    .spaces
                    .insert(to.min(self.browser.spaces.len()), sp);
                Ok(())
            }
            "duplicate_space" => {
                let n = self
                    .browser
                    .duplicate_space(num("space")?)
                    .map_err(|e| e.to_string())?;
                e(self.browser.switch_space(n))
            }
            "archive_space" => e(self.browser.archive_space(num("space")?)),
            "restore_space" => {
                let id = num("space")?;
                e(self.browser.restore_space(id))?;
                e(self.browser.switch_space(id))
            }
            "sleep_others" => {
                let keep = self
                    .browser
                    .space(sp)
                    .map_err(|e| e.to_string())?
                    .active_tab;
                let ids: Vec<TabId> = self
                    .browser
                    .space_tabs(sp)
                    .map_err(|e| e.to_string())?
                    .iter()
                    .map(|t| t.id)
                    .filter(|t| Some(*t) != keep)
                    .collect();
                for t in ids {
                    let _ = self.browser.sleep_tab(t);
                }
                Ok(())
            }
            "move" => e(self
                .browser
                .move_tab_to_index(num("tab")?, num("index")? as usize)),
            "tick" => {
                let n = self.browser.now() + num("secs")?;
                self.browser.tick(n);
                Ok(())
            }
            _ => Err(format!("unknown op {op:?}")),
        }
    }

    /// Validate and apply optional `color` / `icon` fields from a request.
    fn style_space(&mut self, id: u64, req: &Json) -> Result<(), String> {
        let i = self
            .browser
            .spaces
            .iter()
            .position(|s| s.id == id)
            .ok_or("no such space")?;
        let color = req.str_field("color");
        let icon = req.str_field("icon");
        if let Some(c) = color {
            let ok =
                c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|h| h.is_ascii_hexdigit());
            if !ok {
                return Err("color must be #rrggbb".into());
            }
        }
        if let Some(ic) = icon {
            let ok = !ic.is_empty()
                && ic.len() <= 64
                && ic
                    .chars()
                    .all(|h| h.is_ascii_alphanumeric() || "-_:".contains(h));
            if !ok {
                return Err("invalid icon id".into());
            }
        }
        if let Some(c) = color {
            self.browser.spaces[i].color = c.to_ascii_lowercase();
        }
        if let Some(ic) = icon {
            self.browser.spaces[i].icon = ic.to_string();
        }
        Ok(())
    }

    fn run_command(&mut self, name: &str) -> Result<(), String> {
        let sp = self.browser.active_space;
        let active = self
            .browser
            .space(sp)
            .map_err(|e| e.to_string())?
            .active_tab;
        let cmd = command_bar::COMMANDS
            .iter()
            .find(|(c, _)| format!("{c:?}") == name)
            .map(|(c, _)| *c)
            .ok_or("unknown command")?;
        let need = |a: Option<TabId>| a.ok_or_else(|| "no active tab".to_string());
        let m = |r: luno_browser::Result<()>| r.map_err(|e| e.to_string());
        match cmd {
            Command::NewTab => m(self.browser.open_tab(sp, "about:newtab").map(|_| ())),
            Command::NewTerminal => m(self.browser.open_terminal_tab(sp).map(|_| ())),
            Command::PinTab => {
                let t = need(active)?;
                let p = self.browser.tab(t).map_err(|e| e.to_string())?.pinned;
                m(self.browser.set_pinned(t, !p))
            }
            Command::SleepTab => m(self.browser.sleep_tab(need(active)?)),
            Command::ArchiveTab => m(self.browser.archive_tab(need(active)?)),
            Command::RestoreTab => m(self.browser.restore_tab(need(active)?)),
            Command::ToggleBlocker => {
                self.browser.blocker_enabled = !self.browser.blocker_enabled;
                Ok(())
            }
            Command::SplitView => {
                // Active tab plus the next non-terminal-capable tab in the Space.
                let tabs: Vec<TabId> = self
                    .browser
                    .space_tabs(sp)
                    .map_err(|e| e.to_string())?
                    .iter()
                    .map(|t| t.id)
                    .collect();
                let a = need(active)?;
                let other = tabs
                    .iter()
                    .copied()
                    .find(|t| *t != a)
                    .ok_or("split view needs a second tab")?;
                m(self
                    .browser
                    .set_split(sp, &[a, other], Orientation::Horizontal))
            }
            other => Err(format!("{other:?} is not implemented in the shell yet")),
        }
    }
}

/// Omnibox text → URL. Paths become `file://`; bare words are not searched
/// (no search backend exists) and become an explicit http URL attempt.
fn normalize_input(input: &str) -> String {
    let t = input.trim();
    if t.contains("://") || t.starts_with("about:") {
        t.to_string()
    } else if t.starts_with('/') {
        format!("file://{t}")
    } else {
        format!("https://{t}")
    }
}

pub fn default_config() -> PathBuf {
    if let Some(d) = std::env::var_os("LUNO_CONFIG_DIR") {
        return d.into();
    }
    if let Some(d) = std::env::var_os("XDG_CONFIG_HOME") {
        return Path::new(&d).join("luno");
    }
    match std::env::var_os("HOME") {
        Some(h) => Path::new(&h).join(".config/luno"),
        None => PathBuf::from(".luno-config"),
    }
}

pub fn default_assets() -> PathBuf {
    let cwd = Path::new("ui/assets");
    if cwd.is_dir() {
        return cwd.to_path_buf();
    }
    if let Ok(exe) = std::env::current_exe() {
        for a in exe.ancestors().skip(1) {
            let p = a.join("ui/assets");
            if p.is_dir() {
                return p;
            }
        }
    }
    cwd.to_path_buf()
}

/// Responses that are files rather than pages: an explicit attachment, or a
/// content type that is neither text, HTML/XML nor JSON.
fn is_attachment(r: &luno_networking::Response) -> bool {
    if r.header("content-disposition").is_some_and(|d| {
        d.trim_start()
            .to_ascii_lowercase()
            .starts_with("attachment")
    }) {
        return true;
    }
    match r.header("content-type") {
        None => false,
        Some(ct) => {
            let ct = ct.to_ascii_lowercase();
            !(ct.starts_with("text/")
                || ct.contains("html")
                || ct.contains("xml")
                || ct.contains("json"))
        }
    }
}

/// Writes a file readable only by the owner (cookies are credentials; the
/// HTTP cache holds page contents).
pub(crate) fn save_private(path: &Path, data: &[u8]) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
        {
            let _ = f.write_all(data);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = std::fs::write(path, data);
    }
}

#[cfg(test)]
mod upload_tests {
    use super::*;

    #[test]
    fn fonts_are_recognised_by_signature_not_name() {
        assert_eq!(
            sniff("font", b"wOF2\0\0\0\0"),
            Some(("woff2", "font/woff2"))
        );
        assert_eq!(sniff("font", b"wOFF\0\0\0\0"), Some(("woff", "font/woff")));
        assert_eq!(sniff("font", &[0, 1, 0, 0, 0]), Some(("ttf", "font/ttf")));
        assert_eq!(sniff("font", b"OTTO\0"), Some(("otf", "font/otf")));
        assert_eq!(sniff("font", b"<svg xmlns"), None);
        assert_eq!(
            sniff("font", b"\x89PNG\r\n\x1a\n"),
            None,
            "an image is not a font"
        );
        assert_eq!(sniff("font", b"ab"), None);
    }

    #[test]
    fn images_exclude_svg_and_html() {
        assert!(sniff("image", b"\x89PNG\r\n\x1a\nrest").is_some());
        assert!(sniff("image", &[0xFF, 0xD8, 0xFF, 0xE0]).is_some());
        assert!(sniff("image", b"RIFF\0\0\0\0WEBPVP8 ").is_some());
        assert!(sniff("image", b"GIF89a....").is_some());
        assert_eq!(sniff("image", b"<svg onload=alert(1)>"), None);
        assert_eq!(sniff("image", b"<!doctype html>"), None);
        assert_eq!(sniff("image", b"wOF2...."), None, "a font is not an image");
    }

    #[test]
    fn upload_paths_cannot_escape() {
        let c = Path::new("/cfg");
        assert_eq!(
            upload_path(c, "fonts/0123456789abcdef.woff2"),
            Some(PathBuf::from("/cfg/uploads/fonts/0123456789abcdef.woff2"))
        );
        for bad in [
            "fonts/../appearance.json",
            "fonts/0123456789abcdef.html",
            "fonts/0123456789ABCDEF.woff2",
            "fonts/short.woff2",
            "images/0123456789abcdef.woff2",
            "other/0123456789abcdef.png",
            "fonts/0123456789abcdef.woff2/../x",
            "/etc/passwd",
            "fonts/",
            "",
        ] {
            assert_eq!(upload_path(c, bad), None, "{bad}");
        }
    }

    #[test]
    fn content_hash_is_stable() {
        assert_eq!(fnv1a64(b""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(fnv1a64(b"a"), 0xaf63_dc4c_8601_ec8c);
    }
}
