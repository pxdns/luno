<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/luno-logo-dark.svg">
  <img src="docs/assets/brand/luno-logo-light.svg" alt="luno" width="320">
</picture>

**A small, fast, workspace-first browser built on its own engine — with AI control that is permissioned by design.**

[![build](https://github.com/pxdns/luno/actions/workflows/build.yml/badge.svg)](https://github.com/pxdns/luno/actions/workflows/build.yml)
[![test](https://github.com/pxdns/luno/actions/workflows/test.yml/badge.svg)](https://github.com/pxdns/luno/actions/workflows/test.yml)
[![lint](https://github.com/pxdns/luno/actions/workflows/lint.yml/badge.svg)](https://github.com/pxdns/luno/actions/workflows/lint.yml)
[![security](https://github.com/pxdns/luno/actions/workflows/security.yml/badge.svg)](https://github.com/pxdns/luno/actions/workflows/security.yml)
![version](https://img.shields.io/badge/version-0.1.0-informational)
![status](https://img.shields.io/badge/status-pre--alpha-orange)
![rust](https://img.shields.io/badge/rust-1.97-b7410e?logo=rust&logoColor=white)
![platforms](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE-MIT)

[Status](#status) · [Features](#features) · [Architecture](#architecture) · [Install](#build-and-install) · [Development](#development) · [Testing](#testing) · [CI](#ci) · [Contributing](#contributing)

</div>

---

## Overview

luno aims to be a native desktop browser that is **not** Electron, Chromium or a
wrapper around Blink/Gecko/WebKit. The goal is a compact engine, a Spaces-based
workspace UI (vertical tabs, split view, Peek, a command bar), built-in content
blocking, and an automation API that AI agents and web apps can use only through
explicit, revocable permissions.

> **Pre-alpha.** luno cannot browse the web yet: there is no JavaScript engine,
> layout/renderer or network stack, so pages open as a *reader view* (text +
> accessibility outline). What exists is a tested foundation — parsing, the
> workspace model, the blocker, the AI control plane — and a first UI shell
> (`luno shell`) served on loopback, shown in native windows by `luno-desktop` (tested on Linux only so far). Details in
> [Status](#status) and [docs/ROADMAP.md](docs/ROADMAP.md).

## Features

Everything below exists and is covered by tests in this repository. "Model" means
logic without a UI.

| Area | What works today |
|---|---|
| **Engine core** | HTML tokenizer and tree builder, arena DOM, CSS parser/selectors/cascade, accessibility tree, URL and origin handling |
| **Workspaces** | Profiles, Spaces (lockable), pinned tabs and folders, tab lifecycle (active → idle → sleeping → archived), split view of 2–4 panes, Peek, Little Window, JSON persistence with integrity checks *(model)* |
| **Command bar** | Ranked fuzzy search over commands, tabs, Spaces, bookmarks, history *(model)* |
| **Content blocking** | Adblock/uBlock-syntax network and cosmetic filters, indexed matching |
| **AI control** | Capability levels 0–4, sessions with expiry and revocation, audit log, a gated automation API, and an MCP server that enforces the same grants |
| **UI shell** | Space rail with SVG icons, per-Space color/icon/tabs, drag-and-drop tabs/folders/pins/Spaces, ⌘K, split view, glass/solid material, light/dark/system themes with live editing, import/export, per-Space overrides, custom SVG icons *(`luno shell`, web-tech UI on loopback)* |
| **Terminal** | A terminal tab type with its own capability and guard rails *(no shell backend yet)* |

Permission levels: `0` none · `1` read · `2` interact · `3` sensitive (downloads,
uploads, clipboard, files, auth — granted individually) · `4` computer control
(granted individually and confirmed separately). Levels 3 and 4 are never implied
by a lower level. See [docs/AI-SECURITY.md](docs/AI-SECURITY.md).

## Architecture

```
            luno (app)  ── CLI + shell; luno-desktop shows it in native windows
               │
   ┌───────────┼──────────────────┐
   │           │                  │
browser     ai (control plane)   privacy/blocker
Spaces,     grants, sessions,    filter engine
tabs,       automation Host ───► MCP server (stdio)
split, ⌘K        │
   └──────┬──────┘
          ▼
   engine:  html → dom → css → accessibility      security (url/origin)
```

| Crate | Path |
|---|---|
| `luno-json`, `luno-dom`, `luno-html`, `luno-css`, `luno-a11y`, `luno-security` | `util/json`, `engine/*` |
| `luno-blocker` | `privacy/blocker` |
| `luno-browser` | `browser` |
| `luno-ai` | `ai` |
| `luno` (binary), `luno-bench` | `app`, `benchmarks` |

Third-party crates are limited to a reviewed list (`scripts/third-party.txt`, enforced by
`scripts/check-policy`): `rustls` with `ring` for TLS and `rustls-native-certs` for the system
trust store, plus their dependencies. `unsafe` is forbidden in luno's own code. Directories such
as `engine/js` and `platform/*` are placeholders. More in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Supported platforms

CI builds and packages these targets. Only Linux x64 has been built and run by the
author so far; the rest are untested until the workflows have run.

| Artifact | Runner |
|---|---|
| `luno-macos-arm64.dmg`, `.zip` | macOS (Apple Silicon). The DMG holds `Luno.app` and an `Applications` shortcut to drag it onto |
| `luno-macos-x64.dmg`, `.zip` | macOS, cross-compiled; not smoke-tested |
| `luno-windows-x64.zip` | Windows |
| `luno-linux-x64.tar.gz` | Ubuntu x64 |
| `luno-linux-arm64.tar.gz` | Ubuntu arm64 |

Each package ships with a `.sha256` file. Binaries are unsigned and not notarized, so macOS Gatekeeper will ask you to approve `Luno.app` (System Settings → Privacy & Security → Open Anyway). `Luno.app` has no icon yet. It opens luno in its own windows (`luno-desktop`); nobody has run it on a real Mac yet.

## Build and install

Prebuilt packages come from GitHub Actions: the `build` workflow artifacts, tagged
releases (`v*.*.*`), or the rolling `nightly` prerelease. No release has been
published yet.

From source (pinned toolchain via `rust-toolchain.toml`):

```sh
git clone https://github.com/pxdns/luno && cd luno
./scripts/setup      # install the pinned toolchain
./scripts/build      # release build → target/release/luno
./scripts/run version
```

Package an artifact locally: `./scripts/package linux-x64` (writes to `dist/`).

## Development

| Script | Does |
|---|---|
| `./scripts/setup` | Install the pinned Rust toolchain and components |
| `./scripts/build` | Build the workspace |
| `./scripts/test` | `fmt --check`, `clippy -D warnings`, all tests, dependency policy — what CI runs |
| `./scripts/run <args>` | Run the `luno` binary |
| `./scripts/package <name>` | Produce the release archive and checksum |

What the CLI can do now:

```sh
luno a11y page.html                       # accessibility tree of a local file
luno text page.html                       # visible text
luno blocker list.txt https://ads.example/x.js --source https://site.example --type script
luno shell [files...]                     # the browser UI on http://127.0.0.1:<port>/?t=<token>
luno mcp --grant read                     # MCP server on stdio, read-only agent
luno mcp --grant interact                 # navigate, click, type; Level 3/4 stay off
```

Use luno from an MCP client:

```json
{ "mcpServers": { "luno": { "command": "luno", "args": ["mcp", "--grant", "read"] } } }
```

Only `file://` pages load; remote URLs return an explicit "not implemented" error.

## Testing

```sh
./scripts/test                    # full gate
cargo test --workspace --locked   # tests only
cargo test -p luno-ai --test host_security   # AI permission/isolation suite
cargo test -p luno --test cli_e2e            # drives the real binary over MCP
```

**UI tests (Playwright):** `./scripts/test-ui` builds luno, starts a fresh `luno shell`
(temporary config dir) and runs `tests/shell/shell.spec.cjs` in Chromium: Spaces, tabs,
drag-and-drop, command bar, themes, import/export, glass/solid, accessibility-driven
selectors. It needs Node and Playwright 1.63 (`npm i -g playwright@1.63.0 && playwright install chromium`).
`SHOTS=dir ./scripts/test-ui` also writes screenshots. CI runs it as the `ui` job.
Web Platform Tests are not wired up: there is no engine able to run them.

Benchmarks: `cargo run --release -p luno-bench` prints JSON;
`scripts/bench-compare.py` compares two runs and fails on regressions.

## CI

Workflows in [`.github/workflows`](.github/workflows):

| Workflow | Trigger | Purpose |
|---|---|---|
| `build` | push to `main` / PR | Build and package all five targets, upload artifacts |
| `test` | push to `main` / PR | `./scripts/test` on Linux x64/arm64, macOS, Windows; Playwright UI suite on Linux |
| `lint` | push to `main` / PR | rustfmt, clippy, policy, shellcheck, actionlint |
| `security` | push / PR / weekly | AI, isolation and e2e suites, `cargo-audit` |
| `benchmark` | PR | Base vs. head on the same runner; fails past a threshold |
| `release` | tag `v*.*.*` | Tests, packages, `SHA256SUMS`, GitHub Release |
| `nightly` | schedule | Rolling `nightly` prerelease when `main` changed |

The workflows were authored and linted with `actionlint`, but had not run on
GitHub when this was written; expect first-run fixes.

## Status

Legend: ✅ working and tested · 🟡 partial · ⛔ not started

| | |
|---|---|
| ✅ | HTML/DOM/CSS core, accessibility tree, URL/origin |
| ✅ | Blocker engine, workspace model, AI control plane, MCP server |
| 🟡 | CSS (no inheritance/computed values) |
| 🟡 | UI shell (web-tech chrome on loopback; native windows via `luno-desktop`: browser, Island at the notch, clipboard popup in the tray), terminal tab (model only), computer-use (authorization only) |
| ⛔ | Networking/TLS, layout and rendering, JavaScript, WebAssembly, media, storage |
| ⛔ | Extensions, sync, Chrome import, sandboxed processes, signing/notarization |

Planned order: window shell → networking → layout/paint → JS interpreter → JIT.
The full matrix is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Contributing

Issues and PRs are welcome, especially for the empty subsystems. Before opening a PR:

1. `./scripts/test` passes.
2. No dependency outside `scripts/third-party.txt` and no `unsafe` in luno's code (the policy check fails otherwise).
3. New behavior has tests; security-relevant changes add a case to `ai/tests/host_security.rs` or the relevant crate.

Report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE-MIT). Wallpapers in `ui/assets` have separate provenance; see
[ui/assets/README.md](ui/assets/README.md).
