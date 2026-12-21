//! The shell's download manager: streams files to disk on background threads
//! through `luno_networking::Client`, keeping a list the UI polls.
//!
//! * Files are filed per Space: `<downloads>/luno/<Space>/name`.
//! * Installer-like files (see [`is_risky`]) are *held* in a hidden folder until
//!   the user presses Keep.
//! * Interrupted or paused transfers resume with `Range` + `If-Range`.
//! * The list persists to `<config>/downloads.json`, which also feeds the
//!   permissioned `downloads_list` MCP tool (metadata only).

use luno_json::Json;
use luno_networking::{ConnInfo, Resume};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const MAX_DOWNLOAD_BYTES: usize = 2 * 1024 * 1024 * 1024;
const KEEP: usize = 200;

#[derive(Clone, Debug, PartialEq)]
pub enum State {
    Running,
    /// Stopped by the user; `<tmp>.part` and the validator allow resuming.
    Paused,
    /// Finished but quarantined until the user presses Keep.
    Held,
    Done,
    Cancelled,
    /// A held file the user threw away.
    Discarded,
    Failed(String),
}

#[derive(Clone)]
pub struct Item {
    pub id: u64,
    pub url: String,
    pub final_url: String,
    pub name: String,
    pub path: Option<PathBuf>,
    /// Stable partial-file base (the `.part` suffix is added by the engine).
    pub tmp: PathBuf,
    pub bytes: u64,
    pub total: Option<u64>,
    pub state: State,
    pub cancel: Arc<AtomicBool>,
    pub pause: Arc<AtomicBool>,
    pub validator: Option<String>,
    pub sha256: Option<String>,
    pub verified: Option<bool>,
    pub space: u64,
    pub space_name: String,
    pub started: i64,
    pub conn: ConnInfo,
    /// Why a paused transfer stopped by itself (dropped connection etc.).
    pub note: String,
}

#[derive(Default)]
struct Inner {
    next: u64,
    items: Vec<Item>,
    locked: Vec<u64>,
}

#[derive(Clone, Default)]
pub struct Downloads {
    inner: Arc<Mutex<Inner>>,
    file: Option<PathBuf>,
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

/// A folder name safe on every OS, from a Space name.
pub fn space_dir_name(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let s = s
        .trim()
        .trim_start_matches('.')
        .trim_end_matches(['.', ' ']);
    let s: String = s.chars().take(40).collect();
    if s.is_empty() { "Space".into() } else { s }
}

pub fn space_folder(base: &Path, space_name: &str) -> PathBuf {
    base.join("luno").join(space_dir_name(space_name))
}

/// Executables, installers and scripts: held for review before they can be opened.
pub fn is_risky(name: &str) -> bool {
    const EXT: &[&str] = &[
        "dmg", "pkg", "exe", "msi", "msix", "appx", "bat", "cmd", "com", "scr", "ps1", "vbs",
        "jar", "apk", "deb", "rpm", "appimage", "sh", "run", "command", "workflow",
    ];
    name.rsplit_once('.')
        .is_some_and(|(_, e)| EXT.contains(&e.to_ascii_lowercase().as_str()))
}

/// Coarse kind used for the tile's look.
pub fn kind(name: &str) -> &'static str {
    if is_risky(name) {
        return "installer";
    }
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "zip" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "7z" | "rar" | "zst" | "iso" => "archive",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "svg" | "heic" | "bmp" | "ico" => {
            "image"
        }
        "pdf" | "doc" | "docx" | "txt" | "md" | "rtf" | "odt" | "epub" | "csv" | "xls" | "xlsx"
        | "ppt" | "pptx" | "html" | "json" => "doc",
        "mp3" | "mp4" | "mov" | "mkv" | "wav" | "flac" | "webm" | "m4a" | "ogg" => "media",
        _ => "other",
    }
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

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

type Finished = (PathBuf, String, u64, luno_networking::DownloadInfo);

