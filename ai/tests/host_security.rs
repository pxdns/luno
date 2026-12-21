//! Security + behaviour tests for the automation host. "A browser automation
//! vulnerability is a critical security issue": these run in CI on every PR.

use luno_ai::host::*;
use luno_ai::permissions::{Capability as C, Grant, Level};
use luno_ai::sessions::{AgentKind, Denied, Outcome};
use luno_browser::{Browser, SpaceId, TabId};
use std::collections::BTreeSet;

const HOME: &str = r##"<!doctype html><title>Shop</title>
<style>.gone{display:none}</style>
<nav><a href="/cart">Cart</a> <a href="#top">Top</a> <a href="javascript:alert(1)">Evil</a></nav>
<form action="/search" method="get">
  <label for=q>Search</label><input id=q name=q type=search>
  <select name=size><option value=s>Small</option><option value=l>Large</option></select>
  <input type=checkbox name=gift value=yes>
  <button name=go value=1>Go</button>
</form>
<form action="/login" method="get"><input name=user><input name=pw type=password><button>Login</button></form>
<form action="/buy" method="post"><button id=buy>Buy</button></form>
<button class=gone id=ghost>Ghost</button>
<input name=ro readonly value=x><input name=dis disabled>
<p>Welcome to the shop</p>"##;

struct Fx {
    h: Host,
    home: SpaceId,
    tab: TabId,
}

fn fixture() -> Fx {
    let mut src = MapSource::default();
    src.0.insert("https://shop.test/".into(), HOME.into());
    src.0.insert(
        "https://shop.test/cart".into(),
        "<title>Cart</title><h1>Your cart</h1>".into(),
    );
    src.0.insert(
        "https://shop.test/search?q=shoes&size=l&gift=yes&go=1".into(),
        "<title>Results</title><p>shoes</p>".into(),
    );
    src.0.insert(
        "https://shop.test/search?q=&size=s&go=1".into(),
        "<title>Empty</title>".into(),
    );
    src.0.insert(
        "file:///home/me/secret.txt.html".into(),
        "<p>TOP SECRET</p>".into(),
    );
    src.0
        .insert("https://bank.test/".into(), "<p>balance 1000000</p>".into());
    let mut b = Browser::new("me");
    let home = b.active_space;
    let tab = b.open_tab(home, "https://shop.test/").unwrap();
    Fx {
        h: Host::new(b, Box::new(src)),
        home,
        tab,
    }
}

fn session(f: &mut Fx, g: Grant) -> String {
    f.h.ai
        .start_session("TestAgent", AgentKind::Local, g, 0, 3600)
}
fn browser_agent(f: &mut Fx) -> String {
    session(f, Grant::for_level(Level::Interact))
}
fn denied<T: std::fmt::Debug>(r: ApiResult<T>) -> Denied {
    match r {
        Err(ApiError::Denied(d)) => d,
        other => panic!("expected denial, got {other:?}"),
    }
}
fn el(f: &mut Fx, t: &str, role: &str, name: &str) -> String {
    let hits =
        f.h.find_element(t, 1, f.tab, Some(role), Some(name))
            .unwrap();
    hits.as_array().unwrap()[0]
        .str_field("id")
        .unwrap()
        .to_string()
}

#[test]
fn level0_and_bad_tokens_get_nothing() {
    let mut f = fixture();
    assert_eq!(denied(f.h.list_tabs("luno_nope", 1)), Denied::UnknownToken);
    let t = session(&mut f, Grant::for_level(Level::None));
    assert!(matches!(
        denied(f.h.list_tabs(&t, 1)),
        Denied::MissingCapability(C::ReadTabs)
    ));
}

