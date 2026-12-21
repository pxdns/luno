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
    assert!(req.contains("Accept-Encoding: gzip, deflate, br\r\n"));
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
    assert!(matches!(
        get("https://127.0.0.1:1/", &local()),
        Err(NetError::Connect(_))
    ));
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

// ---------- Client: compression, cookies, cache ----------

fn gz(d: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::GzEncoder::new(vec![], flate2::Compression::default());
    e.write_all(d).unwrap();
    e.finish().unwrap()
}

fn http(status: &str, headers: &str, body: &[u8]) -> Vec<u8> {
    let mut v = format!(
        "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\n\r\n",
        body.len()
    )
    .into_bytes();
    v.extend_from_slice(body);
    v
}

#[test]
fn gzip_response_is_decoded_and_request_advertises_encodings() {
    let (p, rx) = serve(vec![http(
        "200 OK",
        "Content-Encoding: gzip\r\nContent-Type: text/html\r\n",
        &gz(b"<p>zipped page</p>"),
    )]);
    let r = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap();
    assert_eq!(r.text(), "<p>zipped page</p>");
    assert!(r.header("content-encoding").is_none());
    assert!(
        rx.recv()
            .unwrap()
            .contains("Accept-Encoding: gzip, deflate, br")
    );
}

#[test]
fn gzip_bomb_over_http_is_rejected() {
    let (p, _) = serve(vec![http(
        "200 OK",
        "Content-Encoding: gzip\r\n",
        &gz(&vec![0u8; 20 * 1024 * 1024]),
    )]);
    let o = Options {
        max_body: 1 << 20,
        ..local()
    };
    assert_eq!(
        get(&format!("http://127.0.0.1:{p}/"), &o).unwrap_err(),
        NetError::TooLarge(1 << 20)
    );
}

#[test]
fn cookies_persist_across_requests_and_set_on_redirects() {
    let (p, rx) = serve(vec![
        http(
            "302 Found",
            "Location: /home\r\nSet-Cookie: sid=abc; Path=/\r\n",
            b"",
        ),
        http(
            "200 OK",
            "Set-Cookie: theme=dark; Path=/; Max-Age=3600\r\n",
            b"home",
        ),
        http("200 OK", "", b"again"),
    ]);
    let c = Client::new();
    let base = format!("http://127.0.0.1:{p}");
    c.get(&format!("{base}/login"), &local()).unwrap();
    let first = rx.recv().unwrap();
    assert!(
        !first.contains("Cookie:"),
        "no cookie on first request: {first}"
    );
    let second = rx.recv().unwrap();
    assert!(
        second.contains("Cookie: sid=abc"),
        "cookie set on a redirect response must be sent: {second}"
    );
    c.get(&format!("{base}/other"), &local()).unwrap();
    let third = rx.recv().unwrap();
    assert!(
        third.contains("sid=abc") && third.contains("theme=dark"),
        "{third}"
    );
    // persistence across clients through export/import (session cookie is not exported)
    let saved = c.export_cookies();
    assert!(saved.contains("theme") && !saved.contains("sid"));
    let c2 = Client::new();
    c2.import_cookies(&saved);
    assert_eq!(c2.cookie_count(), 1);
}

#[test]
fn free_get_does_not_share_cookies() {
    let (p, rx) = serve(vec![
        http("200 OK", "Set-Cookie: a=1\r\n", b"x"),
        http("200 OK", "", b"y"),
    ]);
    let u = format!("http://127.0.0.1:{p}/");
    get(&u, &local()).unwrap();
    get(&u, &local()).unwrap();
    rx.recv().unwrap();
    assert!(!rx.recv().unwrap().contains("Cookie:"));
}

#[test]
fn cache_serves_fresh_entries_without_network_and_expires() {
    let (p, rx) = serve(vec![
        http("200 OK", "Cache-Control: max-age=60\r\n", b"v1"),
        http("200 OK", "Cache-Control: max-age=60\r\n", b"v2"),
    ]);
    let mut c = Client::new();
    c.clock = Some(1_000_000);
    let u = format!("http://127.0.0.1:{p}/res");
    assert_eq!(c.get(&u, &local()).unwrap().text(), "v1");
    assert_eq!(c.get(&u, &local()).unwrap().text(), "v1"); // served from cache
    assert_eq!(
        rx.try_iter().count(),
        1,
        "second call must not hit the server"
    );
    c.clock = Some(1_000_061);
    assert_eq!(c.get(&u, &local()).unwrap().text(), "v2"); // stale -> refetch
    assert_eq!(rx.try_iter().count(), 1);
}

