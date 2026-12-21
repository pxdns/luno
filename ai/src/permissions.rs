//! Capability model. There is exactly one security model: MCP, the native
//! automation API and web-originated requests all go through `Grant`.

use luno_browser::SpaceId;
use std::collections::BTreeSet;
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Level {
    /// Level 0: no AI access.
    None = 0,
    /// Level 1: read-only.
    ReadOnly = 1,
    /// Level 2: browser interaction.
    Interact = 2,
    /// Level 3: sensitive browser actions (each needs its own grant).
    Sensitive = 3,
    /// Level 4: computer control (each needs its own grant + separate confirmation).
    Computer = 4,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Capability {
    // Level 1
    ReadTabs,
    ReadPage,
    Screenshot,
    // Level 2
    Navigate,
    Interact,
    ManageTabs,
    ManageSpaces,
    Workspace,
    // Level 3
    Downloads,
    Uploads,
    Clipboard,
    FileSelect,
    Auth,
    // Level 4
    OsInput,
    OsApps,
    OsWindows,
    OsFilesystem,
    /// The built-in terminal is a shell on the user's machine.
    Terminal,
}

impl Capability {
    pub const ALL: [Capability; 18] = [
        Capability::ReadTabs,
        Capability::ReadPage,
        Capability::Screenshot,
        Capability::Navigate,
        Capability::Interact,
        Capability::ManageTabs,
        Capability::ManageSpaces,
        Capability::Workspace,
        Capability::Downloads,
        Capability::Uploads,
        Capability::Clipboard,
        Capability::FileSelect,
        Capability::Auth,
        Capability::OsInput,
        Capability::OsApps,
        Capability::OsWindows,
        Capability::OsFilesystem,
        Capability::Terminal,
    ];
    pub fn level(self) -> Level {
        use Capability::*;
        match self {
            ReadTabs | ReadPage | Screenshot => Level::ReadOnly,
            Navigate | Interact | ManageTabs | ManageSpaces | Workspace => Level::Interact,
            Downloads | Uploads | Clipboard | FileSelect | Auth => Level::Sensitive,
            OsInput | OsApps | OsWindows | OsFilesystem | Terminal => Level::Computer,
        }
    }
    pub fn name(self) -> &'static str {
        use Capability::*;
        match self {
            ReadTabs => "read_tabs",
            ReadPage => "read_page",
            Screenshot => "screenshot",
            Navigate => "navigate",
            Interact => "interact",
            ManageTabs => "manage_tabs",
            ManageSpaces => "manage_spaces",
            Workspace => "workspace",
            Downloads => "downloads",
            Uploads => "uploads",
            Clipboard => "clipboard",
            FileSelect => "file_select",
            Auth => "auth",
            OsInput => "os_input",
            OsApps => "os_apps",
            OsWindows => "os_windows",
            OsFilesystem => "os_filesystem",
            Terminal => "terminal",
        }
    }
    pub fn label(self) -> &'static str {
        use Capability::*;
        match self {
            ReadTabs => "Read tabs",
            ReadPage => "Read pages",
            Screenshot => "Take screenshots",
            Navigate => "Navigate pages",
            Interact => "Click and type",
            ManageTabs => "Open and close tabs",
            ManageSpaces => "Use Spaces",
            Workspace => "Save and restore workspaces",
            Downloads => "Downloads",
            Uploads => "Upload files",
            Clipboard => "Clipboard",
            FileSelect => "File selection",
            Auth => "Authentication flows",
            OsInput => "Control mouse and keyboard",
            OsApps => "Open applications",
            OsWindows => "Interact with windows",
            OsFilesystem => "Filesystem",
            Terminal => "Use the built-in terminal",
        }
    }
    pub fn parse(s: &str) -> Option<Capability> {
        Capability::ALL.into_iter().find(|c| c.name() == s)
    }
}
impl fmt::Display for Capability {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.name())
    }
}

/// What a session may do. Levels 3 and 4 are never implied by anything.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Grant {
    caps: BTreeSet<Capability>,
    /// `None` = every unlocked Space; `Some` = only these.
    pub spaces: Option<BTreeSet<SpaceId>>,
    /// Allow-list for `OsApps` (exact application names).
    pub apps: BTreeSet<String>,
    /// Allow-list of directory prefixes for `OsFilesystem`.
    pub fs_roots: Vec<String>,
}

