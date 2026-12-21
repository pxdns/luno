//! HTTP/2 interoperability against Node's `http2` server with the test PKI.
//! Skipped (with a message) when `node` is unavailable.

use luno_networking::{Client, NetError, Options, get};
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const D: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/testdata");

struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start() -> Option<(Server, u16)> {
    let port = TcpListener::bind("127.0.0.1:0")
        .ok()?
        .local_addr()
        .ok()?
        .port();
    let mut child = Command::new("node")
        .args([
            &format!("{D}/h2server.js"),
            &port.to_string(),
            &format!("{D}/leaf.pem"),
            &format!("{D}/leaf.key"),
            &format!("{D}/inter.pem"),
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut line = String::new();
    BufReader::new(child.stdout.take()?)
        .read_line(&mut line)
        .ok()?;
    (line.trim() == "ready").then_some((Server(child), port))
}

fn opts(http2: bool) -> Options {
    let pem = std::fs::read_to_string(format!("{D}/root.pem")).unwrap();
    let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    Options {
        allow_private: true,
        use_env_proxy: false,
        http2,
        extra_roots: vec![decode(&b64)],
        total_timeout: Duration::from_secs(15),
        ..Options::default()
    }
}

fn decode(s: &str) -> Vec<u8> {
    let (mut out, mut acc, mut bits) = (vec![], 0u32, 0);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    out
}

macro_rules! need {
    () => {
        match start() {
            Some(s) => s,
            None => {
                eprintln!("node unavailable; skipped");
                return;
            }
        }
    };
}

#[test]
fn basic_get_uses_http2() {
    let (_s, p) = need!();
    let r = get(&format!("https://127.0.0.1:{p}/"), &opts(true)).unwrap();
    assert_eq!(r.status, 200);
    let t = r.text();
    assert!(t.contains("hello h2 | https 127.0.0.1:"), "{t}");
    assert!(t.contains("enc=gzip, deflate, br"), "{t}");
    assert_eq!(r.conn.http, "h2");
    assert_eq!(r.conn.tls.as_deref(), Some("TLS 1.3"));
}

#[test]
fn http2_can_be_disabled_and_server_without_http1_then_fails_cleanly() {
    let (_s, p) = need!();
    // allowHTTP1:false + no h2 offered = no ALPN match; must be an error, not a hang.
    let e = get(&format!("https://127.0.0.1:{p}/"), &opts(false));
    assert!(e.is_err(), "{e:?}");
}

#[test]
fn large_body_exercises_flow_control() {
    let (_s, p) = need!();
    let o = Options {
        max_body: 1 << 20,
        ..opts(true)
    };
    let r = get(&format!("https://127.0.0.1:{p}/big"), &o).unwrap();
    assert_eq!(r.body.len(), 400_000);
}

#[test]
fn body_cap_is_enforced() {
    let (_s, p) = need!();
    let o = Options {
        max_body: 100_000,
        ..opts(true)
    };
    assert_eq!(
        get(&format!("https://127.0.0.1:{p}/big"), &o).unwrap_err(),
        NetError::TooLarge(100_000)
    );
}

#[test]
fn gzip_over_http2_is_decoded() {
    let (_s, p) = need!();
    assert_eq!(
        get(&format!("https://127.0.0.1:{p}/gz"), &opts(true))
            .unwrap()
            .text(),
        "zipped over h2"
    );
}

#[test]
fn huge_response_headers_use_continuation_and_hpack() {
    let (_s, p) = need!();
    let r = get(&format!("https://127.0.0.1:{p}/bighdr"), &opts(true)).unwrap();
    assert_eq!(r.text(), "bighdr ok");
    assert_eq!(r.header("x-pad-39").map(str::len), Some(939));
}

#[test]
fn multiple_set_cookie_headers_and_cookie_round_trip() {
    let (_s, p) = need!();
    let c = Client::new();
    let base = format!("https://127.0.0.1:{p}");
    c.get(&format!("{base}/cookies"), &opts(true)).unwrap();
    assert_eq!(c.cookie_count(), 2);
    let t = c.get(&format!("{base}/"), &opts(true)).unwrap().text();
    assert!(t.contains("cookie=a=1; b=2"), "{t}");
}

#[test]
fn redirect_and_error_statuses() {
    let (_s, p) = need!();
    let r = get(&format!("https://127.0.0.1:{p}/redir"), &opts(true)).unwrap();
    assert!(r.text().contains("hello h2"));
    assert_eq!(
        get(&format!("https://127.0.0.1:{p}/missing"), &opts(true))
            .unwrap()
            .status,
        404
    );
}

#[test]
fn reset_stream_and_goaway_are_errors() {
    for path in ["reset", "goaway"] {
        let (_s, p) = need!();
        let e = get(&format!("https://127.0.0.1:{p}/{path}"), &opts(true)).unwrap_err();
        assert!(
            matches!(e, NetError::Protocol(_) | NetError::Io(_)),
            "{path}: {e:?}"
        );
    }
}
