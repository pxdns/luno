//! Workspace (de)serialization. Round-trips everything needed to restore a session.

use crate::*;
use luno_json::Json;

fn state_str(s: TabState) -> &'static str {
    match s {
        TabState::Active => "active",
        TabState::Idle => "idle",
        TabState::Sleeping => "sleeping",
        TabState::Archived => "archived",
    }
}
fn parse_state(s: &str) -> TabState {
    match s {
        "idle" => TabState::Idle,
        "sleeping" => TabState::Sleeping,
        "archived" => TabState::Archived,
        _ => TabState::Active,
    }
}

fn tab_json(t: &Tab) -> Json {
    Json::obj([
        ("id", t.id.into()),
        (
            "kind",
            if t.kind == TabKind::Terminal {
                "terminal"
            } else {
                "web"
            }
            .into(),
        ),
        ("url", t.url.as_str().into()),
        ("title", t.title.as_str().into()),
        ("pinned", t.pinned.into()),
        ("folder", t.folder.into()),
        ("state", state_str(t.state).into()),
        ("last_active", t.last_active.into()),
        (
            "history",
            Json::arr(t.history.iter().map(|h| h.as_str().into())),
        ),
        ("history_index", t.history_index.into()),
    ])
}
fn layout_json(l: &SplitLayout) -> Json {
    Json::obj([
        (
            "orientation",
            match l.orientation {
                Orientation::Horizontal => "horizontal",
                Orientation::Vertical => "vertical",
                Orientation::Grid => "grid",
            }
            .into(),
        ),
        ("panes", Json::arr(l.panes.iter().map(|&p| p.into()))),
        (
            "ratios",
            Json::arr(l.ratios.iter().map(|&r| Json::Num(r as f64))),
        ),
    ])
}
fn folder_json(f: &Folder) -> Json {
    Json::obj([("id", f.id.into()), ("name", f.name.as_str().into())])
}

fn bad<T>(m: &str) -> Result<T> {
    Err(Error::Persist(m.into()))
}
fn u64f(j: &Json, k: &str) -> Result<u64> {
    j.get(k)
        .and_then(Json::as_u64)
        .ok_or_else(|| Error::Persist(format!("missing/invalid {k}")))
}
fn strf(j: &Json, k: &str) -> Result<String> {
    j.str_field(k)
        .map(String::from)
        .ok_or_else(|| Error::Persist(format!("missing/invalid {k}")))
}
fn arrf<'a>(j: &'a Json, k: &str) -> Result<&'a [Json]> {
    j.get(k)
        .and_then(Json::as_array)
        .ok_or_else(|| Error::Persist(format!("missing/invalid {k}")))
}

fn tab_from(j: &Json) -> Result<Tab> {
    let url = strf(j, "url")?;
    let history: Vec<String> = arrf(j, "history")?
        .iter()
        .filter_map(|h| h.as_str().map(String::from))
        .collect();
    let hi = u64f(j, "history_index")? as usize;
    if history.is_empty() || hi >= history.len() {
        return bad("tab history index out of range");
    }
    let kind = if j.str_field("kind") == Some("terminal") {
        TabKind::Terminal
    } else {
        TabKind::Web
    };
    if kind == TabKind::Web {
        validate_url(&url)?;
    } else if url != TERMINAL_URL {
        return bad("terminal tab with foreign url");
    }
    Ok(Tab {
        kind,
        id: u64f(j, "id")?,
        url,
        title: strf(j, "title")?,
        pinned: j.get("pinned").and_then(Json::as_bool).unwrap_or(false),
        folder: j.get("folder").and_then(Json::as_u64),
        state: parse_state(j.str_field("state").unwrap_or("active")),
        last_active: u64f(j, "last_active")?,
        audible: false,
        loading: false,
        history,
        history_index: hi,
    })
}
fn layout_from(j: &Json) -> Result<SplitLayout> {
    let orientation = match j.str_field("orientation") {
        Some("horizontal") => Orientation::Horizontal,
        Some("vertical") => Orientation::Vertical,
        Some("grid") => Orientation::Grid,
        _ => return bad("bad orientation"),
    };
    let panes: Vec<TabId> = arrf(j, "panes")?.iter().filter_map(Json::as_u64).collect();
    let ratios: Vec<f32> = arrf(j, "ratios")?
        .iter()
        .filter_map(|r| r.as_f64().map(|x| x as f32))
        .collect();
    if !(2..=4).contains(&panes.len()) || ratios.len() != panes.len() {
        return bad("bad layout");
    }
    Ok(SplitLayout {
        orientation,
        panes,
        ratios,
    })
}
fn folder_from(j: &Json) -> Result<Folder> {
    Ok(Folder {
        id: u64f(j, "id")?,
        name: strf(j, "name")?,
    })
}

