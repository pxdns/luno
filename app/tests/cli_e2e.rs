//! Spawns the real `luno` binary and speaks MCP to it over stdio.

use luno_json::Json;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};

fn luno() -> Command {
    Command::new(env!("CARGO_BIN_EXE_luno"))
}

struct Mcp {
    child: std::process::Child,
    rx: BufReader<std::process::ChildStdout>,
    id: u64,
}
impl Mcp {
    fn start(args: &[&str]) -> Mcp {
        Mcp::start_in(args, None)
    }
    fn start_in(args: &[&str], config: Option<&std::path::Path>) -> Mcp {
        let mut cmd = luno();
        if let Some(c) = config {
            cmd.env("LUNO_CONFIG_DIR", c);
        }
        let mut child = cmd
            .arg("mcp")
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let rx = BufReader::new(child.stdout.take().unwrap());
        Mcp { child, rx, id: 0 }
    }
    fn call(&mut self, method: &str, params: Json) -> Json {
        self.id += 1;
        let req = Json::obj([
            ("jsonrpc", "2.0".into()),
            ("id", self.id.into()),
            ("method", method.into()),
            ("params", params),
        ]);
        writeln!(self.child.stdin.as_mut().unwrap(), "{req}").unwrap();
        let mut line = String::new();
        self.rx.read_line(&mut line).unwrap();
        Json::parse(&line).unwrap()
    }
    fn tool(&mut self, name: &str, args: Json) -> (bool, String) {
        let r = self.call(
            "tools/call",
            Json::obj([("name", name.into()), ("arguments", args)]),
        );
        let res = r.get("result").unwrap_or_else(|| panic!("no result: {r}"));
        let text = res.get("content").unwrap().as_array().unwrap()[0]
            .str_field("text")
            .unwrap()
            .to_string();
        (
            res.get("isError").and_then(Json::as_bool).unwrap_or(false),
            text,
        )
    }
}
impl Drop for Mcp {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn page(dir: &std::path::Path) -> String {
    let p = dir.join("page.html");
    std::fs::write(&p, "<title>Local</title><h1>Hello agent</h1><a href=\"other.html\">More</a><input id=q type=search aria-label=Query>").unwrap();
    std::fs::write(
        dir.join("other.html"),
        "<title>Other</title><p>second page</p>",
    )
    .unwrap();
    luno_security::Url::from_file_path(&p)
}

fn tmp(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("luno-e2e-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn agent_drives_a_local_page_end_to_end() {
    let dir = tmp("drive");
    let url = page(&dir);
    let mut m = Mcp::start(&[
        "--grant",
        "interact,os_filesystem",
        "--confirm-computer-control",
    ]);
    let init = m.call("initialize", Json::obj([]));
    assert_eq!(
        init.get("result")
            .unwrap()
            .get("serverInfo")
            .unwrap()
            .str_field("name"),
        Some("luno")
    );

    let (err, tab) = m.tool(
        "browser_open_tab",
        Json::obj([("url", url.as_str().into())]),
    );
    assert!(!err, "{tab}");
    let tab: u64 = tab.parse().unwrap();
    let (_, tree) = m.tool(
        "browser_get_accessibility_tree",
        Json::obj([("tab", tab.into())]),
    );
    assert!(
        tree.contains("heading h1 \"Hello agent\"") && tree.contains("searchbox \"Query\""),
        "{tree}"
    );
    let (_, found) = m.tool(
        "browser_find_element",
        Json::obj([("tab", tab.into()), ("role", "link".into())]),
    );
    let handle = Json::parse(&found).unwrap().as_array().unwrap()[0]
        .str_field("id")
        .unwrap()
        .to_string();
    let (err, r) = m.tool(
        "browser_click",
        Json::obj([("tab", tab.into()), ("element", handle.into())]),
    );
    assert!(!err, "{r}");
    let (_, text) = m.tool("browser_get_text", Json::obj([("tab", tab.into())]));
    assert!(text.contains("second page"), "{text}");
    let (err, msg) = m.tool(
        "browser_navigate",
        Json::obj([("tab", tab.into()), ("url", "https://127.0.0.1:1/".into())]),
    );
    assert!(
        err && !msg.is_empty(),
        "remote fetch must fail honestly: {msg}"
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn read_only_session_cannot_even_open_local_files() {
    let dir = tmp("ro");
    let url = page(&dir);
    let mut m = Mcp::start(&["--grant", "read"]);
    let tools = m.call("tools/list", Json::obj([]));
    let names: Vec<String> = tools
        .get("result")
        .unwrap()
        .get("tools")
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t.str_field("name").unwrap().into())
        .collect();
    assert!(names.contains(&"browser_get_page".into()) && !names.contains(&"browser_click".into()));
    let (err, msg) = m.tool(
        "browser_open_tab",
        Json::obj([("url", url.as_str().into())]),
    );
    assert!(err && msg.contains("not granted"), "{msg}");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn browser_level_session_is_denied_local_files() {
    let dir = tmp("nofs");
    let url = page(&dir);
    let mut m = Mcp::start(&["--grant", "interact"]);
    let (err, msg) = m.tool(
        "browser_open_tab",
        Json::obj([("url", url.as_str().into())]),
    );
    assert!(err && msg.contains("os_filesystem"), "{msg}");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn computer_control_flags_require_explicit_confirmation() {
    let out = luno()
        .args(["mcp", "--grant", "os_input"])
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("--confirm-computer-control"));
    let out = luno()
        .args(["mcp", "--grant", "bogus"])
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!out.status.success());
}

#[test]
fn a11y_and_blocker_subcommands() {
    let dir = tmp("cmds");
    page(&dir);
    let out = luno()
        .args(["a11y", dir.join("page.html").to_str().unwrap()])
        .output()
        .unwrap();
    assert!(out.status.success());
    assert!(String::from_utf8_lossy(&out.stdout).contains("link \"More\""));

    let list = dir.join("list.txt");
    std::fs::write(
        &list,
        "||ads.example.com^$third-party\n@@||ads.example.com/ok^\n",
    )
    .unwrap();
    let run = |url: &str, src: &str| {
        let o = luno()
            .args([
                "blocker",
                list.to_str().unwrap(),
                url,
                "--source",
                src,
                "--type",
                "script",
            ])
            .output()
            .unwrap();
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    assert!(run("https://ads.example.com/x.js", "news.com").starts_with("BLOCK"));
    assert_eq!(run("https://ads.example.com/x.js", "example.com"), "ALLOW");
    assert!(run("https://ads.example.com/ok/x.js", "news.com").starts_with("EXEMPT"));
    assert!(luno().arg("version").output().unwrap().status.success());
    assert!(!luno().arg("nonsense").output().unwrap().status.success());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn agents_see_download_metadata_only_with_the_downloads_grant() {
    let dir = tmp("dl-mcp");
    let cfg = dir.join("cfg");
    std::fs::create_dir_all(&cfg).unwrap();
    std::fs::write(
        cfg.join("downloads.json"),
        r#"{"version":1,"locked_spaces":[9],"items":[
 {"id":1,"name":"report.pdf","state":"done","path":"/home/me/secret/report.pdf","url":"https://a.test/report.pdf","space":1,"space_name":"Work","sha256":"abababababababababababababababababababababababababababababababab","bytes":10,"started":5},
 {"id":2,"name":"private.pdf","state":"done","path":"/x","url":"https://b.test/p.pdf","space":9,"space_name":"Vault","sha256":"","bytes":1,"started":6}]}"#,
    )
    .unwrap();
    // Read-only grant: the tool is not offered and calling it is refused.
    let mut ro = Mcp::start_in(&["--grant", "read"], Some(&cfg));
    ro.call("initialize", Json::obj([]));
    let tools = ro.call("tools/list", Json::obj([])).to_string();
    assert!(!tools.contains("downloads_list"), "{tools}");
    drop(ro);
    // With the explicit grant: metadata of the visible download only.
    let mut m = Mcp::start_in(&["--grant", "read,downloads"], Some(&cfg));
    m.call("initialize", Json::obj([]));
    let (err, out) = m.tool("downloads_list", Json::obj([]));
    assert!(!err, "{out}");
    assert!(
        out.contains("report.pdf") && out.contains("a.test"),
        "{out}"
    );
    assert!(!out.contains("private.pdf"), "locked Space hidden: {out}");
    assert!(!out.contains("/home/me"), "paths are never exposed: {out}");
}
