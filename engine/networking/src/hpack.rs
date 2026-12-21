//! HPACK header compression (RFC 7541). The Huffman and static tables below
//! were generated from the reference Python `hpack` package and are checked
//! by round-trip tests against blocks that package produced.
//!
//! The encoder never indexes into the dynamic table (literals only), which is
//! always valid; the decoder implements the full dynamic table.

// Generated from the reference `hpack` Python package tables (RFC 7541 Appendix A/B).
pub const HUFFMAN: [(u32, u8); 257] = [
    (0x1ff8, 13),
    (0x7fffd8, 23),
    (0xfffffe2, 28),
    (0xfffffe3, 28),
    (0xfffffe4, 28),
    (0xfffffe5, 28),
    (0xfffffe6, 28),
    (0xfffffe7, 28),
    (0xfffffe8, 28),
    (0xffffea, 24),
    (0x3ffffffc, 30),
    (0xfffffe9, 28),
    (0xfffffea, 28),
    (0x3ffffffd, 30),
    (0xfffffeb, 28),
    (0xfffffec, 28),
    (0xfffffed, 28),
    (0xfffffee, 28),
    (0xfffffef, 28),
    (0xffffff0, 28),
    (0xffffff1, 28),
    (0xffffff2, 28),
    (0x3ffffffe, 30),
    (0xffffff3, 28),
    (0xffffff4, 28),
    (0xffffff5, 28),
    (0xffffff6, 28),
    (0xffffff7, 28),
    (0xffffff8, 28),
    (0xffffff9, 28),
    (0xffffffa, 28),
    (0xffffffb, 28),
    (0x14, 6),
    (0x3f8, 10),
    (0x3f9, 10),
    (0xffa, 12),
    (0x1ff9, 13),
    (0x15, 6),
    (0xf8, 8),
    (0x7fa, 11),
    (0x3fa, 10),
    (0x3fb, 10),
    (0xf9, 8),
    (0x7fb, 11),
    (0xfa, 8),
    (0x16, 6),
    (0x17, 6),
    (0x18, 6),
    (0x0, 5),
    (0x1, 5),
    (0x2, 5),
    (0x19, 6),
    (0x1a, 6),
    (0x1b, 6),
    (0x1c, 6),
    (0x1d, 6),
    (0x1e, 6),
    (0x1f, 6),
    (0x5c, 7),
    (0xfb, 8),
    (0x7ffc, 15),
    (0x20, 6),
    (0xffb, 12),
    (0x3fc, 10),
    (0x1ffa, 13),
    (0x21, 6),
    (0x5d, 7),
    (0x5e, 7),
    (0x5f, 7),
    (0x60, 7),
    (0x61, 7),
    (0x62, 7),
    (0x63, 7),
    (0x64, 7),
    (0x65, 7),
    (0x66, 7),
    (0x67, 7),
    (0x68, 7),
    (0x69, 7),
    (0x6a, 7),
    (0x6b, 7),
    (0x6c, 7),
    (0x6d, 7),
    (0x6e, 7),
    (0x6f, 7),
    (0x70, 7),
    (0x71, 7),
    (0x72, 7),
    (0xfc, 8),
    (0x73, 7),
    (0xfd, 8),
    (0x1ffb, 13),
    (0x7fff0, 19),
    (0x1ffc, 13),
    (0x3ffc, 14),
    (0x22, 6),
    (0x7ffd, 15),
    (0x3, 5),
    (0x23, 6),
    (0x4, 5),
    (0x24, 6),
    (0x5, 5),
    (0x25, 6),
    (0x26, 6),
    (0x27, 6),
    (0x6, 5),
    (0x74, 7),
    (0x75, 7),
    (0x28, 6),
    (0x29, 6),
    (0x2a, 6),
    (0x7, 5),
    (0x2b, 6),
    (0x76, 7),
    (0x2c, 6),
    (0x8, 5),
    (0x9, 5),
    (0x2d, 6),
    (0x77, 7),
    (0x78, 7),
    (0x79, 7),
    (0x7a, 7),
    (0x7b, 7),
    (0x7ffe, 15),
    (0x7fc, 11),
    (0x3ffd, 14),
    (0x1ffd, 13),
    (0xffffffc, 28),
    (0xfffe6, 20),
    (0x3fffd2, 22),
    (0xfffe7, 20),
    (0xfffe8, 20),
    (0x3fffd3, 22),
    (0x3fffd4, 22),
    (0x3fffd5, 22),
    (0x7fffd9, 23),
    (0x3fffd6, 22),
    (0x7fffda, 23),
    (0x7fffdb, 23),
    (0x7fffdc, 23),
    (0x7fffdd, 23),
    (0x7fffde, 23),
    (0xffffeb, 24),
    (0x7fffdf, 23),
    (0xffffec, 24),
    (0xffffed, 24),
    (0x3fffd7, 22),
    (0x7fffe0, 23),
    (0xffffee, 24),
    (0x7fffe1, 23),
    (0x7fffe2, 23),
    (0x7fffe3, 23),
    (0x7fffe4, 23),
    (0x1fffdc, 21),
    (0x3fffd8, 22),
    (0x7fffe5, 23),
    (0x3fffd9, 22),
    (0x7fffe6, 23),
    (0x7fffe7, 23),
    (0xffffef, 24),
    (0x3fffda, 22),
    (0x1fffdd, 21),
    (0xfffe9, 20),
    (0x3fffdb, 22),
    (0x3fffdc, 22),
    (0x7fffe8, 23),
    (0x7fffe9, 23),
    (0x1fffde, 21),
    (0x7fffea, 23),
    (0x3fffdd, 22),
    (0x3fffde, 22),
    (0xfffff0, 24),
    (0x1fffdf, 21),
    (0x3fffdf, 22),
    (0x7fffeb, 23),
    (0x7fffec, 23),
    (0x1fffe0, 21),
    (0x1fffe1, 21),
    (0x3fffe0, 22),
    (0x1fffe2, 21),
    (0x7fffed, 23),
    (0x3fffe1, 22),
    (0x7fffee, 23),
    (0x7fffef, 23),
    (0xfffea, 20),
    (0x3fffe2, 22),
    (0x3fffe3, 22),
    (0x3fffe4, 22),
    (0x7ffff0, 23),
    (0x3fffe5, 22),
    (0x3fffe6, 22),
    (0x7ffff1, 23),
    (0x3ffffe0, 26),
    (0x3ffffe1, 26),
    (0xfffeb, 20),
    (0x7fff1, 19),
    (0x3fffe7, 22),
    (0x7ffff2, 23),
    (0x3fffe8, 22),
    (0x1ffffec, 25),
    (0x3ffffe2, 26),
    (0x3ffffe3, 26),
    (0x3ffffe4, 26),
    (0x7ffffde, 27),
    (0x7ffffdf, 27),
    (0x3ffffe5, 26),
    (0xfffff1, 24),
    (0x1ffffed, 25),
    (0x7fff2, 19),
    (0x1fffe3, 21),
    (0x3ffffe6, 26),
    (0x7ffffe0, 27),
    (0x7ffffe1, 27),
    (0x3ffffe7, 26),
    (0x7ffffe2, 27),
    (0xfffff2, 24),
    (0x1fffe4, 21),
    (0x1fffe5, 21),
    (0x3ffffe8, 26),
    (0x3ffffe9, 26),
    (0xffffffd, 28),
    (0x7ffffe3, 27),
    (0x7ffffe4, 27),
    (0x7ffffe5, 27),
    (0xfffec, 20),
    (0xfffff3, 24),
    (0xfffed, 20),
    (0x1fffe6, 21),
    (0x3fffe9, 22),
    (0x1fffe7, 21),
    (0x1fffe8, 21),
    (0x7ffff3, 23),
    (0x3fffea, 22),
    (0x3fffeb, 22),
    (0x1ffffee, 25),
    (0x1ffffef, 25),
    (0xfffff4, 24),
    (0xfffff5, 24),
    (0x3ffffea, 26),
    (0x7ffff4, 23),
    (0x3ffffeb, 26),
    (0x7ffffe6, 27),
    (0x3ffffec, 26),
    (0x3ffffed, 26),
    (0x7ffffe7, 27),
    (0x7ffffe8, 27),
    (0x7ffffe9, 27),
    (0x7ffffea, 27),
    (0x7ffffeb, 27),
    (0xffffffe, 28),
    (0x7ffffec, 27),
    (0x7ffffed, 27),
    (0x7ffffee, 27),
    (0x7ffffef, 27),
    (0x7fffff0, 27),
    (0x3ffffee, 26),
    (0x3fffffff, 30),
];
pub const STATIC: [(&str, &str); 61] = [
    (":authority", ""),
    (":method", "GET"),
    (":method", "POST"),
    (":path", "/"),
    (":path", "/index.html"),
    (":scheme", "http"),
    (":scheme", "https"),
    (":status", "200"),
    (":status", "204"),
    (":status", "206"),
    (":status", "304"),
    (":status", "400"),
    (":status", "404"),
    (":status", "500"),
    ("accept-charset", ""),
    ("accept-encoding", "gzip, deflate"),
    ("accept-language", ""),
    ("accept-ranges", ""),
    ("accept", ""),
    ("access-control-allow-origin", ""),
    ("age", ""),
    ("allow", ""),
    ("authorization", ""),
    ("cache-control", ""),
    ("content-disposition", ""),
    ("content-encoding", ""),
    ("content-language", ""),
    ("content-length", ""),
    ("content-location", ""),
    ("content-range", ""),
    ("content-type", ""),
    ("cookie", ""),
    ("date", ""),
    ("etag", ""),
    ("expect", ""),
    ("expires", ""),
    ("from", ""),
    ("host", ""),
    ("if-match", ""),
    ("if-modified-since", ""),
    ("if-none-match", ""),
    ("if-range", ""),
    ("if-unmodified-since", ""),
    ("last-modified", ""),
    ("link", ""),
    ("location", ""),
    ("max-forwards", ""),
    ("proxy-authenticate", ""),
    ("proxy-authorization", ""),
    ("range", ""),
    ("referer", ""),
    ("refresh", ""),
    ("retry-after", ""),
    ("server", ""),
    ("set-cookie", ""),
    ("strict-transport-security", ""),
    ("transfer-encoding", ""),
    ("user-agent", ""),
    ("vary", ""),
    ("via", ""),
    ("www-authenticate", ""),
];

