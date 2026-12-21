//! Level-4 computer use. Completely separate from browser access: every action
//! needs its own capability, and app/filesystem actions are additionally scoped
//! to the allow-lists the user approved. Platform backends implement
//! `ComputerBackend`; nothing reaches a backend without passing `authorize`.

use crate::host::{ApiError, ApiResult, Host, Scope};
use crate::permissions::{Capability as C, Grant};
use crate::sessions::Denied;

#[derive(Debug, Clone, PartialEq)]
pub enum ComputerAction {
    MouseMove { x: i32, y: i32 },
    MouseClick { x: i32, y: i32, button: String },
    TypeText(String),
    KeyPress(String),
    OpenApp(String),
    Window { app: String, action: String },
    ReadFile(String),
    WriteFile { path: String, contents: String },
}

pub trait ComputerBackend {
    fn perform(&mut self, action: &ComputerAction) -> Result<String, String>;
}

/// Used when the platform layer is not built in: always refuses honestly.
pub struct NullBackend;
impl ComputerBackend for NullBackend {
    fn perform(&mut self, _: &ComputerAction) -> Result<String, String> {
        Err("no platform backend is available in this build".into())
    }
}

fn path_within(path: &str, root: &str) -> bool {
    let norm = |p: &str| -> Option<Vec<String>> {
        if !(p.starts_with('/') || p.chars().nth(1) == Some(':')) {
            return None; // must be absolute
        }
        let mut out = vec![];
        for seg in p.split(['/', '\\']) {
            match seg {
                "" | "." => {}
                ".." => return None, // never resolve traversal: refuse outright
                s => out.push(s.to_string()),
            }
        }
        Some(out)
    };
    match (norm(path), norm(root)) {
        (Some(p), Some(r)) => !r.is_empty() && p.len() >= r.len() && p[..r.len()] == r[..],
        _ => false,
    }
}

pub fn authorize(grant: &Grant, a: &ComputerAction) -> Result<(), Denied> {
    let need = |c: C| {
        if grant.allows(c) {
            Ok(())
        } else {
            Err(Denied::MissingCapability(c))
        }
    };
    match a {
        ComputerAction::MouseMove { .. }
        | ComputerAction::MouseClick { .. }
        | ComputerAction::TypeText(_)
        | ComputerAction::KeyPress(_) => need(C::OsInput),
        ComputerAction::OpenApp(app) => {
            need(C::OsApps)?;
            grant.apps.contains(app).then_some(()).ok_or(Denied::Policy(
                "application was not approved for this session",
            ))
        }
        ComputerAction::Window { app, .. } => {
            need(C::OsWindows)?;
            grant.apps.contains(app).then_some(()).ok_or(Denied::Policy(
                "application was not approved for this session",
            ))
        }
        ComputerAction::ReadFile(p) | ComputerAction::WriteFile { path: p, .. } => {
            need(C::OsFilesystem)?;
            grant
                .fs_roots
                .iter()
                .any(|r| path_within(p, r))
                .then_some(())
                .ok_or(Denied::Policy(
                    "path is outside the folders approved for this session",
                ))
        }
    }
}

fn tool_name(a: &ComputerAction) -> &'static str {
    match a {
        ComputerAction::MouseMove { .. } => "computer_mouse_move",
        ComputerAction::MouseClick { .. } => "computer_mouse_click",
        ComputerAction::TypeText(_) => "computer_type",
        ComputerAction::KeyPress(_) => "computer_key",
        ComputerAction::OpenApp(_) => "computer_open_app",
        ComputerAction::Window { .. } => "computer_window",
        ComputerAction::ReadFile(_) => "computer_read_file",
        ComputerAction::WriteFile { .. } => "computer_write_file",
    }
}

