// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

//! `luno --media`: what any app on this computer is playing, for luno's island.
//!
//! Writes a line of JSON whenever something changes: `{"track":{…}}`, `{"track":null}` or, while
//! asked for, `{"levels":[0-100, …]}`. Reads one command a line: `play-pause`, `next`, `previous`,
//! `seek SECONDS`, `levels on` and `levels off`. Ends when its input closes.

use std::io::{BufRead, Write};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::Duration;

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Track {
    pub source: String,
    pub title: String,
    pub artist: String,
    /// A picture on this computer (`file:`). Pictures on the web are left out: showing one would
    /// tell its server what is playing.
    pub art: String,
    pub playing: bool,
    pub position: f64,
    pub length: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Command {
    PlayPause,
    Next,
    Previous,
    Seek(f64),
    Levels(bool),
}

fn parse(line: &str) -> Option<Command> {
    Some(match line.trim() {
        "play-pause" => Command::PlayPause,
        "next" => Command::Next,
        "previous" => Command::Previous,
        "levels on" => Command::Levels(true),
        "levels off" => Command::Levels(false),
        other => {
            let seconds: f64 = other.strip_prefix("seek ")?.parse().ok()?;
            Command::Seek((0.0..1e6).contains(&seconds).then_some(seconds)?)
        }
    })
}

fn quote(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars().take(500) {
        match c {
            '"' | '\\' => out.extend(['\\', c]),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out + "\""
}

fn json(track: Option<&Track>) -> String {
    let Some(t) = track else {
        return r#"{"track":null}"#.into();
    };
    format!(
        r#"{{"track":{{"source":{},"title":{},"artist":{},"art":{},"playing":{},"position":{:.1},"length":{:.1}}}}}"#,
        quote(&t.source),
        quote(&t.title),
        quote(&t.artist),
        quote(&t.art),
        t.playing,
        t.position,
        t.length
    )
}

fn say(line: &str) -> bool {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{line}").and_then(|()| out.flush()).is_ok()
}

pub fn serve() -> Result<ExitCode, String> {
    let (send, commands) = mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if let Some(command) = parse(&line) {
                let _ = send.send(command);
            }
        } // luno has closed: `send` is dropped, which ends the loop below
    });
    let listening = Arc::new(AtomicBool::new(false));
    let mut player = system::Player::new()?;
    let mut last = None;
    loop {
        let now = player.current();
        let line = json(now.as_ref());
        if last.as_ref() != Some(&line) {
            if !say(&line) {
                return Ok(ExitCode::SUCCESS);
            }
            last = Some(line);
        }
        match commands.recv_timeout(Duration::from_secs(1)) {
            Ok(Command::Levels(on)) => {
                if on && !listening.swap(true, Ordering::Relaxed) {
                    levels::listen(Arc::clone(&listening));
                } else if !on {
                    listening.store(false, Ordering::Relaxed);
                }
            }
            Ok(command) => {
                player.send(command);
                std::thread::sleep(Duration::from_millis(120)); // give the player time to change
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                listening.store(false, Ordering::Relaxed);
                return Ok(ExitCode::SUCCESS);
            }
        }
    }
}

/// How loud each part of the sound is, from low to high, measured from what the speakers play.
mod levels {
    use super::{Arc, AtomicBool, Ordering, say};
    use std::io::Read;
    use std::process::{Command, Stdio};

    const RATE: f32 = 16_000.0;
    const WINDOW: usize = 1024;
    const STEP: usize = 512; // 31 times a second
    pub const BANDS: usize = 16;

