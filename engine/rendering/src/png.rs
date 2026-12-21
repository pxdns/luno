//! Minimal PNG writer: 8-bit RGBA, Sub filter, DEFLATE with LZ77 + fixed Huffman codes.

fn crc32(data: &[u8], mut crc: u32) -> u32 {
    crc = !crc;
    for &b in data {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let c = crc32(data, crc32(kind, 0));
    out.extend_from_slice(&c.to_be_bytes());
}

fn adler32(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for &x in data {
        a = (a + u32::from(x)) % 65_521;
        b = (b + a) % 65_521;
    }
    (b << 16) | a
}

struct Bits {
    out: Vec<u8>,
    acc: u32,
    n: u32,
}

impl Bits {
    fn put(&mut self, value: u32, count: u32) {
        self.acc |= value << self.n;
        self.n += count;
        while self.n >= 8 {
            self.out.push(self.acc as u8);
            self.acc >>= 8;
            self.n -= 8;
        }
    }
    /// Huffman codes are packed most-significant bit first.
    fn code(&mut self, code: u32, len: u32) {
        let mut rev = 0;
        for i in 0..len {
            rev |= ((code >> i) & 1) << (len - 1 - i);
        }
        self.put(rev, len);
    }
    fn literal(&mut self, v: u32) {
        match v {
            0..=143 => self.code(0x30 + v, 8),
            144..=255 => self.code(0x190 + v - 144, 9),
            256..=279 => self.code(v - 256, 7),
            _ => self.code(0xC0 + v - 280, 8),
        }
    }
    fn flush(mut self) -> Vec<u8> {
        if self.n > 0 {
            self.out.push(self.acc as u8);
        }
        self.out
    }
}

const LEN_BASE: [u16; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LEN_EXTRA: [u8; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE: [u16; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA: [u8; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];

/// Single fixed-Huffman DEFLATE block with greedy LZ77 (hash chains, depth 16).
pub fn deflate(data: &[u8]) -> Vec<u8> {
    const WINDOW: usize = 32_768;
    const HASH: usize = 1 << 15;
    let mut bits = Bits {
        out: Vec::with_capacity(data.len() / 4 + 16),
        acc: 0,
        n: 0,
    };
    bits.put(1, 1); // BFINAL
    bits.put(1, 2); // BTYPE = fixed Huffman
    let mut head = vec![usize::MAX; HASH];
    let mut prev = vec![usize::MAX; data.len()];
    let hash = |i: usize| -> usize {
        let v = u32::from(data[i]) | u32::from(data[i + 1]) << 8 | u32::from(data[i + 2]) << 16;
        (v.wrapping_mul(0x9E37_79B1) >> 17) as usize & (HASH - 1)
    };
    let mut i = 0;
    while i < data.len() {
        let (mut best_len, mut best_dist) = (0usize, 0usize);
        if i + 3 <= data.len() {
            let h = hash(i);
            let mut cand = head[h];
            let mut depth = 0;
            while cand != usize::MAX && i - cand <= WINDOW && depth < 16 {
                let max = 258.min(data.len() - i);
                let mut l = 0;
                while l < max && data[cand + l] == data[i + l] {
                    l += 1;
                }
                if l > best_len {
                    best_len = l;
                    best_dist = i - cand;
                    if l == max {
                        break;
                    }
                }
                cand = prev[cand];
                depth += 1;
            }
        }
        let advance = if best_len >= 3 {
            let li = LEN_BASE.partition_point(|&b| usize::from(b) <= best_len) - 1;
            bits.literal(257 + li as u32);
            bits.put(
                (best_len - usize::from(LEN_BASE[li])) as u32,
                u32::from(LEN_EXTRA[li]),
            );
            let di = DIST_BASE.partition_point(|&b| usize::from(b) <= best_dist) - 1;
            bits.code(di as u32, 5);
            bits.put(
                (best_dist - usize::from(DIST_BASE[di])) as u32,
                u32::from(DIST_EXTRA[di]),
            );
            best_len
        } else {
            bits.literal(u32::from(data[i]));
            1
        };
        for (k, link) in prev.iter_mut().enumerate().skip(i).take(advance) {
            if k + 3 <= data.len() {
                let h = hash(k);
                *link = head[h];
                head[h] = k;
            }
        }
        i += advance;
    }
    bits.literal(256);
    bits.flush()
}

pub fn encode_rgba(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    assert_eq!(rgba.len(), (width * height * 4) as usize);
    let stride = (width * 4) as usize;
    let mut raw = Vec::with_capacity((stride + 1) * height as usize);
    for row in rgba.chunks(stride.max(1)) {
        // Filter type 1 (Sub): each byte minus the byte one pixel to the left.
        raw.push(1);
        for (i, &b) in row.iter().enumerate() {
            let left = if i >= 4 { row[i - 4] } else { 0 };
            raw.push(b.wrapping_sub(left));
        }
    }
    let mut z = vec![0x78, 0x01];
    z.extend_from_slice(&deflate(&raw));
    z.extend_from_slice(&adler32(&raw).to_be_bytes());

    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IDAT", &z);
    chunk(&mut out, b"IEND", &[]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_checksums() {
        assert_eq!(crc32(b"123456789", 0), 0xCBF4_3926);
        assert_eq!(adler32(b"Wikipedia"), 0x11E6_0398);
    }

    /// Independent decoder for the one block type `deflate` emits.
    fn inflate_fixed(data: &[u8]) -> Vec<u8> {
        let mut pos = 0usize;
        let mut bit = |n: u32| -> u32 {
            let mut v = 0;
            for k in 0..n {
                let b = (data[pos / 8] >> (pos % 8)) & 1;
                v |= u32::from(b) << k;
                pos += 1;
            }
            v
        };
        assert_eq!(bit(1), 1);
        assert_eq!(bit(2), 1);
        let mut out: Vec<u8> = Vec::new();
        loop {
            // Read a fixed literal/length code (MSB first) bit by bit.
            let mut code = 0u32;
            let mut len = 0;
            let sym = loop {
                code = code << 1 | bit(1);
                len += 1;
                match (len, code) {
                    (7, 0..=0b0010111) => break code + 256,
                    (8, 0b00110000..=0b10111111) => break code - 0x30,
                    (8, 0b11000000..=0b11000111) => break code - 0xC0 + 280,
                    (9, 0b110010000..=0b111111111) => break code - 0x190 + 144,
                    (9.., _) => panic!("bad code"),
                    _ => {}
                }
            };
            match sym {
                256 => return out,
                0..=255 => out.push(sym as u8),
                _ => {
                    let li = (sym - 257) as usize;
                    let l = usize::from(LEN_BASE[li]) + bit(u32::from(LEN_EXTRA[li])) as usize;
                    let mut dc = 0u32;
                    for _ in 0..5 {
                        dc = dc << 1 | bit(1);
                    }
                    let d = usize::from(DIST_BASE[dc as usize])
                        + bit(u32::from(DIST_EXTRA[dc as usize])) as usize;
                    for _ in 0..l {
                        out.push(out[out.len() - d]);
                    }
                }
            }
        }
    }

    #[test]
    fn deflate_round_trips() {
        let mut inputs: Vec<Vec<u8>> = vec![vec![], vec![7], b"abcabcabcabcabc".to_vec()];
        inputs.push(vec![0; 100_000]);
        inputs.push(
            (0..70_000u32)
                .map(|i| (i.wrapping_mul(2_654_435_761u32) >> 24) as u8)
                .collect(),
        );
        let mut mixed = Vec::new();
        for i in 0..5_000u32 {
            mixed.extend_from_slice(&[255, 255, 255, 255]);
            if i % 7 == 0 {
                mixed.extend_from_slice(&[(i % 251) as u8, 3, 9, 255]);
            }
        }
        inputs.push(mixed);
        for inp in inputs {
            let z = deflate(&inp);
            assert_eq!(inflate_fixed(&z), inp, "len {}", inp.len());
        }
    }

    #[test]
    fn flat_images_compress_well() {
        let png = encode_rgba(1024, 768, &vec![255; 1024 * 768 * 4]);
        assert!(png.len() < 30_000, "{} bytes", png.len());
    }

    #[test]
    fn signature_and_chunks() {
        let png = encode_rgba(2, 2, &[255; 16]);
        assert_eq!(&png[..8], &[0x89, b'P', b'N', b'G', 13, 10, 26, 10]);
        assert_eq!(&png[12..16], b"IHDR");
        assert_eq!(&png[png.len() - 8..png.len() - 4], b"IEND");
    }
}
