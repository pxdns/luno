//! `luno` command-line entry point. The windowed browser shell is not built
//! yet; this binary exposes the engine and AI control plane for real use today.

use luno_ai::host::{FilePageSource, Host};
use luno_ai::mcp::McpServer;
use luno_ai::permissions::{Capability, Grant, Level, render_prompt};
use luno_ai::sessions::AgentKind;
use luno_blocker::{FilterEngine, Request, ResourceType, Verdict};
use luno_browser::Browser;
mod chrome_import;
mod clipboard;
mod downloads;
mod nowplaying;
mod shell;
use std::io::{BufRead, Write};
use std::process::ExitCode;

const USAGE: &str = "luno <command>

Commands:
  version                          Print version
  a11y <file.html>                 Print the accessibility tree of an HTML file
  text <file.html>                 Print the visible text of an HTML file
  render <file.html> <out.png> [--width N] [--height N]
                                   Lay out and rasterise an HTML file with the luno engine (PNG)
  blocker <list> <url> [--source HOST] [--type script|image|...]
                                   Check a request against a filter list
  shell [--port N] [--assets DIR] [--config DIR] [file.html...]
                                   Browser window shell on loopback (open the printed URL)
  mcp [--grant SPEC] [--ttl SECS] [--apps A,B] [--fs-roots P1,P2]
      [--confirm-computer-control] Serve MCP over stdio for ONE agent session.
                                   SPEC: comma list of read | interact | <capability>
                                   (default: read). Level-4 capabilities (os_*,
                                   terminal) also require --confirm-computer-control.
";

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

pub fn parse_grant(spec: &str, confirmed: bool) -> Result<Grant, String> {
    let mut g = Grant::none();
    for part in spec.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        match part {
            "none" => {}
            "read" => g = merge(g, Grant::for_level(Level::ReadOnly)),
            "interact" => g = merge(g, Grant::for_level(Level::Interact)),
            name => {
                let c = Capability::parse(name)
                    .ok_or_else(|| format!("unknown permission `{name}`"))?;
                if c.level() >= Level::Computer && !confirmed {
                    return Err(format!(
                        "`{name}` is computer control; pass --confirm-computer-control to allow it"
                    ));
                }
                g = g.with(c);
            }
        }
    }
    Ok(g)
}
fn merge(a: Grant, b: Grant) -> Grant {
    let mut out = a;
    for c in b.caps() {
        out = out.with(c);
    }
    out
}

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .map(String::as_str)
}

fn run_mcp(args: &[String]) -> Result<(), String> {
    let confirmed = args.iter().any(|a| a == "--confirm-computer-control");
    let mut grant = parse_grant(flag(args, "--grant").unwrap_or("read"), confirmed)?;
    if let Some(a) = flag(args, "--apps") {
        grant.apps = a.split(',').map(String::from).collect();
    }
    if let Some(r) = flag(args, "--fs-roots") {
        grant.fs_roots = r.split(',').map(String::from).collect();
    }
    let ttl: u64 = flag(args, "--ttl")
        .map_or(Ok(3600), str::parse)
        .map_err(|_| "--ttl must be a number of seconds")?;
    if grant.highest_level() == Level::None {
        return Err("nothing granted: this session would be useless".into());
    }
    // The person who typed these flags is the approver; show exactly what they approved.
    eprint!(
        "{}",
        render_prompt("MCP client", &grant)
            .replace("○", "✓")
            .replace("[ Deny ]  [ Allow ]\n", "")
    );
    eprintln!("session expires in {ttl}s; revoke by stopping this process");

    let mut host = Host::new(Browser::new("Default"), Box::new(FilePageSource));
    host.downloads = Box::new(downloads::FileDownloads(
        shell::default_config().join("downloads.json"),
    ));
    let token = host
        .ai
        .start_session("MCP client", AgentKind::Mcp, grant, now(), ttl);
    let mut server = McpServer::new(host, token);
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        if let Some(reply) = server.handle_line(&line, now()) {
            writeln!(out, "{reply}").map_err(|e| e.to_string())?;
            out.flush().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn read(path: &str) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))
}