impl Grant {
    pub fn none() -> Grant {
        Grant::default()
    }
    /// Grant for a level. Level 3/4 *do not* add their capabilities: those
    /// must be added one at a time with `with`.
    pub fn for_level(level: Level) -> Grant {
        let caps = Capability::ALL
            .into_iter()
            .filter(|c| c.level() <= level.min(Level::Interact))
            .collect();
        Grant {
            caps,
            ..Default::default()
        }
    }
    pub fn with(mut self, c: Capability) -> Grant {
        self.caps.insert(c);
        self
    }
    pub fn from_caps(caps: impl IntoIterator<Item = Capability>) -> Grant {
        Grant {
            caps: caps.into_iter().collect(),
            ..Default::default()
        }
    }
    pub fn allows(&self, c: Capability) -> bool {
        self.caps.contains(&c)
    }
    pub fn caps(&self) -> impl Iterator<Item = Capability> + '_ {
        self.caps.iter().copied()
    }
    pub fn highest_level(&self) -> Level {
        self.caps
            .iter()
            .map(|c| c.level())
            .max()
            .unwrap_or(Level::None)
    }
    pub fn space_in_scope(&self, s: SpaceId) -> bool {
        self.spaces.as_ref().is_none_or(|set| set.contains(&s))
    }
    pub fn is_subset_of(&self, other: &Grant) -> bool {
        self.caps.is_subset(&other.caps)
    }
}

/// Render the permission prompt shown to the user (UI layers draw this model).
pub fn render_prompt(agent: &str, requested: &Grant) -> String {
    let mut out = format!("{agent} wants to control luno\n");
    let sections: [(&str, &[Capability]); 3] = [
        (
            "Browser access",
            &[
                Capability::ReadTabs,
                Capability::ReadPage,
                Capability::Screenshot,
                Capability::Navigate,
                Capability::Interact,
                Capability::ManageTabs,
                Capability::ManageSpaces,
                Capability::Workspace,
            ],
        ),
        (
            "Sensitive actions",
            &[
                Capability::Downloads,
                Capability::Uploads,
                Capability::Clipboard,
                Capability::FileSelect,
                Capability::Auth,
            ],
        ),
        (
            "Computer access",
            &[
                Capability::OsInput,
                Capability::OsApps,
                Capability::OsWindows,
                Capability::OsFilesystem,
                Capability::Terminal,
            ],
        ),
    ];
    for (title, caps) in sections {
        let shown: Vec<_> = caps.iter().filter(|c| requested.allows(**c)).collect();
        if shown.is_empty() {
            continue;
        }
        out.push_str(title);
        out.push('\n');
        for c in shown {
            out.push_str(&format!("  ○ {}\n", c.label()));
        }
    }
    out.push_str("[ Deny ]  [ Allow ]\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_do_not_imply_sensitive_or_computer() {
        let g = Grant::for_level(Level::Computer);
        for c in Capability::ALL {
            assert_eq!(g.allows(c), c.level() <= Level::Interact, "{c}");
        }
        assert!(!Grant::for_level(Level::None).allows(Capability::ReadTabs));
        assert!(Grant::for_level(Level::ReadOnly).allows(Capability::ReadPage));
        assert!(!Grant::for_level(Level::ReadOnly).allows(Capability::Interact));
    }

    #[test]
    fn names_roundtrip() {
        for c in Capability::ALL {
            assert_eq!(Capability::parse(c.name()), Some(c));
        }
        assert_eq!(Capability::parse("root"), None);
    }

    #[test]
    fn prompt_lists_exactly_requested() {
        let g = Grant::for_level(Level::Interact).with(Capability::Terminal);
        let p = render_prompt("Claude", &g);
        assert!(p.contains("Claude wants to control luno"));
        assert!(p.contains("Click and type") && p.contains("Use the built-in terminal"));
        assert!(!p.contains("Clipboard") && !p.contains("Sensitive actions"));
    }
}