use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Debug, PartialEq, Eq)]
pub struct HpackError(pub &'static str);

fn huff_map() -> &'static HashMap<(u8, u32), u16> {
    static M: OnceLock<HashMap<(u8, u32), u16>> = OnceLock::new();
    M.get_or_init(|| {
        HUFFMAN
            .iter()
            .enumerate()
            .map(|(sym, &(code, len))| ((len, code), sym as u16))
            .collect()
    })
}

pub fn huffman_decode(data: &[u8]) -> Result<Vec<u8>, HpackError> {
    let map = huff_map();
    let (mut out, mut code, mut len) = (Vec::new(), 0u32, 0u8);
    for &byte in data {
        for i in (0..8).rev() {
            code = (code << 1) | ((byte >> i) & 1) as u32;
            len += 1;
            if let Some(&sym) = map.get(&(len, code)) {
                if sym == 256 {
                    return Err(HpackError("EOS inside string"));
                }
                out.push(sym as u8);
                code = 0;
                len = 0;
            } else if len > 30 {
                return Err(HpackError("invalid Huffman code"));
            }
        }
    }
    // Remaining bits must be a strict prefix of EOS: at most 7 ones.
    if len > 7 || code != (1u32 << len) - 1 {
        return Err(HpackError("bad Huffman padding"));
    }
    Ok(out)
}

