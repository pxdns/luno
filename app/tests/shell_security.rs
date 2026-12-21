//! `luno shell` serves the UI over loopback. These tests start the real binary and
//! check that it can't be driven by other sites (token, Host check, CSRF header).
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};

struct Shell {
    child: Child,
    port: u16,
    token: String,
    _dir: std::path::PathBuf,
}
impl Drop for Shell {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self._dir);
    }
}

fn start(tag: &str) -> Shell {
    let dir = std::env::temp_dir().join(format!("luno-shell-test-{tag}-{}", std::process::id()));
    let mut child = Command::new(env!("CARGO_BIN_EXE_luno"))
        .args(["shell", "--config"])
        .arg(&dir)
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn luno shell");
    let mut line = String::new();
    BufReader::new(child.stdout.as_mut().unwrap())
        .read_line(&mut line)
        .unwrap();
    // "luno shell listening on http://127.0.0.1:PORT/?t=TOKEN"
    let rest = line.split("127.0.0.1:").nth(1).expect("url in banner");
    let port: u16 = rest.split('/').next().unwrap().parse().unwrap();
    let token = rest.split("t=").nth(1).unwrap().trim().to_string();
    Shell {
        child,
        port,
        token,
        _dir: dir,
    }
}

fn request(
    s: &Shell,
    method: &str,
    path: &str,
    host: &str,
    extra: &str,
    body: &str,
) -> (u16, String) {
    let mut c = TcpStream::connect(("127.0.0.1", s.port)).unwrap();
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    c.write_all(req.as_bytes()).unwrap();
    let mut out = String::new();
    c.read_to_string(&mut out).unwrap();
    let code = out.split(' ').nth(1).unwrap().parse().unwrap();
    (code, out)
}

#[test]
fn needs_token_and_correct_host() {
    let s = start("auth");
    let host = format!("127.0.0.1:{}", s.port);
    let cookie = format!("Cookie: luno_t={}\r\n", s.token);
    assert_eq!(request(&s, "GET", "/", &host, "", "").0, 403, "no token");
    assert_eq!(
        request(&s, "GET", "/?t=wrong", &host, "", "").0,
        403,
        "wrong token"
    );
    let ok = request(&s, "GET", &format!("/?t={}", s.token), &host, "", "");
    assert_eq!(ok.0, 200);
    assert!(ok.1.contains("SameSite=Strict") && ok.1.contains("HttpOnly"));
    assert_eq!(
        request(&s, "GET", "/api/state", &host, "", "").0,
        403,
        "state needs cookie"
    );
    assert_eq!(request(&s, "GET", "/api/state", &host, &cookie, "").0, 200);
    // DNS-rebinding style: right token, attacker-controlled Host
    assert_eq!(
        request(&s, "GET", "/api/state", "evil.example", &cookie, "").0,
        403
    );
    assert_eq!(
        request(
            &s,
            "GET",
            "/api/state",
            &format!("evil.example:{}", s.port),
            &cookie,
            ""
        )
        .0,
        403
    );
}

#[test]
fn writes_need_the_custom_header_and_assets_cannot_escape() {
    let s = start("csrf");
    let host = format!("127.0.0.1:{}", s.port);
    let cookie = format!("Cookie: luno_t={}\r\n", s.token);
    let body = r#"{"op":"new_tab"}"#;
    assert_eq!(
        request(&s, "POST", "/api/do", &host, &cookie, body).0,
        403,
        "no X-Luno"
    );
    let with = format!("{cookie}X-Luno: 1\r\n");
    assert_eq!(request(&s, "POST", "/api/do", &host, &with, body).0, 200);
    let bad = request(&s, "POST", "/api/appearance", &host, &with, "[1,2]");
    assert_eq!(bad.0, 400, "appearance must be an object with a version");
    assert_eq!(
        request(
            &s,
            "POST",
            "/api/appearance",
            &host,
            &cookie,
            "{\"version\":1}"
        )
        .0,
        403
    );
    assert_eq!(
        request(
            &s,
            "POST",
            "/api/appearance",
            &host,
            &with,
            "{\"version\":1}"
        )
        .0,
        200
    );
    for p in [
        "/assets/newtab/../../Cargo.toml",
        "/assets/../Cargo.toml",
        "/assets/newtab/%2e%2e/x.jpg",
        "/assets/other/x.jpg",
        "/assets/newtab/x.png",
    ] {
        assert_eq!(request(&s, "GET", p, &host, &cookie, "").0, 404, "{p}");
    }
}

#[test]
fn terminal_tabs_cannot_be_created_by_navigation() {
    let s = start("term");
    let host = format!("127.0.0.1:{}", s.port);
    let h = format!("Cookie: luno_t={}\r\nX-Luno: 1\r\n", s.token);
    let (_, st) = request(&s, "GET", "/api/state", &host, &h, "");
    assert!(st.contains("\"terminal\":false"));
    let (_, r) = request(&s, "POST", "/api/do", &host, &h, r#"{"op":"new_tab"}"#);
    let tab = r
        .split("\"id\":")
        .last()
        .unwrap()
        .split(',')
        .next()
        .unwrap()
        .to_string();
    let nav = format!(r#"{{"op":"navigate","tab":{tab},"url":"luno://terminal"}}"#);
    let (_, r) = request(&s, "POST", "/api/do", &host, &h, &nav);
    assert!(r.contains("error"), "{r}");
}