impl Browser {
    pub fn to_json(&self) -> Json {
        let spaces = self.spaces.iter().map(|s| {
            Json::obj([
                ("id", s.id.into()),
                ("name", s.name.as_str().into()),
                ("icon", s.icon.as_str().into()),
                ("color", s.color.as_str().into()),
                ("profile", s.profile.into()),
                ("locked", s.locked.into()),
                ("archived", s.archived.into()),
                ("tabs", Json::arr(s.tabs.iter().map(tab_json))),
                ("folders", Json::arr(s.folders.iter().map(folder_json))),
                ("active_tab", s.active_tab.into()),
                ("layout", s.layout.as_ref().map_or(Json::Null, layout_json)),
                (
                    "saved_layouts",
                    Json::arr(s.saved_layouts.iter().map(|(n, l)| {
                        Json::obj([("name", n.as_str().into()), ("layout", layout_json(l))])
                    })),
                ),
            ])
        });
        Json::obj([
            ("version", 1u64.into()),
            ("active_space", self.active_space.into()),
            ("next_id", self.next_id.into()),
            ("now", self.now.into()),
            ("blocker_enabled", self.blocker_enabled.into()),
            (
                "profiles",
                Json::arr(
                    self.profiles.iter().map(|p| {
                        Json::obj([("id", p.id.into()), ("name", p.name.as_str().into())])
                    }),
                ),
            ),
            ("spaces", Json::arr(spaces)),
        ])
    }

    /// Restores a workspace, validating referential integrity so a corrupt or
    /// hostile file cannot produce a browser in an inconsistent state.
    pub fn from_json(j: &Json) -> Result<Browser> {
        if u64f(j, "version")? != 1 {
            return bad("unsupported version");
        }
        let profiles: Vec<Profile> = arrf(j, "profiles")?
            .iter()
            .map(|p| {
                Ok(Profile {
                    id: u64f(p, "id")?,
                    name: strf(p, "name")?,
                })
            })
            .collect::<Result<_>>()?;
        if profiles.is_empty() {
            return bad("no profiles");
        }
        let mut spaces = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for s in arrf(j, "spaces")? {
            let tabs: Vec<Tab> = arrf(s, "tabs")?
                .iter()
                .map(tab_from)
                .collect::<Result<_>>()?;
            let folders: Vec<Folder> = arrf(s, "folders")?
                .iter()
                .map(folder_from)
                .collect::<Result<_>>()?;
            for t in &tabs {
                if !seen.insert(t.id) {
                    return bad("duplicate tab id");
                }
                if t.folder.is_some_and(|f| !folders.iter().any(|x| x.id == f)) {
                    return bad("tab references missing folder");
                }
            }
            let active_tab = s.get("active_tab").and_then(Json::as_u64);
            if active_tab.is_some_and(|a| !tabs.iter().any(|t| t.id == a)) {
                return bad("active tab missing");
            }
            let layout = match s.get("layout") {
                Some(Json::Null) | None => None,
                Some(l) => Some(layout_from(l)?),
            };
            if layout
                .as_ref()
                .is_some_and(|l| l.panes.iter().any(|p| !tabs.iter().any(|t| t.id == *p)))
            {
                return bad("layout references missing tab");
            }
            let saved_layouts = arrf(s, "saved_layouts")?
                .iter()
                .map(|e| {
                    Ok((
                        strf(e, "name")?,
                        layout_from(e.get("layout").ok_or(Error::Persist("layout".into()))?)?,
                    ))
                })
                .collect::<Result<Vec<_>>>()?;
            let profile = u64f(s, "profile")?;
            if !profiles.iter().any(|p| p.id == profile) {
                return bad("space references missing profile");
            }
            spaces.push(Space {
                id: u64f(s, "id")?,
                name: strf(s, "name")?,
                icon: strf(s, "icon")?,
                color: strf(s, "color")?,
                profile,
                locked: s.get("locked").and_then(Json::as_bool).unwrap_or(false),
                archived: s.get("archived").and_then(Json::as_bool).unwrap_or(false),
                tabs,
                folders,
                active_tab,
                layout,
                saved_layouts,
                recently_closed: vec![],
                snapshots: vec![],
                setting_blocker: true,
            });
        }
        let active_space = u64f(j, "active_space")?;
        if !spaces.iter().any(|s| s.id == active_space && !s.archived) {
            return bad("active space missing");
        }
        let max_id = spaces
            .iter()
            .flat_map(|s| {
                s.tabs
                    .iter()
                    .map(|t| t.id)
                    .chain(s.folders.iter().map(|f| f.id))
                    .chain([s.id])
            })
            .chain(profiles.iter().map(|p| p.id))
            .max()
            .unwrap_or(0);
        Ok(Browser {
            profiles,
            spaces,
            active_space,
            peek: None,
            little_window: None,
            library: Library::default(),
            lifecycle: LifecycleConfig::default(),
            blocker_enabled: j
                .get("blocker_enabled")
                .and_then(Json::as_bool)
                .unwrap_or(true),
            next_id: u64f(j, "next_id")?.max(max_id), // `next_id` is the last issued id
            now: u64f(j, "now")?,
        })
    }

    pub fn save_workspace(&self) -> String {
        self.to_json().to_string()
    }
    pub fn restore_workspace(src: &str) -> Result<Browser> {
        let j = Json::parse(src).map_err(|e| Error::Persist(e.to_string()))?;
        Browser::from_json(&j)
    }
}
