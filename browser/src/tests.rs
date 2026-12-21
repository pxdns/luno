use super::*;
use crate::command_bar::{self, Target};

fn setup() -> (Browser, SpaceId) {
    let b = Browser::new("me");
    let s = b.active_space;
    (b, s)
}

#[test]
fn open_navigate_history() {
    let (mut b, s) = setup();
    let t = b.open_tab(s, "https://a.com").unwrap();
    b.navigate(t, "https://b.com").unwrap();
    b.navigate(t, "https://c.com").unwrap();
    assert!(b.go_back(t).unwrap());
    assert_eq!(b.tab(t).unwrap().url, "https://b.com");
    b.navigate(t, "https://d.com").unwrap(); // truncates forward history
    assert!(!b.go_forward(t).unwrap());
    assert_eq!(
        b.tab(t).unwrap().history,
        ["https://a.com", "https://b.com", "https://d.com"]
    );
}

#[test]
fn rejects_javascript_and_empty_urls() {
    let (mut b, s) = setup();
    assert!(b.open_tab(s, "javascript:alert(1)").is_err());
    assert!(b.open_tab(s, "  JaVaScRiPt:alert(1)").is_err());
    assert!(b.open_tab(s, "").is_err());
    assert!(
        b.open_tab(s, "https://a.com/\n").is_ok(),
        "trailing whitespace is trimmed"
    );
}

#[test]
fn locked_space_is_opaque_and_immutable() {
    let (mut b, s) = setup();
    let t = b.open_tab(s, "https://secret.com").unwrap();
    let other = b.create_space("Work", "briefcase", "#00f");
    b.lock_space(s).unwrap();
    assert_eq!(b.space_tabs(s), Err(Error::SpaceLocked(s)));
    assert_eq!(b.tab(t).map(|_| ()), Err(Error::SpaceLocked(s)));
    assert_eq!(b.navigate(t, "https://x.com"), Err(Error::SpaceLocked(s)));
    assert_eq!(b.close_tab(t), Err(Error::SpaceLocked(s)));
    assert_eq!(b.move_tab_to_space(t, other), Err(Error::SpaceLocked(s)));
    assert_eq!(b.open_tab(s, "https://y.com"), Err(Error::SpaceLocked(s)));
    assert_eq!(b.duplicate_space(s), Err(Error::SpaceLocked(s)));
    // cannot move INTO a locked space either
    let t2 = b.open_tab(other, "https://z.com").unwrap();
    assert_eq!(b.move_tab_to_space(t2, s), Err(Error::SpaceLocked(s)));
    b.unlock_space(s).unwrap();
    assert!(b.tab(t).is_ok());
}

#[test]
fn close_and_reopen() {
    let (mut b, s) = setup();
    let t1 = b.open_tab(s, "https://1.com").unwrap();
    let t2 = b.open_tab(s, "https://2.com").unwrap();
    b.close_tab(t2).unwrap();
    assert_eq!(b.space(s).unwrap().active_tab, Some(t1));
    assert_eq!(b.reopen_closed_tab(s).unwrap(), t2);
    assert_eq!(b.reopen_closed_tab(s), Err(Error::NothingToRestore));
}

#[test]
fn move_tabs_between_spaces_is_atomic() {
    let (mut b, s) = setup();
    let d = b.create_space("D", "x", "#000");
    let locked = b.create_space("L", "x", "#000");
    let t1 = b.open_tab(s, "https://1.com").unwrap();
    let t2 = b.open_tab(locked, "https://2.com").unwrap();
    b.lock_space(locked).unwrap();
    assert!(b.move_tabs_to_space(&[t1, t2], d).is_err());
    assert_eq!(b.space_of_tab(t1).unwrap(), s, "nothing moved on failure");
    b.move_tabs_to_space(&[t1], d).unwrap();
    assert_eq!(b.space_of_tab(t1).unwrap(), d);
}

#[test]
fn pinning_folders_and_duplicates() {
    let (mut b, s) = setup();
    let a = b.open_tab(s, "https://a.com#x").unwrap();
    let c = b.open_tab(s, "https://c.com").unwrap();
    let a2 = b.duplicate_tab(a).unwrap();
    assert_eq!(b.find_duplicates(s).unwrap(), vec![vec![a, a2]]);
    b.set_pinned(c, true).unwrap();
    assert_eq!(b.space_tabs(s).unwrap()[0].id, c, "pinned sort first");
    let f = b.create_folder(s, "Docs").unwrap();
    b.move_to_folder(a, Some(f)).unwrap();
    assert_eq!(
        b.move_to_folder(a, Some(9999)),
        Err(Error::NoSuchFolder(9999))
    );
}

