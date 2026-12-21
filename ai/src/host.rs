//! The Browser Automation API. `Host` owns the browser model, loaded pages and
//! the AI control plane; every public method is capability-gated, scope-checked
//! and audit-logged. Elements are addressed by stable semantic handles (`n<id>`).

use crate::permissions::Capability as C;
use crate::sessions::{AiControl, Denied, Outcome};
use luno_a11y as ax;
use luno_browser::{Browser, Error as BErr, SpaceId, TabId, TabKind};
use luno_css::Stylesheet;
use luno_dom::{Document, NodeId};
use luno_json::Json;
use luno_security::Url;
use std::collections::HashMap;
use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub enum ApiError {
    Denied(Denied),
    Browser(BErr),
    NotFound(String),
    Invalid(String),
    Page(String),
    Unsupported(&'static str),
}
impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ApiError::Denied(d) => write!(f, "{d}"),
            ApiError::Browser(b) => write!(f, "{b}"),
            ApiError::NotFound(m) => write!(f, "not found: {m}"),
            ApiError::Invalid(m) => write!(f, "invalid request: {m}"),
            ApiError::Page(m) => write!(f, "page error: {m}"),
            ApiError::Unsupported(m) => write!(f, "not supported yet: {m}"),
        }
    }
}
impl std::error::Error for ApiError {}
impl From<Denied> for ApiError {
    fn from(d: Denied) -> Self {
        ApiError::Denied(d)
    }
}
impl From<BErr> for ApiError {
    fn from(e: BErr) -> Self {
        match e {
            BErr::SpaceLocked(s) => ApiError::Denied(Denied::SpaceLocked(s)),
            e => ApiError::Browser(e),
        }
    }
}
pub type ApiResult<T> = Result<T, ApiError>;

/// Where page bytes come from. The networking stack will implement this.
pub trait PageSource {
    fn fetch(&self, url: &Url) -> Result<String, String>;
}

/// Reads `file://` documents from disk and http(s) pages over the network
/// (https reports that TLS is not implemented yet).
pub struct FilePageSource;
impl PageSource for FilePageSource {
    fn fetch(&self, url: &Url) -> Result<String, String> {
        match url.scheme.as_str() {
            "file" => {
                let path = url.file_system_path();
                std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
            }
            "about" if url.path == "blank" => Ok(String::new()),
            "http" | "https" => {
                // Agent-originated fetches never reach private addresses.
                let r =
                    luno_networking::get(&url.to_string(), &luno_networking::Options::default())
                        .map_err(|e| e.to_string())?;
                if r.status >= 400 {
                    return Err(format!("{} {}", r.status, r.reason));
                }
                Ok(r.text())
            }
            s => Err(format!("{s}:// cannot be fetched")),
        }
    }
}

/// In-memory source keyed by exact URL string.
#[derive(Default)]
pub struct MapSource(pub HashMap<String, String>);
impl PageSource for MapSource {
    fn fetch(&self, url: &Url) -> Result<String, String> {
        self.0
            .get(&url.to_string())
            .cloned()
            .ok_or_else(|| format!("404 {url}"))
    }
}

struct PageState {
    doc: Document,
    sheets: Vec<Stylesheet>,
    url: String,
    error: Option<String>,
}

#[derive(Clone, Copy)]
pub(crate) enum Scope {
    Global,
    Tab(TabId),
    Space(SpaceId),
}

const MAX_TEXT: usize = 200_000;
const SHOT_WIDTH: u32 = 1280;
const SHOT_MAX_HEIGHT: u32 = 4096;

/// Read-only view of the user's finished downloads (metadata only: names,
/// sizes, checksums, sources; never file contents).
pub trait DownloadSource {
    fn list(&self) -> Json;
}

/// No downloads available (the default).
pub struct NoDownloads;
impl DownloadSource for NoDownloads {
    fn list(&self) -> Json {
        Json::arr([])
    }
}

pub struct Host {
    pub browser: Browser,
    pub ai: AiControl,
    pub downloads: Box<dyn DownloadSource>,
    source: Box<dyn PageSource>,
    pages: HashMap<TabId, PageState>,
}

fn truncate(mut s: String) -> String {
    if s.len() > MAX_TEXT {
        let mut n = MAX_TEXT;
        while !s.is_char_boundary(n) {
            n -= 1;
        }
        s.truncate(n);
        s.push_str("\n…[truncated]");
    }
    s
}

/// Extra capabilities needed merely to touch a URL.
fn url_caps(url: &str) -> Result<Vec<C>, Denied> {
    match Url::parse(url) {
        Ok(u) => match u.scheme.as_str() {
            "http" | "https" | "about" | "data" => Ok(vec![]),
            "file" => Ok(vec![C::OsFilesystem]),
            _ => Err(Denied::Policy("this URL scheme is not available to agents")),
        },
        Err(_) => Err(Denied::Policy("unparseable URL")),
    }
}

