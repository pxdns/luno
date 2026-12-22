// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

//! The computer itself, for luno's island: a part of `luno --media`.
//!
//! Writes `{"computer":{"volume":40,"muted":false,"brightness":null,"camera":false,"microphone":false}}`
//! whenever one of them changes (`null`: this computer does not say), and while asked for with
//! `stats on`, every two seconds, `{"stats":{"cpu":12,"used":5.1,"total":16.0}}`, memory in GB.

use std::fmt::Write;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[derive(Debug, Default, Clone, PartialEq)]
pub struct State {
    volume: Option<u8>,
    muted: bool,
    brightness: Option<u8>,
    camera: bool,
    microphone: bool,
}

impl State {
    fn json(&self) -> String {
        let number = |n: Option<u8>| n.map_or("null".into(), |n| n.to_string());
        format!(
            r#"{{"computer":{{"volume":{},"muted":{},"brightness":{},"camera":{},"microphone":{}}}}}"#,
            number(self.volume),
            self.muted,
            number(self.brightness),
            self.camera,
            self.microphone
        )
    }

    /// One line of a system's own tool: `VOLUME MUTED BRIGHTNESS CAMERA MICROPHONE`, a `-` where
    /// it does not say.
    #[cfg_attr(all(unix, not(target_os = "macos")), allow(dead_code))]
    fn parse(line: &str) -> Option<Self> {
        let part: Vec<&str> = line.split_whitespace().collect();
        let &[volume, muted, brightness, camera, microphone] = part.as_slice() else {
            return None;
        };
        let number = |s: &str| {
            let n = s.replace(',', ".").parse::<f64>().ok()?;
            (0.0..=100.0).contains(&n).then(|| n.round() as u8)
        };
        Some(Self {
            volume: number(volume),
            muted: muted == "1",
            brightness: number(brightness),
            camera: camera == "1",
            microphone: microphone == "1",
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Stats {
    cpu: f64,
    used: f64,
    total: f64,
}

impl Stats {
    fn json(&self) -> String {
        format!(
            r#"{{"stats":{{"cpu":{:.0},"used":{:.1},"total":{:.1}}}}}"#,
            self.cpu.clamp(0.0, 100.0),
            self.used,
            self.total
        )
    }
}

/// Runs until luno closes its end.
pub fn watch() {
    std::thread::spawn(|| {
        let mut last = None;
        system::watch(|now| {
            let new = last.as_ref() != Some(&now);
            let open = !new || crate::media::say(&now.json());
            last = Some(now);
            open
        });
    });
}

pub fn stats(on: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        system::stats(&on, |now| crate::media::say(&now.json()));
        on.store(false, Ordering::Relaxed);
    });
}

/// Waits, but not much longer than it is wanted.
#[allow(dead_code)]
fn rest(on: &AtomicBool) {
    for _ in 0..10 {
        if on.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}

/// Each line that a program writes, until it ends or `each` returns false.
#[allow(dead_code)]
fn lines(mut command: std::process::Command, mut each: impl FnMut(&str) -> bool) -> bool {
    use std::io::{BufRead, BufReader};
    use std::process::Stdio;
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // no console
    let child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        return false;
    };
    let out = BufReader::new(child.stdout.take().expect("piped above"));
    let mut wanted = true;
    for line in out.lines().map_while(Result::ok) {
        if !each(&line) {
            wanted = false;
            break;
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    wanted
}

/// Runs a tool that stops by itself now and then (or fails), again and again.
#[allow(dead_code)]
fn keep(start: impl Fn() -> std::process::Command, mut each: impl FnMut(State) -> bool) {
    let mut failed = 0;
    while failed < 3 {
        let mut heard = false;
        let wanted = lines(start(), |line| {
            State::parse(line).is_none_or(|now| {
                heard = true;
                each(now)
            })
        });
        if !wanted && heard {
            return;
        }
        failed = if heard { 0 } else { failed + 1 };
        std::thread::sleep(Duration::from_secs(1));
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod system {
    use super::{AtomicBool, Duration, Ordering, State, Stats, lines, rest};
    use std::fs;
    use std::process::Command;
    use std::sync::mpsc;

    fn pactl(args: &[&str]) -> Option<String> {
        let out = Command::new("pactl")
            .env("LC_ALL", "C")
            .args(args)
            .output()
            .ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    }

    pub fn percent(volume: &str) -> Option<u8> {
        let end = volume.find('%')?;
        let digits = volume[..end].rsplit(' ').next()?;
        digits.parse::<u32>().ok().map(|n| n.min(100) as u8)
    }

    /// Whether an app records from something that is not just the sound of the speakers, and which
    /// of luno's own bars do so, as the sound server moved them there.
    pub fn records(sources: &str, recording: &str) -> (bool, Vec<String>) {
        let monitors: Vec<&str> = sources
            .lines()
            .filter_map(|l| {
                let mut part = l.split('\t');
                let id = part.next()?;
                part.next()?.ends_with(".monitor").then_some(id)
            })
            .collect();
        let mut microphone = false;
        let mut lost = Vec::new();
        for app in recording.split("Source Output #").skip(1) {
            let source = app.lines().find_map(|l| l.trim().strip_prefix("Source: "));
            if source.is_none_or(|s| monitors.contains(&s)) {
                continue;
            }
            if app.contains("application.name = \"luno-bars\"") {
                lost.extend(app.lines().next().map(String::from));
            } else {
                microphone = true;
            }
        }
        (microphone, lost)
    }

    fn sound(now: &mut State) {
        now.volume = pactl(&["get-sink-volume", "@DEFAULT_SINK@"]).and_then(|v| percent(&v));
        now.muted = pactl(&["get-sink-mute", "@DEFAULT_SINK@"])
            .is_some_and(|m| m.trim_end().ends_with("yes"));
        let sources = pactl(&["list", "short", "sources"]).unwrap_or_default();
        let recording = pactl(&["list", "source-outputs"]).unwrap_or_default();
        let (microphone, lost) = records(&sources, &recording);
        now.microphone = microphone;
        for bars in lost {
            // Moved by hand, it stays there from then on.
            pactl(&["move-source-output", &bars, "@DEFAULT_MONITOR@"]);
        }
    }

    fn brightness() -> Option<u8> {
        let screen = fs::read_dir("/sys/class/backlight")
            .ok()?
            .flatten()
            .next()?;
        let read = |name: &str| -> Option<f64> {
            let text = fs::read_to_string(screen.path().join(name)).ok()?;
            text.trim().parse().ok()
        };
        Some((read("brightness")? / read("max_brightness")?.max(1.0) * 100.0).round() as u8)
    }

    /// Whether one of this person's programs has a camera open.
    fn camera() -> bool {
        let Ok(programs) = fs::read_dir("/proc") else {
            return false;
        };
        programs
            .flatten()
            .filter(|p| p.file_name().as_encoded_bytes()[0].is_ascii_digit())
            .filter_map(|p| fs::read_dir(p.path().join("fd")).ok())
            .flat_map(Iterator::flatten)
            .filter_map(|file| fs::read_link(file.path()).ok())
            .any(|to| to.to_string_lossy().starts_with("/dev/video"))
    }

    pub fn watch(mut each: impl FnMut(State) -> bool) {
        let (send, news) = mpsc::channel();
        std::thread::spawn(move || {
            let mut listen = Command::new("pactl");
            listen.env("LC_ALL", "C").arg("subscribe");
            lines(listen, |line| {
                let sound = ["sink", "source-output", "server"];
                !sound.iter().any(|w| line.contains(&format!(" {w} "))) || send.send(()).is_ok()
            });
        });
        let mut now = State::default();
        sound(&mut now);
        let has_cameras = fs::exists("/sys/class/video4linux").unwrap_or(false);
        for turn in 0u32.. {
            now.brightness = brightness();
            if has_cameras && turn % 8 == 0 {
                now.camera = camera();
            }
            if !each(now.clone()) {
                return;
            }
            // Without a sound server the channel is closed, and there is nothing to be told.
            match news.recv_timeout(Duration::from_millis(250)) {
                Ok(()) => {
                    while news.try_recv().is_ok() {}
                    sound(&mut now);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    std::thread::sleep(Duration::from_millis(250));
                }
            }
        }
    }

    /// All the time the processors had so far, and how much of it they did nothing.
    pub fn times(stat: &str) -> Option<(f64, f64)> {
        let numbers: Vec<f64> = stat
            .lines()
            .next()?
            .split_whitespace()
            .skip(1)
            .take(8)
            .flat_map(str::parse)
            .collect();
        Some((numbers.iter().sum(), numbers.get(3)? + numbers.get(4)?))
    }

    pub fn memory(info: &str) -> Option<(f64, f64)> {
        let of = |name: &str| -> Option<f64> {
            let line = info.lines().find(|l| l.starts_with(name))?;
            let kb: f64 = line.split_whitespace().nth(1)?.parse().ok()?;
            Some(kb / 1024.0 / 1024.0)
        };
        let total = of("MemTotal:")?;
        Some((total - of("MemAvailable:")?, total))
    }

    pub fn stats(on: &AtomicBool, mut each: impl FnMut(Stats) -> bool) {
        let read = || times(&fs::read_to_string("/proc/stat").ok()?);
        let mut before = read();
        std::thread::sleep(Duration::from_millis(300));
        while on.load(Ordering::Relaxed) {
            let now = read();
            let info = fs::read_to_string("/proc/meminfo").unwrap_or_default();
            let (Some((all, idle)), Some((all0, idle0)), Some((used, total))) =
                (now, before, memory(&info))
            else {
                return;
            };
            let cpu = 100.0 * (1.0 - (idle - idle0) / (all - all0).max(1.0));
            if !each(Stats { cpu, used, total }) {
                return;
            }
            before = now;
            rest(on);
        }
    }
}

/// `osascript` again: it may ask for all of these, and none of them needs a permission.
#[cfg(target_os = "macos")]
mod system {
    use super::{AtomicBool, Ordering, State, Stats, keep, lines};
    use std::process::Command;

    /// Ends after half an hour and is started again, so that nothing can pile up in it.
    const WATCH: &str = r"ObjC.import('Foundation');
ObjC.import('CoreGraphics');
ObjC.import('AVFoundation');
function run() {
  const app = Application.currentApplication(), out = $.NSFileHandle.fileHandleWithStandardOutput;
  app.includeStandardAdditions = true;
  $.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/DisplayServices.framework').load;
  const quiet = (ask, other) => { try { return ask(); } catch (e) { return other; } };
  quiet(() => ObjC.bindFunction('DisplayServicesGetBrightness', ['int', ['unsigned int', 'float *']]));
  const brightness = () => {
    const level = Ref();
    return $.DisplayServicesGetBrightness($.CGMainDisplayID(), level) == 0 && level[0] >= 0 ? Math.round(level[0] * 100) : '-';
  };
  const used = kind => {
    const all = $.AVCaptureDevice.devicesWithMediaType(kind);
    for (let i = 0; i < all.count; i++) if (all.objectAtIndex(i).isInUseByAnotherApplication) return 1;
    return 0;
  };
  let camera = 0, microphone = 0;
  for (let turn = 0; turn < 6000; turn++) {
    const sound = quiet(() => app.getVolumeSettings(), {});
    if (turn % 7 == 0) { camera = quiet(() => used('vide'), 0); microphone = quiet(() => used('soun'), 0); }
    const line = [typeof sound.outputVolume == 'number' ? sound.outputVolume : '-', sound.outputMuted ? 1 : 0, quiet(brightness, '-'), camera, microphone].join(' ');
    out.writeData($(line + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
    delay(0.3);
  }
}";

    pub fn watch(each: impl FnMut(State) -> bool) {
        keep(
            || {
                let mut run = Command::new("/usr/bin/osascript");
                run.args(["-l", "JavaScript", "-e", WATCH]);
                run
            },
            each,
        );
    }

    pub fn stats(on: &AtomicBool, mut each: impl FnMut(Stats) -> bool) {
        let size = Command::new("/usr/sbin/sysctl")
            .args(["-n", "hw.memsize"])
            .output();
        let total = size
            .ok()
            .and_then(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .trim()
                    .parse::<f64>()
                    .ok()
            })
            .unwrap_or(0.0)
            / 1024f64.powi(3);
        let mut top = Command::new("/usr/bin/top");
        top.args(["-l", "0", "-s", "2", "-n", "0"]);
        let mut cpu = None;
        let mut first = true; // top's first answer is about all the time since the start
        lines(top, |line| {
            cpu = super::top_cpu(line).or(cpu);
            if let (Some(used), Some(cpu)) = (super::top_memory(line), cpu)
                && !std::mem::take(&mut first)
            {
                return on.load(Ordering::Relaxed) && each(Stats { cpu, used, total });
            }
            on.load(Ordering::Relaxed)
        });
    }
}

/// `CPU usage: 5.26% user, 10.52% sys, 84.21% idle`
#[cfg(any(test, target_os = "macos"))]
fn top_cpu(line: &str) -> Option<f64> {
    let part = line.strip_prefix("CPU usage:")?.rsplit(',').next()?;
    let idle: f64 = part.trim().strip_suffix("% idle")?.parse().ok()?;
    Some(100.0 - idle)
}

/// `PhysMem: 15G used (2048M wired), 500M unused.`, in GB
#[cfg(any(test, target_os = "macos"))]
fn top_memory(line: &str) -> Option<f64> {
    let used = line.strip_prefix("PhysMem:")?.split_whitespace().next()?;
    let (number, unit) = used.split_at_checked(used.len().checked_sub(1)?)?;
    let number: f64 = number.parse().ok()?;
    Some(match unit {
        "T" => number * 1024.0,
        "G" => number,
        "M" => number / 1024.0,
        "K" => number / 1024.0 / 1024.0,
        _ => return None,
    })
}

/// Windows PowerShell is part of every Windows. It asks the same places as Settings does.
#[cfg(windows)]
mod system {
    use super::{AtomicBool, Ordering, State, Stats, keep, lines};
    use std::process::Command;

    const WATCH: &str = r#"$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVolume {
  int a(); int b(); int c(); int d(); int e(float level, Guid by); int f(); int Level(out float level);
  int g(); int h(); int i(); int j(); int k(bool muted, Guid by); int Muted(out bool muted);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice { int Activate(ref Guid id, int where, IntPtr with, out IVolume volume); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevices { int a(); int Default(int flow, int role, out IDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Devices { }
public static class Speakers {
  public static string Now() {
    IDevice device; IVolume volume; float level; bool muted;
    Guid id = typeof(IVolume).GUID;
    if (((IDevices)new Devices()).Default(0, 1, out device) != 0 || device.Activate(ref id, 23, IntPtr.Zero, out volume) != 0) return "- 0";
    if (volume.Level(out level) != 0 || volume.Muted(out muted) != 0) return "- 0";
    return Math.Round(level * 100) + (muted ? " 1" : " 0");
  }
}
'@
$consent = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\'
function Used($what) {
  foreach ($app in Get-ChildItem ($consent + $what) -Recurse) {
    if ($app.GetValue('LastUsedTimeStart') -and $app.GetValue('LastUsedTimeStop') -eq 0) { return 1 }
  }
  return 0
}
$bright = '-'; $asks = $true; $camera = 0; $microphone = 0
for ($turn = 0; $turn -lt 6000; $turn++) {
  if ($asks -and $turn % 3 -eq 0) {
    $screen = @(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness)[0]
    if ($screen) { $bright = $screen.CurrentBrightness } else { $asks = $false; $bright = '-' }
  }
  if ($turn % 7 -eq 0) { $camera = Used 'webcam'; $microphone = Used 'microphone' }
  $sound = '- 0'
  try { $sound = [Speakers]::Now() } catch { }
  [Console]::Out.WriteLine("$sound $bright $camera $microphone")
  Start-Sleep -Milliseconds 300
}"#;
    const STATS: &str = r#"$ErrorActionPreference = 'SilentlyContinue'
while ($true) {
  $cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
  $m = Get-CimInstance Win32_OperatingSystem
  [Console]::Out.WriteLine("$cpu $($m.TotalVisibleMemorySize - $m.FreePhysicalMemory) $($m.TotalVisibleMemorySize)")
  Start-Sleep -Seconds 2
}"#;

    fn shell(script: &str) -> Command {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let mut run = Command::new(format!(
            r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe"
        ));
        run.args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
        ]);
        run.arg(super::encode(script));
        run
    }

    pub fn watch(each: impl FnMut(State) -> bool) {
        keep(|| shell(WATCH), each);
    }

    pub fn stats(on: &AtomicBool, mut each: impl FnMut(Stats) -> bool) {
        lines(shell(STATS), |line| {
            let numbers: Vec<f64> = line.split(' ').flat_map(str::parse).collect();
            let &[cpu, used, total] = numbers.as_slice() else {
                return on.load(Ordering::Relaxed);
            };
            let gb = 1024.0 * 1024.0;
            on.load(Ordering::Relaxed)
                && each(Stats {
                    cpu,
                    used: used / gb,
                    total: total / gb,
                })
        });
    }
}

/// How PowerShell takes a script whole, whatever quotes are in it: base64 of UTF-16.
#[allow(dead_code)]
fn encode(script: &str) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut out = String::new();
    for three in bytes.chunks(3) {
        let all = three.iter().fold(0u32, |n, &b| n << 8 | u32::from(b)) << (8 * (3 - three.len()));
        for i in 0..4 {
            let letter = LETTERS[(all >> (18 - 6 * i) & 63) as usize] as char;
            let _ = out.write_char(if i > three.len() { '=' } else { letter });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_of_the_systems_own_tools() {
        let now = State::parse("40 0 - 1 0").unwrap();
        assert_eq!(
            now.json(),
            r#"{"computer":{"volume":40,"muted":false,"brightness":null,"camera":true,"microphone":false}}"#
        );
        assert_eq!(State::parse("- 1 62.4 0 0").unwrap().brightness, Some(62));
        assert_eq!(State::parse("an error"), None);
    }

    #[test]
    fn what_top_says() {
        assert_eq!(
            top_cpu("CPU usage: 5.0% user, 10.5% sys, 84.5% idle "),
            Some(15.5)
        );
        assert_eq!(
            top_memory("PhysMem: 15G used (2048M wired), 500M unused."),
            Some(15.0)
        );
        assert_eq!(top_memory("PhysMem: 512M used, 1G unused."), Some(0.5));
        assert_eq!(top_memory("Networks: packets: 12"), None);
    }

    #[test]
    fn scripts_for_powershell() {
        assert_eq!(encode("dir"), "ZABpAHIA");
        assert_eq!(encode("a\"b"), "YQAiAGIA");
        assert_eq!(encode("ab"), "YQBiAA==");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn what_linux_says() {
        use super::system::{memory, percent, records, times};
        assert_eq!(
            percent("Volume: front-left: 26214 /  40% / -23.88 dB"),
            Some(40)
        );
        assert_eq!(
            percent("Volume: front-left: 99999 / 153% / 11 dB"),
            Some(100)
        );
        let sources = "0\tcard.monitor\tm\n1\tcard.input\tm\n";
        let app = |n, source, name| {
            format!(
                "Source Output #{n}\n\tDriver: x\n\tSource: {source}\n\tProperties:\n\t\tapplication.name = \"{name}\"\n"
            )
        };
        assert_eq!(records(sources, &app(7, 0, "luno-bars")), (false, vec![]));
        assert_eq!(records(sources, &app(7, 0, "recorder")), (false, vec![]));
        assert_eq!(
            records(sources, &(app(7, 0, "luno-bars") + &app(8, 1, "call"))),
            (true, vec![])
        );
        assert_eq!(
            records(sources, &app(7, 1, "luno-bars")),
            (false, vec!["7".into()])
        );
        assert_eq!(times("cpu  10 0 10 70 10 0 0 0 0 0\n"), Some((100.0, 80.0)));
        assert_eq!(
            memory("MemTotal: 8388608 kB\nMemFree: 1 kB\nMemAvailable: 6291456 kB\n"),
            Some((2.0, 8.0))
        );
    }
}