#[test]
fn lifecycle_active_idle_sleeping_archived() {
    let (mut b, s) = setup();
    let t1 = b.open_tab(s, "https://1.com").unwrap();
    let t2 = b.open_tab(s, "https://2.com").unwrap(); // t2 is active
    let pinned = b.open_tab(s, "https://p.com").unwrap();
    b.set_pinned(pinned, true).unwrap();
    b.focus_tab(t2).unwrap();
    let st = |b: &Browser, t| b.tab(t).unwrap().state;
    b.tick(61);
    assert_eq!(st(&b, t1), TabState::Idle);
    assert_eq!(st(&b, t2), TabState::Active, "focused tab never ages");
    b.tick(301);
    assert_eq!(st(&b, t1), TabState::Sleeping);
    b.tick(8 * 24 * 3600);
    assert_eq!(st(&b, t1), TabState::Archived);
    assert_eq!(
        st(&b, pinned),
        TabState::Sleeping,
        "pinned tabs sleep but are never auto-archived"
    );
    b.restore_tab(t1).unwrap();
    assert_eq!(st(&b, t1), TabState::Active);
}

#[test]
fn audible_tabs_do_not_sleep() {
    let (mut b, s) = setup();
    let t1 = b.open_tab(s, "https://music.com").unwrap();
    let _t2 = b.open_tab(s, "https://b.com").unwrap();
    b.spaces[0].tabs[0].audible = true;
    b.tick(10_000);
    assert_eq!(b.tab(t1).unwrap().state, TabState::Active);
}

#[test]
fn split_view_validation_and_resize() {
    let (mut b, s) = setup();
    let t: Vec<TabId> = (0..4)
        .map(|i| b.open_tab(s, &format!("https://{i}.com")).unwrap())
        .collect();
    assert!(b.set_split(s, &t[..1], Orientation::Horizontal).is_err());
    assert!(
        b.set_split(s, &[t[0], t[0]], Orientation::Horizontal)
            .is_err()
    );
    assert!(b.set_split(s, &t[..3], Orientation::Grid).is_err());
    assert!(
        b.set_split(s, &[t[0], 9999], Orientation::Vertical)
            .is_err()
    );
    b.set_split(s, &t[..3], Orientation::Vertical).unwrap();
    b.resize_split(s, 0, 0.1).unwrap();
    let r = b.space(s).unwrap().layout.as_ref().unwrap().ratios.clone();
    assert!((r.iter().sum::<f32>() - 1.0).abs() < 1e-5);
    assert!(r[0] > r[1]);
    b.resize_split(s, 0, 5.0).unwrap(); // clamps, never collapses a pane
    let r = b.space(s).unwrap().layout.as_ref().unwrap().ratios.clone();
    assert!(r.iter().all(|&x| x >= 0.099), "{r:?}");
    b.reorder_split(s, 0, 2).unwrap();
    assert_eq!(b.space(s).unwrap().layout.as_ref().unwrap().panes[2], t[0]);
    b.set_split(s, &t, Orientation::Grid).unwrap();
    assert!(b.resize_split(s, 0, 0.1).is_err());
}

#[test]
fn closing_pane_tab_shrinks_or_removes_layout() {
    let (mut b, s) = setup();
    let t: Vec<TabId> = (0..3)
        .map(|i| b.open_tab(s, &format!("https://{i}.com")).unwrap())
        .collect();
    b.set_split(s, &t, Orientation::Horizontal).unwrap();
    b.close_tab(t[2]).unwrap();
    assert_eq!(b.space(s).unwrap().layout.as_ref().unwrap().panes.len(), 2);
    b.close_tab(t[1]).unwrap();
    assert!(b.space(s).unwrap().layout.is_none());
}

#[test]
fn save_and_restore_layout() {
    let (mut b, s) = setup();
    let t: Vec<TabId> = (0..2)
        .map(|i| b.open_tab(s, &format!("https://{i}.com")).unwrap())
        .collect();
    b.set_split(s, &t, Orientation::Vertical).unwrap();
    b.resize_split(s, 0, 0.2).unwrap();
    b.save_layout(s, "research").unwrap();
    b.clear_split(s).unwrap();
    b.restore_layout(s, "research").unwrap();
    let l = b.space(s).unwrap().layout.clone().unwrap();
    assert_eq!(l.orientation, Orientation::Vertical);
    assert!(l.ratios[0] > 0.6);
    assert_eq!(
        b.restore_layout(s, "nope"),
        Err(Error::NoSuchLayout("nope".into()))
    );
}

