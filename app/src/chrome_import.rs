//! Import bookmarks from a local Chrome-family profile (Chrome, Chromium, Edge, Brave).
//! Reads the profile's plain-JSON `Bookmarks` file, read-only, and nothing else: history is a
//! SQLite database and saved passwords are encrypted with the OS keychain, so neither is imported.
//! `LUNO_CHROME_DIR` points at a "User Data"-style directory (used by tests).

use luno_json::Json;
use std::path::{Path, PathBuf};

#[derive(Debug, PartialEq, Clone)]
pub struct Profile {
    pub browser: String,
    pub name: String,
    pub bookmarks: Vec<(String, String)>,
}

fn roots() -> Vec<(String, PathBuf)> {
    if let Some(d) = std::env::var_os("LUNO_CHROME_DIR") {
        return vec![("Chrome".into(), d.into())];
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut v = vec![];
    let mut add = |n: &str, p: Option<PathBuf>| {
        if let Some(p) = p {
            v.push((n.to_string(), p));
        }
    };
    if cfg!(target_os = "macos") {
        let s = home.map(|h| h.join("Library/Application Support"));
        add("Chrome", s.as_ref().map(|s| s.join("Google/Chrome")));
        add("Chromium", s.as_ref().map(|s| s.join("Chromium")));
        add("Edge", s.as_ref().map(|s| s.join("Microsoft Edge")));
        add(
            "Brave",
            s.as_ref().map(|s| s.join("BraveSoftware/Brave-Browser")),
        );
    } else if cfg!(windows) {
        let l = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        add(
            "Chrome",
            l.as_ref().map(|l| l.join("Google/Chrome/User Data")),
        );
        add("Chromium", l.as_ref().map(|l| l.join("Chromium/User Data")));
        add(
            "Edge",
            l.as_ref().map(|l| l.join("Microsoft/Edge/User Data")),
        );
        add(
            "Brave",
            l.as_ref()
                .map(|l| l.join("BraveSoftware/Brave-Browser/User Data")),
        );
    } else {
        let c = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or(home.map(|h| h.join(".config")));
        add("Chrome", c.as_ref().map(|c| c.join("google-chrome")));
        add("Chromium", c.as_ref().map(|c| c.join("chromium")));
        add("Edge", c.as_ref().map(|c| c.join("microsoft-edge")));
        add(
            "Brave",
            c.as_ref().map(|c| c.join("BraveSoftware/Brave-Browser")),
        );
    }
    v
}

fn walk(n: &Json, out: &mut Vec<(String, String)>) {
    match n.str_field("type") {
        Some("url") => {
            let url = n.str_field("url").unwrap_or("");
            if url.starts_with("http://") || url.starts_with("https://") {
                let t = n.str_field("name").filter(|t| !t.is_empty()).unwrap_or(url);
                out.push((t.to_string(), url.to_string()));
            }
        }
        _ => {
            for c in n.get("children").and_then(Json::as_array).unwrap_or(&[]) {
                walk(c, out);
            }
        }
    }
}

/// Flattens a Chrome `Bookmarks` file (bar, other, mobile) to http(s) title/URL pairs.
pub fn parse_bookmarks(text: &str) -> Vec<(String, String)> {
    let Ok(j) = Json::parse(text) else {
        return vec![];
    };
    let mut out = vec![];
    for k in ["bookmark_bar", "other", "synced"] {
        if let Some(n) = j.get("roots").and_then(|r| r.get(k)) {
            walk(n, &mut out);
        }
    }
    out
}

fn profiles_in(browser: &str, root: &Path) -> Vec<Profile> {
    let Ok(rd) = std::fs::read_dir(root) else {
        return vec![];
    };
    let mut dirs: Vec<_> = rd
        .flatten()
        .filter(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            n == "Default" || n.starts_with("Profile ")
        })
        .collect();
    dirs.sort_by_key(|e| e.file_name());
    dirs.into_iter()
        .filter_map(|e| {
            let text = std::fs::read_to_string(e.path().join("Bookmarks")).ok()?;
            let bookmarks = parse_bookmarks(&text);
            (!bookmarks.is_empty()).then(|| Profile {
                browser: browser.into(),
                name: e.file_name().to_string_lossy().into(),
                bookmarks,
            })
        })
        .collect()
}

pub fn find() -> Vec<Profile> {
    roots()
        .iter()
        .flat_map(|(b, r)| profiles_in(b, r))
        .collect()
}

pub fn json() -> Json {
    Json::arr(find().into_iter().map(|p| {
        Json::obj([
            ("browser", Json::Str(p.browser)),
            ("name", Json::Str(p.name)),
            (
                "bookmarks",
                Json::arr(
                    p.bookmarks
                        .into_iter()
                        .map(|(t, u)| Json::obj([("title", Json::Str(t)), ("url", Json::Str(u))])),
                ),
            ),
        ])
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    const SAMPLE: &str = r#"{"roots":{"bookmark_bar":{"type":"folder","name":"Bar","children":[
      {"type":"url","name":"Example","url":"https://example.com/"},
      {"type":"folder","name":"Dev","children":[{"type":"url","name":"Rust","url":"https://www.rust-lang.org/"},
      {"type":"url","name":"JS","url":"javascript:alert(1)"}]}]},
      "other":{"type":"folder","children":[{"type":"url","name":"","url":"http://plain.test/"},{"type":"url","name":"Chrome","url":"chrome://settings"}]},
      "synced":{"type":"folder","children":[]}},"version":1}"#;
    #[test]
    fn flattens_folders_and_drops_non_web_urls() {
        let b = parse_bookmarks(SAMPLE);
        assert_eq!(
            b,
            vec![
                ("Example".to_string(), "https://example.com/".to_string()),
                ("Rust".to_string(), "https://www.rust-lang.org/".to_string()),
                (
                    "http://plain.test/".to_string(),
                    "http://plain.test/".to_string()
                ),
            ]
        );
        assert!(parse_bookmarks("not json").is_empty());
    }
    #[test]
    fn finds_profiles_on_disk() {
        let d = std::env::temp_dir().join(format!("luno-chr-{}", std::process::id()));
        for p in ["Default", "Profile 1", "Crashpad"] {
            std::fs::create_dir_all(d.join(p)).unwrap();
        }
        std::fs::write(d.join("Default/Bookmarks"), SAMPLE).unwrap();
        std::fs::write(d.join("Crashpad/Bookmarks"), SAMPLE).unwrap();
        let p = profiles_in("Chrome", &d);
        assert_eq!(p.len(), 1);
        assert_eq!((p[0].name.as_str(), p[0].bookmarks.len()), ("Default", 3));
    }
}