fn pct(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                o.push(b as char)
            }
            b' ' => o.push('+'),
            _ => o.push_str(&format!("%{b:02X}")),
        }
    }
    o
}

impl Host {
    pub fn new(browser: Browser, source: Box<dyn PageSource>) -> Host {
        Host {
            browser,
            ai: AiControl::new(),
            downloads: Box::new(NoDownloads),
            source,
            pages: HashMap::new(),
        }
    }

    // ------------------------------------------------------------ gate
    fn deny(&mut self, sid: u64, now: u64, tool: &str, d: Denied) -> ApiError {
        self.ai.log(sid, now, tool, Outcome::Denied(d.to_string()));
        d.into()
    }

    pub(crate) fn gate(
        &mut self,
        token: &str,
        now: u64,
        tool: &str,
        caps: &[C],
        scope: Scope,
    ) -> ApiResult<u64> {
        let sid = match self.ai.authorize(token, &[], now) {
            Ok(id) => id,
            Err(e) => {
                if let Some(s) = self.ai.session(token).map(|s| s.id) {
                    self.ai.log(s, now, tool, Outcome::Denied(e.to_string()));
                }
                return Err(e.into());
            }
        };
        // 1. capabilities first, so a missing permission never reveals anything about ids
        if let Err(d) = self.ai.authorize(token, caps, now) {
            return Err(self.deny(sid, now, tool, d));
        }
        let grant = self
            .ai
            .session(token)
            .map(|s| s.grant.clone())
            .unwrap_or_default();
        let mut need = caps.to_vec();
        // 2. scope. Tab-scoped failures are uniform (see `Denied::Inaccessible`).
        let space = match scope {
            Scope::Global => None,
            Scope::Space(s) => Some(s),
            Scope::Tab(t) => match self.browser.space_of_tab(t) {
                Ok(s) => Some(s),
                Err(_) => return Err(self.deny(sid, now, tool, Denied::Inaccessible)),
            },
        };
        if let Some(sp) = space {
            let locked = self.browser.space(sp)?.locked;
            let in_scope = grant.space_in_scope(sp);
            if matches!(scope, Scope::Tab(_)) && (locked || !in_scope) {
                return Err(self.deny(sid, now, tool, Denied::Inaccessible));
            }
            if locked {
                return Err(self.deny(sid, now, tool, Denied::SpaceLocked(sp)));
            }
            if !in_scope {
                return Err(self.deny(sid, now, tool, Denied::SpaceNotInScope(sp)));
            }
        }
        if let Scope::Tab(t) = scope {
            let (si, ti) = self.browser.locate(t)?;
            let tab = &self.browser.spaces[si].tabs[ti];
            if tab.kind == TabKind::Terminal {
                need.push(C::Terminal);
            }
            match url_caps(&tab.url) {
                Ok(extra) => need.extend(extra),
                Err(_) if tab.kind == TabKind::Terminal => {}
                Err(d) => return Err(self.deny(sid, now, tool, d)),
            }
        }
        if let Err(d) = self.ai.authorize(token, &need, now) {
            return Err(self.deny(sid, now, tool, d));
        }
        Ok(sid)
    }

    pub(crate) fn run<T>(
        &mut self,
        token: &str,
        now: u64,
        tool: &str,
        caps: &[C],
        scope: Scope,
        f: impl FnOnce(&mut Host, u64) -> ApiResult<T>,
    ) -> ApiResult<T> {
        let sid = self.gate(token, now, tool, caps, scope)?;
        let r = f(self, sid);
        let outcome = match &r {
            Ok(_) => Outcome::Allowed,
            Err(ApiError::Denied(d)) => Outcome::Denied(d.to_string()),
            Err(e) => Outcome::Failed(e.to_string()),
        };
        self.ai.log(sid, now, tool, outcome);
        r
    }

    /// Extra check for a URL an operation is about to touch.
    fn check_url(&mut self, token: &str, now: u64, tool: &str, url: &str) -> ApiResult<()> {
        let caps = url_caps(url).map_err(ApiError::Denied)?;
        if let Err(d) = self.ai.authorize(token, &caps, now) {
            if let Some(s) = self.ai.session(token).map(|s| s.id) {
                self.ai.log(s, now, tool, Outcome::Denied(d.to_string()));
            }
            return Err(d.into());
        }
        Ok(())
    }

