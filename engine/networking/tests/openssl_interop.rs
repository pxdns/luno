//! HTTPS interoperability against a real `openssl s_server` (TLS 1.3 and 1.2),
//! with a private test PKI. Skipped with a message when openssl is absent.

use luno_networking::{NetError, Options, get};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const D: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/testdata");

struct Server(Child, std::path::PathBuf);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
        let _ = std::fs::remove_dir_all(&self.1);
    }
}

/// macOS ships LibreSSL, whose `s_server` differs; only genuine OpenSSL is used.
fn real_openssl() -> bool {
    Command::new("openssl")
        .arg("version")
        .output()
        .map(|o| {
            let v = String::from_utf8_lossy(&o.stdout).into_owned();
            v.starts_with("OpenSSL 3") || v.starts_with("OpenSSL 1.1.1")
        })
        .unwrap_or(false)
}

fn start(cert: &str, key: &str, proto: &str, extra: &[&str]) -> Option<(Server, u16)> {
    if !real_openssl() {
        return None;
    }
    let port = TcpListener::bind("127.0.0.1:0")
        .ok()?
        .local_addr()
        .ok()?
        .port();
    let dir = std::env::temp_dir().join(format!("luno-net-{}-{port}", std::process::id()));
    std::fs::create_dir_all(&dir).ok()?;
    std::fs::write(dir.join("hello.txt"), "hello over tls\n").ok()?;
    std::fs::write(dir.join("big.txt"), "x".repeat(100_000)).ok()?;
    let child = Command::new("openssl")
        .current_dir(&dir)
        .args(["s_server", proto, "-WWW", "-accept", &port.to_string()])
        .args([
            "-cert",
            &format!("{D}/{cert}"),
            "-key",
            &format!("{D}/{key}"),
        ])
        .args(["-cert_chain", &format!("{D}/inter.pem")])
        .args(extra)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let srv = Server(child, dir);
    for _ in 0..100 {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return Some((srv, port));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    None
}

fn opts(trust_test_root: bool) -> Options {
    let der = if trust_test_root {
        let pem = std::fs::read_to_string(format!("{D}/root.pem")).unwrap();
        let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
        vec![b64_decode(&b64)]
    } else {
        vec![]
    };
    Options {
        allow_private: true,
        use_env_proxy: false,
        extra_roots: der,
        total_timeout: Duration::from_secs(15),
        ..Options::default()
    }
}

fn b64_decode(s: &str) -> Vec<u8> {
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
    ($s:expr) => {
        match $s {
            Some(s) => s,
            None => {
                eprintln!("openssl s_server unavailable; skipped");
                return;
            }
        }
    };
}

#[test]
fn tls13_ecdsa_leaf() {
    let (_s, p) = need!(start("leaf.pem", "leaf.key", "-tls1_3", &[]));
    let r = get(&format!("https://127.0.0.1:{p}/hello.txt"), &opts(true)).unwrap();
    assert_eq!(r.status, 200);
    assert!(r.text().contains("hello over tls"), "{}", r.text());
    assert_eq!(r.conn.tls.as_deref(), Some("TLS 1.3"));
    assert!(
        r.conn
            .cipher
            .as_deref()
            .is_some_and(|c| c.starts_with("TLS13_")),
        "{:?}",
        r.conn
    );
}

#[test]
fn tls13_rsa_leaf_aes128() {
    let (_s, p) = need!(start(
        "rsaleaf.pem",
        "rsaleaf.key",
        "-tls1_3",
        &["-ciphersuites", "TLS_AES_128_GCM_SHA256"]
    ));
    let r = get(&format!("https://127.0.0.1:{p}/hello.txt"), &opts(true)).unwrap();
    assert!(r.text().contains("hello over tls"));
}

#[test]
fn tls12_works_too() {
    let (_s, p) = need!(start("leaf.pem", "leaf.key", "-tls1_2", &[]));
    let r = get(&format!("https://127.0.0.1:{p}/hello.txt"), &opts(true)).unwrap();
    assert!(r.text().contains("hello over tls"));
    assert_eq!(r.conn.tls.as_deref(), Some("TLS 1.2"));
}

#[test]
fn large_multi_record_response() {
    let (_s, p) = need!(start("leaf.pem", "leaf.key", "-tls1_3", &[]));
    let r = get(&format!("https://127.0.0.1:{p}/big.txt"), &opts(true)).unwrap();
    assert!(r.text().matches('x').count() >= 100_000);
}

#[test]
fn wrong_hostname_is_rejected() {
    let (_s, p) = need!(start("leaf.pem", "leaf.key", "-tls1_3", &[]));
    // positive control: the same server works when the name matches
    assert!(get(&format!("https://127.0.0.1:{p}/hello.txt"), &opts(true)).is_ok());
    // cert has no DNS name "localhost"
    let e = get(&format!("https://localhost:{p}/hello.txt"), &opts(true)).unwrap_err();
    assert!(matches!(e, NetError::Tls(_)), "{e:?}");
}

#[test]
fn untrusted_root_is_rejected() {
    let (_s, p) = need!(start("leaf.pem", "leaf.key", "-tls1_3", &[]));
    assert!(get(&format!("https://127.0.0.1:{p}/hello.txt"), &opts(true)).is_ok());
    let e = get(&format!("https://127.0.0.1:{p}/hello.txt"), &opts(false)).unwrap_err();
    assert!(matches!(e, NetError::Tls(_)), "{e:?}");
    assert!(e.to_string().to_lowercase().contains("unknown"), "{e}");
}

#[test]
fn plain_http_server_on_https_url_fails_cleanly() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || {
        use std::io::Write;
        if let Ok((mut c, _)) = l.accept() {
            let _ = c.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
        }
    });
    assert!(get(&format!("https://127.0.0.1:{port}/"), &opts(true)).is_err());
}

#[test]
fn truncated_length_framed_body_is_an_error_even_without_close_notify() {
    // A server that promises 1000 bytes, sends 10, then drops TCP. Using
    // openssl is awkward here, so check the plain-HTTP framing path that the
    // TLS EOF handling shares.
    use std::io::Write;
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || {
        if let Ok((mut c, _)) = l.accept() {
            let mut b = [0u8; 1024];
            let _ = std::io::Read::read(&mut c, &mut b);
            let _ = c.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n0123456789");
        }
    });
    let e = get(&format!("http://127.0.0.1:{port}/"), &opts(false)).unwrap_err();
    assert!(matches!(e, NetError::Protocol(_)), "{e:?}");
}
