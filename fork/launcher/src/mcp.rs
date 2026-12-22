// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

//! `luno --mcp FILE` joins an assistant's app, which speaks MCP over standard input and output, to
//! the running browser. All decisions are the browser's: see `LunoAgent.sys.mjs`.

use std::io::{Read, Write, stdin, stdout};
use std::net::{Ipv4Addr, Shutdown, TcpStream};
use std::process::ExitCode;

/// The port and the key that the browser wrote.
fn parse(text: &str) -> Option<(u16, &str)> {
    let (port, key) = text.trim_end().split_once(' ')?;
    let valid = key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit());
    valid.then_some((port.parse().ok()?, key))
}

/// Unlike `std::io::copy`, sends every piece at once: the other side waits for each answer.
fn pass_on(from: &mut impl Read, to: &mut impl Write) -> std::io::Result<()> {
    let mut piece = vec![0; 64 * 1024];
    loop {
        match from.read(&mut piece)? {
            0 => return Ok(()),
            n => to.write_all(&piece[..n])?,
        }
        to.flush()?;
    }
}

pub fn serve(args: &[String]) -> Result<ExitCode, String> {
    let file = args
        .first()
        .ok_or("usage: luno --mcp FILE (luno://aide shows the whole command)")?;
    let text = std::fs::read_to_string(file)
        .map_err(|_| "luno is not open, or Aide is off. Turn it on at luno://aide")?;
    let (port, key) = parse(&text).ok_or_else(|| format!("{file} is not luno's file"))?;
    let mut to = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
        .map_err(|e| format!("luno does not answer ({e}). Is it open?"))?;
    writeln!(to, "{key}").map_err(|e| e.to_string())?;
    let mut from = to.try_clone().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = pass_on(&mut stdin().lock(), &mut to); // ends when the assistant's app closes the pipe
        let _ = to.shutdown(Shutdown::Write);
    });
    pass_on(&mut from, &mut stdout().lock()).map_err(|e| e.to_string())?;
    Ok(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn reads_only_the_browsers_own_file() {
        let key = "0f".repeat(32);
        assert_eq!(parse(&format!("40123 {key}\n")), Some((40123, &*key)));
        for wrong in ["", "40123", "x 00", "70000 00", "40123 zz"] {
            assert_eq!(parse(wrong), None);
        }
        assert_eq!(parse(&format!("70000 {key}")), None);
    }
}