#[test]
fn read_only_cannot_interact_navigate_or_manage() {
    let mut f = fixture();
    let t = session(&mut f, Grant::for_level(Level::ReadOnly));
    assert_eq!(f.h.list_tabs(&t, 1).unwrap().as_array().unwrap().len(), 1);
    assert!(
        f.h.get_text(&t, 1, f.tab)
            .unwrap()
            .contains("Welcome to the shop")
    );
    assert_eq!(
        denied(f.h.navigate(&t, 1, f.tab, "https://shop.test/cart")),
        Denied::MissingCapability(C::Navigate)
    );
    assert_eq!(
        denied(f.h.click(&t, 1, f.tab, "n1")),
        Denied::MissingCapability(C::Interact)
    );
    assert_eq!(
        denied(f.h.type_text(&t, 1, f.tab, "n1", "x")),
        Denied::MissingCapability(C::Interact)
    );
    assert_eq!(
        denied(f.h.close_tab(&t, 1, f.tab)),
        Denied::MissingCapability(C::ManageTabs)
    );
    assert_eq!(
        denied(f.h.open_tab(&t, 1, "https://shop.test/", None)),
        Denied::MissingCapability(C::ManageTabs)
    );
    assert_eq!(
        denied(f.h.create_space(&t, 1, "x")),
        Denied::MissingCapability(C::ManageSpaces)
    );
    assert_eq!(
        f.h.browser.space_tabs(f.home).unwrap().len(),
        1,
        "nothing changed"
    );
}

#[test]
fn expiry_and_revocation_take_effect_immediately() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    assert!(f.h.get_title(&t, 3599, f.tab).is_ok());
    assert_eq!(denied(f.h.get_title(&t, 3600, f.tab)), Denied::Expired);
    let id = f.h.ai.session(&t).unwrap().id;
    f.h.ai.revoke(id);
    assert_eq!(denied(f.h.get_title(&t, 5, f.tab)), Denied::Revoked);
    let log = &f.h.ai.session(&t).unwrap().actions;
    assert!(
        matches!(log.last().unwrap().outcome, Outcome::Denied(_)),
        "denials are audited"
    );
}

#[test]
fn locked_space_is_invisible_and_untouchable() {
    let mut f = fixture();
    let vault = f.h.browser.create_space("Vault", "lock", "#000");
    let vt = f.h.browser.open_tab(vault, "https://bank.test/").unwrap();
    f.h.browser.lock_space(vault).unwrap();
    let t = session(&mut f, Grant::for_level(Level::Interact).with(C::Workspace));

    let tabs = f.h.list_tabs(&t, 1).unwrap().to_string();
    assert!(!tabs.contains("bank.test"), "{tabs}");
    let spaces = f.h.list_spaces(&t, 1).unwrap();
    let v = spaces
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s.str_field("name") == Some("Vault"))
        .unwrap();
    assert_eq!(v.get("locked").unwrap().as_bool(), Some(true));
    assert_eq!(v.get("tab_count").unwrap(), &luno_json::Json::Null);

    // tab-scoped denials are identical to "no such tab": ids in locked spaces can't be probed
    assert_eq!(denied(f.h.get_text(&t, 1, vt)), Denied::Inaccessible);
    assert_eq!(
        denied(f.h.navigate(&t, 1, vt, "https://shop.test/")),
        Denied::Inaccessible
    );
    assert_eq!(denied(f.h.close_tab(&t, 1, vt)), Denied::Inaccessible);
    assert_eq!(denied(f.h.get_text(&t, 1, 987_654)), Denied::Inaccessible);
    assert_eq!(
        denied(f.h.switch_space(&t, 1, vault)),
        Denied::SpaceLocked(vault)
    );
    assert_eq!(
        denied(f.h.open_tab(&t, 1, "https://shop.test/", Some(vault))),
        Denied::SpaceLocked(vault)
    );
    assert_eq!(
        denied(f.h.move_tab_to_space(&t, 1, f.tab, vault)),
        Denied::SpaceLocked(vault)
    );
    assert!(!f.h.save_workspace(&t, 1).unwrap().contains("bank.test"));
    assert_eq!(
        f.h.browser.tab(vt).map(|_| ()),
        Err(luno_browser::Error::SpaceLocked(vault))
    );
}

