//! X25519 (RFC 7748) over GF(2^255-19) with 5x51-bit limbs.

type Fe = [u64; 5];
const MASK: u64 = (1 << 51) - 1;

fn carry(mut a: [u128; 5]) -> Fe {
    for _ in 0..2 {
        for i in 0..4 {
            a[i + 1] += a[i] >> 51;
            a[i] &= MASK as u128;
        }
        a[0] += (a[4] >> 51) * 19;
        a[4] &= MASK as u128;
    }
    [
        a[0] as u64,
        a[1] as u64,
        a[2] as u64,
        a[3] as u64,
        a[4] as u64,
    ]
}

fn add(a: &Fe, b: &Fe) -> Fe {
    carry([
        (a[0] + b[0]) as u128,
        (a[1] + b[1]) as u128,
        (a[2] + b[2]) as u128,
        (a[3] + b[3]) as u128,
        (a[4] + b[4]) as u128,
    ])
}

fn sub(a: &Fe, b: &Fe) -> Fe {
    // add 8p so limbs stay non-negative
    const P0: u64 = 0x3fffffffffff68; // 8*(2^51-19)
    const P: u64 = 0x3ffffffffffff8; // 8*(2^51-1)
    carry([
        (a[0] + P0 - b[0]) as u128,
        (a[1] + P - b[1]) as u128,
        (a[2] + P - b[2]) as u128,
        (a[3] + P - b[3]) as u128,
        (a[4] + P - b[4]) as u128,
    ])
}

fn mul(a: &Fe, b: &Fe) -> Fe {
    let m = |x: u64, y: u64| x as u128 * y as u128;
    let b19 = [b[0], b[1] * 19, b[2] * 19, b[3] * 19, b[4] * 19];
    let r0 = m(a[0], b[0]) + m(a[1], b19[4]) + m(a[2], b19[3]) + m(a[3], b19[2]) + m(a[4], b19[1]);
    let r1 = m(a[0], b[1]) + m(a[1], b[0]) + m(a[2], b19[4]) + m(a[3], b19[3]) + m(a[4], b19[2]);
    let r2 = m(a[0], b[2]) + m(a[1], b[1]) + m(a[2], b[0]) + m(a[3], b19[4]) + m(a[4], b19[3]);
    let r3 = m(a[0], b[3]) + m(a[1], b[2]) + m(a[2], b[1]) + m(a[3], b[0]) + m(a[4], b19[4]);
    let r4 = m(a[0], b[4]) + m(a[1], b[3]) + m(a[2], b[2]) + m(a[3], b[1]) + m(a[4], b[0]);
    carry([r0, r1, r2, r3, r4])
}

fn mul_small(a: &Fe, k: u64) -> Fe {
    carry([
        a[0] as u128 * k as u128,
        a[1] as u128 * k as u128,
        a[2] as u128 * k as u128,
        a[3] as u128 * k as u128,
        a[4] as u128 * k as u128,
    ])
}

fn invert(z: &Fe) -> Fe {
    // z^(p-2) by square-and-multiply over the fixed exponent 2^255-21.
    let mut r: Fe = [1, 0, 0, 0, 0];
    let mut base = *z;
    // exponent bits of p-2, little-endian: p-2 = 2^255 - 21
    // = all ones except bits 2 and 4 (0b...101011 pattern): compute directly.
    let mut e = [0xffu8; 32];
    e[31] = 0x7f;
    e[0] = 0xeb; // low byte of 2^255-21 is 0xeb
    for i in 0..255 {
        if (e[i / 8] >> (i % 8)) & 1 == 1 {
            r = mul(&r, &base);
        }
        base = mul(&base, &base);
    }
    r
}

fn from_bytes(b: &[u8; 32]) -> Fe {
    let mut v = [0u64; 4];
    for i in 0..4 {
        v[i] = u64::from_le_bytes(b[8 * i..8 * i + 8].try_into().unwrap());
    }
    v[3] &= 0x7fff_ffff_ffff_ffff; // mask high bit per RFC 7748
    [
        v[0] & MASK,
        ((v[0] >> 51) | (v[1] << 13)) & MASK,
        ((v[1] >> 38) | (v[2] << 26)) & MASK,
        ((v[2] >> 25) | (v[3] << 39)) & MASK,
        (v[3] >> 12) & MASK,
    ]
}

