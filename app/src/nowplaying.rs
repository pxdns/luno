//! "Now playing" from other apps, best effort and read-only apart from transport controls.
//! macOS: Music and Spotify via `osascript`. Linux: any MPRIS player via `playerctl`, if installed.
//! Windows: not supported (it needs the SMTC WinRT API, which luno does not link); reported honestly.

use std::process::{Command, Stdio};

#[derive(Debug, PartialEq, Default, Clone)]
pub struct Track {
    pub source: String,
    pub title: String,
    pub artist: String,
    pub playing: bool,
}

fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let o = Command::new(cmd)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    o.status
        .success()
        .then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
}

/// `playerctl metadata --format '{{status}}\t{{playerName}}\t{{artist}}\t{{title}}'` output.
pub fn parse_playerctl(s: &str) -> Option<Track> {
    let mut p = s.lines().next()?.splitn(4, '\t');
    let (status, name, artist, title) = (p.next()?, p.next()?, p.next()?, p.next()?);
    if title.is_empty() || status == "Stopped" {
        return None;
    }
    Some(Track {
        source: name.into(),
        title: title.into(),
        artist: artist.into(),
        playing: status == "Playing",
    })
}

/// osascript output "state|name|artist" for one player.
pub fn parse_osascript(app: &str, s: &str) -> Option<Track> {
    let mut p = s.trim().splitn(3, '|');
    let (state, title, artist) = (p.next()?, p.next()?, p.next()?);
    if !(state == "playing" || state == "paused") || title.is_empty() {
        return None;
    }
    Some(Track {
        source: app.into(),
        title: title.into(),
        artist: artist.into(),
        playing: state == "playing",
    })
}

pub fn current() -> Option<Track> {
    if cfg!(target_os = "macos") {
        for app in ["Music", "Spotify"] {
            // Only ask a player that is already running, so luno never launches one.
            let running = run(
                "osascript",
                &["-e", &format!("application \"{app}\" is running")],
            )
            .is_some_and(|r| r == "true");
            if !running {
                continue;
            }
            let script = format!(
                "tell application \"{app}\" to (player state as string) & \"|\" & (name of current track) & \"|\" & (artist of current track)"
            );
            if let Some(t) =
                run("osascript", &["-e", &script]).and_then(|o| parse_osascript(app, &o))
            {
                return Some(t);
            }
        }
        None
    } else if cfg!(windows) {
        None
    } else {
        run(
            "playerctl",
            &[
                "metadata",
                "--format",
                "{{status}}\t{{playerName}}\t{{artist}}\t{{title}}",
            ],
        )
        .and_then(|o| parse_playerctl(&o))
    }
}

pub fn supported() -> &'static str {
    if cfg!(target_os = "macos") {
        "Music, Spotify"
    } else if cfg!(windows) {
        ""
    } else {
        "any MPRIS player (needs playerctl)"
    }
}

/// `play-pause`, `next` or `previous`.
pub fn control(cmd: &str) -> Result<(), String> {
    let ok = matches!(cmd, "play-pause" | "next" | "previous");
    if !ok {
        return Err("unknown media command".into());
    }
    if cfg!(target_os = "macos") {
        let verb = match cmd {
            "play-pause" => "playpause",
            "next" => "next track",
            _ => "previous track",
        };
        let t = current().ok_or("nothing is playing")?;
        run(
            "osascript",
            &[
                "-e",
                &format!("tell application \"{}\" to {verb}", t.source),
            ],
        )
        .map(|_| ())
        .ok_or_else(|| "the player did not respond".into())
    } else if cfg!(windows) {
        Err("system media controls aren't supported on Windows yet".into())
    } else {
        run("playerctl", &[cmd])
            .map(|_| ())
            .ok_or_else(|| "playerctl failed or isn't installed".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_playerctl() {
        let t = parse_playerctl("Playing\tspotify\tBoards of Canada\tRoygbiv\n").unwrap();
        assert_eq!(
            (
                t.source.as_str(),
                t.artist.as_str(),
                t.title.as_str(),
                t.playing
            ),
            ("spotify", "Boards of Canada", "Roygbiv", true)
        );
        assert!(parse_playerctl("Stopped\tmpv\t\t\n").is_none());
        assert!(!parse_playerctl("Paused\tmpv\t\tA song").unwrap().playing);
        assert!(parse_playerctl("").is_none());
    }
    #[test]
    fn parses_osascript() {
        let t = parse_osascript("Music", "playing|Opus|Eric Prydz\n").unwrap();
        assert!(t.playing && t.title == "Opus" && t.artist == "Eric Prydz");
        assert!(parse_osascript("Music", "stopped||").is_none());
    }
    #[test]
    fn rejects_unknown_commands() {
        assert!(control("rm -rf").is_err());
    }
}