    // ------------------------------------------------------------ pages
    fn load(&mut self, tab: TabId) -> ApiResult<()> {
        let url = self.browser.tab(tab)?.url.clone();
        let parsed = Url::parse(&url).map_err(|e| ApiError::Invalid(format!("{e:?}")))?;
        match self.source.fetch(&parsed) {
            Ok(html) => {
                let doc = luno_html::parse(&html);
                let sheets = luno_css::collect_stylesheets(&doc);
                let title = doc.title();
                self.browser.set_title(tab, &title)?;
                self.pages.insert(
                    tab,
                    PageState {
                        doc,
                        sheets,
                        url,
                        error: None,
                    },
                );
                Ok(())
            }
            Err(e) => {
                self.pages.insert(
                    tab,
                    PageState {
                        doc: Document::new(),
                        sheets: vec![],
                        url,
                        error: Some(e.clone()),
                    },
                );
                Err(ApiError::Page(e))
            }
        }
    }
    fn page(&mut self, tab: TabId) -> ApiResult<&PageState> {
        let stale = self.pages.get(&tab).is_none_or(|p| {
            self.browser
                .tab(tab)
                .map(|t| t.url != p.url)
                .unwrap_or(true)
        });
        if stale {
            self.load(tab)?;
        }
        let p = self
            .pages
            .get(&tab)
            .ok_or_else(|| ApiError::NotFound(format!("page for tab {tab}")))?;
        match &p.error {
            Some(e) => Err(ApiError::Page(e.clone())),
            None => Ok(p),
        }
    }
    fn element(&mut self, tab: TabId, handle: &str) -> ApiResult<NodeId> {
        let p = self.page(tab)?;
        let n = ax::parse_handle(handle)
            .ok_or_else(|| ApiError::Invalid(format!("bad element handle {handle:?}")))?;
        p.doc
            .element(n)
            .ok_or_else(|| ApiError::NotFound(format!("element {handle}")))?;
        let mut cur = Some(n);
        while let Some(c) = cur {
            if p.doc.element(c).is_some() && ax::is_hidden(&p.doc, c, &p.sheets) {
                return Err(ApiError::NotFound(format!(
                    "element {handle} is not visible"
                )));
            }
            cur = p.doc.parent(c);
        }
        Ok(n)
    }

    fn tab_json(&self, space: SpaceId, t: &luno_browser::Tab, active: Option<TabId>) -> Json {
        Json::obj([
            ("id", t.id.into()),
            ("space", space.into()),
            ("url", t.url.as_str().into()),
            ("title", t.title.as_str().into()),
            ("pinned", t.pinned.into()),
            ("active", (active == Some(t.id)).into()),
            (
                "kind",
                if t.kind == TabKind::Terminal {
                    "terminal"
                } else {
                    "web"
                }
                .into(),
            ),
            ("state", format!("{:?}", t.state).to_lowercase().into()),
        ])
    }

    // ------------------------------------------------------------ tabs
    pub fn list_tabs(&mut self, token: &str, now: u64) -> ApiResult<Json> {
        self.run(
            token,
            now,
            "list_tabs",
            &[C::ReadTabs],
            Scope::Global,
            |h, sid| {
                let g = h.ai.session_by_id(sid).unwrap().grant.clone();
                let mut out = vec![];
                for sp in h
                    .browser
                    .spaces
                    .iter()
                    .filter(|s| !s.archived && !s.locked && g.space_in_scope(s.id))
                {
                    for t in &sp.tabs {
                        // file:// and terminal tabs are invisible without their capability
                        if t.kind == TabKind::Terminal && !g.allows(C::Terminal) {
                            continue;
                        }
                        if url_caps(&t.url).is_ok_and(|c| c.iter().any(|c| !g.allows(*c))) {
                            continue;
                        }
                        out.push(h.tab_json(sp.id, t, sp.active_tab));
                    }
                }
                Ok(Json::Arr(out))
            },
        )
    }