#[test]
fn space_scope_is_enforced() {
    let mut f = fixture();
    let other = f.h.browser.create_space("Other", "x", "#111");
    let ot = f.h.browser.open_tab(other, "https://bank.test/").unwrap();
    let mut g = Grant::for_level(Level::Interact);
    g.spaces = Some(BTreeSet::from([f.home]));
    let t = session(&mut f, g);
    assert!(f.h.get_text(&t, 1, f.tab).is_ok());
    assert_eq!(denied(f.h.get_text(&t, 1, ot)), Denied::Inaccessible);
    assert_eq!(
        denied(f.h.open_tab(&t, 1, "https://shop.test/", Some(other))),
        Denied::SpaceNotInScope(other)
    );
    assert!(
        !f.h.list_tabs(&t, 1)
            .unwrap()
            .to_string()
            .contains("bank.test")
    );
    assert_eq!(f.h.list_spaces(&t, 1).unwrap().as_array().unwrap().len(), 1);
    // a Space the agent creates joins its own scope
    let mine = f.h.create_space(&t, 1, "Agent work").unwrap();
    assert!(
        f.h.open_tab(&t, 1, "https://shop.test/cart", Some(mine))
            .is_ok()
    );
    // scoped sessions cannot replace the whole workspace
    let g2 = {
        let mut g = Grant::for_level(Level::Interact).with(C::Workspace);
        g.spaces = Some(BTreeSet::from([f.home]));
        g
    };
    let t2 = session(&mut f, g2);
    let snapshot = f.h.save_workspace(&t2, 2).unwrap();
    assert!(matches!(
        denied(f.h.restore_workspace(&t2, 2, &snapshot)),
        Denied::Policy(_)
    ));
}

#[test]
fn click_follows_links_and_resolves_relative_urls() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    let cart = el(&mut f, &t, "link", "Cart");
    let r = f.h.click(&t, 1, f.tab, &cart).unwrap();
    assert_eq!(r.str_field("url"), Some("https://shop.test/cart"));
    assert_eq!(f.h.get_title(&t, 1, f.tab).unwrap(), "Cart");
    assert!(f.h.get_text(&t, 1, f.tab).unwrap().contains("Your cart"));
    assert!(f.h.go_back(&t, 1, f.tab).unwrap());
    assert_eq!(f.h.get_title(&t, 1, f.tab).unwrap(), "Shop");
    assert!(f.h.go_forward(&t, 1, f.tab).unwrap());
    f.h.navigate(&t, 1, f.tab, "https://shop.test/").unwrap();
    let anchor = el(&mut f, &t, "link", "Top");
    let r = f.h.click(&t, 1, f.tab, &anchor).unwrap();
    assert_eq!(
        r.str_field("action"),
        Some("none"),
        "same-page anchors don't navigate"
    );
}

#[test]
fn javascript_links_and_odd_schemes_are_refused() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    let evil = el(&mut f, &t, "link", "Evil");
    assert!(f.h.click(&t, 1, f.tab, &evil).is_err());
    assert_eq!(f.h.get_url(&t, 1, f.tab).unwrap(), "https://shop.test/");
    for bad in [
        "javascript:alert(1)",
        "luno://terminal",
        "chrome://settings",
        "ftp://x.com/",
    ] {
        assert!(f.h.navigate(&t, 1, f.tab, bad).is_err(), "{bad}");
        assert!(f.h.open_tab(&t, 1, bad, None).is_err(), "{bad}");
    }
}