#[test]
fn etag_revalidation_uses_304() {
    let (p, rx) = serve(vec![
        http(
            "200 OK",
            "ETag: \"abc\"\r\nCache-Control: max-age=0\r\n",
            b"body-1",
        ),
        http("304 Not Modified", "ETag: \"abc\"\r\n", b""),
    ]);
    let c = Client::new();
    let u = format!("http://127.0.0.1:{p}/e");
    assert_eq!(c.get(&u, &local()).unwrap().text(), "body-1");
    let r = c.get(&u, &local()).unwrap();
    assert_eq!((r.status, r.text().as_str()), (200, "body-1"));
    rx.recv().unwrap();
    assert!(rx.recv().unwrap().contains("If-None-Match: \"abc\""));
}

#[test]
fn no_store_and_set_cookie_responses_are_not_cached() {
    let (p, rx) = serve(vec![
        http("200 OK", "Cache-Control: no-store\r\n", b"a"),
        http("200 OK", "Cache-Control: no-store\r\n", b"b"),
    ]);
    let c = Client::new();
    let u = format!("http://127.0.0.1:{p}/n");
    assert_eq!(c.get(&u, &local()).unwrap().text(), "a");
    assert_eq!(c.get(&u, &local()).unwrap().text(), "b");
    assert_eq!(rx.try_iter().count(), 2);
}

#[test]
fn authorization_is_dropped_on_cross_origin_redirect() {
    let (p2, rx2) = serve(vec![http("200 OK", "", b"done")]);
    let (p1, rx1) = serve(vec![http(
        "302 Found",
        &format!("Location: http://127.0.0.1:{p2}/landing\r\n"),
        b"",
    )]);
    let o = Options {
        headers: vec![("Authorization".into(), "Bearer secret".into())],
        ..local()
    };
    get(&format!("http://127.0.0.1:{p1}/"), &o).unwrap();
    assert!(rx1.recv().unwrap().contains("Authorization: Bearer secret"));
    assert!(!rx2.recv().unwrap().contains("Authorization"));
}

#[test]
fn samesite_applies_to_cross_site_subresource_requests() {
    let (p, rx) = serve(vec![
        http(
            "200 OK",
            "Set-Cookie: lax=1; SameSite=Lax; Max-Age=999\r\n",
            b"a",
        ),
        http("200 OK", "", b"b"),
        http("200 OK", "", b"c"),
    ]);
    let c = Client::new();
    let u = format!("http://127.0.0.1:{p}/");
    c.get(&u, &local()).unwrap();
    // cross-site subresource: Lax cookie withheld
    let o = Options {
        initiator: Some("http://other.test/".into()),
        top_level: false,
        ..local()
    };
    c.forget(&u);
    c.get(&u, &o).unwrap();
    // cross-site top-level navigation: Lax cookie sent
    let o = Options {
        initiator: Some("http://other.test/".into()),
        top_level: true,
        ..local()
    };
    c.forget(&u);
    c.get(&u, &o).unwrap();
    rx.recv().unwrap();
    assert!(!rx.recv().unwrap().contains("Cookie:"));
    assert!(rx.recv().unwrap().contains("Cookie: lax=1"));
}