impl Downloads {
    /// Loads the persisted list. Anything that was mid-transfer when luno
    /// last closed comes back Paused if its partial file and validator survive.
    pub fn open(file: PathBuf) -> Downloads {
        let d = Downloads {
            inner: Arc::default(),
            file: Some(file.clone()),
        };
        let Ok(text) = std::fs::read_to_string(&file) else {
            return d;
        };
        let Ok(j) = Json::parse(&text) else { return d };
        let mut g = d.inner.lock().unwrap();
        for it in j.get("items").and_then(Json::as_array).unwrap_or(&[]) {
            let s = |k: &str| it.str_field(k).unwrap_or("").to_string();
            let n = |k: &str| it.get(k).and_then(Json::as_u64).unwrap_or(0);
            let tmp = PathBuf::from(s("tmp"));
            let mut state = match it.str_field("state") {
                Some("done") => State::Done,
                Some("held") => State::Held,
                Some("discarded") => State::Discarded,
                Some("paused") | Some("running") => State::Paused,
                _ => continue,
            };
            let path = Some(s("path")).filter(|p| !p.is_empty()).map(PathBuf::from);
            let validator = Some(s("validator")).filter(|v| !v.is_empty());
            match state {
                State::Done | State::Held if !path.as_ref().is_some_and(|p| p.is_file()) => {
                    continue; // the file is gone; don't list ghosts
                }
                State::Paused => {
                    let mut part = tmp.clone().into_os_string();
                    part.push(".part");
                    if validator.is_none() || !Path::new(&part).is_file() {
                        state = State::Cancelled;
                    }
                }
                _ => {}
            }
            g.next = g.next.max(n("id"));
            g.items.push(Item {
                id: n("id"),
                url: s("url"),
                final_url: s("final_url"),
                name: s("name"),
                path,
                tmp,
                bytes: n("bytes"),
                total: it.get("total").and_then(Json::as_u64),
                state,
                cancel: Arc::default(),
                pause: Arc::default(),
                validator,
                sha256: Some(s("sha256")).filter(|v| !v.is_empty()),
                verified: it.get("verified").and_then(Json::as_bool),
                space: n("space"),
                space_name: s("space_name"),
                started: it.get("started").and_then(Json::as_i64).unwrap_or(0),
                conn: ConnInfo {
                    http: s("http"),
                    tls: Some(s("tls")).filter(|v| !v.is_empty()),
                    cipher: Some(s("cipher")).filter(|v| !v.is_empty()),
                },
                note: String::new(),
            });
        }
        drop(g);
        d
    }

    fn item_json(i: &Item) -> Json {
        let (state, error) = match &i.state {
            State::Running => ("running", String::new()),
            State::Paused => ("paused", i.note.clone()),
            State::Held => ("held", String::new()),
            State::Done => ("done", String::new()),
            State::Cancelled => ("cancelled", String::new()),
            State::Discarded => ("discarded", String::new()),
            State::Failed(e) => ("failed", e.clone()),
        };
        // Until the server names the file (Content-Disposition), show the
        // file name from the address rather than the whole URL.
        let name = if !i.name.is_empty() {
            i.name.clone()
        } else {
            luno_security::Url::parse(&i.url)
                .map(|u| luno_networking::suggested_filename(None, &u.path))
                .unwrap_or_else(|_| i.url.clone())
        };
        Json::obj([
            ("id", Json::Num(i.id as f64)),
            ("url", Json::Str(i.url.clone())),
            ("final_url", Json::Str(i.final_url.clone())),
            ("kind", Json::Str(kind(&name).into())),
            ("name", Json::Str(name)),
            ("bytes", Json::Num(i.bytes as f64)),
            ("total", i.total.map_or(Json::Null, |t| Json::Num(t as f64))),
            ("state", Json::Str(state.into())),
            ("error", Json::Str(error)),
            ("sha256", i.sha256.clone().map_or(Json::Null, Json::Str)),
            ("verified", i.verified.map_or(Json::Null, Json::Bool)),
            (
                "path",
                Json::Str(
                    i.path
                        .as_ref()
                        .map(|p| p.display().to_string())
                        .unwrap_or_default(),
                ),
            ),
            ("tmp", Json::Str(i.tmp.display().to_string())),
            (
                "validator",
                Json::Str(i.validator.clone().unwrap_or_default()),
            ),
            ("space", Json::Num(i.space as f64)),
            ("space_name", Json::Str(i.space_name.clone())),
            ("started", Json::Num(i.started as f64)),
            ("http", Json::Str(i.conn.http.clone())),
            ("tls", Json::Str(i.conn.tls.clone().unwrap_or_default())),
            (
                "cipher",
                Json::Str(i.conn.cipher.clone().unwrap_or_default()),
            ),
        ])
    }

