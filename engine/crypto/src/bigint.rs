//! Unsigned big integers (little-endian u32 limbs) with Montgomery
//! modular exponentiation for odd moduli. Variable-time.

use std::cmp::Ordering;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Big(pub Vec<u32>);

impl Big {
    pub fn from_be(b: &[u8]) -> Big {
        let mut v = Vec::with_capacity(b.len().div_ceil(4));
        for c in b.rchunks(4) {
            let mut w = 0u32;
            for &x in c {
                w = (w << 8) | x as u32;
            }
            v.push(w);
        }
        let mut r = Big(v);
        r.trim();
        r
    }
    pub fn to_be(&self, len: usize) -> Vec<u8> {
        let mut out = vec![0u8; len];
        for (i, w) in self.0.iter().enumerate() {
            for j in 0..4 {
                let pos = i * 4 + j;
                let byte = (w >> (8 * j)) as u8;
                if pos < len {
                    out[len - 1 - pos] = byte;
                } else if byte != 0 {
                    panic!("Big::to_be: value does not fit");
                }
            }
        }
        out
    }
    pub fn trim(&mut self) {
        while self.0.last() == Some(&0) {
            self.0.pop();
        }
    }
    /// self - o; requires self >= o.
    pub fn sub(&self, o: &Big) -> Big {
        let mut r = self.0.clone();
        let borrow = sub_in_place(&mut r, &o.0);
        assert!(!borrow, "Big::sub underflow");
        let mut r = Big(r);
        r.trim();
        r
    }
    pub fn is_zero(&self) -> bool {
        self.0.iter().all(|&x| x == 0)
    }
    pub fn bits(&self) -> usize {
        let mut t = self.clone();
        t.trim();
        match t.0.last() {
            None => 0,
            Some(&top) => (t.0.len() - 1) * 32 + (32 - top.leading_zeros() as usize),
        }
    }
    pub fn bit(&self, i: usize) -> bool {
        self.0.get(i / 32).is_some_and(|w| (w >> (i % 32)) & 1 == 1)
    }
    pub fn is_odd(&self) -> bool {
        self.bit(0)
    }
    pub fn cmp_big(&self, o: &Big) -> Ordering {
        let n = self.0.len().max(o.0.len());
        for i in (0..n).rev() {
            let a = self.0.get(i).copied().unwrap_or(0);
            let b = o.0.get(i).copied().unwrap_or(0);
            if a != b {
                return a.cmp(&b);
            }
        }
        Ordering::Equal
    }
}

/// a -= b for equal-length slices; returns borrow.
fn sub_in_place(a: &mut [u32], b: &[u32]) -> bool {
    let mut borrow = 0i64;
    for i in 0..a.len() {
        let d = a[i] as i64 - b.get(i).copied().unwrap_or(0) as i64 - borrow;
        a[i] = d as u32;
        borrow = (d < 0) as i64;
    }
    borrow != 0
}

fn ge(a: &[u32], b: &[u32]) -> bool {
    for i in (0..a.len()).rev() {
        let y = b.get(i).copied().unwrap_or(0);
        if a[i] != y {
            return a[i] > y;
        }
    }
    true
}

pub struct Mont {
    n: Vec<u32>,
    n0inv: u32,
    r2: Vec<u32>,
}

impl Mont {
    /// `n` must be odd and > 1.
    pub fn new(n: &Big) -> Option<Mont> {
        let mut n = n.clone();
        n.trim();
        if !n.is_odd() || n.0.len() < 2 && n.0.first().copied().unwrap_or(0) < 3 {
            return None;
        }
        let len = n.0.len();
        // -n^-1 mod 2^32 by Newton iteration
        let n0 = n.0[0];
        let mut inv = 1u32;
        for _ in 0..5 {
            inv = inv.wrapping_mul(2u32.wrapping_sub(n0.wrapping_mul(inv)));
        }
        // r2 = 2^(64*len) mod n by repeated doubling of 1
        let mut x = vec![0u32; len + 1];
        x[0] = 1;
        let mut nn = n.0.clone();
        nn.push(0);
        for _ in 0..(64 * len) {
            let mut carry = 0u32;
            for w in x.iter_mut() {
                let c = *w >> 31;
                *w = (*w << 1) | carry;
                carry = c;
            }
            if ge(&x, &nn) {
                sub_in_place(&mut x, &nn);
            }
        }
        x.truncate(len);
        Some(Mont {
            n: n.0,
            n0inv: inv.wrapping_neg(),
            r2: x,
        })
    }

