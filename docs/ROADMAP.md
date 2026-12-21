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
| Networking (HTTP/1.1-3, TLS, DNS/DoH, cache, cookies, CORS, CSP) | 🟡 | `engine/networking`: http/https GET with TLS 1.2/1.3 (rustls + ring, OS trust store, `LUNO_CA_FILE`), HTTP/2 (in-tree HPACK and framing, single stream per connection, tested against Node's `http2` server), redirects, chunked, gzip/deflate/brotli (size-capped against bombs), a cookie jar (public-suffix scoping, Secure/HttpOnly/SameSite stored and enforced on requests, `__Host-`/`__Secure-` rules, expiry, limits, persisted to `cookies.txt` with owner-only permissions), an HTTP cache (max-age/Expires/heuristics, ETag/Last-Modified revalidation, persisted to `http-cache.bin`), HSTS (no preload list, persisted), proxy env vars, private-address policy, credentials dropped on cross-origin redirects, a streaming download API (`.part` file, progress, size cap),, a download manager in the shell (toolbar panel with progress ring, cancel, SHA-256 of each file and a paste-to-verify check; files that are not pages download automatically to `~/Downloads`), and opt-in DNS over HTTPS (RFC 8484; `Options::doh`, `LUNO_DOH` in the shell; no settings UI yet). CORS rules exist as pure functions only. Tests: local servers, HTTPS interop against real OpenSSL. **Not done:** HTTP/3 (QUIC), multiplexed HTTP/2 and connection pooling, CORS/SameSite wiring for subresources (luno has no JS engine or subresource loading yet), OCSP/CRL, certificate transparency, an HSTS preload list, post-quantum key exchange, a DoH settings UI, pause/resume for downloads. |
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
| Native windows (`desktop/`, `luno-desktop`) | 🟡 | Browser window, Island on the screen's top edge (over the MacBook notch, measured with AppKit), clipboard popup from the menu-bar / tray icon. Uses the OS web view (WebKitGTK, WKWebView, WebView2) to draw luno's own interface; its own lockfile keeps GUI libraries out of the engine. Real windows are driven in CI on Linux only (`scripts/test-desktop`); macOS and Windows are compiled and unit-tested, never yet seen running. On Wayland it runs through XWayland. No global hotkeys, app menus or gestures yet. |
| Downloads | ✅ | Per-Space folders, quarantine for risky types, pause/resume (Range/If-Range), SHA-256 verify, provenance, history, persistence, agent metadata tool. |
| Island + clipboard history + Chrome bookmark import | 🟡 | Notch-style Island (local music with a WebAudio visualiser, download progress, other apps' now-playing via osascript on macOS and playerctl on Linux, not Windows). Maccy-style clipboard dropdown from a toolbar button (opt-in; pbpaste, wl-paste, xclip, xsel, PowerShell). Bookmarks import from Chrome, Edge, Brave and Chromium profiles (not history or passwords). The Island is not drawn in the browser window unless asked for (Ctrl/⌘+Shift+I in a plain browser). macOS and Windows clipboard and now-playing backends are untested. |
| Gravity lab | ✅ | 3D N-body gravity simulation (WebGL 2, symplectic integrator, six scenes, throw your own moons). Physics checked against Kepler's third law and the figure-eight orbit (`tests/shell/orbit.unit.cjs`). |
| Extensions UI | ⛔ | The toolbar button opens an honest empty state; there is no extension backend. |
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
| Pinned toolchain, lockfile, `--locked`, reviewed-dependency policy (`scripts/third-party.txt`) | ✅ |
| Notarization / code signing | ⛔ |

## Suggested order
1. Window shell + sidebar/tabs UI on a native toolkit, driving the existing `browser` crate (unblocks UI review).
2. Networking: wire in the blocker; HTTP/3 and multiplexing.
3. ~~Layout + paint + software raster → screenshots~~ (first version done) → scrolling, hit-testing, hover, split-view rendering, real fonts, images.
4. JS engine (interpreter first), then DOM bindings, then JIT.
5. Terminal PTY backend; platform computer-use backends.