#[test]
fn forms_checkbox_select_and_get_submission() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    let q = el(&mut f, &t, "searchbox", "Search");
    f.h.type_text(&t, 1, f.tab, &q, "shoes").unwrap();
    let size = el(&mut f, &t, "combobox", "");
    f.h.select_option(&t, 1, f.tab, &size, "Large").unwrap();
    let gift = el(&mut f, &t, "checkbox", "");
    assert_eq!(
        f.h.click(&t, 1, f.tab, &gift)
            .unwrap()
            .get("checked")
            .unwrap()
            .as_bool(),
        Some(true)
    );
    let go = el(&mut f, &t, "button", "Go");
    let r = f.h.click(&t, 1, f.tab, &go).unwrap();
    assert_eq!(
        r.str_field("url"),
        Some("https://shop.test/search?q=shoes&size=l&gift=yes&go=1")
    );
    assert_eq!(f.h.get_title(&t, 1, f.tab).unwrap(), "Results");
}

#[test]
fn unsupported_things_say_so() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    let buy = el(&mut f, &t, "button", "Buy");
    assert!(
        matches!(f.h.click(&t, 1, f.tab, &buy), Err(ApiError::Unsupported(_))),
        "POST needs networking"
    );
    assert!(matches!(
        f.h.unsupported_interaction(&t, 1, f.tab, "scroll"),
        Err(ApiError::Unsupported(_))
    ));
    let t1 = session(&mut f, Grant::for_level(Level::ReadOnly));
    let png =
        f.h.screenshot(&t1, 1, f.tab)
            .expect("renders with the engine");
    assert_eq!(&png[1..4], b"PNG");
    let t0 = session(&mut f, Grant::from_caps([C::ReadTabs]));
    assert_eq!(
        denied(f.h.screenshot(&t0, 1, f.tab)),
        Denied::MissingCapability(C::Screenshot)
    );
}

#[test]
fn password_fields_require_the_auth_capability() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    // handles are node ids, so the same parse gives the same handle the host sees
    let p = luno_html::parse(HOME);
    let pw_id = format!(
        "n{}",
        p.elements_by_tag("input")
            .into_iter()
            .find(|&n| p.attr(n, "type") == Some("password"))
            .unwrap()
    );
    assert_eq!(
        denied(f.h.type_text(&t, 1, f.tab, &pw_id, "hunter2")),
        Denied::MissingCapability(C::Auth)
    );
    // submitting a form that contains a password field also needs Auth
    let login = el(&mut f, &t, "button", "Login");
    assert_eq!(
        denied(f.h.click(&t, 1, f.tab, &login)),
        Denied::MissingCapability(C::Auth)
    );

    let t2 = session(&mut f, Grant::for_level(Level::Interact).with(C::Auth));
    f.h.type_text(&t2, 1, f.tab, &pw_id, "hunter2").unwrap();
}

#[test]
fn hidden_disabled_and_readonly_elements_are_not_actionable() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    // the CSS-hidden button exists in the DOM but not in the tree, and can't be clicked by handle
    let dom = f.h.get_dom(&t, 1, f.tab).unwrap();
    assert!(dom.contains("id=\"ghost\""));
    assert!(
        !f.h.get_accessibility_tree(&t, 1, f.tab)
            .unwrap()
            .contains("Ghost")
    );
    let ghost = {
        let p = luno_html::parse(HOME);
        format!("n{}", p.find_by_id("ghost").unwrap())
    };
    assert!(matches!(
        f.h.click(&t, 1, f.tab, &ghost),
        Err(ApiError::NotFound(_))
    ));
    let p = luno_html::parse(HOME);
    let ro = format!(
        "n{}",
        p.elements_by_tag("input")
            .into_iter()
            .find(|&n| p.has_attr(n, "readonly"))
            .unwrap()
    );
    assert!(matches!(
        f.h.type_text(&t, 1, f.tab, &ro, "x"),
        Err(ApiError::Invalid(_))
    ));
    assert!(matches!(
        f.h.click(&t, 1, f.tab, "garbage"),
        Err(ApiError::Invalid(_))
    ));
    assert!(matches!(
        f.h.click(&t, 1, f.tab, "n999999"),
        Err(ApiError::NotFound(_))
    ));
}

