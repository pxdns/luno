//! Content-Encoding decoding with a hard cap on the decoded size
//! (a small compressed body must not be able to exhaust memory).

use crate::NetError;
use std::io::Read;

fn read_capped<R: Read>(mut r: R, max: usize) -> Result<Vec<u8>, NetError> {
    let mut out = Vec::new();
    (&mut r)
        .take(max as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|e| NetError::Protocol(format!("bad compressed body: {e}")))?;
    if out.len() > max {
        return Err(NetError::TooLarge(max));
    }
    Ok(out)
}

/// Decodes a body per its (possibly stacked) `Content-Encoding` header.
pub fn decode(encoding: &str, body: Vec<u8>, max: usize) -> Result<Vec<u8>, NetError> {
    let mut data = body;
    // Encodings are listed in the order applied, so undo them in reverse.
    for enc in encoding.split(',').rev() {
        data = match enc.trim().to_ascii_lowercase().as_str() {
            "" | "identity" => data,
            "gzip" | "x-gzip" => read_capped(flate2::read::GzDecoder::new(&data[..]), max)?,
            "deflate" => match read_capped(flate2::read::ZlibDecoder::new(&data[..]), max) {
                Ok(v) => v,
                // Some servers send raw deflate without the zlib wrapper.
                Err(NetError::TooLarge(m)) => return Err(NetError::TooLarge(m)),
                Err(_) => read_capped(flate2::read::DeflateDecoder::new(&data[..]), max)?,
            },
            "br" => read_capped(brotli_decompressor::Decompressor::new(&data[..], 4096), max)?,
            other => {
                return Err(NetError::Protocol(format!(
                    "unsupported Content-Encoding {other:?}"
                )));
            }
        };
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn gz(d: &[u8]) -> Vec<u8> {
        let mut e = flate2::write::GzEncoder::new(vec![], flate2::Compression::default());
        e.write_all(d).unwrap();
        e.finish().unwrap()
    }

    #[test]
    fn gzip_deflate_raw_deflate_identity() {
        let text = b"hello hello hello hello compressed world".repeat(20);
        assert_eq!(decode("gzip", gz(&text), 1 << 20).unwrap(), text);
        assert_eq!(decode("x-gzip", gz(&text), 1 << 20).unwrap(), text);
        let mut z = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::default());
        z.write_all(&text).unwrap();
        assert_eq!(
            decode("deflate", z.finish().unwrap(), 1 << 20).unwrap(),
            text
        );
        let mut d = flate2::write::DeflateEncoder::new(vec![], flate2::Compression::default());
        d.write_all(&text).unwrap();
        assert_eq!(
            decode("deflate", d.finish().unwrap(), 1 << 20).unwrap(),
            text
        );
        assert_eq!(decode("identity", text.clone(), 1 << 20).unwrap(), text);
    }

    #[test]
    fn stacked_encodings_undo_in_reverse() {
        let text = b"layered".repeat(50);
        let twice = gz(&gz(&text));
        assert_eq!(decode("gzip, gzip", twice, 1 << 20).unwrap(), text);
    }

    #[test]
    fn brotli_known_vector() {
        // "hello" compressed with brotli (quality 11)
        let b = [0x0b, 0x02, 0x80, 0x68, 0x65, 0x6c, 0x6c, 0x6f, 0x03];
        assert_eq!(decode("br", b.to_vec(), 1024).unwrap(), b"hello");
    }

    #[test]
    fn decompression_bomb_is_capped() {
        let bomb = gz(&vec![0u8; 50 * 1024 * 1024]);
        assert!(bomb.len() < 100_000);
        assert_eq!(
            decode("gzip", bomb, 1 << 20).unwrap_err(),
            NetError::TooLarge(1 << 20)
        );
    }

    #[test]
    fn corrupt_and_unknown_are_errors() {
        assert!(decode("gzip", b"not gzip".to_vec(), 1024).is_err());
        assert!(decode("br", vec![0xff; 32], 1024).is_err());
        assert!(decode("compress", vec![1], 1024).is_err());
    }
}
