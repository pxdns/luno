// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

//! `luno --chrome on` lets luno's extension for Chrome ask this program what other apps play, and
//! `luno --chrome off` ends that. Chrome then starts the program itself when Halo is looked at, and talks
//! in messages with their length in front (`extensions/chrome/helper.mjs`). It says what `media.rs` says.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

const NAME: &str = "com.thebrowserluno.halo";
/// The extension's address, which follows from the key in its manifest.
const EXTENSION: &str = "chrome-extension://hcdmlimemckadfhgfgjinfonmeknkhoj/";
/// Chrome takes at most a megabyte in one message, and a picture grows by a third on its way.
const LARGEST: u64 = 600 * 1024;

pub fn is_chrome(argument: &str) -> bool {
    argument.starts_with("chrome-extension://")
}

pub fn set(args: &[String]) -> Result<ExitCode, String> {
    let on = match args {
        [one] if one == "on" => true,
        [one] if one == "off" => false,
        _ => return Err("usage: luno --chrome on, or luno --chrome off".into()),
    };
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let done = system::set(on.then(|| about(&me)))?;
    println!(
        "{}",
        match (done, on) {
            (0, true) => "No Chrome was found for this account.",
            (0, false) => "It was off already.",
            (_, true) => "Halo in Chrome now shows what other apps play.",
            (_, false) => "Halo in Chrome now shows only what plays in Chrome.",
        }
    );
    Ok(ExitCode::from(u8::from(done == 0 && on)))
}

fn about(me: &Path) -> String {
    format!(
        "{{\"name\":\"{NAME}\",\"description\":\"What other apps play, for Halo\",\"path\":{},\"type\":\"stdio\",\"allowed_origins\":[\"{EXTENSION}\"]}}\n",
        crate::media::quote(&me.to_string_lossy())
    )
}

/// Chrome only starts what is written in a file of this name, here in one folder for each browser.
#[cfg(not(windows))]
mod system {
    use super::{NAME, Path, PathBuf};

    #[cfg(target_os = "macos")]
    const PLACES: (&str, [&str; 5]) = (
        "Library/Application Support",
        [
            "Google/Chrome",
            "Chromium",
            "Microsoft Edge",
            "BraveSoftware/Brave-Browser",
            "Vivaldi",
        ],
    );
    #[cfg(not(target_os = "macos"))]
    const PLACES: (&str, [&str; 5]) = (
        ".config",
        [
            "google-chrome",
            "chromium",
            "microsoft-edge",
            "BraveSoftware/Brave-Browser",
            "vivaldi",
        ],
    );

    pub fn set(about: Option<String>) -> Result<usize, String> {
        let home = std::env::home_dir().ok_or("this account has no folder")?;
        set_in(&home.join(PLACES.0), about.as_deref())
    }

    pub fn set_in(base: &Path, about: Option<&str>) -> Result<usize, String> {
        let mut done = 0;
        for place in PLACES.1.iter().map(|one| base.join(one)) {
            let folder: PathBuf = place.join("NativeMessagingHosts");
            let file = folder.join(format!("{NAME}.json"));
            let went = match about {
                Some(text) if place.is_dir() => {
                    std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&file, text))
                }
                None if file.is_file() => std::fs::remove_file(&file),
                _ => continue,
            };
            went.map_err(|e| format!("{}: {e}", file.display()))?;
            done += 1;
        }
        Ok(done)
    }
}

/// On Windows the file can be anywhere, and the registry says where it is.
#[cfg(windows)]
mod system {
    use super::{Command, NAME, PathBuf};

    const PLACES: [&str; 3] = ["Google\\Chrome", "Chromium", "Microsoft\\Edge"];