    pub fn len(&self) -> usize {
        self.n.len()
    }
    pub fn is_empty(&self) -> bool {
        false
    }
    pub fn modulus(&self) -> Big {
        Big(self.n.clone())
    }
    /// Into Montgomery form; requires x < n.
    pub fn enc(&self, x: &Big) -> Vec<u32> {
        let mut v = x.0.clone();
        v.resize(self.n.len(), 0);
        self.mul(&v, &self.r2)
    }
    pub fn dec(&self, x: &[u32]) -> Big {
        let mut one = vec![0u32; self.n.len()];
        one[0] = 1;
        let mut r = Big(self.mul(x, &one));
        r.trim();
        r
    }
    pub fn one(&self) -> Vec<u32> {
        self.enc(&Big(vec![1]))
    }
    pub fn mmul(&self, a: &[u32], b: &[u32]) -> Vec<u32> {
        self.mul(a, b)
    }
    pub fn madd(&self, a: &[u32], b: &[u32]) -> Vec<u32> {
        let len = self.n.len();
        let mut r = vec![0u32; len + 1];
        let mut c = 0u64;
        for i in 0..len {
            let s = a[i] as u64 + b[i] as u64 + c;
            r[i] = s as u32;
            c = s >> 32;
        }
        r[len] = c as u32;
        let mut nn = self.n.clone();
        nn.push(0);
        if ge(&r, &nn) {
            sub_in_place(&mut r, &nn);
        }
        r.truncate(len);
        r
    }
    pub fn msub(&self, a: &[u32], b: &[u32]) -> Vec<u32> {
        let mut r = a.to_vec();
        if sub_in_place(&mut r, b) {
            let mut c = 0u64;
            for i in 0..r.len() {
                let s = r[i] as u64 + self.n[i] as u64 + c;
                r[i] = s as u32;
                c = s >> 32;
            }
        }
        r
    }

    fn mul(&self, a: &[u32], b: &[u32]) -> Vec<u32> {
        let len = self.n.len();
        let mut t = vec![0u32; len + 2];
        for i in 0..len {
            let mut c = 0u64;
            let ai = a.get(i).copied().unwrap_or(0) as u64;
            for j in 0..len {
                let s = t[j] as u64 + ai * b.get(j).copied().unwrap_or(0) as u64 + c;
                t[j] = s as u32;
                c = s >> 32;
            }
            let s = t[len] as u64 + c;
            t[len] = s as u32;
            t[len + 1] = (s >> 32) as u32;
            let m = t[0].wrapping_mul(self.n0inv) as u64;
            let mut c = (t[0] as u64 + m * self.n[0] as u64) >> 32;
            for j in 1..len {
                let s = t[j] as u64 + m * self.n[j] as u64 + c;
                t[j - 1] = s as u32;
                c = s >> 32;
            }
            let s = t[len] as u64 + c;
            t[len - 1] = s as u32;
            t[len] = t[len + 1] + (s >> 32) as u32;
        }
        let mut r = t[..=len].to_vec();
        let mut nn = self.n.clone();
        nn.push(0);
        if ge(&r, &nn) {
            sub_in_place(&mut r, &nn);
        }
        r.truncate(len);
        r
    }

    /// base^exp mod n; requires base < n.
    pub fn pow(&self, base: &Big, exp: &Big) -> Big {
        let len = self.n.len();
        let mut b = base.0.clone();
        b.resize(len, 0);
        let bm = self.mul(&b, &self.r2);
        let mut one = vec![0u32; len];
        one[0] = 1;
        let mut acc = self.mul(&one, &self.r2);
        for i in (0..exp.bits()).rev() {
            acc = self.mul(&acc, &acc);
            if exp.bit(i) {
                acc = self.mul(&acc, &bm);
            }
        }
        let mut r = Big(self.mul(&acc, &one));
        r.trim();
        r
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn big(s: u128) -> Big {
        Big::from_be(&s.to_be_bytes())
    }

    #[test]
    fn roundtrip_and_bits() {
        let b = Big::from_be(&[0, 0, 1, 2, 3, 4, 5]);
        assert_eq!(b.to_be(7), vec![0, 0, 1, 2, 3, 4, 5]);
        assert_eq!(b.bits(), 33);
        assert!(Big::from_be(&[]).is_zero());
    }

    #[test]
    fn pow_matches_u128_reference() {
        let mods: [u128; 3] = [1_000_000_007, 0xffff_ffff_ffff_ffc5, (1u128 << 100) + 277];
        for m in mods {
            let mont = Mont::new(&big(m)).unwrap();
            for (b, e) in [(2u128, 10u128), (12345, 65537), (m - 1, 3), (7, 0), (0, 5)] {
                let b = b % m;
                let mut want = 1u128;
                let mut base = b;
                let mut ee = e;
                // reference square-and-multiply with u128 mulmod via double-and-add
                let mulmod = |a: u128, c: u128| {
                    let (mut r, mut a, mut c) = (0u128, a, c);
                    while c > 0 {
                        if c & 1 == 1 {
                            r = (r + a) % m;
                        }
                        a = (a * 2) % m;
                        c >>= 1;
                    }
                    r
                };
                while ee > 0 {
                    if ee & 1 == 1 {
                        want = mulmod(want, base);
                    }
                    base = mulmod(base, base);
                    ee >>= 1;
                }
                assert_eq!(mont.pow(&big(b), &big(e)), big(want), "{b}^{e} mod {m}");
            }
        }
    }

    #[test]
    fn rejects_even_modulus() {
        assert!(Mont::new(&big(100)).is_none());
    }
}
