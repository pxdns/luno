//! Where response bodies go: memory (pages) or a file (downloads).

use crate::NetError;
use std::io::Write;
use std::path::{Path, PathBuf};

pub trait BodySink {
    /// Called once the status line and headers are known, before any body bytes.
    fn begin(&mut self, _status: u16, _headers: &[(String, String)]) -> Result<(), NetError> {
        Ok(())
    }
    fn write(&mut self, data: &[u8]) -> Result<(), NetError>;
    fn written(&self) -> usize;
    /// Maximum bytes this sink accepts for the current response.
    fn limit(&self) -> usize;
}

pub struct VecSink {
    pub buf: Vec<u8>,
    pub max: usize,
}

impl BodySink for VecSink {
    fn write(&mut self, data: &[u8]) -> Result<(), NetError> {
        if self.buf.len().saturating_add(data.len()) > self.max {
            return Err(NetError::TooLarge(self.max));
        }
        self.buf.extend_from_slice(data);
        Ok(())
    }
    fn written(&self) -> usize {
        self.buf.len()
    }
    fn limit(&self) -> usize {
        self.max
    }
}

enum Mode {
    Pending,
    File(std::fs::File),
    /// Redirect or error bodies are read (to keep framing correct) and dropped.
    Discard,
}

/// Streams a successful response to `<dest>.part` without buffering it.
pub struct Download {
    pub part: PathBuf,
    max: usize,
    mode: Mode,
    written: usize,
    /// Bytes already on disk from an earlier attempt (resume).
    base: u64,
    total: Option<u64>,
    pub status: u16,
    /// ETag (strong) or Last-Modified of the response, for If-Range on resume.
    pub validator: Option<String>,
    /// Return false to cancel the download.
    progress: Box<dyn FnMut(u64, Option<u64>) -> bool + Send>,
}

const DISCARD_LIMIT: usize = 1 << 20;

impl Download {
    pub fn new(
        dest: &Path,
        max: usize,
        progress: Box<dyn FnMut(u64, Option<u64>) -> bool + Send>,
    ) -> Download {
        let mut name = dest.as_os_str().to_owned();
        name.push(".part");
        Download {
            part: PathBuf::from(name),
            max,
            mode: Mode::Pending,
            written: 0,
            base: 0,
            total: None,
            status: 0,
            validator: None,
            progress,
        }
    }
    /// Continue a previous attempt whose `<dest>.part` holds `base` bytes.
    pub fn resuming(mut self, base: u64) -> Download {
        self.base = base;
        self
    }
    /// Total bytes now on disk (resumed prefix plus this response).
    pub fn finish(&self) -> u64 {
        self.base + self.written as u64
    }
}

impl BodySink for Download {
    fn begin(&mut self, status: u16, headers: &[(String, String)]) -> Result<(), NetError> {
        self.status = status;
        self.written = 0;
        self.total = headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
            .and_then(|(_, v)| v.trim().parse().ok());
        if headers.iter().any(|(k, v)| {
            k.eq_ignore_ascii_case("content-encoding") && !v.trim().eq_ignore_ascii_case("identity")
        }) && (200..300).contains(&status)
        {
            return Err(NetError::Protocol(
                "server compressed a download we asked to be identity".into(),
            ));
        }
        let hdr = |n: &str| {
            headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(n))
                .map(|(_, v)| v.trim().to_string())
        };
        self.mode = if status == 206 && self.base > 0 {
            // Content-Range: bytes START-END/TOTAL; START must be where we stopped.
            let cr = hdr("content-range").unwrap_or_default();
            let rest = cr.strip_prefix("bytes ").unwrap_or("");
            let (range, total) = rest.split_once('/').unwrap_or((rest, ""));
            let start = range.split('-').next().and_then(|v| v.parse::<u64>().ok());
            if start != Some(self.base) {
                return Err(NetError::Protocol(format!(
                    "server resumed at the wrong offset ({cr:?})"
                )));
            }
            self.total = total.parse().ok().or(self.total.map(|t| t + self.base));
            let f = std::fs::OpenOptions::new()
                .append(true)
                .open(&self.part)
                .map_err(|e| NetError::Io(format!("{}: {e}", self.part.display())))?;
            Mode::File(f)
        } else if (200..300).contains(&status) {
            // A plain 200 to a ranged request means "start over".
            self.base = 0;
            let f = std::fs::File::create(&self.part)
                .map_err(|e| NetError::Io(format!("{}: {e}", self.part.display())))?;
            Mode::File(f)
        } else {
            Mode::Discard
        };
        if (200..300).contains(&status) {
            self.validator = hdr("etag")
                .filter(|e| !e.starts_with("W/"))
                .or_else(|| hdr("last-modified"));
        }
        Ok(())
    }
    fn write(&mut self, data: &[u8]) -> Result<(), NetError> {
        match &mut self.mode {
            Mode::File(f) => {
                if (self.base as usize)
                    .saturating_add(self.written)
                    .saturating_add(data.len())
                    > self.max
                {
                    return Err(NetError::TooLarge(self.max));
                }
                f.write_all(data)
                    .map_err(|e| NetError::Io(format!("disk write failed: {e}")))?;
                self.written += data.len();
                if !(self.progress)(self.base + self.written as u64, self.total) {
                    return Err(NetError::Cancelled);
                }
            }
            Mode::Discard => {
                self.written += data.len();
                if self.written > DISCARD_LIMIT {
                    return Err(NetError::TooLarge(DISCARD_LIMIT));
                }
            }
            Mode::Pending => return Err(NetError::Protocol("body before headers".into())),
        }
        Ok(())
    }
    fn written(&self) -> usize {
        self.written
    }
    fn limit(&self) -> usize {
        match self.mode {
            Mode::File(_) => self.max,
            _ => DISCARD_LIMIT,
        }
    }
}

