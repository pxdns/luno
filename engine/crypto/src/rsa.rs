//! RSA signature verification: PKCS#1 v1.5 and PSS (RFC 8017), SHA-256/384.

use crate::bigint::{Big, Mont};
use crate::der;
use crate::hash::Alg;
use std::cmp::Ordering;

pub struct PublicKey {
    n: Big,
    e: Big,
    mont: Mont,
    pub bytes: usize,
}

impl PublicKey {
    /// From the `RSAPublicKey` DER (SEQUENCE { n, e }).
    pub fn from_pkcs1(der_bytes: &[u8]) -> Option<PublicKey> {
        let (seq, rest) = der::expect(der_bytes, der::SEQ)?;
        if !rest.is_empty() {
            return None;
        }
        let ch = der::children(seq.value)?;
        if ch.len() != 2 {
            return None;
        }
        let n = Big::from_be(&der::uint(&ch[0])?);
        let e = Big::from_be(&der::uint(&ch[1])?);
        if n.bits() < 2048 || n.bits() > 8192 || !e.is_odd() || e.bits() < 2 || e.bits() > 32 {
            return None; // refuse weak or unusual keys
        }
        let bytes = n.bits().div_ceil(8);
        let mont = Mont::new(&n)?;
        Some(PublicKey { n, e, mont, bytes })
    }

    fn raw(&self, sig: &[u8]) -> Option<Vec<u8>> {
        if sig.len() != self.bytes {
            return None;
        }
        let s = Big::from_be(sig);
        if s.cmp_big(&self.n) != Ordering::Less {
            return None;
        }
        Some(self.mont.pow(&s, &self.e).to_be(self.bytes))
    }

    pub fn verify_pkcs1(&self, alg: Alg, msg: &[u8], sig: &[u8]) -> bool {
        let Some(em) = self.raw(sig) else {
            return false;
        };
        let prefix: &[u8] = match alg {
            Alg::Sha256 => &[
                0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02,
                0x01, 0x05, 0x00, 0x04, 0x20,
            ],
            Alg::Sha384 => &[
                0x30, 0x41, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02,
                0x02, 0x05, 0x00, 0x04, 0x30,
            ],
        };
        let digest = alg.digest(msg);
        let t_len = prefix.len() + digest.len();
        if self.bytes < t_len + 11 {
            return false;
        }
        // Build the one valid encoding and compare whole (no parsing slack).
        let mut want = vec![0x00, 0x01];
        want.extend(vec![0xff; self.bytes - t_len - 3]);
        want.push(0x00);
        want.extend_from_slice(prefix);
        want.extend_from_slice(&digest);
        crate::ct_eq(&em, &want)
    }

    pub fn verify_pss(&self, alg: Alg, msg: &[u8], sig: &[u8]) -> bool {
        let Some(em_full) = self.raw(sig) else {
            return false;
        };
        let em_bits = self.n.bits() - 1;
        let em_len = em_bits.div_ceil(8);
        let em = &em_full[em_full.len() - em_len..];
        if em_full[..em_full.len() - em_len].iter().any(|&b| b != 0) {
            return false;
        }
        let h_len = alg.out_len();
        if em_len < h_len + 2 || em[em_len - 1] != 0xbc {
            return false;
        }
        let (masked, rest) = em.split_at(em_len - h_len - 1);
        let h = &rest[..h_len];
        let top_bits = 8 * em_len - em_bits;
        if top_bits > 0 && masked[0] >> (8 - top_bits) != 0 {
            return false;
        }
        let mut db = mgf1(alg, h, masked.len());
        db.iter_mut().zip(masked).for_each(|(a, b)| *a ^= b);
        if top_bits > 0 {
            db[0] &= 0xffu8 >> top_bits;
        }
        let Some(one) = db.iter().position(|&b| b != 0) else {
            return false;
        };
        if db[one] != 0x01 {
            return false;
        }
        let salt = &db[one + 1..];
        let mut m = vec![0u8; 8];
        m.extend(alg.digest(msg));
        m.extend_from_slice(salt);
        crate::ct_eq(&alg.digest(&m), h)
    }
}

fn mgf1(alg: Alg, seed: &[u8], len: usize) -> Vec<u8> {
    let mut out = vec![];
    let mut c = 0u32;
    while out.len() < len {
        let mut s = seed.to_vec();
        s.extend_from_slice(&c.to_be_bytes());
        out.extend(alg.digest(&s));
        c += 1;
    }
    out.truncate(len);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::unhex;

    // Generated with OpenSSL 3.0.13: 2048-bit key, message "luno rsa test message".
    const VEC: &str = include_str!("testdata/rsa2048.txt");

    fn load() -> (PublicKey, Vec<u8>, Vec<u8>) {
        let l: Vec<&str> = VEC.lines().collect();
        let spki = unhex(l[0]);
        // SubjectPublicKeyInfo -> BIT STRING -> RSAPublicKey
        let (seq, _) = der::expect(&spki, der::SEQ).unwrap();
        let ch = der::children(seq.value).unwrap();
        assert_eq!(ch[1].tag, der::BITSTR);
        assert_eq!(ch[1].value[0], 0);
        (
            PublicKey::from_pkcs1(&ch[1].value[1..]).unwrap(),
            unhex(l[1]),
            unhex(l[2]),
        )
    }

    #[test]
    fn openssl_pkcs1_and_pss_signatures_verify() {
        let (k, s15, spss) = load();
        let m = b"luno rsa test message";
        assert!(k.verify_pkcs1(Alg::Sha256, m, &s15));
        assert!(k.verify_pss(Alg::Sha256, m, &spss));
    }

    #[test]
    fn wrong_message_alg_scheme_and_bitflips_fail() {
        let (k, s15, spss) = load();
        let m = b"luno rsa test message";
        assert!(!k.verify_pkcs1(Alg::Sha256, b"other", &s15));
        assert!(!k.verify_pkcs1(Alg::Sha384, m, &s15));
        assert!(!k.verify_pss(Alg::Sha256, m, &s15));
        assert!(!k.verify_pkcs1(Alg::Sha256, m, &spss));
        for i in [0, 100, 255] {
            let mut t = s15.clone();
            t[i] ^= 0x01;
            assert!(!k.verify_pkcs1(Alg::Sha256, m, &t));
        }
        assert!(!k.verify_pkcs1(Alg::Sha256, m, &s15[1..]));
        assert!(!k.verify_pkcs1(Alg::Sha256, m, &vec![0xff; 256])); // >= n
    }
}