fn real_main(args: Vec<String>) -> Result<(), String> {
    match args.first().map(String::as_str) {
        Some("shell") => {
            let port = flag(&args, "--port")
                .map(|p| p.parse::<u16>().map_err(|_| "bad --port".to_string()))
                .transpose()?
                .unwrap_or(0);
            let assets = flag(&args, "--assets").map_or_else(shell::default_assets, Into::into);
            let mut files = Vec::new();
            let mut it = args[1..].iter();
            while let Some(a) = it.next() {
                if a.starts_with("--") {
                    it.next(); // flag value
                } else {
                    files.push(a.clone());
                }
            }
            let config = flag(&args, "--config").map_or_else(shell::default_config, Into::into);
            // luno-desktop holds the other end of our stdin: when it goes away, even by crashing,
            // the pipe closes and this process must not linger in the background.
            if flag(&args, "--exit-with") == Some("stdin") {
                std::thread::spawn(|| {
                    let _ = std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink());
                    std::process::exit(0);
                });
            }
            shell::run(port, assets, config, &files)?;
        }
        Some("version" | "--version" | "-V") => println!("luno {}", env!("CARGO_PKG_VERSION")),
        Some("a11y") => {
            let doc = luno_html::parse(&read(args.get(1).ok_or("usage: luno a11y <file.html>")?)?);
            print!("{}", luno_a11y::build(&doc).outline());
        }
        Some("text") => {
            let doc = luno_html::parse(&read(args.get(1).ok_or("usage: luno text <file.html>")?)?);
            println!("{}", doc.visible_text(doc.root()));
        }
        Some("render") => {
            let (Some(input), Some(out)) = (args.get(1), args.get(2)) else {
                return Err(
                    "usage: luno render <file.html> <out.png> [--width N] [--height N]".into(),
                );
            };
            let num = |name: &str, default: u32| -> Result<u32, String> {
                match flag(&args, name) {
                    None => Ok(default),
                    Some(v) => v
                        .parse::<u32>()
                        .ok()
                        .filter(|n| (1..=8192).contains(n))
                        .ok_or_else(|| format!("bad {name} (1..=8192)")),
                }
            };
            let doc = luno_html::parse(&read(input)?);
            let canvas = luno_rendering::render(&doc, num("--width", 1024)?, num("--height", 1)?);
            std::fs::write(out, canvas.to_png()).map_err(|e| format!("{out}: {e}"))?;
            println!("{out}: {}x{}", canvas.width, canvas.height);
        }
        Some("blocker") => {
            let (list, url) = (args.get(1), args.get(2));
            let (Some(list), Some(url)) = (list, url) else {
                return Err("usage: luno blocker <list> <url> [--source HOST] [--type T]".into());
            };
            let engine = FilterEngine::from_list(&read(list)?);
            let kind = match flag(&args, "--type").unwrap_or("other") {
                "script" => ResourceType::Script,
                "image" => ResourceType::Image,
                "stylesheet" => ResourceType::Stylesheet,
                "xhr" => ResourceType::Xhr,
                "document" => ResourceType::Document,
                "subdocument" => ResourceType::Subdocument,
                "font" => ResourceType::Font,
                "media" => ResourceType::Media,
                _ => ResourceType::Other,
            };
            match engine.check(&Request {
                url,
                source_host: flag(&args, "--source"),
                kind,
            }) {
                Verdict::Allow => println!("ALLOW"),
                Verdict::Exempt(r) => println!("EXEMPT {r}"),
                Verdict::Block(r) => println!("BLOCK {r}"),
            }
        }
        Some("mcp") => run_mcp(&args[1..])?,
        _ => {
            eprint!("{USAGE}");
            return Err(String::new());
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match real_main(std::env::args().skip(1).collect()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            if !e.is_empty() {
                eprintln!("luno: {e}");
            }
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grant_parsing() {
        assert!(
            parse_grant("read", false)
                .unwrap()
                .allows(Capability::ReadPage)
        );
        assert!(
            !parse_grant("read", false)
                .unwrap()
                .allows(Capability::Interact)
        );
        assert!(
            parse_grant("interact,clipboard", false)
                .unwrap()
                .allows(Capability::Clipboard)
        );
        assert!(parse_grant("os_input", false).is_err());
        assert!(parse_grant("terminal", false).is_err());
        assert!(
            parse_grant("terminal", true)
                .unwrap()
                .allows(Capability::Terminal)
        );
        assert!(parse_grant("root", true).is_err());
        assert_eq!(parse_grant("", false).unwrap().highest_level(), Level::None);
        // `interact` never smuggles in Level 3/4
        assert!(
            !parse_grant("interact", true)
                .unwrap()
                .allows(Capability::Downloads)
        );
    }
}
