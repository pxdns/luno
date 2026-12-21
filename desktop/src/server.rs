//! Starts the `luno shell` process that serves every page, and stops it again on exit.

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

pub struct Server {
    child: Child,
    /// e.g. `http://127.0.0.1:41234`
    pub origin: String,
    pub token: String,
}

/// Splits the line `luno shell` prints into origin and token.
pub fn parse_url(line: &str) -> Option<(String, String)> {
    let url = line.split("listening on ").nth(1)?.trim();
    let (origin, token) = url.split_once("/?t=")?;
    let ok = origin.starts_with("http://127.0.0.1:")
        && !token.is_empty()
        && token.bytes().all(|b| b.is_ascii_alphanumeric());
    ok.then(|| (origin.to_string(), token.to_string()))
}

fn luno_binary() -> Result<PathBuf, String> {
    if let Some(p) = std::env::var_os("LUNO_BIN") {
        return Ok(p.into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = if cfg!(windows) { "luno.exe" } else { "luno" };
    let p = exe.with_file_name(name);
    p.is_file()
        .then_some(p)
        .ok_or_else(|| format!("{name} must be next to {} (or set LUNO_BIN)", exe.display()))
}

impl Server {
    pub fn start(args: &[String]) -> Result<Server, String> {
        let bin = luno_binary()?;
        let mut cmd = Command::new(&bin);
        cmd.args(["shell", "--exit-with", "stdin"]).args(args);
        // Packages put the icons and wallpapers next to the program.
        let assets = bin.with_file_name("assets");
        if assets.is_dir() && !args.iter().any(|a| a == "--assets") {
            cmd.arg("--assets").arg(assets);
        }
        // Never written to; `child` keeps it open for as long as this process lives.
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = cmd.spawn().map_err(|e| format!("{}: {e}", bin.display()))?;
        let out = child.stdout.take().ok_or("no stdout")?;
        let (tx, rx) = mpsc::channel();
        // Keeps draining stdout so the shell can never block on a full pipe.
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Some(u) = parse_url(&line) {
                    let _ = tx.send(u);
                }
            }
        });
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok((origin, token)) => Ok(Server {
                child,
                origin,
                token,
            }),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                Err("luno shell did not start".into())
            }
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_the_shell_url() {
        assert_eq!(
            parse_url("luno shell listening on http://127.0.0.1:4100/?t=ab12"),
            Some(("http://127.0.0.1:4100".into(), "ab12".into()))
        );
        assert_eq!(
            parse_url("luno shell listening on http://evil.test:1/?t=ab"),
            None
        );
        assert_eq!(parse_url("(loopback only)"), None);
    }
}