    /// PulseAudio and PipeWire let apps hear what is played. macOS and Windows would need a
    /// permission to record the screen or a driver, so there luno shows no bars.
    pub fn listen(on: Arc<AtomicBool>) {
        if !cfg!(target_os = "linux") {
            return;
        }
        std::thread::spawn(move || {
            let child = Command::new("parec")
                .args([
                    "--device=@DEFAULT_MONITOR@",
                    "--format=s16le",
                    "--channels=1",
                ])
                .args(["--rate=16000", "--latency-msec=30", "--client-name=luno"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn();
            let Ok(mut child) = child else {
                on.store(false, Ordering::Relaxed);
                return;
            };
            let mut sound = child.stdout.take().expect("piped above");
            let mut window = vec![0.0f32; WINDOW];
            let mut bytes = [0u8; STEP * 2];
            while on.load(Ordering::Relaxed) && sound.read_exact(&mut bytes).is_ok() {
                window.copy_within(STEP.., 0);
                for (to, from) in window[WINDOW - STEP..]
                    .iter_mut()
                    .zip(bytes.chunks_exact(2))
                {
                    *to = f32::from(i16::from_le_bytes([from[0], from[1]])) / 32768.0;
                }
                let text: Vec<String> = bands(&window).iter().map(u8::to_string).collect();
                if !say(&format!(r#"{{"levels":[{}]}}"#, text.join(","))) {
                    break;
                }
            }
            on.store(false, Ordering::Relaxed);
            let _ = child.kill();
            let _ = child.wait();
        });
    }

    /// The loudest pitch in each band. The bands are evenly spaced in pitch from 50 Hz to 7 kHz.
    pub fn bands(window: &[f32]) -> [u8; BANDS] {
        let count = window.len();
        let shaped = window.iter().enumerate().map(|(n, sample)| {
            let hann = 0.5 - 0.5 * (std::f32::consts::TAU * n as f32 / count as f32).cos();
            (sample * hann, 0.0)
        });
        let spectrum = fourier(&shaped.collect::<Vec<_>>());
        let edge = |i: usize| {
            let pitch = 50.0 * 140f32.powf(i as f32 / BANDS as f32);
            ((pitch * count as f32 / RATE).round() as usize).max(i + 2)
        };
        std::array::from_fn(|i| {
            let loudest = spectrum[edge(i)..edge(i + 1).max(edge(i) + 1)]
                .iter()
                .fold(0.0f32, |most, (re, im)| most.max(re.hypot(*im)));
            let size = loudest * 4.0 / count as f32;
            // -66 dB is silence and -6 dB is full.
            ((20.0 * size.max(1e-6).log10() + 66.0) / 60.0 * 100.0).clamp(0.0, 100.0) as u8
        })
    }

    /// The Fourier transform of complex numbers (real, imaginary); their count is a power of two.
    fn fourier(x: &[(f32, f32)]) -> Vec<(f32, f32)> {
        if x.len() < 2 {
            return x.to_vec();
        }
        let even = fourier(&x.iter().step_by(2).copied().collect::<Vec<_>>());
        let odd = fourier(&x.iter().skip(1).step_by(2).copied().collect::<Vec<_>>());
        let mut out = vec![(0.0, 0.0); x.len()];
        for (k, (e, o)) in even.iter().zip(&odd).enumerate() {
            let (sin, cos) = (-std::f32::consts::TAU * k as f32 / x.len() as f32).sin_cos();
            let turned = (o.0 * cos - o.1 * sin, o.0 * sin + o.1 * cos);
            out[k] = (e.0 + turned.0, e.1 + turned.1);
            out[k + x.len() / 2] = (e.0 - turned.0, e.1 - turned.1);
        }
        out
    }
}

/// Any player with MPRIS, which nearly every Linux player and browser has.
#[cfg(all(unix, not(target_os = "macos")))]
mod system {
    use super::{Command, Track};
    use std::collections::HashMap;
    use zbus::blocking::{Connection, Proxy, fdo::DBusProxy};
    use zbus::zvariant::{ObjectPath, OwnedValue, Value};

    const NAME: &str = "org.mpris.MediaPlayer2";

    pub struct Player {
        bus: Connection,
        /// The player that is shown, so that a pause does not make another one jump in.
        now: Option<String>,
    }

    fn text(value: &Value) -> String {
        match value {
            Value::Str(s) => s.to_string(),
            Value::Array(all) => all
                .iter()
                .map(text)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(", "),
            Value::Value(inner) => text(inner),
            _ => String::new(),
        }
    }

    fn micros(value: &Value) -> f64 {
        match value {
            Value::I64(n) => *n as f64 / 1e6,
            Value::U64(n) => *n as f64 / 1e6,
            Value::F64(n) => n / 1e6,
            Value::Value(inner) => micros(inner),
            _ => 0.0,
        }
    }

    impl Player {
        pub fn new() -> Result<Self, String> {
            let bus = Connection::session().map_err(|e| format!("no session bus: {e}"))?;
            Ok(Self { bus, now: None })
        }

        fn proxy(&self, name: &str, part: &'static str) -> zbus::Result<Proxy<'static>> {
            Proxy::new(&self.bus, name.to_owned(), "/org/mpris/MediaPlayer2", part)
        }

        fn track(&self, name: &str) -> Option<Track> {
            let properties = self.proxy(name, "org.freedesktop.DBus.Properties").ok()?;
            let all: HashMap<String, OwnedValue> = properties
                .call("GetAll", &("org.mpris.MediaPlayer2.Player",))
                .ok()?;
            let status = text(all.get("PlaybackStatus")?);
            let about: HashMap<String, OwnedValue> =
                all.get("Metadata")?.try_clone().ok()?.try_into().ok()?;
            let of = |key: &str| about.get(key).map(|v| text(v)).unwrap_or_default();
            let title = of("xesam:title");
            if title.is_empty() || status == "Stopped" {
                return None;
            }
            let identity: Result<OwnedValue, _> = properties.call("Get", &(NAME, "Identity"));
            Some(Track {
                source: identity.map(|v| text(&v)).unwrap_or_default(),
                title,
                artist: of("xesam:artist"),
                art: Some(of("mpris:artUrl"))
                    .filter(|u| u.starts_with("file:"))
                    .unwrap_or_default(),
                playing: status == "Playing",
                position: all.get("Position").map_or(0.0, |v| micros(v)),
                length: about.get("mpris:length").map_or(0.0, |v| micros(v)),
            })
        }

        pub fn current(&mut self) -> Option<Track> {
            let names = DBusProxy::new(&self.bus).ok()?.list_names().ok()?;
            let mut found: Vec<(String, Track)> = names
                .iter()
                .map(|n| n.to_string())
                .filter(|n| n.starts_with("org.mpris.MediaPlayer2.") && !n.ends_with(".playerctld"))
                .filter_map(|n| self.track(&n).map(|t| (n, t)))
                .collect();
            // Playing before paused, and what was shown before the rest.
            found.sort_by_key(|(name, t)| (!t.playing, self.now.as_ref() != Some(name)));
            let (name, track) = found.into_iter().next()?;
            self.now = Some(name);
            Some(track)
        }

        pub fn send(&mut self, command: Command) {
            let Some(player) = self
                .now
                .as_ref()
                .and_then(|n| self.proxy(n, "org.mpris.MediaPlayer2.Player").ok())
            else {
                return;
            };
            let _ = match command {
                Command::PlayPause => player.call_method("PlayPause", &()).map(drop),
                Command::Next => player.call_method("Next", &()).map(drop),
                Command::Previous => player.call_method("Previous", &()).map(drop),
                Command::Seek(seconds) => self.seek(&player, seconds),
                Command::Levels(_) => Ok(()),
            };
        }

        fn seek(&self, player: &Proxy, seconds: f64) -> zbus::Result<()> {
            let about: HashMap<String, OwnedValue> = player.get_property("Metadata")?;
            let id = match about.get("mpris:trackid").map(|v| &**v) {
                Some(Value::ObjectPath(path)) => path.to_string(),
                Some(other) => text(other),
                None => return Ok(()),
            };
            let id = ObjectPath::try_from(id)?;
            player
                .call_method("SetPosition", &(id, (seconds * 1e6) as i64))
                .map(drop)
        }
    }
}

/// What Windows shows beside its volume slider: any app that takes part in the media controls.
#[cfg(windows)]
mod system {
    use super::{Command, Track};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };

    pub struct Player(Manager);

    fn track(session: &Session) -> windows::core::Result<Track> {
        let about = session.TryGetMediaPropertiesAsync()?.join()?;
        let time = session.GetTimelineProperties()?;
        let source = session.SourceAppUserModelId()?.to_string();
        let source = source.rsplit(['!', '\\']).next().unwrap_or_default();
        Ok(Track {
            source: source.trim_end_matches(".exe").to_string(),
            title: about.Title()?.to_string(),
            artist: about.Artist()?.to_string(),
            art: String::new(),
            playing: session.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing,
            position: time.Position()?.Duration as f64 / 1e7,
            length: time.EndTime()?.Duration as f64 / 1e7,
        })
    }

    impl Player {
        pub fn new() -> Result<Self, String> {
            Manager::RequestAsync()
                .and_then(|r| r.join())
                .map(Self)
                .map_err(|e| format!("no media controls: {e}"))
        }

        pub fn current(&mut self) -> Option<Track> {
            let track = track(&self.0.GetCurrentSession().ok()?).ok()?;
            (!track.title.is_empty()).then_some(track)
        }

        pub fn send(&mut self, command: Command) {
            let Ok(session) = self.0.GetCurrentSession() else {
                return;
            };
            let _ = match command {
                Command::PlayPause => session.TryTogglePlayPauseAsync(),
                Command::Next => session.TrySkipNextAsync(),
                Command::Previous => session.TrySkipPreviousAsync(),
                Command::Seek(seconds) => {
                    session.TryChangePlaybackPositionAsync((seconds * 1e7) as i64)
                }
                Command::Levels(_) => return,
            }
            .and_then(|done| done.join());
        }
    }
}

#[cfg(target_os = "macos")]
pub use system::script;

/// macOS keeps "now playing" in a framework that only its own programs may ask, `osascript` among them.
#[cfg(target_os = "macos")]
mod system {
    use super::{Command, Track};
    use std::path::PathBuf;
    use std::process::{Command as Run, Stdio};

    const ASK: &str = r"ObjC.import('Foundation');
function run() {
  $.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/MediaRemote.framework').load;
  const ask = $.NSClassFromString('MRNowPlayingRequest'), info = ask.localNowPlayingItem.nowPlayingInfo;
  const get = key => { const v = info.valueForKey('kMRMediaRemoteNowPlayingInfo' + key); return v.isNil() ? '' : String(ObjC.unwrap(v)); };
  const since = info.valueForKey('kMRMediaRemoteNowPlayingInfoTimestamp');
  const playing = !!ask.localIsPlaying;
  const gone = playing && !since.isNil() ? -since.timeIntervalSinceNow : 0;
  return [ObjC.unwrap(ask.localNowPlayingPlayerPath.client.displayName) || '', get('Title'), get('Artist'), playing, Number(get('ElapsedTime')) + gone, Number(get('Duration'))].map(v => String(v).replace(/[\t\n]/g, ' ')).join('\t');
}";
    const SEND: &str = r"function run(args) {
  $.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/MediaRemote.framework').load;
  ObjC.bindFunction('MRMediaRemoteSendCommand', ['bool', ['int', 'id']]);
  ObjC.bindFunction('MRMediaRemoteSetElapsedTime', ['void', ['double']]);
  if (args[0] == 'seek') $.MRMediaRemoteSetElapsedTime(Number(args[1])); else $.MRMediaRemoteSendCommand(Number(args[0]), $());
}";

    const COVER: &str = r"function run(args) {
  $.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/MediaRemote.framework').load;
  const item = $.NSClassFromString('MRNowPlayingRequest').localNowPlayingItem;
  let picture = item.nowPlayingInfo.valueForKey('kMRMediaRemoteNowPlayingInfoArtworkData');
  if (picture.isNil() && !item.artwork.isNil()) picture = item.artwork.imageData;
  return !picture.isNil() && picture.writeToFileAtomically(args[0], true) ? 'yes' : 'no';
}";
    /// How often to ask for a song's picture: players often name it a little after the title.
    const TRIES: u8 = 6;

    #[derive(Default)]
    pub struct Player {
        song: String,
        asked: u8,
        /// The picture of this song, in the person's own temporary folder, until the next song.
        cover: Option<PathBuf>,
        count: u32,
    }

    impl Drop for Player {
        fn drop(&mut self) {
            self.forget();
        }
    }

    pub fn script(source: &str, args: &[&str]) -> Option<String> {
        let out = Run::new("/usr/bin/osascript")
            .args(["-l", "JavaScript", "-e", source])
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        out.status.success().then(|| {
            String::from_utf8_lossy(&out.stdout)
                .trim_end_matches('\n')
                .to_string()
        })
    }

    impl Player {
        pub fn new() -> Result<Self, String> {
            Ok(Self::default())
        }

        fn forget(&mut self) {
            if let Some(file) = self.cover.take() {
                let _ = std::fs::remove_file(file);
            }
        }

        fn cover(&mut self, song: String) -> String {
            if song != self.song {
                self.forget();
                self.song = song;
                self.asked = 0;
            }
            if self.cover.is_none() && self.asked < TRIES {
                self.asked += 1;
                self.count += 1; // a new name each time, or the last song's picture would be shown again
                let name = format!("luno-cover-{}-{}", std::process::id(), self.count);
                let file = std::env::temp_dir().join(name);
                if script(COVER, &[&file.to_string_lossy()]).as_deref() == Some("yes") {
                    self.cover = Some(file);
                }
            }
            let file = self.cover.as_ref();
            file.map_or(String::new(), |f| format!("file://{}", f.display()))
        }

        pub fn current(&mut self) -> Option<Track> {
            let answer = script(ASK, &[])?;
            let part: Vec<&str> = answer.split('\t').collect();
            let &[source, title, artist, playing, position, length] = part.as_slice() else {
                return None;
            };
            (!title.is_empty()).then(|| Track {
                source: source.into(),
                title: title.into(),
                artist: artist.into(),
                art: self.cover(format!("{source}\t{title}\t{artist}")),
                playing: playing == "true",
                position: position.parse().unwrap_or(0.0),
                length: length.parse().unwrap_or(0.0),
            })
        }

        pub fn send(&mut self, command: Command) {
            let _ = match command {
                Command::PlayPause => script(SEND, &["2"]),
                Command::Next => script(SEND, &["4"]),
                Command::Previous => script(SEND, &["5"]),
                Command::Seek(seconds) => script(SEND, &["seek", &seconds.to_string()]),
                Command::Levels(_) => None,
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands() {
        assert_eq!(parse("next\n"), Some(Command::Next));
        assert_eq!(parse("seek 12.5"), Some(Command::Seek(12.5)));
        for bad in ["", "seek", "seek -1", "seek NaN", "rm -rf /"] {
            assert_eq!(parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn titles_cannot_break_the_json() {
        let track = Track {
            title: "a \"b\" \\ \n".into(),
            ..Track::default()
        };
        assert!(json(Some(&track)).contains(r#""title":"a \"b\" \\ \u000a""#));
        assert_eq!(json(None), r#"{"track":null}"#);
    }

    #[test]
    fn a_tone_lights_its_own_band() {
        let tone = |hz: f32| -> Vec<f32> {
            (0..1024)
                .map(|n| 0.4 * (std::f32::consts::TAU * hz * n as f32 / 16_000.0).sin())
                .collect()
        };
        let loudest = |hz| {
            let bands = levels::bands(&tone(hz));
            (0..bands.len()).max_by_key(|&i| bands[i]).unwrap()
        };
        assert_eq!(levels::bands(&[0.0; 1024]), [0; levels::BANDS]);
        let mut last = 0;
        for step in 0..60 {
            let hz = 70.0 * 90f32.powf(step as f32 / 59.0); // no pitch falls between two bands
            let band = loudest(hz);
            assert!(
                band >= last && levels::bands(&tone(hz))[band] > 85,
                "{hz} Hz"
            );
            last = band;
        }
        assert_eq!(last, levels::BANDS - 1);
    }
}
