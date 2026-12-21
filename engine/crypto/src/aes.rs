//! AES-128/256 block cipher (FIPS 197) and GCM (NIST SP 800-38D).
//! The S-box is derived at runtime from GF(2^8) inversion + the affine map.

use std::sync::OnceLock;

fn xtime(x: u8) -> u8 {
    (x << 1) ^ if x & 0x80 != 0 { 0x1b } else { 0 }
}

fn gmul(mut a: u8, mut b: u8) -> u8 {
    let mut p = 0;
    while b != 0 {
        if b & 1 != 0 {
            p ^= a;
        }
        a = xtime(a);
        b >>= 1;
    }
    p
}

fn sbox() -> &'static [u8; 256] {
    static S: OnceLock<[u8; 256]> = OnceLock::new();
    S.get_or_init(|| {
        let mut s = [0u8; 256];
        for (x, out) in s.iter_mut().enumerate() {
            let x = x as u8;
            // multiplicative inverse by brute force (0 maps to 0)
            let inv = if x == 0 {
                0
            } else {
                (1..=255u8).find(|&y| gmul(x, y) == 1).unwrap()
            };
            let mut r = inv;
            for k in 1..=4 {
                r ^= inv.rotate_left(k);
            }
            *out = r ^ 0x63;
        }
        s
    })
}

pub struct Aes {
    rk: Vec<[u8; 16]>,
}

impl Aes {
    pub fn new(key: &[u8]) -> Aes {
        assert!(key.len() == 16 || key.len() == 32, "AES-128/256 only");
        let nk = key.len() / 4;
        let rounds = nk + 6;
        let s = sbox();
        let mut w: Vec<[u8; 4]> = key.chunks(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
        let mut rcon = 1u8;
        for i in nk..4 * (rounds + 1) {
            let mut t = w[i - 1];
            if i % nk == 0 {
                t = [
                    s[t[1] as usize] ^ rcon,
                    s[t[2] as usize],
                    s[t[3] as usize],
                    s[t[0] as usize],
                ];
                rcon = xtime(rcon);
            } else if nk > 6 && i % nk == 4 {
                t = t.map(|b| s[b as usize]);
            }
            let p = w[i - nk];
            w.push([p[0] ^ t[0], p[1] ^ t[1], p[2] ^ t[2], p[3] ^ t[3]]);
        }
        let rk = w
            .chunks(4)
            .map(|c| {
                let mut k = [0u8; 16];
                for (j, word) in c.iter().enumerate() {
                    k[4 * j..4 * j + 4].copy_from_slice(word);
                }
                k
            })
            .collect();
        Aes { rk }
    }

    pub fn encrypt_block(&self, input: &[u8; 16]) -> [u8; 16] {
        let s = sbox();
        let mut st = *input;
        let xor = |st: &mut [u8; 16], k: &[u8; 16]| st.iter_mut().zip(k).for_each(|(a, b)| *a ^= b);
        xor(&mut st, &self.rk[0]);
        let last = self.rk.len() - 1;
        for r in 1..=last {
            for b in st.iter_mut() {
                *b = s[*b as usize];
            }
            // ShiftRows (state is column-major: index = 4*col + row)
            let t = st;
            for c in 0..4 {
                for row in 0..4 {
                    st[4 * c + row] = t[4 * ((c + row) % 4) + row];
                }
            }
            if r != last {
                for c in 0..4 {
                    let col = [st[4 * c], st[4 * c + 1], st[4 * c + 2], st[4 * c + 3]];
                    let all = col[0] ^ col[1] ^ col[2] ^ col[3];
                    for row in 0..4 {
                        st[4 * c + row] = col[row] ^ all ^ xtime(col[row] ^ col[(row + 1) % 4]);
                    }
                }
            }
            xor(&mut st, &self.rk[r]);
        }
        st
    }
}

fn ghash_mul(x: u128, h: u128) -> u128 {
    let mut z = 0u128;
    let mut v = h;
    for i in 0..128 {
        if (x >> (127 - i)) & 1 == 1 {
            z ^= v;
        }
        v = if v & 1 == 1 {
            (v >> 1) ^ (0xe1u128 << 120)
        } else {
            v >> 1
        };
    }
    z
}

pub struct Gcm {
    aes: Aes,
    h: u128,
}

#[derive(Debug, PartialEq, Eq)]
pub struct AuthFailed;

impl Gcm {
    pub fn new(key: &[u8]) -> Gcm {
        let aes = Aes::new(key);
        let h = u128::from_be_bytes(aes.encrypt_block(&[0; 16]));
        Gcm { aes, h }
    }