impl Host {
    pub fn computer_action(
        &mut self,
        token: &str,
        now: u64,
        action: &ComputerAction,
        backend: &mut dyn ComputerBackend,
    ) -> ApiResult<String> {
        let caps: &[C] = match action {
            ComputerAction::OpenApp(_) => &[C::OsApps],
            ComputerAction::Window { .. } => &[C::OsWindows],
            ComputerAction::ReadFile(_) | ComputerAction::WriteFile { .. } => &[C::OsFilesystem],
            _ => &[C::OsInput],
        };
        self.run(
            token,
            now,
            tool_name(action),
            caps,
            Scope::Global,
            |h, sid| {
                let grant = h.ai.session_by_id(sid).unwrap().grant.clone();
                authorize(&grant, action)?;
                backend.perform(action).map_err(ApiError::Page)
            },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::{Host, MapSource};
    use crate::permissions::Level;
    use crate::sessions::AgentKind;
    use luno_browser::Browser;

    #[derive(Default)]
    struct Rec(Vec<ComputerAction>);
    impl ComputerBackend for Rec {
        fn perform(&mut self, a: &ComputerAction) -> Result<String, String> {
            self.0.push(a.clone());
            Ok("done".into())
        }
    }

    fn host() -> Host {
        Host::new(Browser::new("me"), Box::new(MapSource::default()))
    }

    #[test]
    fn browser_level_agent_never_reaches_the_backend() {
        let mut h = host();
        let t = h.ai.start_session(
            "a",
            AgentKind::Local,
            Grant::for_level(Level::Computer),
            0,
            600,
        );
        let mut b = Rec::default();
        for a in [
            ComputerAction::MouseClick {
                x: 1,
                y: 1,
                button: "left".into(),
            },
            ComputerAction::TypeText("rm -rf /".into()),
            ComputerAction::OpenApp("Safari".into()),
            ComputerAction::ReadFile("/etc/passwd".into()),
        ] {
            assert!(h.computer_action(&t, 1, &a, &mut b).is_err());
        }
        assert!(b.0.is_empty());
    }

    #[test]
    fn scoped_grants() {
        let mut h = host();
        let mut g = Grant::from_caps([C::OsApps, C::OsFilesystem, C::OsInput, C::OsWindows]);
        g.apps.insert("Safari".into());
        g.fs_roots.push("/home/me/Downloads".into());
        let t = h.ai.start_session("a", AgentKind::Local, g, 0, 600);
        let mut b = Rec::default();
        assert!(
            h.computer_action(&t, 1, &ComputerAction::OpenApp("Safari".into()), &mut b)
                .is_ok()
        );
        assert!(
            h.computer_action(&t, 1, &ComputerAction::OpenApp("Terminal".into()), &mut b)
                .is_err()
        );
        assert!(
            h.computer_action(
                &t,
                1,
                &ComputerAction::Window {
                    app: "Mail".into(),
                    action: "close".into()
                },
                &mut b
            )
            .is_err()
        );
        assert!(
            h.computer_action(
                &t,
                1,
                &ComputerAction::ReadFile("/home/me/Downloads/a.txt".into()),
                &mut b
            )
            .is_ok()
        );
        for bad in [
            "/home/me/Downloads/../.ssh/id_rsa",
            "/home/me/DownloadsEvil/x",
            "/home/me/.ssh/id_rsa",
            "relative/path",
            "/home/me",
        ] {
            assert!(
                h.computer_action(&t, 1, &ComputerAction::ReadFile(bad.into()), &mut b)
                    .is_err(),
                "{bad}"
            );
        }
        assert!(
            h.computer_action(&t, 1, &ComputerAction::KeyPress("Enter".into()), &mut b)
                .is_ok()
        );
        assert_eq!(b.0.len(), 3, "only authorized actions reached the backend");
    }

    #[test]
    fn expired_or_revoked_sessions_stop_computer_control() {
        let mut h = host();
        let t =
            h.ai.start_session("a", AgentKind::Local, Grant::from_caps([C::OsInput]), 0, 60);
        let mut b = Rec::default();
        let a = ComputerAction::KeyPress("a".into());
        assert!(h.computer_action(&t, 59, &a, &mut b).is_ok());
        assert!(h.computer_action(&t, 60, &a, &mut b).is_err());
        let id = h.ai.session(&t).unwrap().id;
        h.ai.revoke(id);
        assert!(h.computer_action(&t, 1, &a, &mut b).is_err());
        assert_eq!(b.0.len(), 1);
    }

    #[test]
    fn null_backend_refuses() {
        let mut h = host();
        let t =
            h.ai.start_session("a", AgentKind::Local, Grant::from_caps([C::OsInput]), 0, 60);
        assert!(
            h.computer_action(
                &t,
                1,
                &ComputerAction::KeyPress("a".into()),
                &mut NullBackend
            )
            .is_err()
        );
    }
}