    /// Persist the list (owner-only file; it names every source address).
    fn save(&self) {
        let Some(file) = &self.file else { return };
        let g = self.inner.lock().unwrap();
        let items = g
            .items
            .iter()
            .filter(|i| !matches!(i.state, State::Cancelled | State::Failed(_)))
            .map(Self::item_json);
        let doc = Json::obj([
            ("version", Json::Num(1.0)),
            (
                "locked_spaces",
                Json::arr(g.locked.iter().map(|s| Json::Num(*s as f64))),
            ),
            ("items", Json::arr(items)),
        ]);
        drop(g);
        crate::shell::save_private(file, doc.to_string().as_bytes());
    }

    /// Tell the manager which Spaces are locked: their downloads disappear
    /// from the UI and from agents, like their tabs.
    pub fn set_locked(&self, locked: Vec<u64>) {
        let changed = {
            let mut g = self.inner.lock().unwrap();
            if g.locked == locked {
                false
            } else {
                g.locked = locked;
                true
            }
        };
        if changed {
            self.save();
        }
    }

    fn new_item(&self, url: &str, base: &Path, space: (u64, &str)) -> (u64, PathBuf) {
        let mut g = self.inner.lock().unwrap();
        g.next += 1;
        let id = g.next;
        let tmp = base.join("luno").join(".partial").join(id.to_string());
        g.items.push(Item {
            id,
            url: url.into(),
            final_url: String::new(),
            name: String::new(),
            path: None,
            tmp: tmp.clone(),
            bytes: 0,
            total: None,
            state: State::Running,
            cancel: Arc::default(),
            pause: Arc::default(),
            validator: None,
            sha256: None,
            verified: None,
            space: space.0,
            space_name: space.1.into(),
            started: unix_now(),
            conn: ConnInfo::default(),
            note: String::new(),
        });
        let n = g.items.len();
        if n > KEEP {
            let mut drop = n - KEEP;
            g.items.retain(|i| {
                let gone = drop > 0
                    && matches!(
                        i.state,
                        State::Done | State::Cancelled | State::Failed(_) | State::Discarded
                    );
                if gone {
                    drop -= 1;
                }
                !gone
            });
        }
        (id, tmp)
    }

    pub fn start(
        &self,
        client: Arc<luno_networking::Client>,
        base: PathBuf,
        space: (u64, String),
        url: String,
    ) -> u64 {
        let (id, _) = self.new_item(&url, &base, (space.0, &space.1));
        self.launch(client, base, id);
        id
    }