#[test]
fn file_urls_need_filesystem_capability_everywhere() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    assert_eq!(
        denied(f.h.navigate(&t, 1, f.tab, "file:///home/me/secret.txt.html")),
        Denied::MissingCapability(C::OsFilesystem)
    );
    assert_eq!(
        denied(f.h.open_tab(&t, 1, "file:///home/me/secret.txt.html", None)),
        Denied::MissingCapability(C::OsFilesystem)
    );

    // the user opens a local file themselves; the agent must neither see nor read it
    let ft =
        f.h.browser
            .open_tab(f.home, "file:///home/me/secret.txt.html")
            .unwrap();
    assert!(!f.h.list_tabs(&t, 1).unwrap().to_string().contains("secret"));
    assert_eq!(
        denied(f.h.get_text(&t, 1, ft)),
        Denied::MissingCapability(C::OsFilesystem)
    );
    let ws = session(&mut f, Grant::for_level(Level::Interact).with(C::Workspace));
    assert!(!f.h.save_workspace(&ws, 1).unwrap().contains("secret"));

    let fs = session(
        &mut f,
        Grant::for_level(Level::Interact).with(C::OsFilesystem),
    );
    assert!(f.h.get_text(&fs, 1, ft).unwrap().contains("TOP SECRET"));
}

#[test]
fn history_cannot_be_used_to_reach_file_urls() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    f.h.browser
        .navigate(f.tab, "file:///home/me/secret.txt.html")
        .unwrap(); // user did this
    f.h.browser
        .navigate(f.tab, "https://shop.test/cart")
        .unwrap();
    assert_eq!(
        denied(f.h.go_back(&t, 1, f.tab)),
        Denied::MissingCapability(C::OsFilesystem)
    );
}

#[test]
fn terminal_is_walled_off_from_browser_level_agents() {
    let mut f = fixture();
    let term = f.h.browser.open_terminal_tab(f.home).unwrap();
    let t = browser_agent(&mut f);
    assert!(
        !f.h.list_tabs(&t, 1)
            .unwrap()
            .to_string()
            .contains("terminal")
    );
    assert_eq!(
        denied(f.h.open_terminal(&t, 1, None)),
        Denied::MissingCapability(C::Terminal)
    );
    for r in [
        f.h.get_text(&t, 1, term).map(|_| ()),
        f.h.close_tab(&t, 1, term),
        f.h.navigate(&t, 1, term, "https://shop.test/"),
        f.h.duplicate_tab(&t, 1, term).map(|_| ()),
    ] {
        assert_eq!(denied(r), Denied::MissingCapability(C::Terminal));
    }
    let tt = session(&mut f, Grant::for_level(Level::Interact).with(C::Terminal));
    assert!(
        f.h.list_tabs(&tt, 1)
            .unwrap()
            .to_string()
            .contains("terminal")
    );
    let new_term = f.h.open_terminal(&tt, 1, None).unwrap();
    assert_eq!(
        f.h.browser.tab(new_term).unwrap().kind,
        luno_browser::TabKind::Terminal
    );
    // even with the capability, a terminal tab cannot be repurposed as a web tab
    assert!(
        f.h.navigate(&tt, 1, new_term, "https://shop.test/")
            .is_err()
    );
}

