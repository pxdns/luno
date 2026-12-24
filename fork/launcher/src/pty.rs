// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use std::io::{Read, Write};
use std::path::Path;
use std::process::ExitCode;

/// Longest frame accepted from the browser: a large paste, but not an endless one.
const MAX_FRAME: usize = 16 * 1024 * 1024;

/// Settings of the browser that programs started from it should not see.
pub const BROWSERS_OWN: [&str; 4] = [
    "XUL_APP_FILE",
    "MOZ_CRASHREPORTER_DATA_DIRECTORY",
    "MOZ_LAUNCHED_CHILD",
    "LD_LIBRARY_PATH",
];

#[derive(Debug, PartialEq)]
enum Frame {
    Keys(Vec<u8>),
    Size { columns: u16, rows: u16 },
}

/// Reads one frame; `None` when the browser has closed the pipe.
fn read_frame(input: &mut impl Read) -> Result<Option<Frame>, String> {
    let mut head = [0u8; 5];
    match input.read(&mut head[..1]) {
        Ok(0) => return Ok(None),
        Ok(_) => {}
        Err(e) => return Err(e.to_string()),
    }
    input
        .read_exact(&mut head[1..])
        .map_err(|e| e.to_string())?;
    let length = u32::from_le_bytes([head[1], head[2], head[3], head[4]]) as usize;
    if length > MAX_FRAME {
        return Err(format!("frame of {length} bytes is too long"));
    }
    let mut body = vec![0u8; length];
    input.read_exact(&mut body).map_err(|e| e.to_string())?;
    match (head[0], body.as_slice()) {
        (0, _) => Ok(Some(Frame::Keys(body))),
        (1, &[a, b, c, d]) => Ok(Some(Frame::Size {
            columns: u16::from_le_bytes([a, b]).max(1),
            rows: u16::from_le_bytes([c, d]).max(1),
        })),
        (kind, _) => Err(format!("unknown frame {kind} of {length} bytes")),
    }
}

fn size(columns: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols: columns,
        pixel_width: 0,
        pixel_height: 0,
    }
}

pub fn serve(args: &[String]) -> Result<ExitCode, String> {
    let number = |i: usize| {
        args.get(i)
            .and_then(|a| a.parse::<u16>().ok())
            .filter(|n| *n > 0)
    };
    let (columns, rows) = (
        number(0).ok_or("--pty needs COLUMNS")?,
        number(1).ok_or("--pty needs ROWS")?,
    );
    let pair = native_pty_system()
        .openpty(size(columns, rows))
        .map_err(|e| e.to_string())?;

    let mut shell = CommandBuilder::new_default_prog(); // the user's login shell
    shell.env("TERM", "xterm-256color");
    shell.env("COLORTERM", "truecolor");
    shell.env("TERM_PROGRAM", "luno");
    // The browser's own settings are no business of programs started here.
    for name in BROWSERS_OWN {
        shell.env_remove(name);
    }
    if let Ok(folder) = std::env::current_dir() {
        shell.cwd(folder);
    }
    // So that `luno aide` works here wherever luno was put, unless the shell's own settings set PATH anew.
    if let Some(folder) = std::env::current_exe()
        .ok()
        .as_deref()
        .and_then(Path::parent)
    {
        let mut path = vec![folder.to_path_buf()];
        path.extend(std::env::split_paths(
            &std::env::var_os("PATH").unwrap_or_default(),
        ));
        if let Ok(path) = std::env::join_paths(path) {
            shell.env("PATH", path);
        }
    }
    let mut child = pair.slave.spawn_command(shell).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut output = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut keys = pair.master.take_writer().map_err(|e| e.to_string())?;
    let mut killer = child.clone_killer();

    let copier = std::thread::spawn(move || {
        let mut buffer = [0u8; 16 * 1024];
        let mut browser = std::io::stdout().lock();
        while let Ok(n) = output.read(&mut buffer) {
            if n == 0
                || browser
                    .write_all(&buffer[..n])
                    .and_then(|()| browser.flush())
                    .is_err()
            {
                break;
            }
        }
    });
    let master = pair.master;
    std::thread::spawn(move || {
        let mut browser = std::io::stdin().lock();
        while let Ok(Some(frame)) = read_frame(&mut browser) {
            let done = match frame {
                Frame::Keys(bytes) => keys.write_all(&bytes).and_then(|()| keys.flush()).is_ok(),
                Frame::Size { columns, rows } => master.resize(size(columns, rows)).is_ok(),
            };
            if !done {
                break;
            }
        }
        let _ = killer.kill(); // the tab was closed
    });

    let status = child.wait().map_err(|e| e.to_string())?;
    if cfg!(unix) {
        // Everything the shell printed is still in the device. On Windows the device stays open
        // until this process ends, so there the reader would never finish.
        let _ = copier.join();
    } else {
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    Ok(ExitCode::from(
        u8::try_from(status.exit_code()).unwrap_or(1),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames() {
        let mut input: &[u8] = &[0, 2, 0, 0, 0, b'l', b's', 1, 4, 0, 0, 0, 120, 0, 40, 0];
        assert_eq!(
            read_frame(&mut input),
            Ok(Some(Frame::Keys(b"ls".to_vec())))
        );
        assert_eq!(
            read_frame(&mut input),
            Ok(Some(Frame::Size {
                columns: 120,
                rows: 40
            }))
        );
        assert_eq!(read_frame(&mut input), Ok(None));
    }

    #[test]
    fn bad_frames() {
        assert!(read_frame(&mut &[7u8, 0, 0, 0, 0][..]).is_err());
        assert!(read_frame(&mut &[1u8, 1, 0, 0, 0, 9][..]).is_err());
        assert!(read_frame(&mut &[0u8, 255, 255, 255, 255][..]).is_err());
        assert!(read_frame(&mut &[0u8, 9, 0, 0, 0, 1][..]).is_err());
    }
}
