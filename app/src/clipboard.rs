//! Clipboard history (opt-in). A background thread watches the OS clipboard through the
//! platform's own command-line tools, keeps the last text entries, and persists them privately.
//! Nothing is read unless the user turns it on, and nothing leaves the machine.
//!
//! Backends: macOS `pbpaste`/`pbcopy`; Windows PowerShell `Get-Clipboard`/`Set-Clipboard`;
//! Linux `wl-paste`/`wl-copy` (Wayland), else `xclip`, else `xsel`. For tests,
//! `LUNO_CLIPBOARD_FILE=<path>` swaps in a plain file standing in for the system clipboard.

use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_ITEMS: usize = 200;
const MAX_BYTES: usize = 100_000;

#[derive(Clone, Debug, PartialEq)]
pub enum Backend {
    File(PathBuf),
    Mac,
    Windows,
    WlClipboard,
    Xclip,
    Xsel,
    None,
}

impl Backend {
    pub fn detect() -> Backend {
        if let Some(p) = std::env::var_os("LUNO_CLIPBOARD_FILE") {
            return Backend::File(p.into());
        }
        if cfg!(target_os = "macos") {
            return Backend::Mac;
        }
        if cfg!(windows) {
            return Backend::Windows;
        }
        let has = |c: &str| {
            Command::new(c)
                .arg("--version")
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok()
        };
        if std::env::var_os("WAYLAND_DISPLAY").is_some() && has("wl-paste") {
            Backend::WlClipboard
        } else if has("xclip") {
            Backend::Xclip
        } else if has("xsel") {
            Backend::Xsel
        } else {
            Backend::None
        }
    }
    pub fn name(&self) -> &'static str {
        match self {
            Backend::File(_) => "test file",
            Backend::Mac => "pbpaste",
            Backend::Windows => "PowerShell",
            Backend::WlClipboard => "wl-clipboard",
            Backend::Xclip => "xclip",
            Backend::Xsel => "xsel",
            Backend::None => "none",
        }
    }
    pub fn available(&self) -> bool {
        *self != Backend::None
    }
    fn read(&self) -> Option<String> {
        let out = match self {
            Backend::File(p) => return std::fs::read_to_string(p).ok(),
            Backend::Mac => Command::new("pbpaste").output(),
            Backend::Windows => Command::new("powershell")
                .args(["-NoProfile", "-Command", "Get-Clipboard -Raw"])
                .output(),
            Backend::WlClipboard => Command::new("wl-paste").arg("--no-newline").output(),
            Backend::Xclip => Command::new("xclip")
                .args(["-selection", "clipboard", "-o"])
                .output(),
            Backend::Xsel => Command::new("xsel")
                .args(["--clipboard", "--output"])
                .output(),
            Backend::None => return None,
        }
        .ok()?;
        if !out.status.success() {
            return None;
        }
        String::from_utf8(out.stdout).ok()
    }
    fn write(&self, text: &str) -> bool {
        let mut cmd = match self {
            Backend::File(p) => return std::fs::write(p, text).is_ok(),
            Backend::Mac => Command::new("pbcopy"),
            Backend::Windows => {
                let mut c = Command::new("powershell");
                c.args(["-NoProfile", "-Command", "$input | Set-Clipboard"]);
                c
            }
            Backend::WlClipboard => Command::new("wl-copy"),
            Backend::Xclip => {
                let mut c = Command::new("xclip");
                c.args(["-selection", "clipboard", "-i"]);
                c
            }
            Backend::Xsel => {
                let mut c = Command::new("xsel");
                c.args(["--clipboard", "--input"]);
                c
            }
            Backend::None => return false,
        };
        let Ok(mut child) = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        else {
            return false;
        };
        if let Some(mut si) = child.stdin.take() {
            let _ = si.write_all(text.as_bytes());
        }
        // xclip/wl-copy stay alive to serve the selection; don't wait for them.
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        true
    }
}

#[derive(Clone, Debug)]
pub struct Item {
    pub id: u64,
    pub text: String,
    pub pinned: bool,
    pub at: u64,
    pub copies: u32,
}

struct Inner {
    enabled: bool,
    items: Vec<Item>,
    next: u64,
    last: Option<String>,
    file: Option<PathBuf>,
    backend: Backend,
    watching: bool,
}

#[derive(Clone)]
pub struct Clipboard(Arc<Mutex<Inner>>);

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