fn to_bytes(a: &Fe) -> [u8; 32] {
    let mut t = carry([
        a[0] as u128,
        a[1] as u128,
        a[2] as u128,
        a[3] as u128,
        a[4] as u128,
    ]);
    // fully reduce: subtract p if t >= p
    let mut c = (t[0] + 19) >> 51;
    c = (t[1] + c) >> 51;
    c = (t[2] + c) >> 51;
    c = (t[3] + c) >> 51;
    c = (t[4] + c) >> 51;
    t[0] += 19 * c;
    for i in 0..4 {
        t[i + 1] += t[i] >> 51;
        t[i] &= MASK;
    }
    t[4] &= MASK;
    let w0 = t[0] | (t[1] << 51);
    let w1 = (t[1] >> 13) | (t[2] << 38);
    let w2 = (t[2] >> 26) | (t[3] << 25);
    let w3 = (t[3] >> 39) | (t[4] << 12);
    let mut out = [0u8; 32];
    for (i, w) in [w0, w1, w2, w3].iter().enumerate() {
        out[8 * i..8 * i + 8].copy_from_slice(&w.to_le_bytes());
    }
    out
}

fn cswap(swap: u64, a: &mut Fe, b: &mut Fe) {
    let m = 0u64.wrapping_sub(swap);
    for i in 0..5 {
        let t = m & (a[i] ^ b[i]);
        a[i] ^= t;
        b[i] ^= t;
    }
}

/// RFC 7748 X25519 scalar multiplication (Montgomery ladder).
pub fn x25519(scalar: &[u8; 32], u: &[u8; 32]) -> [u8; 32] {
    let mut k = *scalar;
    k[0] &= 248;
    k[31] &= 127;
    k[31] |= 64;
    let x1 = from_bytes(u);
    let mut x2: Fe = [1, 0, 0, 0, 0];
    let mut z2: Fe = [0; 5];
    let mut x3 = x1;
    let mut z3: Fe = [1, 0, 0, 0, 0];
    let mut swap = 0u64;
    for t in (0..255).rev() {
        let bit = ((k[t / 8] >> (t % 8)) & 1) as u64;
        swap ^= bit;
        cswap(swap, &mut x2, &mut x3);
        cswap(swap, &mut z2, &mut z3);
        swap = bit;
        let a = add(&x2, &z2);
        let aa = mul(&a, &a);
        let b = sub(&x2, &z2);
        let bb = mul(&b, &b);
        let e = sub(&aa, &bb);
        let c = add(&x3, &z3);
        let d = sub(&x3, &z3);
        let da = mul(&d, &a);
        let cb = mul(&c, &b);
        let s = add(&da, &cb);
        x3 = mul(&s, &s);
        let df = sub(&da, &cb);
        z3 = mul(&x1, &mul(&df, &df));
        x2 = mul(&aa, &bb);
        z2 = mul(&e, &add(&aa, &mul_small(&e, 121665)));
    }
    cswap(swap, &mut x2, &mut x3);
    cswap(swap, &mut z2, &mut z3);
    to_bytes(&mul(&x2, &invert(&z2)))
}

pub const BASE: [u8; 32] = {
    let mut b = [0u8; 32];
    b[0] = 9;
    b
};

pub fn public_key(secret: &[u8; 32]) -> [u8; 32] {
    x25519(secret, &BASE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{hex, unhex};

    fn a32(s: &str) -> [u8; 32] {
        unhex(s).try_into().unwrap()
    }

    #[test]
    fn rfc7748_vectors() {
        assert_eq!(
            hex(&x25519(
                &a32("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4"),
                &a32("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c")
            )),
            "c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552"
        );
        assert_eq!(
            hex(&x25519(
                &a32("4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d"),
                &a32("e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493")
            )),
            "95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957"
        );
    }

    #[test]
    fn rfc7748_diffie_hellman() {
        let a = a32("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
        let b = a32("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb");
        let pa = public_key(&a);
        let pb = public_key(&b);
        assert_eq!(
            hex(&pa),
            "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a"
        );
        assert_eq!(
            hex(&pb),
            "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f"
        );
        let k = "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742";
        assert_eq!(hex(&x25519(&a, &pb)), k);
        assert_eq!(hex(&x25519(&b, &pa)), k);
    }

    #[test]
    fn rfc7748_iterated_once() {
        // k = u = 9; one iteration of k' = X25519(k, u), u' = k
        let k = BASE;
        assert_eq!(
            hex(&x25519(&k, &k)),
            "422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079"
        );
    }
}