pub fn huffman_encode(data: &[u8]) -> Vec<u8> {
    let (mut out, mut acc, mut bits) = (Vec::new(), 0u64, 0u32);
    for &b in data {
        let (code, len) = HUFFMAN[b as usize];
        acc = (acc << len) | code as u64;
        bits += len as u32;
        while bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    if bits > 0 {
        out.push(((acc << (8 - bits)) as u8) | (0xffu8 >> bits));
    }
    out
}

fn encode_int(out: &mut Vec<u8>, prefix_bits: u8, first_bits: u8, mut v: usize) {
    let max = (1usize << prefix_bits) - 1;
    if v < max {
        out.push(first_bits | v as u8);
        return;
    }
    out.push(first_bits | max as u8);
    v -= max;
    while v >= 128 {
        out.push((v % 128) as u8 | 0x80);
        v /= 128;
    }
    out.push(v as u8);
}

fn encode_str(out: &mut Vec<u8>, s: &[u8]) {
    let h = huffman_encode(s);
    if h.len() < s.len() {
        encode_int(out, 7, 0x80, h.len());
        out.extend(h);
    } else {
        encode_int(out, 7, 0, s.len());
        out.extend_from_slice(s);
    }
}

/// Encodes headers without touching the dynamic table.
pub fn encode(headers: &[(String, String)]) -> Vec<u8> {
    let mut out = Vec::new();
    for (n, v) in headers {
        if let Some(i) = STATIC.iter().position(|&(sn, sv)| sn == n && sv == v) {
            encode_int(&mut out, 7, 0x80, i + 1);
            continue;
        }
        // literal without indexing (0000xxxx), name indexed when possible
        match STATIC.iter().position(|&(sn, _)| sn == n) {
            Some(i) => encode_int(&mut out, 4, 0, i + 1),
            None => {
                out.push(0);
                encode_str(&mut out, n.as_bytes());
            }
        }
        encode_str(&mut out, v.as_bytes());
    }
    out
}

pub type Header = (Vec<u8>, Vec<u8>);

pub struct Decoder {
    table: Vec<Header>, // newest first
    size: usize,
    max_size: usize,
    /// Upper bound on the decoded header list (names + values + 32 per entry).
    pub max_list: usize,
}

impl Default for Decoder {
    fn default() -> Self {
        Decoder {
            table: vec![],
            size: 0,
            max_size: 4096,
            max_list: 64 * 1024,
        }
    }
}

fn read_int(buf: &[u8], pos: &mut usize, prefix: u8) -> Result<usize, HpackError> {
    let first = *buf.get(*pos).ok_or(HpackError("truncated integer"))?;
    *pos += 1;
    let max = (1usize << prefix) - 1;
    let mut v = (first as usize) & max;
    if v < max {
        return Ok(v);
    }
    let mut shift = 0u32;
    loop {
        let b = *buf.get(*pos).ok_or(HpackError("truncated integer"))?;
        *pos += 1;
        if shift > 28 {
            return Err(HpackError("integer too large"));
        }
        v += ((b & 0x7f) as usize) << shift;
        shift += 7;
        if b & 0x80 == 0 {
            return Ok(v);
        }
    }
}

fn read_str(buf: &[u8], pos: &mut usize, limit: usize) -> Result<Vec<u8>, HpackError> {
    let huff = buf.get(*pos).ok_or(HpackError("truncated string"))? & 0x80 != 0;
    let len = read_int(buf, pos, 7)?;
    if len > limit {
        return Err(HpackError("string too long"));
    }
    let end = pos.checked_add(len).ok_or(HpackError("overflow"))?;
    let raw = buf.get(*pos..end).ok_or(HpackError("truncated string"))?;
    *pos = end;
    if huff {
        let d = huffman_decode(raw)?;
        if d.len() > limit {
            return Err(HpackError("string too long"));
        }
        Ok(d)
    } else {
        Ok(raw.to_vec())
    }
}

impl Decoder {
    fn lookup(&self, idx: usize) -> Result<Header, HpackError> {
        if idx == 0 {
            return Err(HpackError("index 0"));
        }
        if idx <= STATIC.len() {
            let (n, v) = STATIC[idx - 1];
            return Ok((n.as_bytes().to_vec(), v.as_bytes().to_vec()));
        }
        self.table
            .get(idx - STATIC.len() - 1)
            .cloned()
            .ok_or(HpackError("index out of range"))
    }

    fn insert(&mut self, name: Vec<u8>, value: Vec<u8>) {
        let sz = name.len() + value.len() + 32;
        while self.size + sz > self.max_size && !self.table.is_empty() {
            let (n, v) = self.table.pop().unwrap();
            self.size -= n.len() + v.len() + 32;
        }
        if sz <= self.max_size {
            self.size += sz;
            self.table.insert(0, (name, value));
        }
    }

    fn resize(&mut self, new: usize) {
        self.max_size = new;
        while self.size > self.max_size {
            let (n, v) = self.table.pop().unwrap();
            self.size -= n.len() + v.len() + 32;
        }
    }

    /// Decodes one complete header block.
    pub fn decode(&mut self, buf: &[u8]) -> Result<Vec<Header>, HpackError> {
        let (mut pos, mut out, mut total) = (0usize, Vec::new(), 0usize);
        let mut seen_header = false;
        while pos < buf.len() {
            let b = buf[pos];
            let entry = if b & 0x80 != 0 {
                let i = read_int(buf, &mut pos, 7)?;
                seen_header = true;
                self.lookup(i)?
            } else if b & 0x40 != 0 {
                let i = read_int(buf, &mut pos, 6)?;
                let name = if i == 0 {
                    read_str(buf, &mut pos, self.max_list)?
                } else {
                    self.lookup(i)?.0
                };
                let value = read_str(buf, &mut pos, self.max_list)?;
                self.insert(name.clone(), value.clone());
                seen_header = true;
                (name, value)
            } else if b & 0x20 != 0 {
                if seen_header {
                    return Err(HpackError("table size update after headers"));
                }
                let n = read_int(buf, &mut pos, 5)?;
                if n > 4096 {
                    return Err(HpackError("table size above advertised maximum"));
                }
                self.resize(n);
                continue;
            } else {
                // literal without indexing (0000) or never indexed (0001)
                let i = read_int(buf, &mut pos, 4)?;
                let name = if i == 0 {
                    read_str(buf, &mut pos, self.max_list)?
                } else {
                    self.lookup(i)?.0
                };
                let value = read_str(buf, &mut pos, self.max_list)?;
                seen_header = true;
                (name, value)
            };
            total += entry.0.len() + entry.1.len() + 32;
            if total > self.max_list {
                return Err(HpackError("header list too large"));
            }
            out.push(entry);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unhex(s: &str) -> Vec<u8> {
        let s: String = s.split_whitespace().collect();
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }
    fn strs(h: Vec<Header>) -> Vec<(String, String)> {
        h.into_iter()
            .map(|(a, b)| (String::from_utf8(a).unwrap(), String::from_utf8(b).unwrap()))
            .collect()
    }

    #[test]
    fn rfc7541_c4_requests_with_huffman_and_dynamic_table() {
        let mut d = Decoder::default();
        let r1 = strs(
            d.decode(&unhex("8286 8441 8cf1 e3c2 e5f2 3a6b a0ab 90f4 ff"))
                .unwrap(),
        );
        assert_eq!(
            r1,
            [
                (":method", "GET"),
                (":scheme", "http"),
                (":path", "/"),
                (":authority", "www.example.com")
            ]
            .map(|(a, b)| (a.to_string(), b.to_string()))
        );
        // second request reuses the dynamic-table entry (index 62)
        let r2 = strs(d.decode(&unhex("8286 84be 5886 a8eb 1064 9cbf")).unwrap());
        assert_eq!(r2[3], (":authority".into(), "www.example.com".into()));
        assert_eq!(r2[4], ("cache-control".into(), "no-cache".into()));
    }

    #[test]
    fn huffman_roundtrip_all_bytes_and_strict_padding() {
        let all: Vec<u8> = (0..=255u8).collect();
        assert_eq!(huffman_decode(&huffman_encode(&all)).unwrap(), all);
        assert_eq!(
            huffman_encode(b"www.example.com"),
            unhex("f1e3 c2e5 f23a 6ba0 ab90 f4ff")
        );
        assert!(huffman_decode(&[0x00]).is_err()); // padding not ones
        assert!(huffman_decode(&[0xff, 0xff, 0xff, 0xff]).is_err()); // EOS / long padding
    }

    #[test]
    fn encoder_output_decodes_back() {
        let hs: Vec<(String, String)> = [
            (":method", "GET"),
            (":scheme", "https"),
            (":path", "/a?b=c"),
            (":authority", "example.com"),
            ("user-agent", "luno/0.1"),
            ("x-custom-header", "va\u{e9}lue"),
            ("cookie", "a=b; c=d"),
        ]
        .iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect();
        let mut d = Decoder::default();
        assert_eq!(strs(d.decode(&encode(&hs)).unwrap()), hs);
        // a very long value uses multi-byte integer lengths
        let long = vec![("x".to_string(), "y".repeat(5000))];
        assert_eq!(
            strs(Decoder::default().decode(&encode(&long)).unwrap()),
            long
        );
    }

    #[test]
    fn python_hpack_blocks_decode_with_shared_dynamic_state() {
        // blocks produced in sequence by the reference implementation
        let text = include_str!("testdata/hpack_blocks.txt");
        let mut d = Decoder::default();
        let mut blocks = 0;
        for line in text.lines() {
            let (hex, expect) = line.split_once(' ').unwrap();
            let got: Vec<String> = strs(d.decode(&unhex(hex)).unwrap())
                .iter()
                .map(|(a, b)| format!("{a}={b}"))
                .collect();
            assert_eq!(
                got.join("\u{1}"),
                expect.replace('\u{2}', "\u{1}"),
                "block {blocks}"
            );
            blocks += 1;
        }
        assert!(blocks >= 5);
    }

    #[test]
    fn hostile_input_is_rejected_not_panicking() {
        let mut d = Decoder::default();
        assert!(d.decode(&[0x80]).is_err()); // index 0
        assert!(d.decode(&[0xff, 0xff, 0xff, 0xff, 0xff, 0xff]).is_err()); // runaway integer
        assert!(d.decode(&[0x40, 0x7f, 0xff, 0xff, 0xff, 0x7f]).is_err()); // oversize string
        assert!(d.decode(&[0x82, 0x3f, 0xe1, 0x1f]).is_err()); // size update after header + too big
        assert!(d.decode(&[0xbe]).is_err()); // dynamic index beyond table
        for n in 0..64u8 {
            let junk: Vec<u8> = (0..40u8)
                .map(|i| n.wrapping_mul(31).wrapping_add(i.wrapping_mul(7)))
                .collect();
            let _ = Decoder::default().decode(&junk);
        }
    }
}
