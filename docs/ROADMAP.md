# Status vs. the product spec

Legend: ✅ implemented + tested · 🟡 partial · ⛔ not started. Test counts are from `./scripts/test`.

## Engine
| Area | Status | Notes |
|---|---|---|
| HTML tokenizer + tree builder | 🟡 | Real-world documents, implied end tags, raw text, entities, tables. Not the full WHATWG algorithm (no adoption agency / foster parenting / templates / foreign content). |
| DOM | 🟡 | Arena DOM, mutation, serialization. No events, shadow DOM, custom elements. |
| CSS | 🟡 | Parser, selectors (type/id/class/attr/`:first-child`, all combinators), specificity, cascade incl. `!important`/inline. Inheritance and computed values are done in `engine/layout`. No media-query evaluation, `:is/:not/:has`, custom properties. |
| Accessibility tree | ✅ | Roles, accessible names (aria-label/labelledby, label, alt, value), hidden-content exclusion via CSS, stable `n<id>` handles, find-by-role/name. |
| URL / origin | ✅ | Parsing, normalization, userinfo-spoof safe, same-origin, secure-context, relative resolution. No IDNA/punycode, no public-suffix list. |
| JavaScript engine (parser → bytecode → interpreter → JIT, GC) | ⛔ | Multi-year effort. |
| WebAssembly | ⛔ | |
| Layout, display list, software raster | 🟡 | `engine/layout` + `engine/rendering`: computed style (UA sheet, inheritance, em/rem/%, shorthands), block flow with margin collapsing, inline flow with wrapping and `text-align`, lists, simple tables, single-line flexbox, inline-blocks, form-control and image placeholders. Fixed-advance bitmap font, no image decoding. No floats, positioning, grid, flex-wrap, `calc()`, scrolling, hit-testing. `luno render` and MCP `browser_screenshot` use it. |
| Compositor, GPU (Metal/D3D/Vulkan) | ⛔ | Rasterisation is CPU-only. |
| Networking (HTTP/1.1-3, TLS, DNS/DoH, cache, cookies, CORS, CSP) | 🟡 | `engine/networking`: plain `http://` GET works (redirects, chunked, size/time limits, private-address policy; 15 tests against a local server). `https://` returns an explicit "needs TLS" error until TLS lands. TLS work so far: `engine/crypto` has SHA-256/384, HMAC, HKDF (incl. RFC 8448 key-schedule vectors), AES-GCM and X25519, each checked against published test vectors. RSA (PKCS#1 v1.5 + PSS) signature verification works against OpenSSL-generated signatures. ECDSA P-256/P-384 verification works against 8 OpenSSL-generated signatures. `engine/tls` parses X.509 and validates chains (signatures, validity, CA/keyUsage/pathLen, unknown-critical-extension rejection, hostname/IP matching) against an OpenSSL-built test PKI; 112 of the 120 roots in this machine's bundle parse (the rest use unsupported algorithms). Still missing: revocation, name constraints, trust-store loading on macOS/Windows, the TLS 1.3 handshake itself. Not audited; AES is not constant-time. No HTTP/2/3, cookies, cache, compression, CORS. |
| Storage, media, WebRTC/WebGL/WebGPU/WebAudio, Service Workers, IndexedDB | ⛔ | |
| Process isolation / sandboxing | ⛔ | Designed in docs/ARCHITECTURE.md, nothing to isolate yet. |
| Web Platform Tests in CI | ⛔ | No test-runnable engine yet; there is deliberately no fake CI job. |

## Browser shell
| Feature | Status | Notes |
|---|---|---|
| Profiles vs Spaces | ✅ | Spaces reference a profile; profile stores arrive with the engine. |
| Spaces: create/switch/lock/archive/restore/duplicate/search | ✅ | Locked Spaces are opaque *and* immutable, also to search, snapshots, AI. |
| Tabs: pinned, folders, duplicates, recently closed, move/multi-move (atomic), history | ✅ | |
| Lifecycle ACTIVE→IDLE→SLEEPING→ARCHIVED | ✅ | Time-driven, deterministic; real memory release comes with the engine. |
| Split view 2–4 panes, H/V/grid, resize, reorder, save/restore | ✅ | Model only; no rendering. |
| Peek, Little Window, link actions | ✅ | Model only. |
| Snapshots, workspace save/restore | ✅ | Restore validates referential integrity; corrupt/hostile files rejected. |
| Command bar (⌘K) | ✅ | Ranked fuzzy search over commands/tabs/Spaces/bookmarks/history/settings. |
| Built-in terminal tab | 🟡 | Tab kind, guard rails and capability exist. **No PTY or UI yet.** |
| Browser chrome UI (Space rail, vertical tabs, command bar, split view, settings, themes, glass material) | 🟡 | `luno shell`: web-tech UI served on loopback and driven by the real model; tested with Playwright. Pages show as reader view (no renderer). |
| Native window, window controls, menus, gestures, OS integration | ⛔ | The shell is not a native window yet; a native host (and a renderer to draw pages) is the next step. |
| Downloads and Extensions UI | ⛔ | Toolbar buttons open honest empty states; there is no download or extension backend. |
| Chrome import, sync, WebExtensions | ⛔ | |

## Privacy
| Feature | Status |
|---|---|
| Filter engine (`\|\|domain^`, anchors, `*`, `^`, `$third-party/type/domain`, `@@`, cosmetic `##`/`#@#`) | ✅ — 50k rules compile in ~20 ms; 2,000 checks in ~1 ms |
| Regex rules, scriptlets (`+js`), `:has-text`, procedural cosmetics | ⛔ (skipped, counted, never mis-applied) |
| Wiring into the network stack, list updates, per-Space toggle UI | ⛔ |

## AI
| Feature | Status |
|---|---|
| Capability levels 0–4, per-capability Level 3/4 grants | ✅ |
| Permission prompt model + approval broker (can only narrow; separate computer-control confirmation) | ✅ |
| Sessions: identity, expiry (24 h cap), scope (Spaces), audit log, revoke, active-agent indicator model | ✅ |
| Web-origin capability requests | ✅ broker + policy (never Level 4, no opaque origins). ⛔ the in-page JS API that triggers it. |
| Automation API: tabs, navigation, pages, a11y tree, DOM, text, find, click, type, select, GET forms, Spaces, snapshots, workspace | ✅ |
| screenshot | ✅ gated, renders with the software rasteriser (1280 px wide, up to 4096 px tall) |
| scroll, hover, press_key, drag | 🟡 gated, then return `Unsupported` (need events and scrolling) |
| MCP server (stdio, tools filtered by grant, same enforcement) | ✅ — verified end-to-end against the real binary |
| Computer use (mouse/keyboard/apps/windows/fs, app + path allow-lists) | 🟡 authorization complete; **no platform backend** (`NullBackend` refuses) |
| Permission/approval *UI* | ⛔ (CLI flags today) |

## Dev pipeline
| Item | Status |
|---|---|
| build / test / lint / security / benchmark / release / nightly workflows | ✅ authored, `actionlint`-clean. **Not yet run on GitHub** (needs a push); first runs may need small fixes. |
| 5-target matrix + artifacts + SHA-256 + release notes + nightly | ✅ (macOS x64 is cross-compiled on arm64 and not smoke-tested) |
| Perf regression gate (base vs head on one runner) | ✅ comparator verified locally |
| Pinned toolchain, lockfile, `--locked`, zero-dependency policy | ✅ |
| Notarization / code signing | ⛔ |

## Suggested order
1. Window shell + sidebar/tabs UI on a native toolkit, driving the existing `browser` crate (unblocks UI review).
2. Networking (HTTP/1.1 + TLS) behind `PageSource`, wire in the blocker.
3. ~~Layout + paint + software raster → screenshots~~ (first version done) → scrolling, hit-testing, hover, split-view rendering, real fonts, images.
4. JS engine (interpreter first), then DOM bindings, then JIT.
5. Terminal PTY backend; platform computer-use backends.
