//! ECDSA signature verification over NIST P-256 and P-384 (FIPS 186-4).
//! Verification touches only public data, so variable-time arithmetic is
//! acceptable here. There is deliberately no signing code.

use crate::bigint::{Big, Mont};
use crate::der;
use std::cmp::Ordering;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CurveId {
    P256,
    P384,
}

struct Params {
    p: &'static str,
    b: &'static str,
    gx: &'static str,
    gy: &'static str,
    n: &'static str,
}

const P256: Params = Params {
    p: "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff",
    b: "5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b",
    gx: "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296",
    gy: "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
    n: "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551",
};
const P384: Params = Params {
    p: "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff",
    b: "b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef",
    gx: "aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7",
    gy: "3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f",
    n: "ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973",
};

type F = Vec<u32>;

/// Jacobian point in Montgomery form; z == 0 means infinity.
#[derive(Clone)]
struct Pt {
    x: F,
    y: F,
    z: F,
}

pub struct Curve {
    fp: Mont,
    fn_: Mont,
    b: F,
    g: (F, F),
    n: Big,
    bytes: usize,
    p_minus_2: Big,
    n_minus_2: Big,
}

fn hexbig(s: &str) -> Big {
    Big::from_be(&crate::unhex(s))
}

fn minus2(b: &Big, bytes: usize) -> Big {
    let mut v = b.to_be(bytes);
    let last = v.len() - 1;
    assert!(v[last] >= 2);
    v[last] -= 2;
    Big::from_be(&v)
}

impl Curve {
    pub fn new(id: CurveId) -> Curve {
        let (pr, bytes) = match id {
            CurveId::P256 => (&P256, 32),
            CurveId::P384 => (&P384, 48),
        };
        let p = hexbig(pr.p);
        let n = hexbig(pr.n);
        let fp = Mont::new(&p).unwrap();
        let fn_ = Mont::new(&n).unwrap();
        let b = fp.enc(&hexbig(pr.b));
        let g = (fp.enc(&hexbig(pr.gx)), fp.enc(&hexbig(pr.gy)));
        Curve {
            p_minus_2: minus2(&p, bytes),
            n_minus_2: minus2(&n, bytes),
            fp,
            fn_,
            b,
            g,
            n,
            bytes,
        }
    }

    fn is_inf(&self, p: &Pt) -> bool {
        p.z.iter().all(|&w| w == 0)
    }

    fn inf(&self) -> Pt {
        let z = vec![0; self.fp.len()];
        Pt {
            x: self.fp.one(),
            y: self.fp.one(),
            z,
        }
    }

    fn affine_on_curve(&self, x: &F, y: &F) -> bool {
        let f = &self.fp;
        let y2 = f.mmul(y, y);
        let x2 = f.mmul(x, x);
        let x3 = f.mmul(&x2, x);
        let three_x = f.madd(&f.madd(x, x), x);
        let rhs = f.madd(&f.msub(&x3, &three_x), &self.b);
        y2 == rhs
    }

    fn dbl(&self, p: &Pt) -> Pt {
        if self.is_inf(p) {
            return p.clone();
        }
        let f = &self.fp;
        let delta = f.mmul(&p.z, &p.z);
        let gamma = f.mmul(&p.y, &p.y);
        let beta = f.mmul(&p.x, &gamma);
        let t = f.mmul(&f.msub(&p.x, &delta), &f.madd(&p.x, &delta));
        let alpha = f.madd(&f.madd(&t, &t), &t);
        let beta2 = f.madd(&beta, &beta);
        let beta4 = f.madd(&beta2, &beta2);
        let beta8 = f.madd(&beta4, &beta4);
        let x3 = f.msub(&f.mmul(&alpha, &alpha), &beta8);
        let yz = f.madd(&p.y, &p.z);
        let z3 = f.msub(&f.msub(&f.mmul(&yz, &yz), &gamma), &delta);
        let g2 = f.mmul(&gamma, &gamma);
        let g2_2 = f.madd(&g2, &g2);
        let g2_4 = f.madd(&g2_2, &g2_2);
        let g2_8 = f.madd(&g2_4, &g2_4);
        let y3 = f.msub(&f.mmul(&alpha, &f.msub(&beta4, &x3)), &g2_8);
        Pt {
            x: x3,
            y: y3,
            z: z3,
        }
    }

