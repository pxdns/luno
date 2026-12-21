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
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

const INDEX: &str = include_str!("../../ui/shell/index.html");
const CSS: &str = include_str!("../../ui/shell/shell.css");
const JS: &str = include_str!("../../ui/shell/shell.js");
const MAX_BODY: usize = 300 * 1024;
const MAX_APPEARANCE: usize = 256 * 1024;
const GALAXY_JS: &str = include_str!("../../site/assets/galaxy.js");
const GALAXY_UI_JS: &str = include_str!("../../ui/shell/galaxy-ui.js");
const GALAXY_CSS: &str = include_str!("../../ui/shell/galaxy.css");
const ICONS_JS: &str = include_str!("../../ui/shell/icons.js");
const APPEARANCE_JS: &str = include_str!("../../ui/shell/appearance.js");
const APPEARANCE_CSS: &str = include_str!("../../ui/shell/appearance.css");
const MARK_DARK: &str = include_str!("../../docs/assets/brand/luno-mark-dark.svg");
const MARK_LIGHT: &str = include_str!("../../docs/assets/brand/luno-mark-light.svg");
const APP_ICON: &str = include_str!("../../docs/assets/brand/luno-app-icon.svg");
const MAX_PAGE_BYTES: u64 = 5 * 1024 * 1024;

pub struct Shell {
    pub browser: Browser,
    token: String,
    port: u16,
    assets: PathBuf,
    config: PathBuf,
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
    let mut sh = Shell {
        browser,
        token: token(),
        port,
        assets,
        config,
    };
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
    if len > MAX_BODY {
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
         Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'\r\n\
         Connection: close\r\n{extra}\r\n",
        body.len()
    );
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body);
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
        if r.path == "/" && r.method == "GET" {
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
                INDEX.as_bytes(),
            );
            return Some(());
        }
        if !authed {
            respond(&mut s, 403, "text/plain", "", b"forbidden");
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
            return err(format!(
                "Can't load {}: luno's networking stack is not implemented yet. Only local file:// pages open today.",
                t.url
            ));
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
            ("title", Json::Str(t.title.clone())),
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
            "navigate" => {
                let t = num("tab")?;
                let input = text("url")?;
                let url = normalize_input(&input);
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