    fn ghash(&self, aad: &[u8], ct: &[u8]) -> u128 {
        let mut y = 0u128;
        for part in [aad, ct] {
            for c in part.chunks(16) {
                let mut b = [0u8; 16];
                b[..c.len()].copy_from_slice(c);
                y = ghash_mul(y ^ u128::from_be_bytes(b), self.h);
            }
        }
        let lens = ((aad.len() as u128 * 8) << 64) | (ct.len() as u128 * 8);
        ghash_mul(y ^ lens, self.h)
    }

    fn ctr(&self, nonce: &[u8; 12], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len());
        for (i, chunk) in data.chunks(16).enumerate() {
            let mut cb = [0u8; 16];
            cb[..12].copy_from_slice(nonce);
            cb[12..].copy_from_slice(&(i as u32 + 2).to_be_bytes());
            let ks = self.aes.encrypt_block(&cb);
            out.extend(chunk.iter().zip(ks).map(|(a, b)| a ^ b));
        }
        out
    }

    fn tag(&self, nonce: &[u8; 12], aad: &[u8], ct: &[u8]) -> [u8; 16] {
        let mut j0 = [0u8; 16];
        j0[..12].copy_from_slice(nonce);
        j0[15] = 1;
        let ek = u128::from_be_bytes(self.aes.encrypt_block(&j0));
        (self.ghash(aad, ct) ^ ek).to_be_bytes()
    }

    /// Returns ciphertext || 16-byte tag.
    pub fn seal(&self, nonce: &[u8; 12], aad: &[u8], pt: &[u8]) -> Vec<u8> {
        let mut ct = self.ctr(nonce, pt);
        let t = self.tag(nonce, aad, &ct);
        ct.extend_from_slice(&t);
        ct
    }

    pub fn open(&self, nonce: &[u8; 12], aad: &[u8], sealed: &[u8]) -> Result<Vec<u8>, AuthFailed> {
        if sealed.len() < 16 {
            return Err(AuthFailed);
        }
        let (ct, tag) = sealed.split_at(sealed.len() - 16);
        if !crate::ct_eq(&self.tag(nonce, aad, ct), tag) {
            return Err(AuthFailed);
        }
        Ok(self.ctr(nonce, ct))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{hex, unhex};

    #[test]
    fn sbox_spot_checks() {
        let s = sbox();
        assert_eq!(
            (s[0x00], s[0x01], s[0x53], s[0xff]),
            (0x63, 0x7c, 0xed, 0x16)
        );
    }

    #[test]
    fn fips197_blocks() {
        let pt: [u8; 16] = unhex("00112233445566778899aabbccddeeff")
            .try_into()
            .unwrap();
        let k128 = unhex("000102030405060708090a0b0c0d0e0f");
        assert_eq!(
            hex(&Aes::new(&k128).encrypt_block(&pt)),
            "69c4e0d86a7b0430d8cdb78070b4c55a"
        );
        let k256 = unhex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
        assert_eq!(
            hex(&Aes::new(&k256).encrypt_block(&pt)),
            "8ea2b7ca516745bfeafc49904b496089"
        );
    }

    #[test]
    fn nist_gcm_cases() {
        let g = Gcm::new(&[0; 16]);
        let n = [0u8; 12];
        assert_eq!(
            hex(&g.seal(&n, b"", b"")),
            "58e2fccefa7e3061367f1d57a4e7455a"
        );
        assert_eq!(
            hex(&g.seal(&n, b"", &[0; 16])),
            "0388dace60b6a392f328c2b971b2fe78ab6e47d42cec13bdf53a67b21257bddf"
        );
        // test case 4: with AAD, non-block-aligned plaintext
        let g = Gcm::new(&unhex("feffe9928665731c6d6a8f9467308308"));
        let n: [u8; 12] = unhex("cafebabefacedbaddecaf888").try_into().unwrap();
        let pt = unhex(
            "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39",
        );
        let aad = unhex("feedfacedeadbeeffeedfacedeadbeefabaddad2");
        let sealed = g.seal(&n, &aad, &pt);
        let (ct, tag) = sealed.split_at(pt.len());
        assert!(hex(ct).starts_with("42831ec2217774244b7221b784d0d49c"));
        assert_eq!(hex(tag), "5bc94fbc3221a5db94fae95ae7121a47");
        assert_eq!(g.open(&n, &aad, &sealed).unwrap(), pt);
    }

    #[test]
    fn tampering_is_detected() {
        let g = Gcm::new(&[7; 32]);
        let n = [1u8; 12];
        let sealed = g.seal(&n, b"hdr", b"secret message");
        assert_eq!(g.open(&n, b"hdr", &sealed).unwrap(), b"secret message");
        assert!(g.open(&n, b"hdX", &sealed).is_err());
        for i in 0..sealed.len() {
            let mut t = sealed.clone();
            t[i] ^= 1;
            assert!(g.open(&n, b"hdr", &t).is_err(), "byte {i}");
        }
        assert!(g.open(&n, b"hdr", &sealed[..10]).is_err());
    }
}