    fn add(&self, p: &Pt, q: &Pt) -> Pt {
        if self.is_inf(p) {
            return q.clone();
        }
        if self.is_inf(q) {
            return p.clone();
        }
        let f = &self.fp;
        let z1z1 = f.mmul(&p.z, &p.z);
        let z2z2 = f.mmul(&q.z, &q.z);
        let u1 = f.mmul(&p.x, &z2z2);
        let u2 = f.mmul(&q.x, &z1z1);
        let s1 = f.mmul(&f.mmul(&p.y, &q.z), &z2z2);
        let s2 = f.mmul(&f.mmul(&q.y, &p.z), &z1z1);
        let h = f.msub(&u2, &u1);
        let r0 = f.msub(&s2, &s1);
        if h.iter().all(|&w| w == 0) {
            return if r0.iter().all(|&w| w == 0) {
                self.dbl(p)
            } else {
                self.inf()
            };
        }
        let h2 = f.madd(&h, &h);
        let i = f.mmul(&h2, &h2);
        let j = f.mmul(&h, &i);
        let r = f.madd(&r0, &r0);
        let v = f.mmul(&u1, &i);
        let v2 = f.madd(&v, &v);
        let x3 = f.msub(&f.msub(&f.mmul(&r, &r), &j), &v2);
        let s1j = f.mmul(&s1, &j);
        let y3 = f.msub(&f.mmul(&r, &f.msub(&v, &x3)), &f.madd(&s1j, &s1j));
        let zz = f.madd(&p.z, &q.z);
        let z3 = f.mmul(&f.msub(&f.msub(&f.mmul(&zz, &zz), &z1z1), &z2z2), &h);
        Pt {
            x: x3,
            y: y3,
            z: z3,
        }
    }

    fn mul_scalar(&self, k: &Big, pt: &(F, F)) -> Pt {
        let base = Pt {
            x: pt.0.clone(),
            y: pt.1.clone(),
            z: self.fp.one(),
        };
        let mut acc = self.inf();
        for i in (0..k.bits()).rev() {
            acc = self.dbl(&acc);
            if k.bit(i) {
                acc = self.add(&acc, &base);
            }
        }
        acc
    }

    /// Affine x of a non-infinity point, as a plain integer.
    fn affine_x(&self, p: &Pt) -> Big {
        let zinv = self.fp.pow(&self.fp.dec(&p.z), &self.p_minus_2);
        let zi = self.fp.enc(&zinv);
        let zi2 = self.fp.mmul(&zi, &zi);
        self.fp.dec(&self.fp.mmul(&p.x, &zi2))
    }

    fn mulmod_n(&self, a: &Big, b: &Big) -> Big {
        let n = &self.fn_;
        n.dec(&n.mmul(&n.enc(a), &n.enc(b)))
    }

    /// `pubkey` is an uncompressed SEC1 point (0x04 || X || Y).
    /// `sig` is DER `SEQUENCE { INTEGER r, INTEGER s }`; `digest` the hash of the message.
    pub fn verify(&self, pubkey: &[u8], digest: &[u8], sig: &[u8]) -> bool {
        self.verify_inner(pubkey, digest, sig).unwrap_or(false)
    }