    pub fn set(about: Option<String>) -> Result<usize, String> {
        use std::os::windows::process::CommandExt;
        const NO_WINDOW: u32 = 0x0800_0000;
        let folder =
            PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA is not set")?)
                .join("luno");
        let file = folder.join(format!("{NAME}.json"));
        if let Some(text) = &about {
            std::fs::create_dir_all(&folder)
                .and_then(|()| std::fs::write(&file, text))
                .map_err(|e| format!("{}: {e}", file.display()))?;
        } else {
            let _ = std::fs::remove_file(&file);
        }
        let mut done = 0;
        for place in PLACES {
            let key = format!("HKCU\\Software\\{place}\\NativeMessagingHosts\\{NAME}");
            let mut reg = Command::new("reg.exe");
            if about.is_some() {
                reg.args(["add", &key, "/ve", "/t", "REG_SZ", "/f", "/d"])
                    .arg(&file);
            } else {
                reg.args(["delete", &key, "/f"]);
            }
            let went = reg
                .creation_flags(NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            done += usize::from(went.status.success());
        }
        Ok(done)
    }
}

/// Chrome has started this program. Another copy of it finds out what plays, and this one passes that on.
pub fn serve() -> Result<ExitCode, String> {
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut media = Command::new(me)
        .args(["--media", "others"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut commands = media.stdin.take().ok_or("no input")?;
    let lines = BufReader::new(media.stdout.take().ok_or("no output")?);
    std::thread::spawn(move || {
        let mut from = std::io::stdin().lock();
        while let Some(message) = receive(&mut from) {
            if let Some(command) = part(&message, "\"command\":\"")
                && writeln!(commands, "{command}")
                    .and_then(|()| commands.flush())
                    .is_err()
            {
                break;
            }
        } // Halo has closed: so does the other copy, as its input ends here
    });
    let mut out = std::io::stdout().lock();
    let mut shown = String::new();
    for line in lines.lines().map_while(Result::ok) {
        if line.starts_with("{\"track\":")
            && send(&mut out, &with_picture(&line, &mut shown)).is_err()
        {
            break;
        }
    }
    let _ = media.kill();
    let _ = media.wait();
    Ok(ExitCode::SUCCESS)
}

fn receive(from: &mut impl Read) -> Option<String> {
    let mut length = [0; 4];
    from.read_exact(&mut length).ok()?;
    let length = u32::from_ne_bytes(length);
    if length > 4096 {
        return None; // no command is that long
    }
    let mut message = vec![0; length as usize];
    from.read_exact(&mut message).ok()?;
    String::from_utf8(message).ok()
}

fn send(to: &mut impl Write, message: &str) -> std::io::Result<()> {
    let length = u32::try_from(message.len()).map_err(std::io::Error::other)?;
    to.write_all(&length.to_ne_bytes())?;
    to.write_all(message.as_bytes())?;
    to.flush()
}

/// The words after `key`, up to the closing quote.
fn part<'a>(message: &'a str, key: &str) -> Option<&'a str> {
    let from = message.find(key)? + key.len();
    let rest = &message[from..];
    Some(&rest[..rest.find('"')?])
}

/// An extension cannot open the cover's file, so the picture itself goes along, once.
fn with_picture(line: &str, shown: &mut String) -> String {
    const KEY: &str = "\",\"art\":\""; // within a title the quotes would have backslashes
    let Some(address) = part(line, KEY) else {
        shown.clear();
        return line.into();
    };
    let art = if address.is_empty() {
        String::new()
    } else if address == shown {
        "same".into()
    } else {
        picture(address).unwrap_or_default()
    };
    let new = line.replacen(&format!("{KEY}{address}\""), &format!("{KEY}{art}\""), 1);
    address.clone_into(shown);
    new
}

fn picture(address: &str) -> Option<String> {
    let file = file(address)?;
    if std::fs::metadata(&file).ok()?.len() > LARGEST {
        return None;
    }
    let data = std::fs::read(file).ok()?;
    let kind = match data.as_slice() {
        [0x89, b'P', b'N', b'G', ..] => "png",
        [0xff, 0xd8, 0xff, ..] => "jpeg",
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => "webp",
        [b'G', b'I', b'F', b'8', ..] => "gif",
        _ => return None, // only pictures leave the computer's own folders
    };
    Some(format!("data:image/{kind};base64,{}", base64(&data)))
}

fn file(address: &str) -> Option<PathBuf> {
    let path = address.strip_prefix("file://")?;
    let path = if cfg!(windows) {
        path.strip_prefix('/')?
    } else {
        path
    };
    let mut bytes = path.bytes();
    let mut plain = Vec::new();
    while let Some(b) = bytes.next() {
        plain.push(if b == b'%' {
            let digits = [bytes.next()?, bytes.next()?];
            u8::from_str_radix(std::str::from_utf8(&digits).ok()?, 16).ok()?
        } else {
            b
        });
    }
    String::from_utf8(plain).ok().map(PathBuf::from)
}

fn base64(data: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for three in data.chunks(3) {
        let all = three
            .iter()
            .chain([&0, &0])
            .take(3)
            .fold(0, |sum, b| sum << 8 | usize::from(*b));
        for i in 0..4 {
            out.push(if i > three.len() {
                '='
            } else {
                char::from(LETTERS[all >> (18 - 6 * i) & 63])
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_as_everywhere() {
        for (plain, coded) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
        ] {
            assert_eq!(base64(plain.as_bytes()), coded);
        }
    }

    #[test]
    fn messages_have_their_length_in_front() {
        let mut out = Vec::new();
        send(&mut out, "{\"command\":\"next\"}").unwrap();
        let message = receive(&mut out.as_slice()).unwrap();
        assert_eq!(part(&message, "\"command\":\""), Some("next"));
        assert_eq!(receive(&mut u32::MAX.to_ne_bytes().as_slice()), None);
    }

    #[test]
    fn a_cover_goes_along_once() {
        let folder = std::env::temp_dir().join(format!("luno chrome {}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let cover = folder.join("a.png");
        std::fs::write(&cover, b"\x89PNG....").unwrap();
        let line = |art: &str| {
            format!(
                "{{\"track\":{{\"title\":\"a \\\",\\\"art\\\":\\\"b\",\"artist\":\"\",\"art\":\"{art}\",\"playing\":true}}}}"
            )
        };
        let address = crate::media::address(&cover);
        let mut shown = String::new();
        assert_eq!(
            with_picture(&line(&address), &mut shown),
            line("data:image/png;base64,iVBORy4uLi4=")
        );
        assert_eq!(with_picture(&line(&address), &mut shown), line("same"));
        assert_eq!(with_picture(&line(""), &mut shown), line(""));
        std::fs::write(&cover, "a secret").unwrap();
        assert_eq!(with_picture(&line(&address), &mut shown), line(""));
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[cfg(not(windows))]
    #[test]
    fn on_and_off() {
        let base = std::env::temp_dir().join(format!("luno-chrome-{}", std::process::id()));
        std::fs::create_dir_all(base.join(if cfg!(target_os = "macos") {
            "Google/Chrome"
        } else {
            "google-chrome"
        }))
        .unwrap();
        assert_eq!(system::set_in(&base, Some("{}")), Ok(1));
        assert_eq!(system::set_in(&base, None), Ok(1));
        assert_eq!(system::set_in(&base, None), Ok(0));
        std::fs::remove_dir_all(base).unwrap();
    }
}
