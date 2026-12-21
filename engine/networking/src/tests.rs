use super::*;
use std::net::TcpListener;
use std::sync::mpsc;
use std::thread;

/// Serves each accepted connection with the next canned byte script.
fn serve(scripts: Vec<Vec<u8>>) -> (u16, mpsc::Receiver<String>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for s in scripts {
            let Ok((mut c, _)) = l.accept() else { return };
            let mut buf = [0u8; 4096];
            let mut got = Vec::new();
            while !got.windows(4).any(|w| w == b"\r\n\r\n") {
                match c.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => got.extend_from_slice(&buf[..n]),
                }
            }
            let _ = tx.send(String::from_utf8_lossy(&got).into_owned());
            let _ = c.write_all(&s);
            // linger so the client reads everything before FIN
            thread::sleep(Duration::from_millis(30));
        }
    });
    (port, rx)
}

fn local() -> Options {
    Options {
        allow_private: true,
        total_timeout: Duration::from_secs(5),
        ..Options::default()
    }
}

#[test]
fn content_length_body_and_request_shape() {
    let (p, rx) = serve(vec![
        b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: 5\r\n\r\nhello".to_vec(),
    ]);
    let r = get(&format!("http://127.0.0.1:{p}/a/b?x=1"), &local()).unwrap();
    assert_eq!((r.status, r.text().as_str()), (200, "hello"));
    let req = rx.recv().unwrap();
    assert!(req.starts_with("GET /a/b?x=1 HTTP/1.1\r\n"), "{req}");
    assert!(req.contains(&format!("Host: 127.0.0.1:{p}\r\n")));
    assert!(req.contains("User-Agent: luno/0.1\r\n"));
    assert!(req.contains("Accept-Encoding: identity\r\n"));
}

#[test]
fn chunked_body_with_extension_and_trailer() {
    let (p, _) = serve(vec![
        b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5;ext=1\r\nhello\r\n6\r\n world\r\n0\r\nX-T: 1\r\n\r\n".to_vec(),
    ]);
    let r = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap();
    assert_eq!(r.text(), "hello world");
}

#[test]
fn read_until_close_and_latin1() {
    let (p, _) = serve(vec![
        b"HTTP/1.0 200 OK\r\nContent-Type: text/plain; charset=ISO-8859-1\r\n\r\ncaf\xe9".to_vec(),
    ]);
    let r = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap();
    assert_eq!(r.text(), "café");
}

#[test]
fn follows_relative_redirect_and_reports_final_url() {
    let (p, _) = serve(vec![
        b"HTTP/1.1 302 Found\r\nLocation: /next\r\nContent-Length: 0\r\n\r\n".to_vec(),
        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".to_vec(),
    ]);
    let r = get(&format!("http://127.0.0.1:{p}/start"), &local()).unwrap();
    assert_eq!(r.text(), "ok");
    assert_eq!(r.url.path, "/next");
}

#[test]
fn redirect_loop_is_bounded() {
    let hop = b"HTTP/1.1 301 Moved\r\nLocation: /\r\nContent-Length: 0\r\n\r\n".to_vec();
    let (p, _) = serve(vec![hop; 20]);
    let e = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap_err();
    assert_eq!(e, NetError::TooManyRedirects);
}

#[test]
fn redirect_to_private_is_blocked_when_policy_forbids() {
    // Public-looking first hop is impossible offline, so test the check on
    // the redirect target directly: loopback is refused without allow_private.
    let e = get("http://127.0.0.1:9/", &Options::default()).unwrap_err();
    assert!(matches!(e, NetError::Blocked(_)), "{e:?}");
    let e = get("http://localhost:9/", &Options::default()).unwrap_err();
    assert!(matches!(e, NetError::Blocked(_)), "{e:?}");
    let e = get("http://[::1]:9/", &Options::default()).unwrap_err();
    assert!(matches!(e, NetError::Blocked(_)), "{e:?}");
}

