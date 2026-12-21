//! Minimal strict DER reader (definite lengths only, no indefinite/BER).

#[derive(Debug, Clone, Copy)]
pub struct Tlv<'a> {
    pub tag: u8,
    pub value: &'a [u8],
    /// The full encoding including header (needed for signed-data ranges).
    pub raw: &'a [u8],
}

pub const SEQ: u8 = 0x30;
pub const SET: u8 = 0x31;
pub const INT: u8 = 0x02;
pub const BITSTR: u8 = 0x03;
pub const OCTSTR: u8 = 0x04;
pub const OID: u8 = 0x06;
pub const NULL: u8 = 0x05;

/// Parses one TLV from the front; returns it and the remaining bytes.
pub fn read(input: &[u8]) -> Option<(Tlv<'_>, &[u8])> {
    let tag = *input.first()?;
    if tag & 0x1f == 0x1f {
        return None; // high-tag-number form unused in the structures we parse
    }
    let l0 = *input.get(1)?;
    let (len, hdr) = if l0 < 0x80 {
        (l0 as usize, 2)
    } else {
        let n = (l0 & 0x7f) as usize;
        if n == 0 || n > 4 {
            return None;
        }
        let bytes = input.get(2..2 + n)?;
        if bytes[0] == 0 {
            return None; // non-minimal
        }
        let len = bytes.iter().fold(0usize, |a, &b| (a << 8) | b as usize);
        if len < 0x80 {
            return None; // non-minimal
        }
        (len, 2 + n)
    };
    let end = hdr.checked_add(len)?;
    let value = input.get(hdr..end)?;
    Some((
        Tlv {
            tag,
            value,
            raw: &input[..end],
        },
        &input[end..],
    ))
}

/// Reads a TLV with an expected tag.
pub fn expect(input: &[u8], tag: u8) -> Option<(Tlv<'_>, &[u8])> {
    let (t, rest) = read(input)?;
    (t.tag == tag).then_some((t, rest))
}

/// Splits a SEQUENCE/SET body into its children.
pub fn children(body: &[u8]) -> Option<Vec<Tlv<'_>>> {
    let mut out = vec![];
    let mut rest = body;
    while !rest.is_empty() {
        let (t, r) = read(rest)?;
        out.push(t);
        rest = r;
    }
    Some(out)
}

/// Strips the sign-padding zero of a non-negative INTEGER.
pub fn uint(t: &Tlv) -> Option<Vec<u8>> {
    if t.tag != INT || t.value.is_empty() || t.value[0] & 0x80 != 0 {
        return None;
    }
    let v = if t.value[0] == 0 {
        &t.value[1..]
    } else {
        t.value
    };
    Some(v.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nested_and_long_form() {
        let mut long = vec![0x04, 0x81, 200];
        long.extend(vec![7u8; 200]);
        let mut seq = vec![0x30, 0x81, 0xce];
        seq.extend([0x02, 0x01, 0x05]);
        seq.extend(&long);
        let (t, rest) = read(&seq).unwrap();
        assert!(rest.is_empty());
        let ch = children(t.value).unwrap();
        assert_eq!((ch[0].tag, ch[1].value.len()), (INT, 200));
        assert_eq!(uint(&ch[0]).unwrap(), vec![5]);
    }

    #[test]
    fn rejects_malformed() {
        assert!(read(&[]).is_none());
        assert!(read(&[0x30, 0x05, 1]).is_none()); // truncated
        assert!(read(&[0x30, 0x81, 0x05, 1, 2, 3, 4, 5]).is_none()); // non-minimal length
        assert!(read(&[0x30, 0x80]).is_none()); // indefinite
        assert!(uint(&read(&[0x02, 0x01, 0xff]).unwrap().0).is_none()); // negative
    }
}