    fn verify_inner(&self, pubkey: &[u8], digest: &[u8], sig: &[u8]) -> Option<bool> {
        let n = self.bytes;
        if pubkey.len() != 1 + 2 * n || pubkey[0] != 4 {
            return None;
        }
        let p = self.fp.modulus();
        let qx = Big::from_be(&pubkey[1..1 + n]);
        let qy = Big::from_be(&pubkey[1 + n..]);
        if qx.cmp_big(&p) != Ordering::Less || qy.cmp_big(&p) != Ordering::Less {
            return None;
        }
        let q = (self.fp.enc(&qx), self.fp.enc(&qy));
        if !self.affine_on_curve(&q.0, &q.1) {
            return None;
        }
        let (seq, rest) = der::expect(sig, der::SEQ)?;
        if !rest.is_empty() {
            return None;
        }
        let ch = der::children(seq.value)?;
        if ch.len() != 2 {
            return None;
        }
        let r = Big::from_be(&der::uint(&ch[0])?);
        let s = Big::from_be(&der::uint(&ch[1])?);
        let lt_n = |x: &Big| !x.is_zero() && x.cmp_big(&self.n) == Ordering::Less;
        if !lt_n(&r) || !lt_n(&s) {
            return Some(false);
        }
        let mut e = Big::from_be(&digest[..digest.len().min(n)]);
        if e.cmp_big(&self.n) != Ordering::Less {
            e = e.sub(&self.n);
        }
        let w = self.fn_.pow(&s, &self.n_minus_2);
        let u1 = self.mulmod_n(&e, &w);
        let u2 = self.mulmod_n(&r, &w);
        let pt = self.add(&self.mul_scalar(&u1, &self.g), &self.mul_scalar(&u2, &q));
        if self.is_inf(&pt) {
            return Some(false);
        }
        let mut x = self.affine_x(&pt);
        if x.cmp_big(&self.n) != Ordering::Less {
            x = x.sub(&self.n);
        }
        Some(x == r)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hash::{sha256, sha384};
    use crate::unhex;

    #[test]
    fn generator_is_on_curve_and_has_order_n() {
        for id in [CurveId::P256, CurveId::P384] {
            let c = Curve::new(id);
            assert!(c.affine_on_curve(&c.g.0, &c.g.1), "{id:?} G on curve");
            let ng = c.mul_scalar(&c.n, &c.g);
            assert!(c.is_inf(&ng), "{id:?}: n*G must be infinity");
            // (n-1)*G has the same x as G (it is -G)
            let nm1 = c.n.sub(&Big(vec![1]));
            let p = c.mul_scalar(&nm1, &c.g);
            assert_eq!(c.affine_x(&p), c.fp.dec(&c.g.0), "{id:?}");
            // 2G via dbl equals G+G via add path with distinct representation
            let g2 = c.dbl(&Pt {
                x: c.g.0.clone(),
                y: c.g.1.clone(),
                z: c.fp.one(),
            });
            let three = c.mul_scalar(&Big(vec![3]), &c.g);
            let g3 = c.add(
                &g2,
                &Pt {
                    x: c.g.0.clone(),
                    y: c.g.1.clone(),
                    z: c.fp.one(),
                },
            );
            assert_eq!(c.affine_x(&three), c.affine_x(&g3));
        }
    }

    const VEC: &str = include_str!("testdata/ecdsa.txt");

    type Case = (CurveId, Vec<u8>, Vec<u8>, Vec<u8>);

    fn cases() -> Vec<Case> {
        // lines: curve hash pubkey sig  (message is "luno ecdsa test message")
        VEC.lines()
            .map(|l| {
                let f: Vec<&str> = l.split_whitespace().collect();
                let id = if f[0] == "p256" {
                    CurveId::P256
                } else {
                    CurveId::P384
                };
                let m = b"luno ecdsa test message";
                let d = if f[1] == "sha256" {
                    sha256(m).to_vec()
                } else {
                    sha384(m).to_vec()
                };
                (id, unhex(f[2]), d, unhex(f[3]))
            })
            .collect()
    }

    #[test]
    fn openssl_signatures_verify_and_tampering_fails() {
        let cs = cases();
        assert!(cs.len() >= 4);
        for (id, pubkey, digest, sig) in cs {
            let c = Curve::new(id);
            assert!(c.verify(&pubkey, &digest, &sig), "{id:?}");
            let mut bad = digest.clone();
            bad[0] ^= 1;
            assert!(!c.verify(&pubkey, &bad, &sig));
            let mut s2 = sig.clone();
            let last = s2.len() - 1;
            s2[last] ^= 1;
            assert!(!c.verify(&pubkey, &digest, &s2));
            let mut pk2 = pubkey.clone();
            pk2[5] ^= 1; // off-curve key
            assert!(!c.verify(&pk2, &digest, &sig));
            assert!(!c.verify(&pubkey[1..], &digest, &sig));
            assert!(!c.verify(&pubkey, &digest, &sig[..sig.len() - 1]));
            // r = 0 is invalid
            assert!(!c.verify(&pubkey, &digest, &[0x30, 0x06, 2, 1, 0, 2, 1, 1]));
        }
    }
}
