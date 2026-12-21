//! luno browser model: Profiles, Spaces, tabs, folders, split view, Peek,
//! Little Window, snapshots and workspace persistence. UI-agnostic and fully
//! deterministic (time is injected via `tick`).

pub mod command_bar;
mod persist;

use std::fmt;

pub type TabId = u64;
pub type SpaceId = u64;
pub type FolderId = u64;
pub type ProfileId = u64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    NoSuchSpace(SpaceId),
    NoSuchTab(TabId),
    NoSuchFolder(FolderId),
    SpaceLocked(SpaceId),
    SpaceArchived(SpaceId),
    InvalidLayout(&'static str),
    NoSuchLayout(String),
    NoSuchSnapshot(usize),
    NothingToRestore,
    InvalidUrl(String),
    NoPeek,
    LastSpace,
    Persist(String),
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::NoSuchSpace(i) => write!(f, "no such space: {i}"),
            Error::NoSuchTab(i) => write!(f, "no such tab: {i}"),
            Error::NoSuchFolder(i) => write!(f, "no such folder: {i}"),
            Error::SpaceLocked(i) => write!(f, "space {i} is locked"),
            Error::SpaceArchived(i) => write!(f, "space {i} is archived"),
            Error::InvalidLayout(m) => write!(f, "invalid layout: {m}"),
            Error::NoSuchLayout(n) => write!(f, "no saved layout named {n:?}"),
            Error::NoSuchSnapshot(i) => write!(f, "no such snapshot: {i}"),
            Error::NothingToRestore => f.write_str("nothing to restore"),
            Error::InvalidUrl(u) => write!(f, "invalid url: {u:?}"),
            Error::NoPeek => f.write_str("no peek in progress"),
            Error::LastSpace => f.write_str("cannot remove the last active space"),
            Error::Persist(m) => write!(f, "workspace data invalid: {m}"),
        }
    }
}
impl std::error::Error for Error {}
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TabState {
    Active,
    Idle,
    Sleeping,
    Archived,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TabKind {
    Web,
    /// Built-in terminal. Only creatable via `open_terminal_tab`, never by URL.
    Terminal,
}

pub const TERMINAL_URL: &str = "luno://terminal";

#[derive(Debug, Clone, PartialEq)]
pub struct Tab {
    pub id: TabId,
    pub kind: TabKind,
    pub url: String,
    pub title: String,
    pub pinned: bool,
    pub folder: Option<FolderId>,
    pub state: TabState,
    pub last_active: u64,
    pub audible: bool,
    pub loading: bool,
    pub history: Vec<String>,
    pub history_index: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Folder {
    pub id: FolderId,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Orientation {
    Horizontal,
    Vertical,
    /// 2x2; only valid with four panes.
    Grid,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SplitLayout {
    pub orientation: Orientation,
    pub panes: Vec<TabId>,
    pub ratios: Vec<f32>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub taken_at: u64,
    pub tabs: Vec<Tab>,
    pub folders: Vec<Folder>,
    pub layout: Option<SplitLayout>,
    pub active_tab: Option<TabId>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Space {
    pub id: SpaceId,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub profile: ProfileId,
    pub locked: bool,
    pub archived: bool,
    pub tabs: Vec<Tab>,
    pub folders: Vec<Folder>,
    pub active_tab: Option<TabId>,
    pub layout: Option<SplitLayout>,
    pub saved_layouts: Vec<(String, SplitLayout)>,
    pub recently_closed: Vec<Tab>,
    pub snapshots: Vec<Snapshot>,
    pub setting_blocker: bool,
}

/// WHO you are: cookies, passwords, history, permissions, storage, extensions.
/// (Only identity metadata lives here; stores are owned by the engine.)
#[derive(Debug, Clone, PartialEq)]
pub struct Profile {
    pub id: ProfileId,
    pub name: String,
}

#[derive(Debug, Clone)]
pub struct LifecycleConfig {
    pub idle_after: u64,
    pub sleep_after: u64,
    pub archive_after: u64,
}
impl Default for LifecycleConfig {
    fn default() -> Self {
        Self {
            idle_after: 60,
            sleep_after: 5 * 60,
            archive_after: 7 * 24 * 3600,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Peek {
    pub tab: Tab,
    pub from_space: SpaceId,
    pub from_tab: TabId,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LittleWindow {
    pub tab: Tab,
    pub always_on_top: bool,
    pub space: Option<SpaceId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkAction {
    Open,
    Peek,
    Split,
    LittleWindow,
    OtherSpace(SpaceId),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PeekCommit {
    NewTab,
    Split,
}

#[derive(Debug, Clone, Default)]
pub struct Library {
    pub bookmarks: Vec<(String, String)>,
    pub history: Vec<(String, String)>,
}

#[derive(Debug, Clone)]
pub struct Browser {
    pub profiles: Vec<Profile>,
    pub spaces: Vec<Space>,
    pub active_space: SpaceId,
    pub peek: Option<Peek>,
    pub little_window: Option<LittleWindow>,
    pub library: Library,
    pub lifecycle: LifecycleConfig,
    pub blocker_enabled: bool,
    next_id: u64,
    now: u64,
}

const RECENTLY_CLOSED_MAX: usize = 25;

pub fn validate_url(u: &str) -> Result<String> {
    let t = u.trim();
    if t.is_empty() || t.chars().any(|c| c.is_control()) {
        return Err(Error::InvalidUrl(u.into()));
    }
    // Scripts must never be navigable from the automation or command surface.
    let lower = t.to_ascii_lowercase();
    if lower.starts_with("javascript:") || lower.starts_with("luno://terminal") {
        return Err(Error::InvalidUrl(u.into()));
    }
    Ok(t.to_string())
}

impl Default for Browser {
    fn default() -> Self {
        Self::new("Default")
    }
}

impl Browser {
    pub fn new(profile_name: &str) -> Browser {
        let mut b = Browser {
            profiles: vec![Profile {
                id: 1,
                name: profile_name.into(),
            }],
            spaces: vec![],
            active_space: 0,
            peek: None,
            little_window: None,
            library: Library::default(),
            lifecycle: LifecycleConfig::default(),
            blocker_enabled: true,
            next_id: 2,
            now: 0,
        };
        let s = b.create_space("Home", "house", "#6b7280");
        b.active_space = s;
        b
    }

    pub fn now(&self) -> u64 {
        self.now
    }
    fn id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    // ---------- lookup ----------
    fn si(&self, s: SpaceId) -> Result<usize> {
        self.spaces
            .iter()
            .position(|x| x.id == s)
            .ok_or(Error::NoSuchSpace(s))
    }
    /// Index of a space that may be mutated.
    fn si_mut(&self, s: SpaceId) -> Result<usize> {
        let i = self.si(s)?;
        if self.spaces[i].locked {
            return Err(Error::SpaceLocked(s));
        }
        if self.spaces[i].archived {
            return Err(Error::SpaceArchived(s));
        }
        Ok(i)
    }
    pub fn space(&self, s: SpaceId) -> Result<&Space> {
        Ok(&self.spaces[self.si(s)?])
    }
    /// Tabs of a space; fails for locked spaces so contents cannot leak.
    pub fn space_tabs(&self, s: SpaceId) -> Result<&[Tab]> {
        let sp = self.space(s)?;
        if sp.locked {
            return Err(Error::SpaceLocked(s));
        }
        Ok(&sp.tabs)
    }
    pub fn locate(&self, t: TabId) -> Result<(usize, usize)> {
        for (i, s) in self.spaces.iter().enumerate() {
            if let Some(j) = s.tabs.iter().position(|x| x.id == t) {
                return Ok((i, j));
            }
        }
        Err(Error::NoSuchTab(t))
    }
    pub fn space_of_tab(&self, t: TabId) -> Result<SpaceId> {
        Ok(self.spaces[self.locate(t)?.0].id)
    }
    /// Read access that honours Space locking.
    pub fn tab(&self, t: TabId) -> Result<&Tab> {
        let (i, j) = self.locate(t)?;
        if self.spaces[i].locked {
            return Err(Error::SpaceLocked(self.spaces[i].id));
        }
        Ok(&self.spaces[i].tabs[j])
    }
    fn tab_mut(&mut self, t: TabId) -> Result<(&mut Space, usize)> {
        let (i, j) = self.locate(t)?;
        let sid = self.spaces[i].id;
        self.si_mut(sid)?;
        Ok((&mut self.spaces[i], j))
    }

    // ---------- spaces ----------
    pub fn create_space(&mut self, name: &str, icon: &str, color: &str) -> SpaceId {
        let id = self.id();
        let profile = self.profiles[0].id;
        self.spaces.push(Space {
            id,
            name: name.into(),
            icon: icon.into(),
            color: color.into(),
            profile,
            locked: false,
            archived: false,
            tabs: vec![],
            folders: vec![],
            active_tab: None,
            layout: None,
            saved_layouts: vec![],
            recently_closed: vec![],
            snapshots: vec![],
            setting_blocker: true,
        });
        id
    }
    pub fn create_profile(&mut self, name: &str) -> ProfileId {
        let id = self.id();
        self.profiles.push(Profile {
            id,
            name: name.into(),
        });
        id
    }
    pub fn set_space_profile(&mut self, s: SpaceId, p: ProfileId) -> Result<()> {
        let i = self.si_mut(s)?;
        if !self.profiles.iter().any(|x| x.id == p) {
            return Err(Error::Persist(format!("no such profile {p}")));
        }
        self.spaces[i].profile = p;
        Ok(())
    }
    pub fn switch_space(&mut self, s: SpaceId) -> Result<()> {
        let i = self.si(s)?;
        if self.spaces[i].archived {
            return Err(Error::SpaceArchived(s));
        }
        self.active_space = s;
        Ok(())
    }
    pub fn lock_space(&mut self, s: SpaceId) -> Result<()> {
        let i = self.si(s)?;
        self.spaces[i].locked = true;
        Ok(())
    }
    pub fn unlock_space(&mut self, s: SpaceId) -> Result<()> {
        let i = self.si(s)?;
        self.spaces[i].locked = false;
        Ok(())
    }
    pub fn archive_space(&mut self, s: SpaceId) -> Result<()> {
        let i = self.si_mut(s)?;
        if self.spaces.iter().filter(|x| !x.archived).count() <= 1 {
            return Err(Error::LastSpace);
        }
        self.spaces[i].archived = true;
        if self.active_space == s {
            self.active_space = self
                .spaces
                .iter()
                .find(|x| !x.archived)
                .map(|x| x.id)
                .unwrap();
        }
        Ok(())
    }
    pub fn restore_space(&mut self, s: SpaceId) -> Result<()> {
        let i = self.si(s)?;
        self.spaces[i].archived = false;
        Ok(())
    }
    pub fn rename_space(&mut self, s: SpaceId, name: &str) -> Result<()> {
        let i = self.si_mut(s)?;
        self.spaces[i].name = name.into();
        Ok(())
    }
    /// Duplicate a space with fresh tab ids. Locked spaces cannot be copied.
    pub fn duplicate_space(&mut self, s: SpaceId) -> Result<SpaceId> {
        let i = self.si(s)?;
        if self.spaces[i].locked {
            return Err(Error::SpaceLocked(s));
        }
        let mut copy = self.spaces[i].clone();
        copy.id = self.id();
        copy.name = format!("{} copy", copy.name);
        copy.layout = None;
        copy.saved_layouts.clear();
        copy.snapshots.clear();
        copy.recently_closed.clear();
        copy.active_tab = None;
        for t in &mut copy.tabs {
            t.id = self.id();
        }
        self.spaces.push(copy);
        Ok(self.spaces.last().unwrap().id)
    }
    pub fn search_spaces(&self, q: &str) -> Vec<SpaceId> {
        let q = q.to_lowercase();
        self.spaces
            .iter()
            .filter(|s| s.name.to_lowercase().contains(&q))
            .map(|s| s.id)
            .collect()
    }

    // ---------- tabs ----------
    fn new_tab(&mut self, url: &str, now: u64) -> Tab {
        Tab {
            id: self.id(),
            kind: TabKind::Web,
            url: url.into(),
            title: String::new(),
            pinned: false,
            folder: None,
            state: TabState::Active,
            last_active: now,
            audible: false,
            loading: false,
            history: vec![url.into()],
            history_index: 0,
        }
    }
    pub fn open_tab(&mut self, s: SpaceId, url: &str) -> Result<TabId> {
        let url = validate_url(url)?;
        let i = self.si_mut(s)?;
        let t = self.new_tab(&url, self.now);
        let id = t.id;
        self.spaces[i].tabs.push(t);
        self.spaces[i].active_tab = Some(id);
        self.touch_history(&url, "");
        Ok(id)
    }
    /// Open the built-in terminal as a tab (the toolbar's top-right button).
    pub fn open_terminal_tab(&mut self, s: SpaceId) -> Result<TabId> {
        let i = self.si_mut(s)?;
        let mut t = self.new_tab(TERMINAL_URL, self.now);
        t.kind = TabKind::Terminal;
        t.title = "Terminal".into();
        let id = t.id;
        self.spaces[i].tabs.push(t);
        self.spaces[i].active_tab = Some(id);
        Ok(id)
    }
    fn touch_history(&mut self, url: &str, title: &str) {
        self.library.history.retain(|(u, _)| u != url);
        self.library.history.push((url.into(), title.into()));
    }
    pub fn close_tab(&mut self, t: TabId) -> Result<()> {
        let now = self.now;
        let (sp, j) = self.tab_mut(t)?;
        let mut tab = sp.tabs.remove(j);
        tab.last_active = now;
        sp.recently_closed.push(tab);
        if sp.recently_closed.len() > RECENTLY_CLOSED_MAX {
            sp.recently_closed.remove(0);
        }
        if sp.active_tab == Some(t) {
            let next = j.min(sp.tabs.len().saturating_sub(1));
            sp.active_tab = sp.tabs.get(next).map(|x| x.id);
        }
        if let Some(l) = &mut sp.layout {
            if let Some(p) = l.panes.iter().position(|&x| x == t) {
                l.panes.remove(p);
                l.ratios = equal_ratios(l.panes.len());
                if l.orientation == Orientation::Grid && l.panes.len() != 4 {
                    l.orientation = Orientation::Horizontal;
                }
            }
            if l.panes.len() < 2 {
                sp.layout = None;
            }
        }
        Ok(())
    }
    pub fn reopen_closed_tab(&mut self, s: SpaceId) -> Result<TabId> {
        let i = self.si_mut(s)?;
        let mut tab = self.spaces[i]
            .recently_closed
            .pop()
            .ok_or(Error::NothingToRestore)?;
        tab.state = TabState::Active;
        tab.last_active = self.now;
        let id = tab.id;
        if tab
            .folder
            .is_some_and(|f| !self.spaces[i].folders.iter().any(|x| x.id == f))
        {
            tab.folder = None;
        }
        self.spaces[i].tabs.push(tab);
        self.spaces[i].active_tab = Some(id);
        Ok(id)
    }
    pub fn focus_tab(&mut self, t: TabId) -> Result<()> {
        let now = self.now;
        let (sp, j) = self.tab_mut(t)?;
        let sid = sp.id;
        sp.tabs[j].state = TabState::Active;
        sp.tabs[j].last_active = now;
        sp.active_tab = Some(t);
        self.switch_space(sid)
    }
    pub fn navigate(&mut self, t: TabId, url: &str) -> Result<()> {
        let url = validate_url(url)?;
        let (sp, j) = self.tab_mut(t)?;
        let tab = &mut sp.tabs[j];
        if tab.kind == TabKind::Terminal {
            return Err(Error::InvalidUrl("terminal tabs cannot navigate".into()));
        }
        tab.history.truncate(tab.history_index + 1);
        tab.history.push(url.clone());
        tab.history_index += 1;
        tab.url = url.clone();
        tab.title.clear();
        tab.state = TabState::Active;
        self.touch_history(&url, "");
        Ok(())
    }
    pub fn set_title(&mut self, t: TabId, title: &str) -> Result<()> {
        let (sp, j) = self.tab_mut(t)?;
        sp.tabs[j].title = title.into();
        let url = sp.tabs[j].url.clone();
        if let Some(h) = self.library.history.iter_mut().find(|(u, _)| *u == url) {
            h.1 = title.into();
        }
        Ok(())
    }
    pub fn go_back(&mut self, t: TabId) -> Result<bool> {
        let (sp, j) = self.tab_mut(t)?;
        let tab = &mut sp.tabs[j];
        if tab.history_index == 0 {
            return Ok(false);
        }
        tab.history_index -= 1;
        tab.url = tab.history[tab.history_index].clone();
        Ok(true)
    }
    pub fn go_forward(&mut self, t: TabId) -> Result<bool> {
        let (sp, j) = self.tab_mut(t)?;
        let tab = &mut sp.tabs[j];
        if tab.history_index + 1 >= tab.history.len() {
            return Ok(false);
        }
        tab.history_index += 1;
        tab.url = tab.history[tab.history_index].clone();
        Ok(true)
    }
    pub fn set_pinned(&mut self, t: TabId, pinned: bool) -> Result<()> {
        let (sp, j) = self.tab_mut(t)?;
        sp.tabs[j].pinned = pinned;
        // pinned tabs group first, stable
        sp.tabs.sort_by_key(|x| !x.pinned);
        Ok(())
    }
    pub fn duplicate_tab(&mut self, t: TabId) -> Result<TabId> {
        let id = self.id();
        let now = self.now;
        let (sp, j) = self.tab_mut(t)?;
        if sp.tabs[j].kind == TabKind::Terminal {
            // a duplicated terminal would be a new shell: must be an explicit user action
            return Err(Error::InvalidUrl(
                "terminal tabs cannot be duplicated".into(),
            ));
        }
        let mut copy = sp.tabs[j].clone();
        copy.id = id;
        copy.pinned = false;
        copy.state = TabState::Active;
        copy.last_active = now;
        sp.tabs.insert(j + 1, copy);
        sp.active_tab = Some(id);
        Ok(id)
    }
    /// Groups of tabs in a space that share a URL (fragment-insensitive).
    pub fn find_duplicates(&self, s: SpaceId) -> Result<Vec<Vec<TabId>>> {
        let tabs = self.space_tabs(s)?;
        let mut groups: Vec<(String, Vec<TabId>)> = Vec::new();
        for t in tabs {
            let key = t.url.split('#').next().unwrap_or("").to_string();
            match groups.iter_mut().find(|(k, _)| *k == key) {
                Some(g) => g.1.push(t.id),
                None => groups.push((key, vec![t.id])),
            }
        }
        Ok(groups
            .into_iter()
            .map(|g| g.1)
            .filter(|g| g.len() > 1)
            .collect())
    }
    pub fn move_tab_to_space(&mut self, t: TabId, dest: SpaceId) -> Result<()> {
        let (si, j) = self.locate(t)?;
        let src_id = self.spaces[si].id;
        self.si_mut(src_id)?;
        let di = self.si_mut(dest)?;
        if di == si {
            return Ok(());
        }
        let mut tab = self.spaces[si].tabs.remove(j);
        tab.folder = None;
        let src = &mut self.spaces[si];
        if src.active_tab == Some(t) {
            src.active_tab = src.tabs.last().map(|x| x.id);
        }
        if let Some(l) = &mut src.layout {
            l.panes.retain(|&p| p != t);
            l.ratios = equal_ratios(l.panes.len());
            if l.panes.len() < 2 {
                src.layout = None;
            }
        }
        self.spaces[di].tabs.push(tab);
        self.spaces[di].active_tab = Some(t);
        Ok(())
    }
    pub fn move_tabs_to_space(&mut self, tabs: &[TabId], dest: SpaceId) -> Result<()> {
        // validate everything first so a multi-select move is all-or-nothing
        self.si_mut(dest)?;
        for &t in tabs {
            let (i, _) = self.locate(t)?;
            let sid = self.spaces[i].id;
            self.si_mut(sid)?;
        }
        for &t in tabs {
            self.move_tab_to_space(t, dest)?;
        }
        Ok(())
    }
    /// Reorder within a space.
    pub fn move_tab_to_index(&mut self, t: TabId, index: usize) -> Result<()> {
        let (sp, j) = self.tab_mut(t)?;
        let tab = sp.tabs.remove(j);
        let idx = index.min(sp.tabs.len());
        sp.tabs.insert(idx, tab);
        Ok(())
    }
    pub fn create_folder(&mut self, s: SpaceId, name: &str) -> Result<FolderId> {
        let i = self.si_mut(s)?;
        let id = self.id();
        self.spaces[i].folders.push(Folder {
            id,
            name: name.into(),
        });
        Ok(id)
    }
    pub fn move_to_folder(&mut self, t: TabId, f: Option<FolderId>) -> Result<()> {
        let (sp, j) = self.tab_mut(t)?;
        if let Some(f) = f
            && !sp.folders.iter().any(|x| x.id == f)
        {
            return Err(Error::NoSuchFolder(f));
        }
        sp.tabs[j].folder = f;
        Ok(())
    }

    // ---------- lifecycle ----------
    pub fn sleep_tab(&mut self, t: TabId) -> Result<()> {
        let (sp, j) = self.tab_mut(t)?;
        sp.tabs[j].state = TabState::Sleeping;
        Ok(())
    }
    pub fn archive_tab(&mut self, t: TabId) -> Result<()> {
        let (sp, j) = self.tab_mut(t)?;
        sp.tabs[j].state = TabState::Archived;
        sp.tabs[j].pinned = false;
        Ok(())
    }
    pub fn restore_tab(&mut self, t: TabId) -> Result<()> {
        self.focus_tab(t)
    }

    /// Advance the clock and apply ACTIVE -> IDLE -> SLEEPING -> ARCHIVED aging.
    pub fn tick(&mut self, now: u64) {
        self.now = now.max(self.now);
        let cfg = self.lifecycle.clone();
        let cur = self.active_space;
        for sp in &mut self.spaces {
            let visible: Vec<TabId> = if sp.id == cur {
                sp.active_tab
                    .into_iter()
                    .chain(sp.layout.iter().flat_map(|l| l.panes.iter().copied()))
                    .collect()
            } else {
                vec![]
            };
            for t in &mut sp.tabs {
                if visible.contains(&t.id) || t.audible {
                    if t.state != TabState::Archived {
                        t.state = TabState::Active;
                        t.last_active = self.now;
                    }
                    continue;
                }
                let age = self.now.saturating_sub(t.last_active);
                let target = if age >= cfg.archive_after && !t.pinned {
                    TabState::Archived
                } else if age >= cfg.sleep_after {
                    TabState::Sleeping
                } else if age >= cfg.idle_after {
                    TabState::Idle
                } else {
                    TabState::Active
                };
                // states only move forward with time; waking is explicit
                if rank(target) > rank(t.state) {
                    t.state = target;
                }
            }
        }
    }

    // ---------- split view ----------
    pub fn set_split(
        &mut self,
        s: SpaceId,
        tabs: &[TabId],
        orientation: Orientation,
    ) -> Result<()> {
        let i = self.si_mut(s)?;
        if !(2..=4).contains(&tabs.len()) {
            return Err(Error::InvalidLayout("split view needs 2 to 4 panes"));
        }
        if orientation == Orientation::Grid && tabs.len() != 4 {
            return Err(Error::InvalidLayout("grid layout requires exactly 4 panes"));
        }
        for (k, t) in tabs.iter().enumerate() {
            if tabs[..k].contains(t) {
                return Err(Error::InvalidLayout("a tab can only occupy one pane"));
            }
            if !self.spaces[i].tabs.iter().any(|x| x.id == *t) {
                return Err(Error::NoSuchTab(*t));
            }
        }
        self.spaces[i].layout = Some(SplitLayout {
            orientation,
            panes: tabs.to_vec(),
            ratios: equal_ratios(tabs.len()),
        });
        for &t in tabs {
            if let Some(x) = self.spaces[i].tabs.iter_mut().find(|x| x.id == t) {
                x.state = TabState::Active;
                x.last_active = self.now;
            }
        }
        Ok(())
    }
    pub fn clear_split(&mut self, s: SpaceId) -> Result<()> {
        let i = self.si_mut(s)?;
        self.spaces[i].layout = None;
        Ok(())
    }
    /// Move the divider after pane `divider` by `delta` (fraction of total).
    pub fn resize_split(&mut self, s: SpaceId, divider: usize, delta: f32) -> Result<()> {
        let i = self.si_mut(s)?;
        let l = self.spaces[i]
            .layout
            .as_mut()
            .ok_or(Error::InvalidLayout("no split layout"))?;
        if l.orientation == Orientation::Grid {
            return Err(Error::InvalidLayout("grid panes are not resizable"));
        }
        if divider + 1 >= l.ratios.len() {
            return Err(Error::InvalidLayout("no such divider"));
        }
        const MIN: f32 = 0.1;
        let a =
            (l.ratios[divider] + delta).clamp(MIN, l.ratios[divider] + l.ratios[divider + 1] - MIN);
        let total = l.ratios[divider] + l.ratios[divider + 1];
        l.ratios[divider] = a;
        l.ratios[divider + 1] = total - a;
        Ok(())
    }
    pub fn reorder_split(&mut self, s: SpaceId, from: usize, to: usize) -> Result<()> {
        let i = self.si_mut(s)?;
        let l = self.spaces[i]
            .layout
            .as_mut()
            .ok_or(Error::InvalidLayout("no split layout"))?;
        if from >= l.panes.len() || to >= l.panes.len() {
            return Err(Error::InvalidLayout("pane index out of range"));
        }
        let p = l.panes.remove(from);
        l.panes.insert(to, p);
        Ok(())
    }
    pub fn save_layout(&mut self, s: SpaceId, name: &str) -> Result<()> {
        let i = self.si_mut(s)?;
        let l = self.spaces[i]
            .layout
            .clone()
            .ok_or(Error::InvalidLayout("no split layout"))?;
        self.spaces[i].saved_layouts.retain(|(n, _)| n != name);
        self.spaces[i].saved_layouts.push((name.into(), l));
        Ok(())
    }
    pub fn restore_layout(&mut self, s: SpaceId, name: &str) -> Result<()> {
        let i = self.si_mut(s)?;
        let l = self.spaces[i]
            .saved_layouts
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, l)| l.clone())
            .ok_or_else(|| Error::NoSuchLayout(name.into()))?;
        let panes: Vec<TabId> = l
            .panes
            .iter()
            .copied()
            .filter(|t| self.spaces[i].tabs.iter().any(|x| x.id == *t))
            .collect();
        if panes.len() < 2 {
            return Err(Error::InvalidLayout("saved layout's tabs no longer exist"));
        }
        let orientation = if panes.len() == l.panes.len() {
            l.orientation
        } else {
            Orientation::Horizontal
        };
        self.set_split(s, &panes, orientation)?;
        if panes.len() == l.panes.len() {
            self.spaces[i].layout.as_mut().unwrap().ratios = l.ratios;
        }
        Ok(())
    }

    // ---------- snapshots ----------
    pub fn create_snapshot(&mut self, s: SpaceId) -> Result<usize> {
        let i = self.si_mut(s)?;
        let sp = &self.spaces[i];
        let snap = Snapshot {
            taken_at: self.now,
            tabs: sp.tabs.clone(),
            folders: sp.folders.clone(),
            layout: sp.layout.clone(),
            active_tab: sp.active_tab,
        };
        self.spaces[i].snapshots.push(snap);
        Ok(self.spaces[i].snapshots.len() - 1)
    }
    pub fn restore_snapshot(&mut self, s: SpaceId, idx: usize) -> Result<()> {
        let i = self.si_mut(s)?;
        let snap = self.spaces[i]
            .snapshots
            .get(idx)
            .cloned()
            .ok_or(Error::NoSuchSnapshot(idx))?;
        let sp = &mut self.spaces[i];
        sp.tabs = snap.tabs;
        sp.folders = snap.folders;
        sp.layout = snap.layout;
        sp.active_tab = snap.active_tab;
        Ok(())
    }

    // ---------- peek / little window / links ----------
    pub fn peek(&mut self, from_tab: TabId, url: &str) -> Result<()> {
        let url = validate_url(url)?;
        let sid = self.space_of_tab(from_tab)?;
        self.si_mut(sid)?;
        let tab = self.new_tab(&url, self.now);
        self.peek = Some(Peek {
            tab,
            from_space: sid,
            from_tab,
        });
        Ok(())
    }
    /// Peek tabs are temporary: they only join a Space when explicitly committed.
    pub fn commit_peek(&mut self, mode: PeekCommit) -> Result<TabId> {
        let p = self.peek.clone().ok_or(Error::NoPeek)?;
        let i = self.si_mut(p.from_space)?;
        let id = p.tab.id;
        self.spaces[i].tabs.push(p.tab);
        self.spaces[i].active_tab = Some(id);
        if mode == PeekCommit::Split {
            let base = if self.spaces[i].tabs.iter().any(|x| x.id == p.from_tab) {
                p.from_tab
            } else {
                id
            };
            if base != id {
                self.set_split(p.from_space, &[base, id], Orientation::Horizontal)?;
            }
        }
        self.peek = None;
        Ok(id)
    }
    pub fn dismiss_peek(&mut self) {
        self.peek = None;
    }
    pub fn open_little_window(
        &mut self,
        url: &str,
        space: Option<SpaceId>,
        always_on_top: bool,
    ) -> Result<()> {
        let url = validate_url(url)?;
        if let Some(s) = space {
            self.space(s)?;
        }
        let tab = self.new_tab(&url, self.now);
        self.little_window = Some(LittleWindow {
            tab,
            always_on_top,
            space,
        });
        Ok(())
    }
    pub fn close_little_window(&mut self) {
        self.little_window = None;
    }
    pub fn open_link(&mut self, from_tab: TabId, url: &str, action: LinkAction) -> Result<()> {
        let sid = self.space_of_tab(from_tab)?;
        match action {
            LinkAction::Open => {
                self.open_tab(sid, url)?;
            }
            LinkAction::Peek => self.peek(from_tab, url)?,
            LinkAction::Split => {
                let t = self.open_tab(sid, url)?;
                self.set_split(sid, &[from_tab, t], Orientation::Horizontal)?;
            }
            LinkAction::LittleWindow => self.open_little_window(url, Some(sid), false)?,
            LinkAction::OtherSpace(dest) => {
                self.open_tab(dest, url)?;
            }
        }
        Ok(())
    }
}

fn rank(s: TabState) -> u8 {
    match s {
        TabState::Active => 0,
        TabState::Idle => 1,
        TabState::Sleeping => 2,
        TabState::Archived => 3,
    }
}

pub fn equal_ratios(n: usize) -> Vec<f32> {
    if n == 0 {
        vec![]
    } else {
        vec![1.0 / n as f32; n]
    }
}

#[cfg(test)]
mod tests;
