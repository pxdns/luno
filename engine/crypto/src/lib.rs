//! Cryptographic primitives for TLS 1.3, written against `std` only.
//!
//! SECURITY STATUS: unaudited. Every primitive is checked against published
//! test vectors (RFC 4231, RFC 5869, RFC 7748, FIPS 180-4, NIST GCM), but the
//! AES S-box lookup is not constant-time, so this is not hardened against
//! cache-timing attackers on a shared machine.

#![allow(clippy::needless_range_loop)] // index loops mirror the spec pseudocode

pub mod aes;
pub mod bigint;
pub mod der;
pub mod ecdsa;
pub mod hash;
pub mod rsa;
pub mod x25519;

/// Constant-time-ish equality for secrets (no early exit).
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn unhex(s: &str) -> Vec<u8> {
    let s: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace()).collect();
    s.chunks(2)
        .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
        .collect()
}