impl Clipboard {
    pub fn open(file: Option<PathBuf>, backend: Backend) -> Clipboard {
        let mut inner = Inner {
            enabled: false,
            items: vec![],
            next: 1,
            last: None,
            file: file.clone(),
            backend,
            watching: false,
        };
        if let Some(text) = file.and_then(|f| std::fs::read_to_string(f).ok()) {
            inner.load(&text);
        }
        let c = Clipboard(Arc::new(Mutex::new(inner)));
        if c.0.lock().unwrap().enabled {
            c.watch();
        }
        c
    }

    fn watch(&self) {
        {
            let mut g = self.0.lock().unwrap();
            if g.watching || !g.backend.available() {
                return;
            }
            g.watching = true;
        }
        let me = self.clone();
        std::thread::spawn(move || {
            loop {
                let backend = {
                    let g = me.0.lock().unwrap();
                    if !g.enabled {
                        break;
                    }
                    g.backend.clone()
                };
                if let Some(t) = backend.read() {
                    me.record(&t);
                }
                std::thread::sleep(Duration::from_millis(600));
            }
            me.0.lock().unwrap().watching = false;
        });
    }

    /// Adds clipboard text as the newest entry (dedupes; ignores blanks and oversize text).
    pub fn record(&self, text: &str) {
        let mut g = self.0.lock().unwrap();
        if !g.enabled || g.last.as_deref() == Some(text) {
            return;
        }
        g.last = Some(text.to_string());
        if text.trim().is_empty() || text.len() > MAX_BYTES {
            return;
        }
        let t = now();
        if let Some(i) = g.items.iter().position(|x| x.text == text) {
            let mut it = g.items.remove(i);
            it.at = t;
            it.copies += 1;
            g.items.insert(0, it);
        } else {
            let id = g.next;
            g.next += 1;
            g.items.insert(
                0,
                Item {
                    id,
                    text: text.to_string(),
                    pinned: false,
                    at: t,
                    copies: 1,
                },
            );
            while g.items.len() > MAX_ITEMS {
                match g.items.iter().rposition(|x| !x.pinned) {
                    Some(i) => {
                        g.items.remove(i);
                    }
                    None => break,
                }
            }
        }
        g.save();
    }

    pub fn set_enabled(&self, on: bool) {
        {
            let mut g = self.0.lock().unwrap();
            g.enabled = on;
            if !on {
                g.last = None;
            }
            g.save();
        }
        if on {
            self.watch();
        }
    }

    /// Puts an entry back on the system clipboard and moves it to the top.
    pub fn copy(&self, id: u64) -> Result<(), String> {
        let (text, backend) = {
            let g = self.0.lock().unwrap();
            let it = g.items.iter().find(|x| x.id == id).ok_or("no such entry")?;
            (it.text.clone(), g.backend.clone())
        };
        if !backend.write(&text) {
            return Err("could not write to the system clipboard".into());
        }
        self.record_after_copy(&text);
        Ok(())
    }

    fn record_after_copy(&self, text: &str) {
        let mut g = self.0.lock().unwrap();
        g.last = Some(text.to_string());
        if let Some(i) = g.items.iter().position(|x| x.text == text) {
            let mut it = g.items.remove(i);
            it.at = now();
            g.items.insert(0, it);
            g.save();
        }
    }

    pub fn pin(&self, id: u64) {
        let mut g = self.0.lock().unwrap();
        if let Some(it) = g.items.iter_mut().find(|x| x.id == id) {
            it.pinned = !it.pinned;
        }
        g.save();
    }

    pub fn delete(&self, id: u64) {
        let mut g = self.0.lock().unwrap();
        g.items.retain(|x| x.id != id);
        g.save();
    }

    /// Clears everything except pinned entries (or everything, with `all`).
    pub fn clear(&self, all: bool) {
        let mut g = self.0.lock().unwrap();
        g.items.retain(|x| x.pinned && !all);
        g.save();
    }

    pub fn json(&self) -> String {
        let g = self.0.lock().unwrap();
        let items: Vec<String> = g
            .items
            .iter()
            .map(|i| {
                format!(
                    "{{\"id\":{},\"text\":{},\"pinned\":{},\"at\":{},\"copies\":{}}}",
                    i.id,
                    jstr(&i.text),
                    i.pinned,
                    i.at,
                    i.copies
                )
            })
            .collect();
        format!(
            "{{\"enabled\":{},\"available\":{},\"backend\":{},\"items\":[{}]}}",
            g.enabled,
            g.backend.available(),
            jstr(g.backend.name()),
            items.join(",")
        )
    }
}

