// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

//! `luno --run COMMAND` runs one command for Aide in the user's shell, in the current folder. When its
//! input closes, because the user stopped it or the browser ended, so does everything the command
//! started. `luno --hook COMMAND` is the same, but gives the command the first line of the input.
//! `luno --serve PROGRAM ARGUMENTS` runs a program that Aide talks with (an MCP server) in the same way,
//! and passes all of the input on. `luno aide`, typed in luno's terminal, opens Aide there.

use crate::pty::BROWSERS_OWN;
use std::io::{BufRead, Read, Write, stdin, stdout};
use std::process::{Child, ChildStdin, Command, ExitCode, Stdio};
use std::time::Duration;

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
    let child = start(shell(command), Stdio::null())?;
    follow(child, |_| {
        let _ = std::io::copy(&mut stdin().lock(), &mut std::io::sink());
    })
}

pub fn hook(args: &[String]) -> Result<ExitCode, String> {
    let [command] = args else {
        return Err("--hook needs one COMMAND".into());
    };
    let child = start(shell(command), Stdio::piped())?;
    follow(child, |to| {
        let mut input = stdin().lock();
        let mut line = Vec::new();
        let _ = input.read_until(b'\n', &mut line);
        if let Some(mut to) = to {
            let _ = to.write_all(&line); // it may not care for it
        } // closed here, so that the command sees the end
        let _ = std::io::copy(&mut input, &mut std::io::sink());
    })
}

pub fn talk(args: &[String]) -> Result<ExitCode, String> {
    let [program, args @ ..] = args else {
        return Err("--serve needs a PROGRAM".into());
    };
    let child = start(named(program, args), Stdio::piped())?;
    follow(child, |to| {
        if let Some(mut to) = to {
            let mut input = stdin().lock();
            let mut some = [0u8; 16 * 1024];
            while let Ok(n @ 1..) = input.read(&mut some) {
                if to.write_all(&some[..n]).is_err() {
                    break;
                }
            }
        }
        std::thread::sleep(Duration::from_secs(2)); // time to end by itself
    })
}

/// A program by its name, as it is found in a terminal.
#[cfg(unix)]
fn named(program: &str, args: &[String]) -> Command {
    let mut command = shell("exec \"$0\" \"$@\"");
    command.arg(program).args(args);
    command
}

/// Many tools, such as npx, are .cmd files there, which are only started by their whole path.
#[cfg(not(unix))]
fn named(program: &str, args: &[String]) -> Command {
    let paths = std::env::var_os("PATH").unwrap_or_default();
    let found = std::env::split_paths(&paths)
        .flat_map(|folder| {
            ["exe", "cmd", "bat"].map(|kind| folder.join(format!("{program}.{kind}")))
        })
        .find(|path| path.is_file());
    let mut command = match found {
        Some(path) if !program.contains(['\\', '/']) => Command::new(path),
        _ => Command::new(program),
    };
    command.args(args);
    command
}

fn start(mut command: Command, input: Stdio) -> Result<Child, String> {
    command.stdin(input);
    for name in BROWSERS_OWN {
        command.env_remove(name);
    }
    command.spawn().map_err(|e| e.to_string())
}

/// Waits for the child. When `until` returns first, the user has stopped it, and all of it ends.
fn follow(
    mut child: Child,
    until: impl FnOnce(Option<ChildStdin>) + Send + 'static,
) -> Result<ExitCode, String> {
    let id = child.id();
    let to = child.stdin.take();
    std::thread::spawn(move || {
        until(to);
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

    #[test]
    fn a_program_gets_its_arguments_as_they_are() {
        let args = ["%s|%s".to_string(), "a b".into(), "$HOME;'\"".into()];
        let out = named("printf", &args).output().unwrap();
        assert!(out.stdout.ends_with(b"a b|$HOME;'\""));
    }
}
