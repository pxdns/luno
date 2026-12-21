//! Interoperability: handshake + HTTP over TLS 1.3 against a real
//! `openssl s_server`. Skipped (with a message) when openssl is absent.

use luno_tls::client::{Config, TlsStream, unix_now};
use luno_tls::{pem, x509::Cert};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const D: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/src/testdata");

struct Server(Child, std::path::PathBuf);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
        let _ = std::fs::remove_dir_all(&self.1);
    }
}

fn start(cert: &str, key: &str, suites: Option<&str>) -> Option<(Server, u16)> {
    let port = {
        let l = TcpListener::bind("127.0.0.1:0").ok()?;
        l.local_addr().ok()?.port()
    };
    let dir = std::env::temp_dir().join(format!("luno-tls-{}-{port}", std::process::id()));
    std::fs::create_dir_all(&dir).ok()?;
    std::fs::write(dir.join("hello.txt"), "hello over tls 1.3\n").ok()?;
    // big file to exercise multi-record reads
    std::fs::write(dir.join("big.txt"), "x".repeat(100_000)).ok()?;
    let mut cmd = Command::new("openssl");
    cmd.current_dir(&dir)
        .args(["s_server", "-tls1_3", "-WWW", "-accept", &port.to_string()])
        .args([
            "-cert",
            &format!("{D}/{cert}"),
            "-key",
            &format!("{D}/{key}"),
        ])
        .args(["-cert_chain", &format!("{D}/inter.pem")])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(s) = suites {
        cmd.args(["-ciphersuites", s]);
    }
    let child = cmd.spawn().ok()?;
    let srv = Server(child, dir);
    for _ in 0..100 {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return Some((srv, port));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    None
}

fn anchors() -> Vec<Cert> {
    let p = std::fs::read_to_string(format!("{D}/root.pem")).unwrap();
    pem::certificates(&p)
        .iter()
        .map(|d| Cert::parse(d).unwrap())
        .collect()
}

fn fetch(port: u16, host: &str, path: &str) -> Result<(String, String), String> {
    let tcp = TcpStream::connect(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    tcp.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let a = anchors();
    let cfg = Config {
        anchors: &a,
        now: unix_now(),
        alpn: &["http/1.1"],
    };
    let mut tls = TlsStream::connect(tcp, host, &cfg).map_err(|e| e.to_string())?;
    let suite = format!("{:#06x}", tls.suite);
    tls.write_all(format!("GET {path} HTTP/1.0\r\n\r\n").as_bytes())
        .map_err(|e| e.to_string())?;
    let mut out = vec![];
    tls.read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok((suite, String::from_utf8_lossy(&out).into_owned()))
}

macro_rules! need_server {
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
fn ecdsa_p384_leaf_aes256() {
    let (_s, port) = need_server!(start(
        "leaf.pem",
        "leaf.key",
        Some("TLS_AES_256_GCM_SHA384")
    ));
    let (suite, body) = fetch(port, "example.test", "/hello.txt").unwrap();
    assert_eq!(suite, "0x1302");
    assert!(body.contains("hello over tls 1.3"), "{body}");
}

#[test]
fn rsa_pss_leaf_aes128() {
    let (_s, port) = need_server!(start(
        "rsaleaf.pem",
        "rsaleaf.key",
        Some("TLS_AES_128_GCM_SHA256")
    ));
    let (suite, body) = fetch(port, "example.test", "/hello.txt").unwrap();
    assert_eq!(suite, "0x1301");
    assert!(body.contains("hello over tls 1.3"), "{body}");
}

#[test]
fn large_multi_record_response() {
    let (_s, port) = need_server!(start("leaf.pem", "leaf.key", None));
    let (_, body) = fetch(port, "example.test", "/big.txt").unwrap();
    assert!(
        body.matches('x').count() >= 100_000,
        "got {} x",
        body.matches('x').count()
    );
}

#[test]
fn wrong_hostname_is_rejected() {
    let (_s, port) = need_server!(start("leaf.pem", "leaf.key", None));
    let e = fetch(port, "evil.test", "/hello.txt").unwrap_err();
    assert!(e.contains("HostnameMismatch"), "{e}");
}

#[test]
fn untrusted_root_is_rejected() {
    let (_s, port) = need_server!(start("leaf.pem", "leaf.key", None));
    let tcp = TcpStream::connect(("127.0.0.1", port)).unwrap();
    tcp.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let cfg = Config {
        anchors: &[],
        now: unix_now(),
        alpn: &[],
    };
    let e = TlsStream::connect(tcp, "example.test", &cfg).err().unwrap();
    assert!(e.0.contains("NoPathToRoot"), "{e}");
}

#[test]
fn expired_clock_is_rejected() {
    let (_s, port) = need_server!(start("leaf.pem", "leaf.key", None));
    let tcp = TcpStream::connect(("127.0.0.1", port)).unwrap();
    tcp.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let a = anchors();
    let cfg = Config {
        anchors: &a,
        now: 5_000_000_000,
        alpn: &[],
    }; // year 2128
    let e = TlsStream::connect(tcp, "example.test", &cfg).err().unwrap();
    assert!(e.0.contains("Expired"), "{e}");
}

#[test]
fn non_tls_peer_fails_cleanly() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || {
        if let Ok((mut c, _)) = l.accept() {
            let _ = c.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n");
        }
    });
    let tcp = TcpStream::connect(("127.0.0.1", port)).unwrap();
    tcp.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let a = anchors();
    let cfg = Config {
        anchors: &a,
        now: unix_now(),
        alpn: &[],
    };
    assert!(TlsStream::connect(tcp, "example.test", &cfg).is_err());
}