fn tmpdir(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("luno-dl-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn noprogress() -> Box<dyn FnMut(u64, Option<u64>) -> bool + Send> {
    Box::new(|_, _| true)
}

#[test]
fn download_streams_to_file_with_progress_and_filename() {
    let body: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
    let (port, rx) = serve(vec![http(
        "200 OK",
        "Content-Disposition: attachment; filename=\"a b.bin\"\r\n",
        &body,
    )]);
    let d = tmpdir("ok");
    let dest = d.join("out.bin");
    let seen = std::sync::Arc::new(Mutex::new((0u64, None)));
    let s2 = seen.clone();
    let c = Client::new();
    let info = c
        .download(
            &format!("http://127.0.0.1:{port}/x/file.zip"),
            &dest,
            1 << 20,
            &local(),
            Box::new(move |n, t| {
                *s2.lock().unwrap() = (n, t);
                true
            }),
        )
        .unwrap();
    assert!(info.saved);
    assert_eq!(info.bytes, body.len() as u64);
    assert_eq!(std::fs::read(&dest).unwrap(), body);
    assert!(!d.join("out.bin.part").exists());
    assert_eq!(
        *seen.lock().unwrap(),
        (body.len() as u64, Some(body.len() as u64))
    );
    assert!(
        rx.recv()
            .unwrap()
            .to_ascii_lowercase()
            .contains("accept-encoding: identity")
    );
    assert_eq!(info.filename, "a b.bin");
}

#[test]
fn download_over_limit_leaves_no_files() {
    let (port, _rx) = serve(vec![http("200 OK", "", &vec![7u8; 50_000])]);
    let d = tmpdir("big");
    let dest = d.join("o.bin");
    let r = Client::new().download(
        &format!("http://127.0.0.1:{port}/"),
        &dest,
        1000,
        &local(),
        noprogress(),
    );
    assert!(matches!(r, Err(NetError::TooLarge(_))), "{r:?}");
    assert!(!dest.exists());
    assert!(!d.join("o.bin.part").exists());
}

#[test]
fn download_non_2xx_saves_nothing_and_redirect_is_followed() {
    let (port, _rx) = serve(vec![http("404 Not Found", "", b"nope")]);
    let d = tmpdir("404");
    let dest = d.join("o");
    let info = Client::new()
        .download(
            &format!("http://127.0.0.1:{port}/"),
            &dest,
            1 << 20,
            &local(),
            noprogress(),
        )
        .unwrap();
    assert!(!info.saved);
    assert_eq!(info.status, 404);
    assert!(!dest.exists() && !d.join("o.part").exists());

    let (port, _rx) = serve(vec![
        b"HTTP/1.1 302 Found\r\nLocation: /real.txt\r\nContent-Length: 3\r\n\r\nabc".to_vec(),
        http("200 OK", "", b"hello"),
    ]);
    let dest = d.join("r");
    let info = Client::new()
        .download(
            &format!("http://127.0.0.1:{port}/"),
            &dest,
            1 << 20,
            &local(),
            noprogress(),
        )
        .unwrap();
    assert!(info.saved);
    assert_eq!(std::fs::read(&dest).unwrap(), b"hello");
    assert_eq!(info.filename, "real.txt");
}

#[test]
fn disk_cache_round_trips_and_serves_without_network() {
    let (p, rx) = serve(vec![http(
        "200 OK",
        "Cache-Control: max-age=600\r\nContent-Type: text/plain\r\n",
        b"persisted \xff\x00 body",
    )]);
    let mut a = Client::new();
    a.clock = Some(1_000_000);
    let u = format!("http://127.0.0.1:{p}/d");
    a.get(&u, &local()).unwrap();
    rx.recv().unwrap();
    let blob = a.export_cache();

    let mut b = Client::new();
    b.clock = Some(1_000_100);
    b.import_cache(&blob);
    let r = b.get(&u, &local()).unwrap();
    assert_eq!(r.body, b"persisted \xff\x00 body");
    assert_eq!(r.header("content-type"), Some("text/plain"));
    assert!(rx.try_recv().is_err(), "served from the imported cache");

    // Once stale with no validators it is neither exported nor served.
    let mut c = Client::new();
    c.clock = Some(1_000_700);
    c.import_cache(&blob);
    assert_eq!(c.export_cache(), b"LUNOC1");
}

#[test]
fn disk_cache_survives_garbage_and_truncation() {
    let (p, rx) = serve(vec![http("200 OK", "Cache-Control: max-age=600\r\n", b"x")]);
    let mut a = Client::new();
    a.clock = Some(1_000_000);
    a.get(&format!("http://127.0.0.1:{p}/g"), &local()).unwrap();
    rx.recv().unwrap();
    let blob = a.export_cache();
    for cut in 0..blob.len() {
        let c = Client::new();
        c.import_cache(&blob[..cut]); // must not panic
    }
    let c = Client::new();
    c.import_cache(b"not a cache");
    c.import_cache(&[]);
    let mut bad = blob.clone();
    for i in 6..bad.len().min(40) {
        bad[i] = 0xff;
    }
    c.import_cache(&bad);
    // An entry stamped in the future (clock changed) is distrusted.
    let mut early = Client::new();
    early.clock = Some(10);
    early.import_cache(&blob);
    assert_eq!(early.export_cache(), b"LUNOC1");
}

#[test]
fn hsts_round_trips_and_expires() {
    let mut a = Client::new();
    a.clock = Some(1000);
    a.hsts
        .lock()
        .unwrap()
        .record("example.org", "max-age=100; includeSubDomains", 1000);
    let t = a.export_hsts();
    let mut b = Client::new();
    b.clock = Some(1050);
    b.import_hsts(&t);
    assert!(b.hsts.lock().unwrap().applies("www.example.org", 1050));
    let mut c = Client::new();
    c.clock = Some(1200);
    c.import_hsts(&t);
    assert!(!c.hsts.lock().unwrap().applies("example.org", 1200));
    c.import_hsts("garbage\n\t\t\nx\tnotnum\t1\n");
}

fn dns_reply(qtype: u16, ip: Option<[u8; 4]>) -> Vec<u8> {
    let mut m = vec![0, 0, 0x81, 0x80, 0, 1, 0, ip.is_some() as u8, 0, 0, 0, 0];
    m.extend_from_slice(&[4, b's', b'i', b't', b'e', 4, b't', b'e', b's', b't', 0]);
    m.extend_from_slice(&qtype.to_be_bytes());
    m.extend_from_slice(&[0, 1]);
    if let Some(ip) = ip {
        m.extend_from_slice(&[0xC0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]);
        m.extend_from_slice(&ip);
    }
    m
}

fn dns_http(qtype: u16, ip: Option<[u8; 4]>) -> Vec<u8> {
    http(
        "200 OK",
        "Content-Type: application/dns-message\r\n",
        &dns_reply(qtype, ip),
    )
}

#[test]
fn doh_resolves_names_and_policy_still_applies() {
    // Target web server, reached by a made-up name that only DoH can resolve.
    let (web, wrx) = serve(vec![http("200 OK", "", b"via doh")]);
    let (dns, drx) = serve(vec![dns_http(1, Some([127, 0, 0, 1])), dns_http(28, None)]);
    let o = Options {
        doh: Some(format!("http://127.0.0.1:{dns}/dns-query")),
        use_env_proxy: false,
        ..local()
    };
    let r = get(&format!("http://site.test:{web}/p"), &o).unwrap();
    assert_eq!(r.text(), "via doh");
    let q1 = drx.recv().unwrap();
    assert!(q1.starts_with("GET /dns-query?dns="), "{q1}");
    assert!(
        q1.to_ascii_lowercase()
            .contains("accept: application/dns-message")
    );
    assert!(wrx.recv().unwrap().contains("Host: site.test"));
}

#[test]
fn doh_answers_pointing_at_private_ips_are_blocked_by_policy() {
    let (dns, _rx) = serve(vec![dns_http(1, Some([10, 1, 2, 3])), dns_http(28, None)]);
    let o = Options {
        doh: Some(format!("http://127.0.0.1:{dns}/dns-query")),
        use_env_proxy: false,
        allow_private: false,
        ..local()
    };
    let r = get("http://rebind.test:81/", &o);
    assert!(matches!(r, Err(NetError::Blocked(_))), "{r:?}");
}

#[test]
fn doh_failures_are_dns_errors() {
    let (dns, _rx) = serve(vec![http("500 Oops", "", b"x")]);
    let o = Options {
        doh: Some(format!("http://127.0.0.1:{dns}/q")),
        use_env_proxy: false,
        ..local()
    };
    assert!(matches!(
        get("http://fail.test/", &o),
        Err(NetError::Dns(_))
    ));
    let (dns, _rx) = serve(vec![http(
        "200 OK",
        "Content-Type: text/html\r\n",
        b"<html>",
    )]);
    let o = Options {
        doh: Some(format!("http://127.0.0.1:{dns}/q")),
        ..o
    };
    assert!(matches!(
        get("http://fail2.test/", &o),
        Err(NetError::Dns(_))
    ));
}

#[test]
fn download_can_be_cancelled_and_cleans_up() {
    let (port, _rx) = serve(vec![http("200 OK", "", &vec![1u8; 100_000])]);
    let d = tmpdir("cancel");
    let dest = d.join("c.bin");
    let r = Client::new().download(
        &format!("http://127.0.0.1:{port}/"),
        &dest,
        1 << 20,
        &local(),
        Box::new(|_, _| false),
    );
    assert!(matches!(r, Err(NetError::Cancelled)), "{r:?}");
    assert!(!dest.exists() && !d.join("c.bin.part").exists());
}

/// A server that honours Range/If-Range for one resource.
fn range_server(
    payload: Vec<u8>,
    etag: &'static str,
    conns: usize,
) -> (u16, mpsc::Receiver<String>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for _ in 0..conns {
            let Ok((mut c, _)) = l.accept() else { return };
            let mut got = Vec::new();
            let mut b = [0u8; 1024];
            while !got.windows(4).any(|w| w == b"\r\n\r\n") {
                match c.read(&mut b) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => got.extend_from_slice(&b[..n]),
                }
            }
            let head = String::from_utf8_lossy(&got).into_owned();
            let get = |n: &str| {
                head.lines()
                    .find_map(|l| l.strip_prefix(&format!("{n}: ")).map(str::to_string))
            };
            let range = get("Range").and_then(|r| {
                r.strip_prefix("bytes=")?
                    .strip_suffix('-')?
                    .parse::<usize>()
                    .ok()
            });
            let ok_range = range.is_some() && get("If-Range").as_deref() == Some(etag);
            let _ = tx.send(head.clone());
            let out = if ok_range {
                let n = range.unwrap();
                let mut v = format!(
                    "HTTP/1.1 206 Partial Content\r\nETag: {etag}\r\nContent-Range: bytes {n}-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    payload.len() - 1,
                    payload.len(),
                    payload.len() - n
                )
                .into_bytes();
                v.extend_from_slice(&payload[n..]);
                v
            } else {
                let mut v = format!(
                    "HTTP/1.1 200 OK\r\nETag: {etag}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    payload.len()
                )
                .into_bytes();
                v.extend_from_slice(&payload);
                v
            };
            let _ = c.write_all(&out);
            thread::sleep(Duration::from_millis(30));
        }
    });
    (port, rx)
}

