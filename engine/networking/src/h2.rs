//! A single-request HTTP/2 client (RFC 9113) over an already-negotiated
//! connection (ALPN "h2"). One stream per connection, GET only, so there is
//! no multiplexing, push (disabled), priorities or request bodies.
//! Implemented: preface, SETTINGS exchange, HEADERS/CONTINUATION, DATA with
//! padding, connection and stream flow control, PING, GOAWAY, RST_STREAM,
//! header-list and frame-size limits.

use crate::hpack;
use crate::{Conn, NetError};
use std::time::{Duration, Instant};

const PREFACE: &[u8] = b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";
const T_DATA: u8 = 0;
const T_HEADERS: u8 = 1;
const T_RST: u8 = 3;
const T_SETTINGS: u8 = 4;
const T_PUSH: u8 = 5;
const T_PING: u8 = 6;
const T_GOAWAY: u8 = 7;
const T_WINDOW: u8 = 8;
const T_CONT: u8 = 9;
const END_STREAM: u8 = 1;
const END_HEADERS: u8 = 4;
const PADDED: u8 = 8;
const PRIORITY: u8 = 0x20;
const ACK: u8 = 1;
const MAX_FRAME: usize = 16384;
const MAX_HEADER_BLOCK: usize = 64 * 1024;
const WINDOW: u32 = 1 << 20;

fn frame(ty: u8, flags: u8, stream: u32, payload: &[u8]) -> Vec<u8> {
    let mut f = Vec::with_capacity(9 + payload.len());
    f.extend_from_slice(&(payload.len() as u32).to_be_bytes()[1..]);
    f.push(ty);
    f.push(flags);
    f.extend_from_slice(&(stream & 0x7fff_ffff).to_be_bytes());
    f.extend_from_slice(payload);
    f
}

fn proto(m: &str) -> NetError {
    NetError::Protocol(format!("HTTP/2: {m}"))
}

fn io(e: std::io::Error) -> NetError {
    use std::io::ErrorKind::*;
    match e.kind() {
        TimedOut | WouldBlock => NetError::Timeout,
        _ => NetError::Io(e.to_string()),
    }
}

fn read_exact(c: &mut dyn Conn, buf: &mut [u8], deadline: Instant) -> Result<(), NetError> {
    let mut got = 0;
    while got < buf.len() {
        let left = deadline
            .checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or(NetError::Timeout)?;
        c.set_timeout(left.max(Duration::from_millis(1)))
            .map_err(io)?;
        match c.read(&mut buf[got..]) {
            // A bare close mid-frame is a truncation, never a clean end.
            Ok(0) => return Err(proto("connection closed")),
            Ok(n) => got += n,
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                return Err(proto("connection closed without close_notify"));
            }
            Err(e) => return Err(io(e)),
        }
    }
    Ok(())
}

pub struct H2Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

