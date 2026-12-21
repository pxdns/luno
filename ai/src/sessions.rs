//! Agent sessions, capability tokens and the approval broker.

use crate::permissions::{Capability, Grant, Level, render_prompt};
use luno_browser::SpaceId;
use luno_security::Origin;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Denied {
    UnknownToken,
    Revoked,
    Expired,
    MissingCapability(Capability),
    SpaceNotInScope(SpaceId),
    SpaceLocked(SpaceId),
    /// Tab-scoped calls: the tab is missing, locked or out of scope. Deliberately
    /// indistinguishable so ids inside locked Spaces cannot be probed.
    Inaccessible,
    Policy(&'static str),
}
impl std::fmt::Display for Denied {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Denied::UnknownToken => f.write_str("unknown or malformed session token"),
            Denied::Revoked => f.write_str("session was revoked by the user"),
            Denied::Expired => f.write_str("session expired"),
            Denied::MissingCapability(c) => {
                write!(f, "permission denied: capability `{c}` was not granted")
            }
            Denied::SpaceNotInScope(s) => write!(
                f,
                "permission denied: space {s} is outside this session's scope"
            ),
            Denied::SpaceLocked(s) => write!(f, "permission denied: space {s} is locked"),
            Denied::Inaccessible => {
                f.write_str("permission denied: tab not found or not accessible to this session")
            }
            Denied::Policy(m) => write!(f, "denied by policy: {m}"),
        }
    }
}
impl std::error::Error for Denied {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentKind {
    /// A local process (CLI agent, Claude Code, Codex...).
    Local,
    /// Connected over MCP.
    Mcp,
    /// A web page that asked for a luno capability. Never gets Level 4.
    Web(Origin),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Allowed,
    Denied(String),
    /// Permitted, but the operation itself failed (bad element, page error...).
    Failed(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct ActionRecord {
    pub at: u64,
    pub tool: String,
    pub outcome: Outcome,
}

#[derive(Debug, Clone)]
pub struct Session {
    pub id: u64,
    pub agent: String,
    pub kind: AgentKind,
    pub started_at: u64,
    pub expires_at: u64,
    pub grant: Grant,
    pub active_space: Option<SpaceId>,
    pub revoked: bool,
    pub actions: Vec<ActionRecord>,
    token: String,
}

impl Session {
    pub fn is_active(&self, now: u64) -> bool {
        !self.revoked && now < self.expires_at
    }
    /// Text for the persistent "agent is controlling luno" indicator.
    pub fn status_card(&self, now: u64) -> String {
        let mut s = format!(
            "{}\n{}\n",
            self.agent,
            if self.is_active(now) {
                "● Active"
            } else {
                "○ Stopped"
            }
        );
        for c in Capability::ALL {
            s.push_str(&format!(
                "{} {}\n",
                if self.grant.allows(c) { "✓" } else { "✕" },
                c.label()
            ));
        }
        s
    }
}

const MAX_ACTIONS: usize = 10_000;

pub struct AiControl {
    sessions: Vec<Session>,
    next_id: u64,
    pending: Vec<(u64, PendingRequest)>,
    rng: (RandomState, RandomState),
    counter: u64,
}

#[derive(Debug, Clone)]
pub struct PendingRequest {
    pub agent: String,
    pub kind: AgentKind,
    pub requested: Grant,
    pub ttl_secs: u64,
}

pub struct Approval {
    /// Subset of requested capabilities the user ticked.
    pub caps: Vec<Capability>,
    pub spaces: Option<Vec<SpaceId>>,
    pub apps: Vec<String>,
    pub fs_roots: Vec<String>,
    /// Must be `true` to grant any Level-4 capability: the UI shows a separate
    /// "Allow this agent to control your computer?" confirmation.
    pub computer_confirmed: bool,
    pub ttl_secs: Option<u64>,
}

impl Default for AiControl {
    fn default() -> Self {
        AiControl {
            sessions: vec![],
            next_id: 0,
            pending: vec![],
            rng: (RandomState::new(), RandomState::new()),
            counter: 0,
        }
    }
}

pub const MAX_TTL: u64 = 24 * 3600;

impl AiControl {
    pub fn new() -> Self {
        Self::default()
    }

    /// 128 bits from two independently OS-seeded SipHash keys. A platform CSPRNG
    /// (getrandom) replaces this when the first external dependency is allowed.
    fn token(&mut self) -> String {
        self.counter += 1;
        let mut out = String::from("luno_");
        for st in [&self.rng.0, &self.rng.1] {
            let mut h = st.build_hasher();
            h.write_u64(self.counter);
            h.write_u128(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |d| d.as_nanos()),
            );
            out.push_str(&format!("{:016x}", h.finish()));
        }
        out
    }

    /// Web pages and unknown agents go through the same broker; policy differs.
    pub fn submit(&mut self, req: PendingRequest) -> Result<u64, Denied> {
        if req.requested.highest_level() == Level::None {
            return Err(Denied::Policy("request asks for nothing"));
        }
        if matches!(req.kind, AgentKind::Web(_)) && req.requested.highest_level() >= Level::Computer
        {
            return Err(Denied::Policy(
                "web content can never request computer control",
            ));
        }
        if matches!(req.kind, AgentKind::Web(Origin::Opaque)) {
            return Err(Denied::Policy("opaque origins cannot request capabilities"));
        }
        self.next_id += 1;
        self.pending.push((self.next_id, req));
        Ok(self.next_id)
    }
    pub fn pending(&self) -> &[(u64, PendingRequest)] {
        &self.pending
    }
    pub fn prompt_text(&self, request: u64) -> Option<String> {
        self.pending
            .iter()
            .find(|(i, _)| *i == request)
            .map(|(_, r)| render_prompt(&r.agent, &r.requested))
    }
    pub fn deny(&mut self, request: u64) -> bool {
        let n = self.pending.len();
        self.pending.retain(|(i, _)| *i != request);
        n != self.pending.len()
    }

    /// The user approved (some of) a request. Returns the session token.
    /// An approval can only *narrow* what was requested.
    pub fn approve(&mut self, request: u64, a: Approval, now: u64) -> Result<String, Denied> {
        let pos = self
            .pending
            .iter()
            .position(|(i, _)| *i == request)
            .ok_or(Denied::UnknownToken)?;
        let req = self.pending.remove(pos).1;
        let mut grant = Grant::none();
        for c in &a.caps {
            if !req.requested.allows(*c) {
                return Err(Denied::Policy("approval exceeds what was requested"));
            }
            if c.level() >= Level::Computer && !a.computer_confirmed {
                return Err(Denied::Policy(
                    "computer control needs the separate computer-control confirmation",
                ));
            }
            grant = grant.with(*c);
        }
        if grant.highest_level() == Level::None {
            return Err(Denied::Policy("nothing was approved"));
        }
        grant.spaces = a.spaces.map(|v| v.into_iter().collect());
        if grant.allows(Capability::OsApps) {
            grant.apps = a.apps.into_iter().collect();
        }
        if grant.allows(Capability::OsFilesystem) {
            grant.fs_roots = a.fs_roots;
        }
        let ttl = a
            .ttl_secs
            .unwrap_or(req.ttl_secs)
            .min(MAX_TTL)
            .min(req.ttl_secs.max(1));
        Ok(self.start_session(&req.agent, req.kind, grant, now, ttl))
    }

    /// Start a session directly (trusted host code only: used after the user
    /// approved via UI, or by launch-time flags the user typed themselves).
    pub fn start_session(
        &mut self,
        agent: &str,
        kind: AgentKind,
        grant: Grant,
        now: u64,
        ttl: u64,
    ) -> String {
        self.next_id += 1;
        let token = self.token();
        self.sessions.push(Session {
            id: self.next_id,
            agent: agent.into(),
            kind,
            started_at: now,
            expires_at: now.saturating_add(ttl.min(MAX_TTL)),
            grant,
            active_space: None,
            revoked: false,
            actions: vec![],
            token: token.clone(),
        });
        token
    }

    fn find(&self, token: &str) -> Option<usize> {
        // constant-time comparison per candidate
        let mut found = None;
        for (i, s) in self.sessions.iter().enumerate() {
            if ct_eq(s.token.as_bytes(), token.as_bytes()) {
                found = Some(i);
            }
        }
        found
    }
    pub fn session(&self, token: &str) -> Option<&Session> {
        self.find(token).map(|i| &self.sessions[i])
    }
    pub fn session_by_id(&self, id: u64) -> Option<&Session> {
        self.sessions.iter().find(|s| s.id == id)
    }

    /// Check that `token` is live and holds every capability in `caps`.
    /// Returns the session id.
    pub fn authorize(&self, token: &str, caps: &[Capability], now: u64) -> Result<u64, Denied> {
        let s = &self.sessions[self.find(token).ok_or(Denied::UnknownToken)?];
        if s.revoked {
            return Err(Denied::Revoked);
        }
        if now >= s.expires_at {
            return Err(Denied::Expired);
        }
        for &c in caps {
            if !s.grant.allows(c) {
                return Err(Denied::MissingCapability(c));
            }
        }
        Ok(s.id)
    }
    pub fn log(&mut self, session_id: u64, now: u64, tool: &str, outcome: Outcome) {
        if let Some(s) = self.sessions.iter_mut().find(|s| s.id == session_id) {
            if s.actions.len() >= MAX_ACTIONS {
                s.actions.remove(0);
            }
            s.actions.push(ActionRecord {
                at: now,
                tool: tool.into(),
                outcome,
            });
        }
    }
    pub fn set_active_space(&mut self, session_id: u64, s: SpaceId) {
        if let Some(x) = self.sessions.iter_mut().find(|x| x.id == session_id) {
            x.active_space = Some(s);
        }
    }
    /// A Space the agent created itself joins its own scope.
    pub fn extend_scope(&mut self, session_id: u64, space: SpaceId) {
        if let Some(s) = self.sessions.iter_mut().find(|s| s.id == session_id)
            && let Some(set) = &mut s.grant.spaces
        {
            set.insert(space);
        }
    }
    pub fn revoke(&mut self, session_id: u64) -> bool {
        match self.sessions.iter_mut().find(|s| s.id == session_id) {
            Some(s) => {
                s.revoked = true;
                true
            }
            None => false,
        }
    }
    pub fn revoke_all(&mut self) {
        for s in &mut self.sessions {
            s.revoked = true;
        }
    }
    /// Drives the persistent indicator: non-empty => show "agent is controlling luno".
    pub fn active_sessions(&self, now: u64) -> Vec<&Session> {
        self.sessions.iter().filter(|s| s.is_active(now)).collect()
    }
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use luno_security::Url;

    fn req(kind: AgentKind, g: Grant) -> PendingRequest {
        PendingRequest {
            agent: "Claude".into(),
            kind,
            requested: g,
            ttl_secs: 600,
        }
    }
    fn approve_all(g: &Grant, confirm: bool) -> Approval {
        Approval {
            caps: g.caps().collect(),
            spaces: None,
            apps: vec![],
            fs_roots: vec![],
            computer_confirmed: confirm,
            ttl_secs: None,
        }
    }

    #[test]
    fn tokens_are_unique_and_unguessable_shape() {
        let mut ai = AiControl::new();
        let a = ai.start_session(
            "a",
            AgentKind::Local,
            Grant::for_level(Level::ReadOnly),
            0,
            60,
        );
        let b = ai.start_session(
            "b",
            AgentKind::Local,
            Grant::for_level(Level::ReadOnly),
            0,
            60,
        );
        assert_ne!(a, b);
        assert!(a.starts_with("luno_") && a.len() == 5 + 32);
        assert_eq!(
            ai.authorize("luno_deadbeef", &[], 0),
            Err(Denied::UnknownToken)
        );
        assert_eq!(ai.authorize("", &[], 0), Err(Denied::UnknownToken));
    }

    #[test]
    fn expiry_and_revocation() {
        let mut ai = AiControl::new();
        let t = ai.start_session(
            "a",
            AgentKind::Local,
            Grant::for_level(Level::Interact),
            100,
            60,
        );
        assert!(ai.authorize(&t, &[Capability::Navigate], 159).is_ok());
        assert_eq!(
            ai.authorize(&t, &[Capability::Navigate], 160),
            Err(Denied::Expired)
        );
        let id = ai.authorize(&t, &[], 120).unwrap();
        assert_eq!(ai.active_sessions(120).len(), 1);
        ai.revoke(id);
        assert_eq!(ai.authorize(&t, &[], 120), Err(Denied::Revoked));
        assert!(ai.active_sessions(120).is_empty());
    }

    #[test]
    fn ttl_is_capped() {
        let mut ai = AiControl::new();
        let t = ai.start_session(
            "a",
            AgentKind::Local,
            Grant::for_level(Level::ReadOnly),
            0,
            u64::MAX,
        );
        assert_eq!(ai.session(&t).unwrap().expires_at, MAX_TTL);
    }

    #[test]
    fn missing_capability_is_reported() {
        let mut ai = AiControl::new();
        let t = ai.start_session(
            "a",
            AgentKind::Local,
            Grant::for_level(Level::ReadOnly),
            0,
            60,
        );
        assert_eq!(
            ai.authorize(&t, &[Capability::ReadPage, Capability::Interact], 0),
            Err(Denied::MissingCapability(Capability::Interact))
        );
    }

    #[test]
    fn web_origin_policy() {
        let mut ai = AiControl::new();
        let o = Url::parse("https://claude.ai").unwrap().origin();
        assert!(
            ai.submit(req(
                AgentKind::Web(o.clone()),
                Grant::for_level(Level::Interact)
            ))
            .is_ok()
        );
        let os = Grant::for_level(Level::Interact).with(Capability::OsInput);
        assert!(matches!(
            ai.submit(req(AgentKind::Web(o.clone()), os)),
            Err(Denied::Policy(_))
        ));
        let term = Grant::for_level(Level::ReadOnly).with(Capability::Terminal);
        assert!(
            matches!(
                ai.submit(req(AgentKind::Web(o), term)),
                Err(Denied::Policy(_))
            ),
            "web can't ask for the terminal"
        );
        assert!(matches!(
            ai.submit(req(
                AgentKind::Web(Origin::Opaque),
                Grant::for_level(Level::ReadOnly)
            )),
            Err(Denied::Policy(_))
        ));
        assert!(matches!(
            ai.submit(req(AgentKind::Local, Grant::none())),
            Err(Denied::Policy(_))
        ));
    }

    #[test]
    fn approval_can_only_narrow() {
        let mut ai = AiControl::new();
        let want = Grant::for_level(Level::ReadOnly);
        let id = ai.submit(req(AgentKind::Local, want.clone())).unwrap();
        let mut a = approve_all(&want, false);
        a.caps.push(Capability::Interact); // not requested
        assert!(matches!(ai.approve(id, a, 0), Err(Denied::Policy(_))));
        assert!(
            ai.pending().is_empty(),
            "a failed approval consumes the request"
        );

        let id = ai.submit(req(AgentKind::Local, want.clone())).unwrap();
        let mut a = approve_all(&want, false);
        a.caps.truncate(1);
        let t = ai.approve(id, a, 0).unwrap();
        let g = &ai.session(&t).unwrap().grant;
        assert_eq!(g.caps().count(), 1);
    }

    #[test]
    fn computer_control_needs_separate_confirmation() {
        let mut ai = AiControl::new();
        let want = Grant::for_level(Level::Interact)
            .with(Capability::OsInput)
            .with(Capability::Terminal);
        let id = ai.submit(req(AgentKind::Local, want.clone())).unwrap();
        assert!(matches!(
            ai.approve(id, approve_all(&want, false), 0),
            Err(Denied::Policy(_))
        ));
        let id = ai.submit(req(AgentKind::Local, want.clone())).unwrap();
        let t = ai.approve(id, approve_all(&want, true), 0).unwrap();
        assert!(
            ai.authorize(&t, &[Capability::OsInput, Capability::Terminal], 0)
                .is_ok()
        );
        // Browser-only approval of the same request never carries Level 4.
        let id = ai.submit(req(AgentKind::Local, want.clone())).unwrap();
        let mut a = approve_all(&want, false);
        a.caps.retain(|c| c.level() < Level::Computer);
        let t = ai.approve(id, a, 0).unwrap();
        assert!(ai.authorize(&t, &[Capability::OsInput], 0).is_err());
    }

    #[test]
    fn deny_and_unknown_request() {
        let mut ai = AiControl::new();
        let id = ai
            .submit(req(AgentKind::Local, Grant::for_level(Level::ReadOnly)))
            .unwrap();
        assert!(
            ai.prompt_text(id)
                .unwrap()
                .contains("Claude wants to control luno")
        );
        assert!(ai.deny(id));
        assert!(!ai.deny(id));
        assert!(
            ai.approve(
                id,
                approve_all(&Grant::for_level(Level::ReadOnly), false),
                0
            )
            .is_err()
        );
    }
}
