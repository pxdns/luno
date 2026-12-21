//! ⌘K command bar: one ranked list across commands, tabs, Spaces, bookmarks,
//! history and settings. Tabs in locked Spaces are never searchable.

use crate::{Browser, SpaceId, TabId};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    NewTab,
    NewTerminal,
    NewSpace,
    SwitchSpace,
    MoveTab,
    PinTab,
    SplitView,
    Peek,
    LittleWindow,
    ArchiveTab,
    SleepTab,
    RestoreTab,
    RestoreSpace,
    ToggleBlocker,
    OpenDevTools,
    OpenDownloads,
    OpenExtensions,
    Settings,
}

pub const COMMANDS: &[(Command, &str)] = &[
    (Command::NewTab, "New Tab"),
    (Command::NewTerminal, "New Terminal"),
    (Command::NewSpace, "New Space"),
    (Command::SwitchSpace, "Switch Space"),
    (Command::MoveTab, "Move Tab"),
    (Command::PinTab, "Pin Tab"),
    (Command::SplitView, "Split View"),
    (Command::Peek, "Peek"),
    (Command::LittleWindow, "Little Window"),
    (Command::ArchiveTab, "Archive Tab"),
    (Command::SleepTab, "Sleep Tab"),
    (Command::RestoreTab, "Restore Tab"),
    (Command::RestoreSpace, "Restore Space"),
    (Command::ToggleBlocker, "Toggle Blocker"),
    (Command::OpenDevTools, "Open DevTools"),
    (Command::OpenDownloads, "Open Downloads"),
    (Command::OpenExtensions, "Open Extensions"),
    (Command::Settings, "Settings"),
];

pub const SETTINGS: &[&str] = &[
    "Appearance",
    "Privacy & Blocking",
    "AI & Automation",
    "Profiles",
    "Search",
    "Shortcuts",
];

#[derive(Debug, Clone, PartialEq)]
pub enum Target {
    Command(Command),
    Tab(SpaceId, TabId),
    Space(SpaceId),
    Bookmark(String),
    History(String),
    Setting(&'static str),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Hit {
    pub target: Target,
    pub title: String,
    pub subtitle: String,
    pub score: i32,
}

/// Subsequence match, case-insensitive. Higher is better; `None` = no match.
pub fn fuzzy(query: &str, text: &str) -> Option<i32> {
    let q: Vec<char> = query
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    if q.is_empty() {
        return Some(0);
    }
    let t: Vec<char> = text.to_lowercase().chars().collect();
    let (mut qi, mut score, mut last) = (0, 0i32, None::<usize>);
    for (i, &c) in t.iter().enumerate() {
        if qi < q.len() && c == q[qi] {
            score += 10;
            if i == 0 || !t[i - 1].is_alphanumeric() {
                score += 15; // word start
            }
            if last == Some(i.wrapping_sub(1)) {
                score += 8; // consecutive
            } else if let Some(l) = last {
                score -= (i - l - 1).min(10) as i32;
            }
            last = Some(i);
            qi += 1;
        }
    }
    if qi < q.len() {
        return None;
    }
    if t.iter()
        .collect::<String>()
        .starts_with(&q.iter().collect::<String>())
    {
        score += 40;
    }
    score -= (t.len() as i32 - q.len() as i32).min(30) / 3; // prefer shorter
    Some(score)
}

pub fn search(b: &Browser, query: &str, limit: usize) -> Vec<Hit> {
    let mut hits = Vec::new();
    let mut push = |target, title: &str, sub: &str, base: i32| {
        if let Some(s) = fuzzy(query, title).or_else(|| fuzzy(query, sub).map(|s| s - 20)) {
            hits.push(Hit {
                target,
                title: title.into(),
                subtitle: sub.into(),
                score: s + base,
            });
        }
    };
    for (c, name) in COMMANDS {
        push(Target::Command(*c), name, "Command", 5);
    }
    for s in b.spaces.iter().filter(|s| !s.archived) {
        push(Target::Space(s.id), &s.name, "Space", 3);
        if s.locked {
            continue; // locked Spaces expose only their name
        }
        for t in &s.tabs {
            let title = if t.title.is_empty() { &t.url } else { &t.title };
            push(Target::Tab(s.id, t.id), title, &t.url, 0);
        }
    }
    for (u, t) in &b.library.bookmarks {
        push(
            Target::Bookmark(u.clone()),
            if t.is_empty() { u } else { t },
            u,
            1,
        );
    }
    for (u, t) in b.library.history.iter().rev().take(500) {
        push(
            Target::History(u.clone()),
            if t.is_empty() { u } else { t },
            u,
            -2,
        );
    }
    for s in SETTINGS {
        push(Target::Setting(s), s, "Setting", 0);
    }
    hits.sort_by(|a, b| b.score.cmp(&a.score).then(a.title.cmp(&b.title)));
    hits.truncate(limit);
    hits
}