    fn launch(&self, client: Arc<luno_networking::Client>, base: PathBuf, id: u64) {
        let me = self.clone();
        let (cancel, pause) = {
            let mut g = self.inner.lock().unwrap();
            let Some(it) = g.items.iter_mut().find(|i| i.id == id) else {
                return;
            };
            it.state = State::Running;
            it.cancel = Arc::default();
            it.pause = Arc::default();
            (Arc::clone(&it.cancel), Arc::clone(&it.pause))
        };
        std::thread::spawn(move || {
            let result = me.run(&client, &base, id, cancel);
            let mut hash_later = None;
            {
                let mut g = me.inner.lock().unwrap();
                if let Some(it) = g.items.iter_mut().find(|i| i.id == id) {
                    match result {
                        Ok((path, name, bytes, info)) => {
                            it.bytes = bytes;
                            it.final_url = info.url.to_string();
                            it.conn = info.conn.clone();
                            it.name = name.clone();
                            it.state = if is_risky(&name) {
                                State::Held
                            } else {
                                State::Done
                            };
                            it.path = Some(path.clone());
                            hash_later = Some(path);
                        }
                        Err(e) if e == "cancelled" => {
                            it.note.clear();
                            if pause.load(Ordering::Relaxed) && it.validator.is_some() {
                                it.state = State::Paused;
                            } else {
                                it.state = State::Cancelled;
                                let mut part = it.tmp.clone().into_os_string();
                                part.push(".part");
                                let _ = std::fs::remove_file(part);
                            }
                        }
                        // A dropped connection mid-transfer can be resumed.
                        Err(e) if it.validator.is_some() && it.bytes > 0 => {
                            it.note = format!("Interrupted: {e}");
                            it.state = State::Paused;
                        }
                        Err(e) => it.state = State::Failed(e),
                    }
                }
            }
            me.save();
            // Hash after marking done so big files don't look stuck.
            if let Some(path) = hash_later {
                let h = luno_networking::sha256_file(&path).ok();
                if let Some(it) = me
                    .inner
                    .lock()
                    .unwrap()
                    .items
                    .iter_mut()
                    .find(|i| i.id == id)
                {
                    it.sha256 = h;
                }
                me.save();
            }
        });
    }

