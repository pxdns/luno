<div align="center">

<img src="fork/brand/logo.svg" alt="" width="132">

# luno

**The calm browser.** Your tabs in Spaces, ads gone from the start, and a sky behind every new tab.

[Website](https://thebrowserluno.vercel.app) · [Downloads](https://github.com/pxdns/luno/releases) · [Build it](#build-it) · [Licences](fork/NOTICE.md)

[![build](https://github.com/pxdns/luno/actions/workflows/build.yml/badge.svg)](https://github.com/pxdns/luno/actions/workflows/build.yml)
[![test](https://github.com/pxdns/luno/actions/workflows/test.yml/badge.svg)](https://github.com/pxdns/luno/actions/workflows/test.yml)

<img src="site/assets/app/newtab-day.webp" alt="A new tab in luno: a photographed sky, the sleeping pangolin and the time" width="820">

</div>

luno is a modified version of [Zen Browser](https://github.com/zen-browser/desktop), which is built on Mozilla
Firefox and its Gecko engine. It is not made, endorsed or supported by either project.

## What is in it

- **Spaces** for the parts of your life, each with its own tabs, colours and download folder. Save one, put one away, or lock it.
- **uBlock Origin**, on from the start, as its author published it.
- **Chrome extensions** from the Chrome Web Store. Many work; some depend on things only Chrome has.
- **A terminal in a tab**, at `luno://terminal`.
- **Halo**, around a Mac's notch or at the top of the screen: what is playing, timers, your calendar.
- **Keepsake**, a clipboard history kept on your computer, with an icon in the Mac's menu bar or the tray.
- **Lull**: soft sound and a slow breath, at `luno://lull`.
- **Aide** (not in 1.0.2 yet): an agent beside your tabs, or in the terminal with `luno aide`. It uses your own key from OpenCode Zen, NVIDIA
  or one of over 300 other providers, or a model on your computer. It can read and use pages, change files and run commands in a folder you choose,
  and asks first. It is also [an extension for Chrome](extensions/aide/README.md), and most of luno is [another one](extensions/chrome/README.md). Assistants from other apps can use luno through MCP, off until you turn it on.
- **Your own look**: the colour wheel, your picture on the new tab, your fonts.

Things to know: locking a Space hides its tabs but does not encrypt them. Google does not let other browsers use Chrome Sync,
so luno follows the Chrome on your computer instead; Chrome on Windows keeps its passwords to itself, so export those to a file and
import it. luno has no sync service of its own: between your computers it can sync through a Mozilla account, as Firefox does.

## Get it

On Mac and Linux: `curl -fsSL https://thebrowserluno.vercel.app/install.sh | sh`. On Windows, in PowerShell:
`irm https://thebrowserluno.vercel.app/install.ps1 | iex`. [INSTALL.md](INSTALL.md) says what they do and has a virus check for every file.

[Releases](https://github.com/pxdns/luno/releases) hold the finished versions. Each push to `main` also builds all six:
open the newest [build](https://github.com/pxdns/luno/actions/workflows/build.yml), then Artifacts.

| System | File |
|---|---|
| Mac, M chip or Intel | `luno-macos-arm64.dmg`, `luno-macos-x64.dmg` |
| Windows, x64 or ARM | `luno-windows-x64.msi`, `luno-windows-arm64.msi` |
| Linux, x64 or ARM | `luno-linux-*.deb` (Ubuntu, Debian), `luno-linux-*.tar.xz` |

luno has no Apple or Microsoft certificate yet, so both systems warn you the first time. On a Mac, choose Open Anyway in
System Settings, Privacy & Security. On Windows, choose More info, then Run anyway.

## Build it

luno is made from Zen's published release, so it takes about a minute rather than hours. You need Python 3.11 or later with
Pillow, Rust, and 7-Zip on Windows. Build each version on its own system.

```sh
pip install pillow
python3 fork/build.py          # makes fork/out/luno (luno.app on a Mac)
python3 fork/package/make.py   # packs it into dist/
```

`fork/build.py` downloads the exact Zen and uBlock Origin versions named in `fork/upstream.json`, checks them against the
checksums there, and stops if a change it wants to make no longer fits.

| Folder | What it holds |
|---|---|
| `fork/edits.py`, `fork/overlay` | Every change to Zen: text edits, and luno's own pages and modules |
| `fork/launcher` | The small Rust program that starts luno and runs the terminal, Halo and Aide |
| `extensions/aide` | Aide: the agent, its panel and its terminal version, for luno and for Chrome |
| `extensions/chrome` | luno for Chrome: Spaces, the new tab, a blocker, Halo, Lull, Keepsake and Aide as one extension |
| `extensions/chrome-newtab` | Only the look of that new tab, as a small extension of its own |
| `extensions/chrome-theme` | Four themes for Chrome's own tabs and toolbar: glass on the same sky, or brushed metal, each by day and by night |
| `fork/brand`, `fork/icons` | The logo and the icons |
| `fork/package` | The installers |
| `site`, `art` | The website, the films and the music. [art/fall](art/fall/README.md) shows how the falling film was edited |
| `engine`, `browser`, `ai`, `app`, `desktop`, `ui` | The first luno, an engine written from scratch. It cannot browse the web, and the browser above does not use it, apart from the galaxy page and the photos in `ui`. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |

## Test it

```sh
scripts/test-fork              # drives the built browser; add a word to run only matching tests
scripts/test-site              # the website
python3 tests/fork/smoke.py fork/out/luno/luno pictures   # a quick look at one copy, on any system
```

CI builds all six versions, installs each one on its own system, opens it and runs the last of these.

Report security problems privately: see [SECURITY.md](SECURITY.md).

## Licences

luno's own code is under the [GNU General Public License, version 3 or later](LICENSE): share a changed version, and you share its source under the same
licence. The parts that come from Firefox and Zen Browser, and luno's edits to their files, stay under the
[Mozilla Public License 2.0](fork/licenses/MPL-2.0.txt). [fork/NOTICE.md](fork/NOTICE.md) lists every part and where its source is.
The name, the logo, the photos and the film are not free to reuse: [TRADEMARKS.md](TRADEMARKS.md) says what you may do with them.
Copies published before 22 December 2026 keep the licence they came with.