#[test]
fn cancelled_download_resumes_with_range_and_if_range() {
    let payload: Vec<u8> = (0..300_000u32).map(|i| (i * 7 % 253) as u8).collect();
    let (port, rx) = range_server(payload.clone(), "\"v1\"", 2);
    let d = tmpdir("resume");
    let dest = d.join("r.bin");
    let url = format!("http://127.0.0.1:{port}/r");
    let c = Client::new();
    let mut rs = Resume {
        keep_part: true,
        ..Default::default()
    };
    let r = c.download_resumable(
        &url,
        &dest,
        1 << 24,
        &local(),
        Box::new(|n, _| n < 50_000),
        &mut rs,
    );
    assert!(matches!(r, Err(NetError::Cancelled)), "{r:?}");
    assert!(rs.offset >= 50_000 && rs.offset < 300_000, "{}", rs.offset);
    assert_eq!(rs.validator.as_deref(), Some("\"v1\""));
    assert!(
        d.join("r.bin.part").exists(),
        "partial file kept for resume"
    );
    assert!(!rx.recv().unwrap().contains("Range:"));
    let first = rs.offset;

    let seen = std::sync::Arc::new(Mutex::new(Vec::new()));
    let s2 = seen.clone();
    let info = c
        .download_resumable(
            &url,
            &dest,
            1 << 24,
            &local(),
            Box::new(move |n, t| {
                s2.lock().unwrap().push((n, t));
                true
            }),
            &mut rs,
        )
        .unwrap();
    let head = rx.recv().unwrap();
    assert!(head.contains(&format!("Range: bytes={first}-")), "{head}");
    assert!(head.contains("If-Range: \"v1\""));
    assert!(info.saved && info.status == 206);
    assert_eq!(info.bytes, payload.len() as u64);
    assert_eq!(std::fs::read(&dest).unwrap(), payload);
    let seen = seen.lock().unwrap();
    assert!(
        seen[0].0 > first,
        "progress continues from the resumed offset"
    );
    assert_eq!(
        seen.last().unwrap(),
        &(payload.len() as u64, Some(payload.len() as u64))
    );
}