impl Inner {
    fn save(&self) {
        let Some(f) = &self.file else { return };
        let items: Vec<String> = self
            .items
            .iter()
            .map(|i| {
                format!(
                    "{{\"id\":{},\"text\":{},\"pinned\":{},\"at\":{},\"copies\":{}}}",
                    i.id,
                    jstr(&i.text),
                    i.pinned,
                    i.at,
                    i.copies
                )
            })
            .collect();
        // Entries are only kept on disk while history is on.
        let body = if self.enabled {
            items.join(",")
        } else {
            String::new()
        };
        let s = format!(
            "{{\"version\":1,\"enabled\":{},\"items\":[{}]}}",
            self.enabled, body
        );
        crate::shell::save_private(f, s.as_bytes());
    }
    fn load(&mut self, text: &str) {
        let Ok(v) = luno_json::Json::parse(text) else {
            return;
        };
        self.enabled = v
            .get("enabled")
            .and_then(luno_json::Json::as_bool)
            .unwrap_or(false);
        if let Some(arr) = v.get("items").and_then(luno_json::Json::as_array) {
            for it in arr {
                let (Some(id), Some(t)) = (
                    it.get("id").and_then(luno_json::Json::as_u64),
                    it.get("text").and_then(luno_json::Json::as_str),
                ) else {
                    continue;
                };
                self.items.push(Item {
                    id,
                    text: t.to_string(),
                    pinned: it
                        .get("pinned")
                        .and_then(luno_json::Json::as_bool)
                        .unwrap_or(false),
                    at: it.get("at").and_then(luno_json::Json::as_u64).unwrap_or(0),
                    copies: it
                        .get("copies")
                        .and_then(luno_json::Json::as_u64)
                        .unwrap_or(1) as u32,
                });
                self.next = self.next.max(id + 1);
            }
        }
    }
}

fn jstr(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("luno-clip-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn records_dedupes_pins_and_limits() {
        let d = tmp("a");
        let c = Clipboard::open(Some(d.join("c.json")), Backend::File(d.join("sys")));
        c.record("ignored while off");
        assert!(c.json().contains("\"items\":[]"));
        c.set_enabled(true);
        c.record("one");
        c.record("two");
        c.record("  ");
        c.record("one");
        let j = c.json();
        assert!(
            j.find("\"one\"").unwrap() < j.find("\"two\"").unwrap(),
            "{j}"
        );
        assert!(j.contains("\"copies\":2"));
        c.pin(1);
        c.clear(false);
        assert!(c.json().contains("\"one\"") && !c.json().contains("\"two\""));
        for i in 0..300 {
            c.record(&format!("item {i}"));
        }
        let n = c.json().matches("\"id\"").count();
        assert_eq!(n, MAX_ITEMS);
        assert!(
            c.json().contains("\"one\""),
            "pinned entry survives the limit"
        );
    }

    #[test]
    fn persists_privately_and_only_while_on() {
        let d = tmp("b");
        let f = d.join("c.json");
        let c = Clipboard::open(Some(f.clone()), Backend::File(d.join("sys")));
        c.set_enabled(true);
        c.record("secret \"quoted\"\nline");
        let again = Clipboard::open(Some(f.clone()), Backend::File(d.join("sys")));
        assert!(again.json().contains("secret \\\"quoted\\\"\\nline"));
        again.set_enabled(false);
        assert!(!std::fs::read_to_string(&f).unwrap().contains("secret"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&f).unwrap().permissions().mode() & 0o077,
                0
            );
        }
    }

    #[test]
    fn copy_writes_back_and_watcher_picks_up_changes() {
        let d = tmp("c");
        let sys = d.join("sys");
        let c = Clipboard::open(None, Backend::File(sys.clone()));
        c.set_enabled(true);
        std::fs::write(&sys, "from another app").unwrap();
        for _ in 0..40 {
            if c.json().contains("from another app") {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(c.json().contains("from another app"));
        c.record("older");
        let id = 1;
        c.copy(id).unwrap();
        assert_eq!(std::fs::read_to_string(&sys).unwrap(), "from another app");
        c.set_enabled(false);
    }
}
