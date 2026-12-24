// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

//! `luno --run COMMAND` runs one command for Aide in the user's shell, in the current folder. When its
//! input closes, because the user stopped it or the browser ended, so does everything the command
//! started. `luno aide`, typed in luno's terminal, opens Aide there.

use crate::pty::BROWSERS_OWN;
use std::io::{Read, Write, stdin, stdout};
use std::process::{Command, ExitCode, Stdio};

#[cfg(unix)]
fn shell(command: &str) -> Command {
    use std::os::unix::process::CommandExt;
    // Mac apps start with a short PATH, so the user's own settings have to be read (-l).
    let own = std::env::var("SHELL").unwrap_or_default();
    let known = own.ends_with("/bash") || own.ends_with("/zsh");
    let mut shell = Command::new(if known { own.as_str() } else { "/bin/sh" });
    shell.args([if known { "-lc" } else { "-c" }, command]);
    shell.process_group(0);
    shell
}

#[cfg(not(unix))]
fn shell(command: &str) -> Command {
    let mut shell = Command::new("powershell.exe");
    shell.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]);
    shell.arg(format!(
        "[Console]::OutputEncoding = [Text.Encoding]::UTF8; {command}\nif ($LASTEXITCODE) {{ exit $LASTEXITCODE }}"
    ));
    shell
}

/// The command and all that it started.
fn end(id: u32) {
    let mut kill = if cfg!(windows) {
        let mut kill = Command::new("taskkill.exe");
        kill.args(["/T", "/F", "/PID", &id.to_string()]);
        kill
    } else {
        let mut kill = Command::new("kill");
        kill.args(["-KILL", "--", &format!("-{id}")]);
        kill
    };
    let _ = kill.stdout(Stdio::null()).stderr(Stdio::null()).status();
}

pub fn serve(args: &[String]) -> Result<ExitCode, String> {
    let [command] = args else {
        return Err("--run needs one COMMAND".into());
    };
    let mut shell = shell(command);
    shell.stdin(Stdio::null());
    for name in BROWSERS_OWN {
        shell.env_remove(name);
    }
    let mut child = shell.spawn().map_err(|e| e.to_string())?;
    let id = child.id();
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut stdin().lock(), &mut std::io::sink());
        end(id);
        std::process::exit(130);
    });
    let status = child.wait().map_err(|e| e.to_string())?;
    if cfg!(unix) {
        end(id); // what it left running in the background would hold the output open
    }
    Ok(ExitCode::from(
        u8::try_from(status.code().unwrap_or(1)).unwrap_or(1),
    ))
}

/// Tells the terminal's page to open Aide in this folder, and waits until Aide is closed.
pub fn aide() -> Result<ExitCode, String> {
    let folder = std::env::current_dir().map_err(|e| e.to_string())?;
    let folder = folder.to_str().ok_or("this folder's name is not text")?;
    let safe: String = folder.bytes().map(|b| format!("{b:02x}")).collect();
    let mut out = stdout().lock();
    write!(out, "\x1b]7717;{safe}\x07")
        .and_then(|()| out.flush())
        .map_err(|e| e.to_string())?;
    let _ = stdin().lock().read(&mut [0u8; 1]);
    Ok(ExitCode::SUCCESS)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn runs_in_a_group_of_its_own() {
        let mut child = shell("sleep 30 & sleep 30").spawn().unwrap();
        end(child.id());
        assert!(!child.wait().unwrap().success());
    }
}