    fn run(
        &self,
        client: &luno_networking::Client,
        base: &Path,
        id: u64,
        cancel: Arc<AtomicBool>,
    ) -> Result<Finished, String> {
        let (url, tmp, space_name, mut resume) = {
            let g = self.inner.lock().unwrap();
            let it = g.items.iter().find(|i| i.id == id).ok_or("gone")?;
            (
                it.url.clone(),
                it.tmp.clone(),
                it.space_name.clone(),
                Resume {
                    keep_part: true,
                    offset: it.bytes,
                    validator: it.validator.clone(),
                },
            )
        };
        if let Some(dir) = tmp.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        }
        let opts = luno_networking::Options {
            allow_private: true, // the user's own browsing may reach LAN hosts
            total_timeout: Duration::from_secs(3600 * 6),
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
            !cancel.load(Ordering::Relaxed)
        });
        let result =
            client.download_resumable(&url, &tmp, MAX_DOWNLOAD_BYTES, &opts, progress, &mut resume);
        // Remember how far we got and what to send as If-Range.
        if let Some(it) = self
            .inner
            .lock()
            .unwrap()
            .items
            .iter_mut()
            .find(|i| i.id == id)
        {
            it.validator = resume.validator.clone();
            if result.is_err() {
                it.bytes = resume.offset;
            }
        }
        let info = result.map_err(|e| e.to_string())?;
        if !info.saved {
            return Err(format!("The server answered {}", info.status));
        }
        let dir = space_folder(base, &space_name);
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let name = info.filename.clone();
        let target_dir = if is_risky(&name) {
            let h = base.join("luno").join(".held");
            std::fs::create_dir_all(&h).map_err(|e| format!("{}: {e}", h.display()))?;
            h
        } else {
            dir
        };
        let dest = unique_path(&target_dir, &name);
        std::fs::rename(&tmp, &dest).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("{}: {e}", dest.display())
        })?;
        let final_name = dest
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or(name);
        let bytes = info.bytes;
        Ok((dest, final_name, bytes, info))
    }

    pub fn cancel(&self, id: u64) -> bool {
        let g = self.inner.lock().unwrap();
        match g.items.iter().find(|i| i.id == id) {
            Some(i) if i.state == State::Running => {
                i.cancel.store(true, Ordering::Relaxed);
                true
            }
            Some(i) if i.state == State::Paused => {
                drop(g);
                self.discard_partial(id);
                true
            }
            _ => false,
        }
    }

    fn discard_partial(&self, id: u64) {
        let tmp = {
            let mut g = self.inner.lock().unwrap();
            let Some(it) = g.items.iter_mut().find(|i| i.id == id) else {
                return;
            };
            it.state = State::Cancelled;
            it.tmp.clone()
        };
        let mut part = tmp.into_os_string();
        part.push(".part");
        let _ = std::fs::remove_file(part);
        self.save();
    }

    /// Stop but keep the partial file so the transfer can continue later.
    pub fn pause(&self, id: u64) -> bool {
        let g = self.inner.lock().unwrap();
        match g
            .items
            .iter()
            .find(|i| i.id == id && i.state == State::Running)
        {
            Some(i) => {
                i.pause.store(true, Ordering::Relaxed);
                i.cancel.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }

    pub fn resume(&self, client: Arc<luno_networking::Client>, base: PathBuf, id: u64) -> bool {
        let ok = self
            .inner
            .lock()
            .unwrap()
            .items
            .iter()
            .any(|i| i.id == id && i.state == State::Paused);
        if ok {
            self.launch(client, base, id);
        }
        ok
    }

    /// Release a held file into its Space folder.
    pub fn keep(&self, id: u64, base: &Path) -> Result<(), String> {
        let (path, space_name) = {
            let g = self.inner.lock().unwrap();
            let it = g
                .items
                .iter()
                .find(|i| i.id == id && i.state == State::Held)
                .ok_or("That file isn't being held.")?;
            (
                it.path.clone().ok_or("missing file")?,
                it.space_name.clone(),
            )
        };
        let dir = space_folder(base, &space_name);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let dest = unique_path(&dir, &name);
        std::fs::rename(&path, &dest).map_err(|e| format!("{}: {e}", dest.display()))?;
        if let Some(it) = self
            .inner
            .lock()
            .unwrap()
            .items
            .iter_mut()
            .find(|i| i.id == id)
        {
            it.path = Some(dest.clone());
            it.name = dest
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or(name);
            it.state = State::Done;
        }
        self.save();
        Ok(())
    }

    pub fn discard(&self, id: u64) -> Result<(), String> {
        let path = {
            let g = self.inner.lock().unwrap();
            g.items
                .iter()
                .find(|i| i.id == id && i.state == State::Held)
                .and_then(|i| i.path.clone())
                .ok_or("That file isn't being held.")?
        };
        std::fs::remove_file(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        if let Some(it) = self
            .inner
            .lock()
            .unwrap()
            .items
            .iter_mut()
            .find(|i| i.id == id)
        {
            it.state = State::Discarded;
            it.path = None;
        }
        self.save();
        Ok(())
    }

    /// Move a finished file to another Space's folder.
    pub fn move_to_space(&self, id: u64, base: &Path, space: (u64, String)) -> Result<(), String> {
        let (path, name) = {
            let g = self.inner.lock().unwrap();
            let it = g
                .items
                .iter()
                .find(|i| i.id == id && i.state == State::Done)
                .ok_or("Only finished downloads can be moved.")?;
            (it.path.clone().ok_or("missing file")?, it.name.clone())
        };
        let dir = space_folder(base, &space.1);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let dest = unique_path(&dir, &name);
        if dest != path {
            std::fs::rename(&path, &dest).map_err(|e| format!("{}: {e}", dest.display()))?;
        }
        if let Some(it) = self
            .inner
            .lock()
            .unwrap()
            .items
            .iter_mut()
            .find(|i| i.id == id)
        {
            it.name = dest
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or(name);
            it.path = Some(dest);
            it.space = space.0;
            it.space_name = space.1;
        }
        self.save();
        Ok(())
    }

    /// Compares the file's digest with one the user pasted.
    pub fn verify(&self, id: u64, pasted: &str) -> Result<bool, String> {
        let want = luno_networking::parse_sha256(pasted)
            .ok_or("That doesn't contain a SHA-256 (64 hexadecimal characters).")?;
        let ok = {
            let mut g = self.inner.lock().unwrap();
            let it = g
                .items
                .iter_mut()
                .find(|i| i.id == id)
                .ok_or("No such download.")?;
            let have = it
                .sha256
                .clone()
                .ok_or("The checksum isn't ready yet. Try again in a moment.")?;
            let ok = have == want;
            it.verified = Some(ok);
            ok
        };
        self.save();
        Ok(ok)
    }

    pub fn clear_finished(&self) {
        self.inner
            .lock()
            .unwrap()
            .items
            .retain(|i| matches!(i.state, State::Running | State::Paused | State::Held));
        self.save();
    }

    /// Items visible in the UI: everything except downloads of locked Spaces.
    pub fn json(&self) -> Json {
        let g = self.inner.lock().unwrap();
        Json::arr(
            g.items
                .iter()
                .rev()
                .filter(|i| !g.locked.contains(&i.space) && i.state != State::Discarded)
                .map(Self::item_json),
        )
    }
}

/// What `luno mcp` agents may see: metadata of finished downloads read from
/// the shell's `downloads.json`. Held files and downloads in locked Spaces are
/// left out; paths and file contents are never exposed.
pub struct FileDownloads(pub PathBuf);

impl luno_ai::host::DownloadSource for FileDownloads {
    fn list(&self) -> Json {
        let Ok(text) = std::fs::read_to_string(&self.0) else {
            return Json::arr([]);
        };
        let Ok(j) = Json::parse(&text) else {
            return Json::arr([]);
        };
        let locked: Vec<u64> = j
            .get("locked_spaces")
            .and_then(Json::as_array)
            .unwrap_or(&[])
            .iter()
            .filter_map(Json::as_u64)
            .collect();
        Json::arr(
            j.get("items")
                .and_then(Json::as_array)
                .unwrap_or(&[])
                .iter()
                .filter(|i| {
                    i.str_field("state") == Some("done")
                        && !i
                            .get("space")
                            .and_then(Json::as_u64)
                            .is_some_and(|s| locked.contains(&s))
                })
                .map(|i| {
                    let g = |k: &str| i.get(k).cloned().unwrap_or(Json::Null);
                    Json::obj([
                        ("id", g("id")),
                        ("name", g("name")),
                        ("bytes", g("bytes")),
                        ("sha256", g("sha256")),
                        ("source", g("url")),
                        ("started", g("started")),
                        ("space", g("space_name")),
                        ("verified", g("verified")),
                    ])
                }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("luno-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn unique_names_never_overwrite() {
        let d = tmpdir("uniq");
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

    #[test]
    fn space_folder_names_are_safe() {
        assert_eq!(space_dir_name("Work"), "Work");
        assert_eq!(space_dir_name("a/b\\c:d"), "a_b_c_d");
        assert!(
            !space_dir_name("../etc").contains('/') && !space_dir_name("../etc").starts_with('.')
        );
        assert_eq!(space_dir_name("  "), "Space");
        assert_eq!(space_dir_name("..."), "Space");
        assert_eq!(space_dir_name(&"x".repeat(80)).len(), 40);
        assert!(!space_dir_name("..").contains(".."));
    }

    #[test]
    fn risky_and_kind() {
        for n in [
            "a.dmg",
            "A.EXE",
            "x.msi",
            "run.sh",
            "pkg.pkg",
            "t.AppImage",
            "s.ps1",
        ] {
            assert!(is_risky(n), "{n}");
            assert_eq!(kind(n), "installer");
        }
        for n in ["a.zip", "a.png", "a.pdf", "a.txt", "exe", "dmg", "a.mp4"] {
            assert!(!is_risky(n), "{n}");
        }
        assert_eq!(kind("x.tar"), "archive");
        assert_eq!(kind("x.JPG"), "image");
        assert_eq!(kind("x.pdf"), "doc");
        assert_eq!(kind("x.mp3"), "media");
        assert_eq!(kind("x.weird"), "other");
    }

    fn item(id: u64, name: &str, state: &str, path: &Path) -> Json {
        Json::obj([
            ("id", Json::Num(id as f64)),
            ("name", Json::Str(name.into())),
            ("state", Json::Str(state.into())),
            ("path", Json::Str(path.display().to_string())),
            ("space", Json::Num(1.0)),
            ("space_name", Json::Str("Home".into())),
            ("sha256", Json::Str("ab".repeat(32))),
        ])
    }

    #[test]
    fn persistence_round_trip_drops_missing_files_and_hides_locked_spaces() {
        let d = tmpdir("persist");
        let real = d.join("real.bin");
        std::fs::write(&real, b"x").unwrap();
        let doc = Json::obj([
            ("version", Json::Num(1.0)),
            ("locked_spaces", Json::arr([])),
            (
                "items",
                Json::arr([
                    item(3, "real.bin", "done", &real),
                    item(4, "ghost.bin", "done", &d.join("ghost.bin")),
                    item(7, "p.zip", "running", &d.join("none")),
                ]),
            ),
        ]);
        let f = d.join("downloads.json");
        std::fs::write(&f, doc.to_string()).unwrap();
        let dl = Downloads::open(f.clone());
        let j = dl.json();
        let items = j.as_array().unwrap();
        // ghost removed; the interrupted one has no partial file, so it is Cancelled not Paused.
        let names: Vec<_> = items.iter().map(|i| i.str_field("name").unwrap()).collect();
        assert!(
            names.contains(&"real.bin") && !names.contains(&"ghost.bin"),
            "{names:?}"
        );
        let p = items
            .iter()
            .find(|i| i.str_field("name") == Some("p.zip"))
            .unwrap();
        assert_eq!(p.str_field("state"), Some("cancelled"));
        // ids continue after the highest persisted id
        assert_eq!(dl.inner.lock().unwrap().next, 7);
        // Locking Space 1 hides its downloads from the UI and is persisted for agents.
        dl.set_locked(vec![1]);
        assert!(dl.json().as_array().unwrap().is_empty());
        let saved = Json::parse(&std::fs::read_to_string(&f).unwrap()).unwrap();
        assert_eq!(
            saved
                .get("locked_spaces")
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn agent_view_omits_held_locked_and_paths() {
        use luno_ai::host::DownloadSource;
        let d = tmpdir("agent");
        let f = d.join("downloads.json");
        let mk = |id: u64, state: &str, space: f64| {
            let mut o = item(id, &format!("f{id}"), state, &d.join("secret/path"));
            if let Json::Obj(m) = &mut o {
                m.retain(|(k, _)| k != "space");
                m.push(("space".into(), Json::Num(space)));
            }
            o
        };
        let doc = Json::obj([
            ("version", Json::Num(1.0)),
            ("locked_spaces", Json::arr([Json::Num(2.0)])),
            (
                "items",
                Json::arr([mk(1, "done", 1.0), mk(2, "done", 2.0), mk(3, "held", 1.0)]),
            ),
        ]);
        std::fs::write(&f, doc.to_string()).unwrap();
        let out = FileDownloads(f).list().to_string();
        assert!(out.contains("\"f1\""), "{out}");
        assert!(!out.contains("\"f2\""), "locked Space hidden: {out}");
        assert!(!out.contains("\"f3\""), "held file hidden: {out}");
        assert!(!out.contains("secret"), "no paths: {out}");
        assert_eq!(
            FileDownloads(d.join("missing.json")).list().to_string(),
            "[]"
        );
    }

    #[test]
    fn held_files_can_be_kept_or_discarded() {
        let d = tmpdir("held");
        let held = d.join("luno").join(".held");
        std::fs::create_dir_all(&held).unwrap();
        let a = held.join("setup.exe");
        let b = held.join("other.dmg");
        std::fs::write(&a, b"MZ").unwrap();
        std::fs::write(&b, b"dmg").unwrap();
        let doc = Json::obj([
            ("version", Json::Num(1.0)),
            ("locked_spaces", Json::arr([])),
            (
                "items",
                Json::arr([
                    item(1, "setup.exe", "held", &a),
                    item(2, "other.dmg", "held", &b),
                ]),
            ),
        ]);
        let f = d.join("downloads.json");
        std::fs::write(&f, doc.to_string()).unwrap();
        let dl = Downloads::open(f);
        dl.keep(1, &d).unwrap();
        assert!(d.join("luno/Home/setup.exe").is_file() && !a.exists());
        dl.discard(2).unwrap();
        assert!(!b.exists());
        assert!(dl.keep(1, &d).is_err(), "no longer held");
        assert!(dl.discard(9).is_err());
    }
}