/// Performs `GET` on stream 1. `headers` are regular (non-pseudo) request headers.
pub fn get(
    conn: &mut dyn Conn,
    authority: &str,
    path: &str,
    scheme: &str,
    headers: &[(String, String)],
    max_body: usize,
    deadline: Instant,
) -> Result<H2Response, NetError> {
    // ---- connection preface + settings ----
    let mut out = PREFACE.to_vec();
    let mut settings = Vec::new();
    for (id, val) in [(2u16, 0u32), (4, WINDOW), (6, MAX_HEADER_BLOCK as u32)] {
        settings.extend_from_slice(&id.to_be_bytes());
        settings.extend_from_slice(&val.to_be_bytes());
    }
    out.extend(frame(T_SETTINGS, 0, 0, &settings));
    out.extend(frame(T_WINDOW, 0, 0, &(WINDOW - 65535).to_be_bytes()));

    let mut hdrs = vec![
        (":method".to_string(), "GET".to_string()),
        (":scheme".to_string(), scheme.to_string()),
        (":authority".to_string(), authority.to_string()),
        (":path".to_string(), path.to_string()),
    ];
    for (k, v) in headers {
        let k = k.to_ascii_lowercase();
        // connection-specific headers are forbidden in HTTP/2
        if matches!(
            k.as_str(),
            "connection"
                | "keep-alive"
                | "proxy-connection"
                | "transfer-encoding"
                | "upgrade"
                | "host"
        ) {
            continue;
        }
        hdrs.push((k, v.clone()));
    }
    let block = hpack::encode(&hdrs);
    let mut chunks = block.chunks(MAX_FRAME);
    let first = chunks.next().unwrap_or(&[]);
    let rest: Vec<&[u8]> = chunks.collect();
    let mut flags = END_STREAM;
    if rest.is_empty() {
        flags |= END_HEADERS;
    }
    out.extend(frame(T_HEADERS, flags, 1, first));
    for (i, c) in rest.iter().enumerate() {
        out.extend(frame(
            T_CONT,
            if i + 1 == rest.len() { END_HEADERS } else { 0 },
            1,
            c,
        ));
    }
    conn.write_all(&out).map_err(io)?;
    conn.flush().map_err(io)?;

    // ---- read frames ----
    let mut dec = hpack::Decoder::default();
    let (mut status, mut resp_headers): (Option<u16>, Vec<(String, String)>) = (None, vec![]);
    let mut body = Vec::new();
    let mut pending_block: Option<(Vec<u8>, bool)> = None; // (bytes, end_stream)
    let (mut consumed, mut finished) = (0usize, false);
    while !finished {
        let mut h = [0u8; 9];
        read_exact(conn, &mut h, deadline)?;
        let len = ((h[0] as usize) << 16) | ((h[1] as usize) << 8) | h[2] as usize;
        let (ty, fl) = (h[3], h[4]);
        let sid = u32::from_be_bytes([h[5], h[6], h[7], h[8]]) & 0x7fff_ffff;
        if len > MAX_FRAME {
            return Err(proto("frame larger than the advertised maximum"));
        }
        let mut p = vec![0u8; len];
        read_exact(conn, &mut p, deadline)?;
        if let Some((blk, _)) = &pending_block
            && (ty != T_CONT || sid != 1)
        {
            let _ = blk;
            return Err(proto("header block interrupted"));
        }
        match ty {
            T_SETTINGS => {
                if sid != 0 {
                    return Err(proto("SETTINGS on a stream"));
                }
                if fl & ACK == 0 {
                    if !len.is_multiple_of(6) {
                        return Err(proto("bad SETTINGS length"));
                    }
                    conn.write_all(&frame(T_SETTINGS, ACK, 0, &[]))
                        .map_err(io)?;
                }
            }
            T_PING => {
                if sid != 0 || len != 8 {
                    return Err(proto("bad PING"));
                }
                if fl & ACK == 0 {
                    conn.write_all(&frame(T_PING, ACK, 0, &p)).map_err(io)?;
                }
            }
            T_WINDOW => {
                if len != 4 {
                    return Err(proto("bad WINDOW_UPDATE"));
                }
            }
            T_GOAWAY => {
                let code = p
                    .get(4..8)
                    .map_or(0, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]));
                return Err(proto(&format!("server sent GOAWAY (error {code})")));
            }
            T_RST if sid == 1 => {
                let code = p
                    .get(..4)
                    .map_or(0, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]));
                return Err(proto(&format!("stream reset by server (error {code})")));
            }
            T_PUSH => return Err(proto("PUSH_PROMISE received although push is disabled")),
            T_HEADERS | T_CONT if sid == 1 => {
                let mut data: &[u8] = &p;
                let mut end_stream = fl & END_STREAM != 0;
                if ty == T_HEADERS {
                    if fl & PADDED != 0 {
                        let pad = *data.first().ok_or_else(|| proto("bad padding"))? as usize;
                        if pad + 1 > data.len() {
                            return Err(proto("padding exceeds frame"));
                        }
                        data = &data[1..data.len() - pad];
                    }
                    if fl & PRIORITY != 0 {
                        data = data.get(5..).ok_or_else(|| proto("bad priority"))?;
                    }
                }
                let (mut blk, es) = match pending_block.take() {
                    Some(b) if ty == T_CONT => b,
                    _ if ty == T_CONT => return Err(proto("unexpected CONTINUATION")),
                    _ => (Vec::new(), end_stream),
                };
                if ty == T_HEADERS {
                    end_stream = fl & END_STREAM != 0;
                } else {
                    end_stream = es;
                }
                blk.extend_from_slice(data);
                if blk.len() > MAX_HEADER_BLOCK {
                    return Err(proto("header block too large"));
                }
                if fl & END_HEADERS == 0 {
                    pending_block = Some((blk, end_stream));
                    continue;
                }
                let list = dec
                    .decode(&blk)
                    .map_err(|e| proto(&format!("HPACK: {}", e.0)))?;
                let mut parsed = Vec::new();
                for (n, v) in list {
                    let n = String::from_utf8(n).map_err(|_| proto("non-UTF-8 header name"))?;
                    if n.bytes().any(|b| b.is_ascii_uppercase()) {
                        return Err(proto("uppercase header name"));
                    }
                    parsed.push((n, String::from_utf8_lossy(&v).into_owned()));
                }
                if status.is_none() {
                    let st = parsed
                        .iter()
                        .find(|(n, _)| n == ":status")
                        .and_then(|(_, v)| v.parse::<u16>().ok())
                        .ok_or_else(|| proto("response without :status"))?;
                    if (100..200).contains(&st) {
                        continue; // informational; the real response follows
                    }
                    status = Some(st);
                    resp_headers = parsed
                        .into_iter()
                        .filter(|(n, _)| !n.starts_with(':'))
                        .collect();
                } // else: trailers, ignored
                if end_stream {
                    finished = true;
                }
            }
            T_DATA if sid == 1 => {
                let mut data: &[u8] = &p;
                if fl & PADDED != 0 {
                    let pad = *data.first().ok_or_else(|| proto("bad padding"))? as usize;
                    if pad + 1 > data.len() {
                        return Err(proto("padding exceeds frame"));
                    }
                    data = &data[1..data.len() - pad];
                }
                if status.is_none() {
                    return Err(proto("DATA before headers"));
                }
                if body.len() + data.len() > max_body {
                    return Err(NetError::TooLarge(max_body));
                }
                body.extend_from_slice(data);
                consumed += len; // padding counts toward flow control
                if consumed >= (WINDOW / 2) as usize {
                    let inc = (consumed as u32).to_be_bytes();
                    let mut w = frame(T_WINDOW, 0, 0, &inc);
                    w.extend(frame(T_WINDOW, 0, 1, &inc));
                    conn.write_all(&w).map_err(io)?;
                    consumed = 0;
                }
                if fl & END_STREAM != 0 {
                    finished = true;
                }
            }
            // frames on other streams, PRIORITY, unknown types: ignored per spec
            _ => {}
        }
    }
    let status = status.ok_or_else(|| proto("no response"))?;
    if let Some(cl) = resp_headers.iter().find(|(n, _)| n == "content-length")
        && let Ok(n) = cl.1.trim().parse::<usize>()
        && n != body.len()
        && status != 304
    {
        return Err(proto("body length differs from content-length"));
    }
    Ok(H2Response {
        status,
        headers: resp_headers,
        body,
    })
}