/// A safe file name for a download, from Content-Disposition or the URL.
pub fn suggested_filename(content_disposition: Option<&str>, url_path: &str) -> String {
    let from_cd = content_disposition.and_then(|cd| {
        let lower = cd.to_ascii_lowercase();
        let i = lower.find("filename=")?;
        let v = cd[i + 9..].split(';').next()?.trim().trim_matches('"');
        (!v.is_empty()).then(|| v.to_string())
    });
    let raw = from_cd.unwrap_or_else(|| url_path.rsplit('/').next().unwrap_or("").to_string());
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let mut s: String = base
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    s = s.trim_matches(['.', ' ']).to_string();
    let stem = s.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3",
    ];
    if s.is_empty() || reserved.contains(&stem.as_str()) {
        return "download".into();
    }
    s.truncate(120);
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filenames_are_sanitised() {
        assert_eq!(
            suggested_filename(Some("attachment; filename=\"report.pdf\""), "/x"),
            "report.pdf"
        );
        assert_eq!(suggested_filename(None, "/files/a%20b.zip"), "a%20b.zip");
        assert_eq!(
            suggested_filename(Some("attachment; filename=../../etc/passwd"), "/x"),
            "passwd"
        );
        assert_eq!(
            suggested_filename(Some("attachment; filename=..\\..\\evil.exe"), "/x"),
            "evil.exe"
        );
        assert_eq!(suggested_filename(None, "/"), "download");
        assert_eq!(suggested_filename(None, "/CON.txt"), "download");
        assert_eq!(
            suggested_filename(Some("filename=\"a<b>:c.txt\""), "/"),
            "a_b__c.txt"
        );
        assert_eq!(suggested_filename(None, "/..."), "download");
        assert!(suggested_filename(None, &format!("/{}", "a".repeat(500))).len() <= 120);
    }

    #[test]
    fn vec_sink_enforces_limit() {
        let mut s = VecSink {
            buf: vec![],
            max: 4,
        };
        s.write(b"abc").unwrap();
        assert_eq!(s.write(b"de").unwrap_err(), NetError::TooLarge(4));
    }
}

/// Lower-case hex SHA-256 of a file, read in chunks (downloads can be large).
pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let mut f = std::fs::File::open(path)?;
    let mut ctx = ring::digest::Context::new(&ring::digest::SHA256);
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        ctx.update(&buf[..n]);
    }
    Ok(ctx
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// Pulls a SHA-256 out of whatever a publisher wrote: a bare digest,
/// `digest  filename` (sha256sum) or `SHA256 (file) = digest`. Case-insensitive.
pub fn parse_sha256(text: &str) -> Option<String> {
    text.split(|c: char| !c.is_ascii_hexdigit())
        .find(|t| t.len() == 64)
        .map(|t| t.to_ascii_lowercase())
}

#[cfg(test)]
mod hash_tests {
    use super::*;

    #[test]
    fn sha256_known_vector_and_parsing() {
        let p = std::env::temp_dir().join(format!("luno-sha-{}", std::process::id()));
        std::fs::write(&p, b"abc").unwrap();
        let h = sha256_file(&p).unwrap();
        assert_eq!(
            h,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let _ = std::fs::remove_file(&p);
        assert_eq!(
            parse_sha256(&format!("  {}  luno.dmg\n", h.to_uppercase())),
            Some(h.clone())
        );
        assert_eq!(parse_sha256(&format!("SHA256 (luno.dmg) = {h}")), Some(h));
        assert_eq!(parse_sha256("not a hash"), None);
        assert_eq!(parse_sha256(&"a".repeat(63)), None);
        assert_eq!(parse_sha256(&"a".repeat(65)), None);
    }
}
