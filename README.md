# luno

An independent, lightweight, workspace-first browser with first-class AI/browser automation.
Not Electron, not Chromium, not a wrapper.

> **Status: foundation (v0.1).** luno does not browse the web yet. There is no
> window, JavaScript engine, layout/renderer or network stack. What exists today
> is real, tested and shippable: the HTML/CSS/DOM/accessibility core, the
> content-blocking engine, the Spaces/tabs/split-view/Peek/command-bar model, and
> the complete AI control plane (permissions, sessions, automation API, MCP) —
> plus the CI/release pipeline. See [docs/ROADMAP.md](docs/ROADMAP.md) for an
> honest per-feature status against the product spec.

## Try it (no browser window needed)

```sh
./scripts/setup          # pinned toolchain (Rust 1.97.0)
./scripts/build
./scripts/test           # fmt + clippy + all tests + dependency policy, same as CI
./scripts/run a11y page.html
```

Give an AI agent (Claude, Codex, any MCP client) controlled access:

```jsonc
// MCP client config
{ "mcpServers": { "luno": { "command": "luno", "args": ["mcp", "--grant", "interact"] } } }
```

`--grant read | interact | <capability,...>`. Sensitive and computer-control
capabilities are never implied by a level; computer control additionally needs
`--confirm-computer-control`. See [docs/AI-SECURITY.md](docs/AI-SECURITY.md).

## Don't want to build? Download it

GitHub → **Actions → build → Artifacts** (every push/PR), **Releases** (tags `v*`),
or the rolling **nightly** prerelease. Targets: macOS arm64/x64, Windows x64,
Linux x64/arm64.

## Layout

| Path | What |
|---|---|
| `engine/{dom,html,css,accessibility,security}` | Parser, DOM, selectors/cascade, a11y tree, URL/origin |
| `privacy/blocker` | ABP/uBlock-syntax filter engine (indexed) |
| `browser` | Profiles, Spaces, tabs, lifecycle, split view, Peek, Little Window, terminal tab, command bar, workspace persistence |
| `ai` | Capabilities, sessions, automation API (`Host`), computer-use gate, MCP server |
| `app` | The `luno` binary |
| `benchmarks` | `luno-bench` + `scripts/bench-compare.py` |
| `ui/assets` | Space wallpapers/avatars and new-tab backgrounds |
| `.github/workflows` | build, test, lint, security, benchmark, release, nightly |

Zero third-party crates (enforced by `scripts/check-policy`). `unsafe` is forbidden workspace-wide.