#[test]
fn private_classifier() {
    for ip in [
        "10.0.0.1",
        "172.16.5.5",
        "192.168.1.1",
        "127.0.0.1",
        "169.254.169.254",
        "0.0.0.0",
        "100.64.0.1",
        "::1",
        "fe80::1",
        "fc00::1",
        "::ffff:10.0.0.1",
    ] {
        assert!(is_private(ip.parse().unwrap()), "{ip}");
    }
    for ip in [
        "8.8.8.8",
        "1.1.1.1",
        "2606:4700:4700::1111",
        "172.32.0.1",
        "100.128.0.1",
    ] {
        assert!(!is_private(ip.parse().unwrap()), "{ip}");
    }
}

#[test]
fn oversize_bodies_rejected() {
    let (p, _) = serve(vec![
        b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\nx".to_vec(),
        b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n400\r\n".to_vec(),
    ]);
    let o = Options {
        max_body: 100,
        ..local()
    };
    assert_eq!(
        get(&format!("http://127.0.0.1:{p}/"), &o).unwrap_err(),
        NetError::TooLarge(100)
    );
    assert_eq!(
        get(&format!("http://127.0.0.1:{p}/"), &o).unwrap_err(),
        NetError::TooLarge(100)
    );
}

#[test]
fn malformed_responses() {
    let cases: Vec<&[u8]> = vec![
        b"garbage\r\n\r\n",
        b"HTTP/1.1 abc OK\r\n\r\n",
        b"HTTP/1.1 999 X\r\n\r\n",
        b"HTTP/1.1 200 OK\r\nno-colon\r\n\r\n",
        b"HTTP/1.1 200 OK\r\nContent-Length: nope\r\n\r\n",
        b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nshort",
        b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n",
    ];
    for c in cases {
        let (p, _) = serve(vec![c.to_vec()]);
        let e = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap_err();
        assert!(matches!(e, NetError::Protocol(_)), "{c:?} -> {e:?}");
    }
}

#[test]
fn header_flood_rejected() {
    let mut s = b"HTTP/1.1 200 OK\r\n".to_vec();
    for i in 0..5000 {
        s.extend_from_slice(format!("X-{i}: {}\r\n", "a".repeat(40)).as_bytes());
    }
    s.extend_from_slice(b"\r\n");
    let (p, _) = serve(vec![s]);
    let e = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap_err();
    assert!(matches!(e, NetError::Protocol(_)), "{e:?}");
}

#[test]
fn no_body_statuses() {
    let (p, _) = serve(vec![b"HTTP/1.1 204 No Content\r\n\r\n".to_vec()]);
    let r = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap();
    assert!(r.body.is_empty() && r.status == 204);
}

#[test]
fn stalled_server_times_out() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let p = l.local_addr().unwrap().port();
    let h = thread::spawn(move || {
        let (_c, _) = l.accept().unwrap();
        thread::sleep(Duration::from_millis(1500));
    });
    let o = Options {
        total_timeout: Duration::from_millis(400),
        ..local()
    };
    let t = Instant::now();
    assert_eq!(
        get(&format!("http://127.0.0.1:{p}/"), &o).unwrap_err(),
        NetError::Timeout
    );
    assert!(t.elapsed() < Duration::from_millis(1200));
    h.join().unwrap();
}

#[test]
fn url_and_header_injection_rejected() {
    let o = local();
    assert!(get("http://127.0.0.1:1/a b", &o).is_err());
    let o2 = Options {
        headers: vec![("X-A".into(), "v\r\nInjected: 1".into())],
        ..local()
    };
    assert!(matches!(
        get("http://127.0.0.1:1/", &o2),
        Err(NetError::BadUrl(_))
    ));
}

#[test]
fn schemes() {
    assert_eq!(
        get("https://example.com/", &local()).unwrap_err(),
        NetError::TlsUnavailable
    );
    assert!(matches!(
        get("ftp://example.com/", &local()),
        Err(NetError::UnsupportedScheme(_))
    ));
    assert!(matches!(
        get("not a url", &local()),
        Err(NetError::BadUrl(_))
    ));
}

#[test]
fn connection_refused_reports_connect_error() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let p = l.local_addr().unwrap().port();
    drop(l);
    let e = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap_err();
    assert!(matches!(e, NetError::Connect(_)), "{e:?}");
}
