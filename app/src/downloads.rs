//! The shell's download manager: streams files to disk on background threads
//! through `luno_networking::Client::download`, keeping a list the UI polls.

use luno_json::Json;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const MAX_DOWNLOAD_BYTES: usize = 2 * 1024 * 1024 * 1024;
const KEEP: usize = 50;

#[derive(Clone, PartialEq)]
pub enum State {
    Running,
    Done,
    Failed(String),
}

#[derive(Clone)]
pub struct Item {
    pub id: u64,
    pub url: String,
    pub name: String,
    pub path: Option<PathBuf>,
    pub bytes: u64,
    pub total: Option<u64>,
    pub state: State,
}

#[derive(Default)]
struct Inner {
    next: u64,
    items: Vec<Item>,
}

#[derive(Clone, Default)]
pub struct Downloads {
    inner: Arc<Mutex<Inner>>,
}

/// Where files go: `LUNO_DOWNLOAD_DIR`, else `~/Downloads`, else `<config>/downloads`.
pub fn download_dir(config: &Path) -> PathBuf {
    if let Some(d) = std::env::var_os("LUNO_DOWNLOAD_DIR") {
        return d.into();
    }
    if let Some(h) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let d = Path::new(&h).join("Downloads");
        if d.is_dir() {
            return d;
        }
    }
    config.join("downloads")
}

/// `name`, or `name (1)`, `name (2)`… keeping the extension, never overwriting.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (1..10_000)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .unwrap_or(first)
}

impl Downloads {
    pub fn start(&self, client: Arc<luno_networking::Client>, dir: PathBuf, url: String) -> u64 {
        let id = {
            let mut g = self.inner.lock().unwrap();
            g.next += 1;
            let id = g.next;
            g.items.push(Item {
                id,
                url: url.clone(),
                name: String::new(),
                path: None,
                bytes: 0,
                total: None,
                state: State::Running,
            });
            let n = g.items.len();
            if n > KEEP {
                let drop = n - KEEP;
                // Only finished entries are forgotten, oldest first.
                let mut removed = 0;
                g.items.retain(|i| {
                    let gone = removed < drop && i.state != State::Running;
                    if gone {
                        removed += 1;
                    }
                    !gone
                });
            }
            id
        };
        let me = self.clone();
        std::thread::spawn(move || {
            let result = me.run(&client, &dir, &url, id);
            let mut g = me.inner.lock().unwrap();
            if let Some(it) = g.items.iter_mut().find(|i| i.id == id) {
                match result {
                    Ok((path, name, bytes)) => {
                        it.path = Some(path);
                        it.name = name;
                        it.bytes = bytes;
                        it.state = State::Done;
                    }
                    Err(e) => it.state = State::Failed(e),
                }
            }
        });
        id
    }

    fn run(
        &self,
        client: &luno_networking::Client,
        dir: &Path,
        url: &str,
        id: u64,
    ) -> Result<(PathBuf, String, u64), String> {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let tmp = dir.join(format!(".luno-download-{id}"));
        let opts = luno_networking::Options {
            allow_private: true, // the user's own browsing may reach LAN hosts
            total_timeout: Duration::from_secs(3600),
            doh: std::env::var("LUNO_DOH").ok().filter(|v| !v.is_empty()),
            ..Default::default()
        };
        let me = self.clone();
        let progress = Box::new(move |n: u64, total: Option<u64>| {
            if let Some(it) = me
                .inner
                .lock()
                .unwrap()
                .items
                .iter_mut()
                .find(|i| i.id == id)
            {
                it.bytes = n;
                it.total = total;
            }
        });
        let info = client
            .download(url, &tmp, MAX_DOWNLOAD_BYTES, &opts, progress)
            .map_err(|e| e.to_string())?;
        if !info.saved {
            return Err(format!("The server answered {}", info.status));
        }
        // Re-pick the name now that the file is complete: nothing is overwritten.
        let name = info.filename;
        let dest = unique_path(dir, &name);
        std::fs::rename(&tmp, &dest).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("{}: {e}", dest.display())
        })?;
        let final_name = dest
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or(name);
        Ok((dest, final_name, info.bytes))
    }

    pub fn clear_finished(&self) {
        self.inner
            .lock()
            .unwrap()
            .items
            .retain(|i| i.state == State::Running);
    }

    pub fn json(&self) -> Json {
        let g = self.inner.lock().unwrap();
        Json::arr(g.items.iter().rev().map(|i| {
            let (state, error) = match &i.state {
                State::Running => ("running", String::new()),
                State::Done => ("done", String::new()),
                State::Failed(e) => ("failed", e.clone()),
            };
            Json::obj([
                ("id", Json::Num(i.id as f64)),
                ("url", Json::Str(i.url.clone())),
                (
                    "name",
                    Json::Str(if i.name.is_empty() {
                        i.url.clone()
                    } else {
                        i.name.clone()
                    }),
                ),
                ("bytes", Json::Num(i.bytes as f64)),
                ("total", i.total.map_or(Json::Null, |t| Json::Num(t as f64))),
                ("state", Json::Str(state.into())),
                ("error", Json::Str(error)),
                (
                    "path",
                    Json::Str(
                        i.path
                            .as_ref()
                            .map(|p| p.display().to_string())
                            .unwrap_or_default(),
                    ),
                ),
            ])
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_names_never_overwrite() {
        let d = std::env::temp_dir().join(format!("luno-uniq-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(unique_path(&d, "a.zip"), d.join("a.zip"));
        std::fs::write(d.join("a.zip"), b"x").unwrap();
        assert_eq!(unique_path(&d, "a.zip"), d.join("a (1).zip"));
        std::fs::write(d.join("a (1).zip"), b"x").unwrap();
        assert_eq!(unique_path(&d, "a.zip"), d.join("a (2).zip"));
        std::fs::write(d.join("noext"), b"x").unwrap();
        assert_eq!(unique_path(&d, "noext"), d.join("noext (1)"));
        std::fs::write(d.join(".hidden"), b"x").unwrap();
        assert_eq!(unique_path(&d, ".hidden"), d.join(".hidden (1)"));
    }
}