#[test]
fn resume_restarts_when_the_file_changed() {
    let payload: Vec<u8> = vec![9u8; 120_000];
    // The server's validator differs from the one we saved, so it answers 200.
    let (port, rx) = range_server(payload.clone(), "\"v2\"", 1);
    let d = tmpdir("changed");
    let dest = d.join("c.bin");
    std::fs::write(d.join("c.bin.part"), vec![1u8; 40_000]).unwrap();
    let mut rs = Resume {
        keep_part: true,
        offset: 40_000,
        validator: Some("\"v1\"".into()),
    };
    let info = Client::new()
        .download_resumable(
            &format!("http://127.0.0.1:{port}/c"),
            &dest,
            1 << 24,
            &local(),
            Box::new(|_, _| true),
            &mut rs,
        )
        .unwrap();
    assert!(rx.recv().unwrap().contains("If-Range: \"v1\""));
    assert_eq!(info.status, 200);
    assert_eq!(
        std::fs::read(&dest).unwrap(),
        payload,
        "stale prefix discarded"
    );
}

#[test]
fn response_reports_connection_info() {
    let (p, _rx) = serve(vec![http("200 OK", "", b"x")]);
    let r = get(&format!("http://127.0.0.1:{p}/"), &local()).unwrap();
    assert_eq!(r.conn.http, "HTTP/1.1");
    assert!(r.conn.tls.is_none() && r.conn.cipher.is_none());
}