#[test]
fn restore_workspace_cannot_smuggle_terminals_files_or_clobber_locked_spaces() {
    let mut f = fixture();
    let t = session(&mut f, Grant::for_level(Level::Interact).with(C::Workspace));
    let mut donor = Browser::new("x");
    donor.open_terminal_tab(donor.active_space).unwrap();
    assert_eq!(
        denied(f.h.restore_workspace(&t, 1, &donor.save_workspace())),
        Denied::MissingCapability(C::Terminal)
    );
    let mut donor = Browser::new("x");
    donor
        .open_tab(donor.active_space, "file:///etc/passwd")
        .unwrap();
    assert!(matches!(
        denied(f.h.restore_workspace(&t, 1, &donor.save_workspace())),
        Denied::MissingCapability(_)
    ));
    assert!(f.h.restore_workspace(&t, 1, "{not json").is_err());

    let ok = f.h.save_workspace(&t, 1).unwrap();
    f.h.restore_workspace(&t, 1, &ok).unwrap();

    let v = f.h.browser.create_space("Vault", "lock", "#000");
    f.h.browser.lock_space(v).unwrap();
    assert!(matches!(
        denied(f.h.restore_workspace(&t, 1, &ok)),
        Denied::Policy(_)
    ));
    assert!(f.h.browser.space(v).is_ok(), "locked space survived");
}

#[test]
fn snapshots_and_space_management() {
    let mut f = fixture();
    let ro = session(&mut f, Grant::for_level(Level::ReadOnly));
    assert_eq!(
        denied(f.h.create_snapshot(&ro, 1, f.home)),
        Denied::MissingCapability(C::Workspace)
    );
    let t = session(&mut f, Grant::for_level(Level::Interact));
    let snap = f.h.create_snapshot(&t, 1, f.home).unwrap();
    f.h.close_tab(&t, 1, f.tab).unwrap();
    f.h.restore_snapshot(&t, 1, f.home, snap).unwrap();
    assert_eq!(f.h.browser.space_tabs(f.home).unwrap().len(), 1);
    let s2 = f.h.create_space(&t, 1, "Research").unwrap();
    f.h.move_tab_to_space(&t, 1, f.tab, s2).unwrap();
    f.h.switch_space(&t, 1, s2).unwrap();
    f.h.lock_space(&t, 1, s2).unwrap();
    assert_eq!(
        denied(f.h.get_text(&t, 1, f.tab)),
        Denied::Inaccessible,
        "agent locked it; agent is now shut out"
    );
}

#[test]
fn audit_log_records_allowed_failed_and_denied() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    f.h.get_title(&t, 1, f.tab).unwrap();
    let _ = f.h.navigate(&t, 2, f.tab, "https://nowhere.test/");
    let _ = f.h.navigate(&t, 3, f.tab, "file:///x");
    let log = &f.h.ai.session(&t).unwrap().actions;
    assert!(matches!(log[0].outcome, Outcome::Allowed));
    assert!(log.iter().any(|a| matches!(a.outcome, Outcome::Failed(_))));
    assert!(
        log.iter()
            .any(|a| matches!(a.outcome, Outcome::Denied(_)) && a.tool == "navigate")
    );
}

#[test]
fn page_errors_are_reported_not_swallowed() {
    let mut f = fixture();
    let t = browser_agent(&mut f);
    f.h.browser
        .navigate(f.tab, "https://unknown.test/")
        .unwrap();
    assert!(matches!(f.h.get_text(&t, 1, f.tab), Err(ApiError::Page(_))));
}

#[test]
fn missing_permission_never_reveals_tab_existence() {
    let mut f = fixture();
    let vault = f.h.browser.create_space("Vault", "lock", "#000");
    let vt = f.h.browser.open_tab(vault, "https://bank.test/").unwrap();
    f.h.browser.lock_space(vault).unwrap();
    let ro = session(&mut f, Grant::for_level(Level::ReadOnly));
    let real_but_locked = f.h.navigate(&ro, 1, vt, "https://x.test/").unwrap_err();
    let nonexistent =
        f.h.navigate(&ro, 1, 987_654, "https://x.test/")
            .unwrap_err();
    assert_eq!(real_but_locked, nonexistent);
    let a = f.h.get_text(&ro, 1, vt).unwrap_err();
    let b = f.h.get_text(&ro, 1, 987_654).unwrap_err();
    assert_eq!(a, b);
}