#[test]
fn snapshots_restore_state() {
    let (mut b, s) = setup();
    let t1 = b.open_tab(s, "https://1.com").unwrap();
    let snap = b.create_snapshot(s).unwrap();
    let t2 = b.open_tab(s, "https://2.com").unwrap();
    b.close_tab(t1).unwrap();
    b.restore_snapshot(s, snap).unwrap();
    let ids: Vec<_> = b.space_tabs(s).unwrap().iter().map(|t| t.id).collect();
    assert_eq!(ids, [t1]);
    assert!(!ids.contains(&t2));
    assert_eq!(b.restore_snapshot(s, 42), Err(Error::NoSuchSnapshot(42)));
}

#[test]
fn peek_is_temporary_until_committed() {
    let (mut b, s) = setup();
    let t = b.open_tab(s, "https://a.com").unwrap();
    b.peek(t, "https://link.com").unwrap();
    assert_eq!(b.space_tabs(s).unwrap().len(), 1, "peek does not add a tab");
    b.dismiss_peek();
    assert_eq!(b.commit_peek(PeekCommit::NewTab), Err(Error::NoPeek));
    b.peek(t, "https://link.com").unwrap();
    let p = b.commit_peek(PeekCommit::Split).unwrap();
    assert_eq!(b.space_tabs(s).unwrap().len(), 2);
    assert_eq!(b.space(s).unwrap().layout.as_ref().unwrap().panes, [t, p]);
    assert!(b.peek.is_none());
}

#[test]
fn link_actions() {
    let (mut b, s) = setup();
    let o = b.create_space("Other", "x", "#111");
    let t = b.open_tab(s, "https://a.com").unwrap();
    b.open_link(t, "https://1.com", LinkAction::Open).unwrap();
    b.open_link(t, "https://2.com", LinkAction::OtherSpace(o))
        .unwrap();
    b.open_link(t, "https://3.com", LinkAction::LittleWindow)
        .unwrap();
    assert_eq!(b.space_tabs(o).unwrap().len(), 1);
    assert_eq!(b.little_window.as_ref().unwrap().space, Some(s));
    b.open_link(t, "https://4.com", LinkAction::Split).unwrap();
    assert!(b.space(s).unwrap().layout.is_some());
}

#[test]
fn archive_and_restore_space() {
    let (mut b, s) = setup();
    assert_eq!(b.archive_space(s), Err(Error::LastSpace));
    let o = b.create_space("Other", "x", "#111");
    b.archive_space(s).unwrap();
    assert_eq!(b.active_space, o);
    assert_eq!(b.switch_space(s), Err(Error::SpaceArchived(s)));
    b.restore_space(s).unwrap();
    b.switch_space(s).unwrap();
}

#[test]
fn workspace_roundtrip() {
    let (mut b, s) = setup();
    let t1 = b.open_tab(s, "https://a.com").unwrap();
    let t2 = b.open_tab(s, "https://b.com?q=\"x\"").unwrap();
    b.set_title(t1, "Title \u{1F600}").unwrap();
    b.set_pinned(t1, true).unwrap();
    let f = b.create_folder(s, "F").unwrap();
    b.move_to_folder(t2, Some(f)).unwrap();
    b.set_split(s, &[t1, t2], Orientation::Horizontal).unwrap();
    b.save_layout(s, "L").unwrap();
    let o = b.create_space("Locked", "lock", "#f00");
    b.lock_space(o).unwrap();
    let saved = b.save_workspace();
    let r = Browser::restore_workspace(&saved).unwrap();
    assert_eq!(r.save_workspace(), saved);
    assert!(r.space(o).unwrap().locked);
    assert_eq!(r.tab(t1).unwrap().title, "Title \u{1F600}");
    // ids keep increasing after restore: no collisions
    let mut r = r;
    let n = r.open_tab(s, "https://new.com").unwrap();
    assert!(n > t2 && n > f);
}

