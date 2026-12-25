// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
#![cfg_attr(windows, windows_subsystem = "windows")]

//! `luno [arguments]` starts the browser. `luno --pty COLUMNS ROWS` runs the user's shell in a
//! terminal device, for `luno://terminal` (see `fork/overlay/modules/LunoTerminal.sys.mjs`),
//! `luno --media` tells the island what is playing and `luno --notch` where a Mac's camera is
//! (`LunoIsland.sys.mjs`), `luno --keyring NAME` finds Chrome's key on Linux
//! (`LunoChromeCrypto.sys.mjs`), and `luno --mcp FILE`
//! joins an assistant to the browser (`LunoAgent.sys.mjs`). `luno --run COMMAND`, `--hook COMMAND` and
//! `--serve PROGRAM` run commands and MCP servers for Aide, and `luno aide` opens Aide in luno's terminal (`LunoAide.sys.mjs`).
//! `luno --chrome on` lets luno's extension for Chrome show what other apps play (`chrome.rs`).

mod chrome;
mod computer;
mod keyring;
mod mcp;
mod media;
mod notch;
mod pty;
mod run;
mod tray;

use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

/// The engine reads the browser's name, version and profile folder from this file.
fn application_ini(folder: &Path) -> PathBuf {
    let beside = folder.join("browser").join("application.ini");
    if beside.exists() {
        return beside;
    }
    folder.join("../Resources/browser/application.ini") // inside a macOS app
}

fn start_browser() -> Result<ExitCode, String> {
    let me = std::env::current_exe()
        .and_then(|p| p.canonicalize())
        .map_err(|e| format!("cannot find luno's own folder: {e}"))?;
    let folder = me.parent().ok_or("luno has no folder")?;
    let engine = folder.join(if cfg!(windows) {
        "luno-bin.exe"
    } else {
        "luno-bin"
    });
    let ini = application_ini(folder)
        .canonicalize()
        .map_err(|e| format!("this copy of luno is incomplete (application.ini: {e})"))?;
    let mut command = Command::new(&engine);
    command
        .args(std::env::args_os().skip(1))
        .env("XUL_APP_FILE", plain(&ini));
    run(command).map_err(|e| format!("cannot start {}: {e}", engine.display()))
}

/// Windows' canonical paths start with `\\?\`, which the engine does not accept.
fn plain(path: &Path) -> PathBuf {
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        Some(rest) => PathBuf::from(rest),
        None => path.to_path_buf(),
    }
}

#[cfg(unix)]
fn run(mut command: Command) -> std::io::Result<ExitCode> {
    use std::os::unix::process::CommandExt;
    Err(command.exec()) // only returns on failure
}

#[cfg(not(unix))]
fn run(mut command: Command) -> std::io::Result<ExitCode> {
    let status = command.status()?;
    Ok(ExitCode::from(
        u8::try_from(status.code().unwrap_or(1)).unwrap_or(1),
    ))
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    let result = if args.first().is_some_and(|a| a == "--pty") {
        pty::serve(&args[1..])
    } else if args.first().is_some_and(|a| a == "--media") {
        media::serve(&args[1..])
    } else if args.first().is_some_and(|a| a == "--notch") {
        notch::tell()
    } else if args.first().is_some_and(|a| a == "--keyring") {
        keyring::tell(&args[1..])
    } else if args.first().is_some_and(|a| a == "--tray") {
        tray::serve()
    } else if args.first().is_some_and(|a| a == "--mcp") {
        mcp::serve(&args[1..])
    } else if args.first().is_some_and(|a| a == "--run") {
        run::serve(&args[1..])
    } else if args.first().is_some_and(|a| a == "--hook") {
        run::hook(&args[1..])
    } else if args.first().is_some_and(|a| a == "--serve") {
        run::talk(&args[1..])
    } else if args.first().is_some_and(|a| a == "--chrome") {
        chrome::set(&args[1..])
    } else if args.first().is_some_and(|a| chrome::is_chrome(a)) {
        chrome::serve() // Chrome says who asks as the first argument
    } else if args == ["aide"] && std::env::var_os("TERM_PROGRAM").is_some_and(|t| t == "luno") {
        run::aide()
    } else {
        start_browser()
    };
    result.unwrap_or_else(|message| {
        eprintln!("luno: {message}");
        ExitCode::FAILURE
    })
}