    pub fn open_tab(
        &mut self,
        token: &str,
        now: u64,
        url: &str,
        space: Option<SpaceId>,
    ) -> ApiResult<TabId> {
        self.check_url(token, now, "open_tab", url)?;
        let sp = match space {
            Some(s) => s,
            None => self
                .ai
                .session(token)
                .and_then(|s| s.active_space)
                .unwrap_or(self.browser.active_space),
        };
        self.run(
            token,
            now,
            "open_tab",
            &[C::ManageTabs, C::Navigate],
            Scope::Space(sp),
            |h, _| {
                let t = h.browser.open_tab(sp, url)?;
                let _ = h.load(t);
                Ok(t)
            },
        )
    }
    pub fn open_terminal(
        &mut self,
        token: &str,
        now: u64,
        space: Option<SpaceId>,
    ) -> ApiResult<TabId> {
        let sp = space.unwrap_or(self.browser.active_space);
        self.run(
            token,
            now,
            "open_terminal",
            &[C::Terminal, C::ManageTabs],
            Scope::Space(sp),
            |h, _| Ok(h.browser.open_terminal_tab(sp)?),
        )
    }
    pub fn close_tab(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<()> {
        self.run(
            token,
            now,
            "close_tab",
            &[C::ManageTabs],
            Scope::Tab(tab),
            |h, _| {
                h.pages.remove(&tab);
                Ok(h.browser.close_tab(tab)?)
            },
        )
    }
    pub fn focus_tab(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<()> {
        self.run(
            token,
            now,
            "focus_tab",
            &[C::ManageTabs],
            Scope::Tab(tab),
            |h, sid| {
                h.browser.focus_tab(tab)?;
                let sp = h.browser.space_of_tab(tab)?;
                h.ai.set_active_space(sid, sp);
                Ok(())
            },
        )
    }
    pub fn move_tab(&mut self, token: &str, now: u64, tab: TabId, index: usize) -> ApiResult<()> {
        self.run(
            token,
            now,
            "move_tab",
            &[C::ManageTabs],
            Scope::Tab(tab),
            |h, _| Ok(h.browser.move_tab_to_index(tab, index)?),
        )
    }
    pub fn duplicate_tab(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<TabId> {
        self.run(
            token,
            now,
            "duplicate_tab",
            &[C::ManageTabs],
            Scope::Tab(tab),
            |h, _| Ok(h.browser.duplicate_tab(tab)?),
        )
    }

    // ------------------------------------------------------------ navigation
    pub fn navigate(&mut self, token: &str, now: u64, tab: TabId, url: &str) -> ApiResult<()> {
        self.check_url(token, now, "navigate", url)?;
        self.run(
            token,
            now,
            "navigate",
            &[C::Navigate],
            Scope::Tab(tab),
            |h, _| {
                h.browser.navigate(tab, url)?;
                h.load(tab)
            },
        )
    }
    pub fn go_back(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<bool> {
        self.history_step(token, now, tab, -1)
    }
    pub fn go_forward(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<bool> {
        self.history_step(token, now, tab, 1)
    }
    fn history_step(&mut self, token: &str, now: u64, tab: TabId, dir: i64) -> ApiResult<bool> {
        let t = self.browser.tab(tab)?;
        let idx = t.history_index as i64 + dir;
        if idx >= 0 && (idx as usize) < t.history.len() {
            let target = t.history[idx as usize].clone();
            self.check_url(token, now, "history", &target)?;
        }
        self.run(
            token,
            now,
            if dir < 0 { "go_back" } else { "go_forward" },
            &[C::Navigate],
            Scope::Tab(tab),
            |h, _| {
                let moved = if dir < 0 {
                    h.browser.go_back(tab)?
                } else {
                    h.browser.go_forward(tab)?
                };
                if moved {
                    h.load(tab)?;
                }
                Ok(moved)
            },
        )
    }
    pub fn reload(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<()> {
        self.run(
            token,
            now,
            "reload",
            &[C::Navigate],
            Scope::Tab(tab),
            |h, _| h.load(tab),
        )
    }
    /// Navigation is synchronous today, so there is never a load in flight to stop.
    pub fn stop(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<()> {
        self.run(
            token,
            now,
            "stop",
            &[C::Navigate],
            Scope::Tab(tab),
            |_, _| Ok(()),
        )
    }

    // ------------------------------------------------------------ pages
    pub fn get_url(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<String> {
        self.run(
            token,
            now,
            "get_url",
            &[C::ReadTabs],
            Scope::Tab(tab),
            |h, _| Ok(h.browser.tab(tab)?.url.clone()),
        )
    }
    pub fn get_title(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<String> {
        self.run(
            token,
            now,
            "get_title",
            &[C::ReadTabs],
            Scope::Tab(tab),
            |h, _| Ok(h.browser.tab(tab)?.title.clone()),
        )
    }
    pub fn get_text(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<String> {
        self.run(
            token,
            now,
            "get_text",
            &[C::ReadPage],
            Scope::Tab(tab),
            |h, _| {
                let p = h.page(tab)?;
                Ok(truncate(p.doc.visible_text(p.doc.root())))
            },
        )
    }
    pub fn get_dom(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<String> {
        self.run(
            token,
            now,
            "get_dom",
            &[C::ReadPage],
            Scope::Tab(tab),
            |h, _| {
                let p = h.page(tab)?;
                Ok(truncate(p.doc.serialize(p.doc.root())))
            },
        )
    }
    pub fn get_page(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<Json> {
        self.run(
            token,
            now,
            "get_page",
            &[C::ReadPage],
            Scope::Tab(tab),
            |h, _| {
                let url = h.browser.tab(tab)?.url.clone();
                let p = h.page(tab)?;
                Ok(Json::obj([
                    ("url", url.into()),
                    ("title", p.doc.title().into()),
                    ("text", truncate(p.doc.visible_text(p.doc.root())).into()),
                    (
                        "accessibility_tree",
                        truncate(ax::build_with(&p.doc, &p.sheets).outline()).into(),
                    ),
                ]))
            },
        )
    }
    pub fn get_accessibility_tree(
        &mut self,
        token: &str,
        now: u64,
        tab: TabId,
    ) -> ApiResult<String> {
        self.run(
            token,
            now,
            "get_accessibility_tree",
            &[C::ReadPage],
            Scope::Tab(tab),
            |h, _| {
                let p = h.page(tab)?;
                Ok(truncate(ax::build_with(&p.doc, &p.sheets).outline()))
            },
        )
    }
    pub fn find_element(
        &mut self,
        token: &str,
        now: u64,
        tab: TabId,
        role: Option<&str>,
        name: Option<&str>,
    ) -> ApiResult<Json> {
        if role.is_none() && name.is_none() {
            return Err(ApiError::Invalid(
                "find_element needs a role and/or a name".into(),
            ));
        }
        self.run(
            token,
            now,
            "find_element",
            &[C::ReadPage],
            Scope::Tab(tab),
            |h, _| {
                let p = h.page(tab)?;
                let tree = ax::build_with(&p.doc, &p.sheets);
                let hits = ax::find(
                    &tree,
                    &ax::Query {
                        role,
                        name_contains: name,
                        text_contains: None,
                    },
                );
                Ok(Json::arr(hits.into_iter().take(100).map(|n| {
                    Json::obj([
                        ("id", n.id.into()),
                        ("role", n.role.into()),
                        ("name", n.name.into()),
                        ("href", n.href.into()),
                        ("value", n.value.into()),
                        ("disabled", n.disabled.into()),
                    ])
                })))
            },
        )
    }
    /// Renders the tab's page with the luno engine (software rasteriser, bitmap
    /// font, no images) and returns PNG bytes. Capped at 1280 x 4096 px.
    pub fn screenshot(&mut self, token: &str, now: u64, tab: TabId) -> ApiResult<Vec<u8>> {
        self.run(
            token,
            now,
            "screenshot",
            &[C::Screenshot],
            Scope::Tab(tab),
            |h, _| {
                let doc = &h.page(tab)?.doc;
                Ok(
                    luno_rendering::render_with_layout(doc, SHOT_WIDTH, 1, SHOT_MAX_HEIGHT)
                        .0
                        .to_png(),
                )
            },
        )
    }
    pub fn screenshot_element(
        &mut self,
        token: &str,
        now: u64,
        tab: TabId,
        el: &str,
    ) -> ApiResult<Vec<u8>> {
        self.run(
            token,
            now,
            "screenshot_element",
            &[C::Screenshot],
            Scope::Tab(tab),
            |h, _| {
                let node = h.element(tab, el)?;
                let doc = &h.page(tab)?.doc;
                let (canvas, layout) =
                    luno_rendering::render_with_layout(doc, SHOT_WIDTH, 1, SHOT_MAX_HEIGHT);
                let b = layout.box_of(node).ok_or_else(|| {
                    ApiError::NotFound(format!("{el} has no box (not block-level)"))
                })?;
                canvas
                    .crop(b.x, b.y, b.w, b.h)
                    .map(|c| c.to_png())
                    .ok_or_else(|| ApiError::NotFound(format!("{el} is outside the rendered area")))
            },
        )
    }
    /// scroll/hover/press_key/drag need layout + an event loop; they are gated
    /// like real actions and report honestly that they cannot run yet.
    pub fn unsupported_interaction(
        &mut self,
        token: &str,
        now: u64,
        tab: TabId,
        tool: &'static str,
    ) -> ApiResult<()> {
        self.run(token, now, tool, &[C::Interact], Scope::Tab(tab), |_, _| {
            Err(ApiError::Unsupported(
                "this interaction needs layout and an event loop, which are not implemented yet",
            ))
        })
    }

    // ------------------------------------------------------------ interaction
    pub fn type_text(
        &mut self,
        token: &str,
        now: u64,
        tab: TabId,
        el: &str,
        text: &str,
    ) -> ApiResult<()> {
        self.run(
            token,
            now,
            "type",
            &[C::Interact],
            Scope::Tab(tab),
            |h, _| {
                let n = h.element(tab, el)?;
                let (tag, ty, disabled, readonly) = {
                    let d = &h.page(tab)?.doc;
                    (
                        d.tag(n).unwrap_or("").to_string(),
                        d.attr(n, "type").unwrap_or("text").to_ascii_lowercase(),
                        d.has_attr(n, "disabled"),
                        d.has_attr(n, "readonly"),
                    )
                };
                if disabled || readonly {
                    return Err(ApiError::Invalid(format!("{el} is disabled or read-only")));
                }
                let textual = [
                    "text", "search", "email", "url", "tel", "number", "password", "",
                ]
                .contains(&ty.as_str());
                if !(tag == "textarea" || (tag == "input" && textual)) {
                    return Err(ApiError::Invalid(format!("{el} is not a text field")));
                }
                if ty == "password" {
                    h.require(token, now, "type", &[C::Auth])?;
                }
                let d = &mut h.pages.get_mut(&tab).unwrap().doc;
                if tag == "textarea" {
                    for c in d.children(n).to_vec() {
                        d.remove_child_text(c);
                    }
                    d.append_text(n, text);
                } else {
                    d.set_attr(n, "value", text);
                }
                Ok(())
            },
        )
    }

    fn require(&mut self, token: &str, now: u64, tool: &str, caps: &[C]) -> ApiResult<()> {
        if let Err(d) = self.ai.authorize(token, caps, now) {
            if let Some(s) = self.ai.session(token).map(|s| s.id) {
                self.ai.log(s, now, tool, Outcome::Denied(d.to_string()));
            }
            return Err(d.into());
        }
        Ok(())
    }

    pub fn select_option(
        &mut self,
        token: &str,
        now: u64,
        tab: TabId,
        el: &str,
        value: &str,
    ) -> ApiResult<()> {
        self.run(
            token,
            now,
            "select",
            &[C::Interact],
            Scope::Tab(tab),
            |h, _| {
                let n = h.element(tab, el)?;
                let d = &mut h.pages.get_mut(&tab).unwrap().doc;
                if d.tag(n) != Some("select") {
                    return Err(ApiError::Invalid(format!("{el} is not a <select>")));
                }
                let opts: Vec<NodeId> = d
                    .descendants(n)
                    .into_iter()
                    .filter(|&o| d.tag(o) == Some("option"))
                    .collect();
                let hit = opts
                    .iter()
                    .copied()
                    .find(|&o| {
                        d.attr(o, "value")
                            .map_or_else(|| d.text_content(o).trim() == value, |v| v == value)
                    })
                    .or_else(|| {
                        opts.iter()
                            .copied()
                            .find(|&o| d.text_content(o).trim() == value)
                    })
                    .ok_or_else(|| ApiError::NotFound(format!("option {value:?}")))?;
                for &o in &opts {
                    d.remove_attr(o, "selected");
                }
                d.set_attr(hit, "selected", "");
                Ok(())
            },
        )
    }

    /// Click with real default actions: follow links, toggle checkboxes/radios,
    /// submit GET forms. There is no JS engine yet, so handlers cannot run.
    pub fn click(&mut self, token: &str, now: u64, tab: TabId, el: &str) -> ApiResult<Json> {
        self.run(
            token,
            now,
            "click",
            &[C::Interact],
            Scope::Tab(tab),
            |h, _| {
                let n = h.element(tab, el)?;
                let p = h.pages.get(&tab).unwrap();
                let d = &p.doc;
                let base = Url::parse(&p.url).map_err(|e| ApiError::Invalid(format!("{e:?}")))?;
                // nearest actionable ancestor-or-self
                let mut cur = Some(n);
                let mut target = n;
                while let Some(c) = cur {
                    let t = d.tag(c).unwrap_or("");
                    if (t == "a" && d.has_attr(c, "href")) || matches!(t, "button" | "input") {
                        target = c;
                        break;
                    }
                    cur = d.parent(c);
                }
                if d.has_attr(target, "disabled") {
                    return Err(ApiError::Invalid(format!("{el} is disabled")));
                }
                let tag = d.tag(target).unwrap_or("").to_string();
                let ty = d
                    .attr(target, "type")
                    .unwrap_or(if tag == "button" { "submit" } else { "text" })
                    .to_ascii_lowercase();
                let nav_url: Option<String> = if tag == "a" {
                    let href = d.attr(target, "href").unwrap_or("");
                    if href.starts_with('#') {
                        None
                    } else {
                        Some(
                            base.join(href)
                                .map_err(|e| ApiError::Invalid(format!("bad href: {e:?}")))?
                                .to_string(),
                        )
                    }
                } else if (tag == "button" || tag == "input")
                    && matches!(ty.as_str(), "submit" | "image")
                {
                    let form = std::iter::successors(d.parent(target), |&x| d.parent(x))
                        .find(|&x| d.tag(x) == Some("form"));
                    match form {
                        Some(f) => Some(h.form_url(tab, f, target, &base, token, now)?),
                        None => None,
                    }
                } else {
                    None
                };
                if let Some(url) = nav_url {
                    h.check_url(token, now, "click", &url)?;
                    h.require(token, now, "click", &[C::Navigate])?;
                    h.browser.navigate(tab, &url)?;
                    let _ = h.load(tab);
                    return Ok(Json::obj([
                        ("action", "navigated".into()),
                        ("url", url.into()),
                    ]));
                }
                let d = &mut h.pages.get_mut(&tab).unwrap().doc;
                if tag == "input" && ty == "checkbox" {
                    let on = d.has_attr(target, "checked");
                    if on {
                        d.remove_attr(target, "checked")
                    } else {
                        d.set_attr(target, "checked", "")
                    }
                    return Ok(Json::obj([
                        ("action", "toggled".into()),
                        ("checked", (!on).into()),
                    ]));
                }
                if tag == "input" && ty == "radio" {
                    if let Some(name) = d.attr(target, "name").map(String::from) {
                        for o in d.elements_by_tag("input") {
                            if d.attr(o, "type") == Some("radio")
                                && d.attr(o, "name") == Some(name.as_str())
                            {
                                d.remove_attr(o, "checked");
                            }
                        }
                    }
                    d.set_attr(target, "checked", "");
                    return Ok(Json::obj([("action", "selected".into())]));
                }
                Ok(Json::obj([
                    ("action", "none".into()),
                    (
                        "note",
                        "no default action (script handlers cannot run: no JS engine yet)".into(),
                    ),
                ]))
            },
        )
    }

    fn form_url(
        &mut self,
        tab: TabId,
        form: NodeId,
        submitter: NodeId,
        base: &Url,
        token: &str,
        now: u64,
    ) -> ApiResult<String> {
        let d = &self.pages.get(&tab).unwrap().doc;
        let method = d.attr(form, "method").unwrap_or("get").to_ascii_lowercase();
        if method != "get" {
            return Err(ApiError::Unsupported(
                "POST form submission needs the networking stack",
            ));
        }
        let mut pairs: Vec<(String, String)> = vec![];
        let mut has_password = false;
        for c in d.descendants(form) {
            let Some(name) = d.attr(c, "name").filter(|n| !n.is_empty()) else {
                continue;
            };
            if d.has_attr(c, "disabled") {
                continue;
            }
            match d.tag(c) {
                Some("input") => {
                    let ty = d.attr(c, "type").unwrap_or("text").to_ascii_lowercase();
                    match ty.as_str() {
                        "submit" | "image" | "button" | "reset" | "file" => {
                            if c == submitter && ty == "submit" {
                                pairs.push((name.into(), d.attr(c, "value").unwrap_or("").into()));
                            }
                        }
                        "checkbox" | "radio" => {
                            if d.has_attr(c, "checked") {
                                pairs
                                    .push((name.into(), d.attr(c, "value").unwrap_or("on").into()));
                            }
                        }
                        _ => {
                            has_password |= ty == "password";
                            pairs.push((name.into(), d.attr(c, "value").unwrap_or("").into()));
                        }
                    }
                }
                Some("textarea") => pairs.push((name.into(), d.text_content(c))),
                Some("select") => {
                    let opts: Vec<NodeId> = d
                        .descendants(c)
                        .into_iter()
                        .filter(|&o| d.tag(o) == Some("option"))
                        .collect();
                    let pick = opts
                        .iter()
                        .copied()
                        .find(|&o| d.has_attr(o, "selected"))
                        .or(opts.first().copied());
                    if let Some(o) = pick {
                        pairs.push((
                            name.into(),
                            d.attr(o, "value")
                                .map_or_else(|| d.text_content(o).trim().to_string(), String::from),
                        ));
                    }
                }
                Some("button") if c == submitter => {
                    pairs.push((name.into(), d.attr(c, "value").unwrap_or("").into()))
                }
                _ => {}
            }
        }
        let action = d.attr(form, "action").unwrap_or("").to_string();
        if has_password {
            self.require(token, now, "click", &[C::Auth])?;
        }
        let mut u = base
            .join(&action)
            .map_err(|e| ApiError::Invalid(format!("bad form action: {e:?}")))?;
        u.fragment = None;
        u.query = Some(
            pairs
                .iter()
                .map(|(k, v)| format!("{}={}", pct(k), pct(v)))
                .collect::<Vec<_>>()
                .join("&"),
        );
        Ok(u.to_string())
    }

    // ------------------------------------------------------------ downloads
    /// Finished downloads (metadata only). Needs the level-3 `downloads`
    /// grant; every call is written to the audit log like any other tool.
    pub fn list_downloads(&mut self, token: &str, now: u64) -> ApiResult<Json> {
        self.run(
            token,
            now,
            "list_downloads",
            &[C::Downloads],
            Scope::Global,
            |h, _| Ok(h.downloads.list()),
        )
    }

    // ------------------------------------------------------------ spaces
    pub fn list_spaces(&mut self, token: &str, now: u64) -> ApiResult<Json> {
        self.run(
            token,
            now,
            "list_spaces",
            &[C::ReadTabs],
            Scope::Global,
            |h, sid| {
                let g = h.ai.session_by_id(sid).unwrap().grant.clone();
                Ok(Json::arr(
                    h.browser
                        .spaces
                        .iter()
                        .filter(|s| !s.archived && g.space_in_scope(s.id))
                        .map(|s| {
                            Json::obj([
                                ("id", s.id.into()),
                                ("name", s.name.as_str().into()),
                                ("icon", s.icon.as_str().into()),
                                ("locked", s.locked.into()),
                                ("active", (h.browser.active_space == s.id).into()),
                                // contents of locked spaces are never revealed, not even a count
                                (
                                    "tab_count",
                                    if s.locked {
                                        Json::Null
                                    } else {
                                        s.tabs.len().into()
                                    },
                                ),
                            ])
                        }),
                ))
            },
        )
    }
    pub fn create_space(&mut self, token: &str, now: u64, name: &str) -> ApiResult<SpaceId> {
        self.run(
            token,
            now,
            "create_space",
            &[C::ManageSpaces],
            Scope::Global,
            |h, sid| {
                let s = h.browser.create_space(name, "folder", "#6b7280");
                h.ai.extend_scope(sid, s);
                Ok(s)
            },
        )
    }
    pub fn switch_space(&mut self, token: &str, now: u64, space: SpaceId) -> ApiResult<()> {
        self.run(
            token,
            now,
            "switch_space",
            &[C::ManageSpaces],
            Scope::Space(space),
            |h, sid| {
                h.browser.switch_space(space)?;
                h.ai.set_active_space(sid, space);
                Ok(())
            },
        )
    }
    pub fn move_tab_to_space(
        &mut self,
        token: &str,
        now: u64,
        tab: TabId,
        dest: SpaceId,
    ) -> ApiResult<()> {
        self.gate(
            token,
            now,
            "move_tab_to_space",
            &[C::ManageSpaces, C::ManageTabs],
            Scope::Space(dest),
        )?;
        self.run(
            token,
            now,
            "move_tab_to_space",
            &[C::ManageSpaces, C::ManageTabs],
            Scope::Tab(tab),
            |h, _| Ok(h.browser.move_tab_to_space(tab, dest)?),
        )
    }
    /// Agents may lock a Space but can never unlock one: unlocking is a user action.
    pub fn lock_space(&mut self, token: &str, now: u64, space: SpaceId) -> ApiResult<()> {
        self.run(
            token,
            now,
            "lock_space",
            &[C::ManageSpaces],
            Scope::Space(space),
            |h, _| Ok(h.browser.lock_space(space)?),
        )
    }

    // ------------------------------------------------------------ workspace
    pub fn create_snapshot(&mut self, token: &str, now: u64, space: SpaceId) -> ApiResult<usize> {
        self.run(
            token,
            now,
            "create_snapshot",
            &[C::Workspace],
            Scope::Space(space),
            |h, _| Ok(h.browser.create_snapshot(space)?),
        )
    }
    pub fn restore_snapshot(
        &mut self,
        token: &str,
        now: u64,
        space: SpaceId,
        idx: usize,
    ) -> ApiResult<()> {
        self.run(
            token,
            now,
            "restore_snapshot",
            &[C::Workspace, C::ManageTabs],
            Scope::Space(space),
            |h, _| {
                h.pages.clear();
                Ok(h.browser.restore_snapshot(space, idx)?)
            },
        )
    }
    /// Saves only what this session is allowed to see: locked, out-of-scope and
    /// (without the capability) terminal/file tabs are stripped from the output.
    pub fn save_workspace(&mut self, token: &str, now: u64) -> ApiResult<String> {
        self.run(
            token,
            now,
            "save_workspace",
            &[C::Workspace, C::ReadTabs],
            Scope::Global,
            |h, sid| {
                let g = h.ai.session_by_id(sid).unwrap().grant.clone();
                let mut view = h.browser.clone();
                view.spaces
                    .retain(|s| !s.locked && !s.archived && g.space_in_scope(s.id));
                for s in &mut view.spaces {
                    s.tabs.retain(|t| {
                        (t.kind != TabKind::Terminal || g.allows(C::Terminal))
                            && url_caps(&t.url).is_ok_and(|c| c.iter().all(|c| g.allows(*c)))
                    });
                    s.layout = s
                        .layout
                        .take()
                        .filter(|l| l.panes.iter().all(|p| s.tabs.iter().any(|t| t.id == *p)));
                    s.saved_layouts.clear();
                    s.active_tab = s.active_tab.filter(|a| s.tabs.iter().any(|t| t.id == *a));
                }
                let first = view
                    .spaces
                    .first()
                    .map(|s| s.id)
                    .ok_or_else(|| ApiError::NotFound("no visible spaces".into()))?;
                if !view.spaces.iter().any(|s| s.id == view.active_space) {
                    view.active_space = first;
                }
                Ok(view.save_workspace())
            },
        )
    }
    /// Replaces the whole browser state, so it is refused whenever it could
    /// destroy something the agent may not touch.
    pub fn restore_workspace(&mut self, token: &str, now: u64, data: &str) -> ApiResult<()> {
        self.run(
            token,
            now,
            "restore_workspace",
            &[C::Workspace, C::ManageSpaces, C::ManageTabs],
            Scope::Global,
            |h, sid| {
                let g = h.ai.session_by_id(sid).unwrap().grant.clone();
                if g.spaces.is_some() {
                    return Err(Denied::Policy(
                        "a Space-scoped session cannot replace the whole workspace",
                    )
                    .into());
                }
                if h.browser.spaces.iter().any(|s| s.locked) {
                    return Err(Denied::Policy(
                        "workspace contains locked Spaces; refusing to replace it",
                    )
                    .into());
                }
                let nb = Browser::restore_workspace(data)?;
                for t in nb.spaces.iter().flat_map(|s| &s.tabs) {
                    if t.kind == TabKind::Terminal && !g.allows(C::Terminal) {
                        return Err(Denied::MissingCapability(C::Terminal).into());
                    }
                    for url in &t.history {
                        if !url_caps(url)?.iter().all(|c| g.allows(*c)) {
                            return Err(Denied::MissingCapability(C::OsFilesystem).into());
                        }
                    }
                }
                let library = std::mem::take(&mut h.browser.library);
                h.browser = nb;
                h.browser.library = library;
                h.pages.clear();
                Ok(())
            },
        )
    }
}