#[test]
fn restore_rejects_corrupt_workspaces() {
    let (mut b, s) = setup();
    let t = b.open_tab(s, "https://a.com").unwrap();
    let good = b.save_workspace();
    assert!(Browser::restore_workspace(&good).is_ok());
    for (from, to) in [
        (
            format!("\"active_tab\":{t}"),
            "\"active_tab\":99999".to_string(),
        ),
        ("\"version\":1".into(), "\"version\":2".into()),
        (
            "\"url\":\"https://a.com\"".into(),
            "\"url\":\"javascript:alert(1)\"".into(),
        ),
        (
            format!("\"active_space\":{s}"),
            "\"active_space\":12345".into(),
        ),
        ("\"history_index\":0".into(), "\"history_index\":7".into()),
    ] {
        assert!(good.contains(&from), "fixture drift: {from}");
        assert!(
            Browser::restore_workspace(&good.replace(&from, &to)).is_err(),
            "accepted corrupt: {to}"
        );
    }
    assert!(Browser::restore_workspace("{").is_err());
    assert!(Browser::restore_workspace("[]").is_err());
}

#[test]
fn command_bar_ranking_and_privacy() {
    let (mut b, s) = setup();
    let t = b.open_tab(s, "https://github.com/pxdns/luno").unwrap();
    b.set_title(t, "luno repository").unwrap();
    let secret = b.create_space("Vault", "lock", "#000");
    b.open_tab(secret, "https://bank.example/account").unwrap();
    b.lock_space(secret).unwrap();
    b.library
        .bookmarks
        .push(("https://docs.rs".into(), "Docs.rs".into()));

    let r = command_bar::search(&b, "new tab", 5);
    assert_eq!(r[0].target, Target::Command(command_bar::Command::NewTab));
    let r = command_bar::search(&b, "luno", 5);
    assert!(matches!(r[0].target, Target::Tab(_, id) if id == t));
    assert!(
        command_bar::search(&b, "bank", 10)
            .iter()
            .all(|h| !matches!(h.target, Target::Tab(..))),
        "locked space tabs hidden"
    );
    assert!(
        command_bar::search(&b, "vault", 3)
            .iter()
            .any(|h| h.target == Target::Space(secret))
    );
    assert!(
        command_bar::search(&b, "docs", 10)
            .iter()
            .any(|h| matches!(&h.target, Target::Bookmark(u) if u == "https://docs.rs"))
    );
    assert_eq!(command_bar::search(&b, "", 3).len(), 3);
    assert!(command_bar::search(&b, "zzzzqqq", 10).is_empty());
}

#[test]
fn fuzzy_basics() {
    use command_bar::fuzzy;
    assert!(fuzzy("nt", "New Tab").is_some());
    assert!(fuzzy("tn", "New Tab").is_none() || fuzzy("tn", "New Tab") < fuzzy("nt", "New Tab"));
    assert!(fuzzy("new", "New Tab") > fuzzy("new", "Archive Tab and renew"));
    assert!(fuzzy("xyz", "New Tab").is_none());
}

#[test]
fn terminal_tab_is_a_guarded_tab_kind() {
    let (mut b, s) = setup();
    // cannot be created via any URL path (this is what keeps pages/agents out)
    assert!(b.open_tab(s, "luno://terminal").is_err());
    assert!(b.open_tab(s, "LUNO://Terminal/x").is_err());
    let w = b.open_tab(s, "https://a.com").unwrap();
    assert!(b.navigate(w, "luno://terminal").is_err());
    assert!(b.peek(w, "luno://terminal").is_err());
    assert!(b.open_link(w, "luno://terminal", LinkAction::Open).is_err());

    let t = b.open_terminal_tab(s).unwrap();
    assert_eq!(b.tab(t).unwrap().kind, TabKind::Terminal);
    assert_eq!(b.tab(t).unwrap().title, "Terminal");
    assert!(
        b.navigate(t, "https://evil.com").is_err(),
        "terminal tab can't be turned into a web tab"
    );
    assert!(b.duplicate_tab(t).is_err());
    b.set_pinned(t, true).unwrap();
    let dest = b.create_space("T", "x", "#000");
    b.move_tab_to_space(t, dest).unwrap();

    let r = Browser::restore_workspace(&b.save_workspace()).unwrap();
    assert_eq!(r.tab(t).unwrap().kind, TabKind::Terminal);
    let bad = b.save_workspace().replace(
        "\"kind\":\"terminal\",\"url\":\"luno://terminal\"",
        "\"kind\":\"terminal\",\"url\":\"https://x.com\"",
    );
    assert!(Browser::restore_workspace(&bad).is_err());
    let top: Vec<_> = command_bar::search(&b, "terminal", 3)
        .into_iter()
        .map(|h| h.target)
        .collect();
    assert!(
        top.contains(&Target::Command(command_bar::Command::NewTerminal)),
        "{top:?}"
    );
    assert!(
        top.iter().any(|t| matches!(t, Target::Tab(..))),
        "open terminal tab is searchable: {top:?}"
    );
}
