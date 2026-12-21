# AI control: security model

One model for everything (native API, MCP, web requests). MCP has no permissions of its own.

## Principles
1. **Deny by default.** A token with no grant can do nothing. Capabilities are checked *before* any id is resolved.
2. **Levels never imply Level 3/4.** `interact` = read + navigate/click/type/tabs/Spaces/workspace. Downloads, uploads, clipboard, file selection, auth, OS input/apps/windows/filesystem and the terminal are individual grants.
3. **Computer control is separate.** Approving any Level-4 capability requires a distinct confirmation (`computer_confirmed`; CLI: `--confirm-computer-control`). App and filesystem actions are further limited to allow-lists; paths with `..` are refused, not resolved.
4. **Approval can only narrow** what was requested. Web origins can never request Level 4; opaque origins can request nothing.
5. **Tokens** are 128-bit, compared in constant time, expire (hard cap 24 h) and are revocable instantly. Every call (allowed, failed, denied) is audit-logged per session.
6. **Locked Spaces are a wall.** Not readable, writable, listable (no tab count), snapshot-able, restorable, or searchable. Agents can lock a Space but there is no API to unlock one.
7. **No existence oracle.** Tab-scoped denials for missing, locked and out-of-scope tabs are identical (`Denied::Inaccessible`).
8. **Local files and the terminal are capabilities.** `file://` (open, navigate, history-back, read, list, save) needs `os_filesystem`. Terminal tabs are invisible and untouchable without `terminal`, cannot be created by URL (`luno://terminal` is rejected everywhere), duplicated, navigated, or smuggled in through `restore_workspace`.
9. **Sensitive fields.** Typing into, or submitting a form containing, a password field needs `auth`.
10. **Dangerous schemes** (`javascript:`, `chrome:`, `ftp:`, …) are unreachable for agents.

## Page content is untrusted
Text, DOM and accessibility trees returned to an agent come from arbitrary websites and may contain prompt injection. Agents must treat them as data. luno limits blast radius (scopes, no ambient Level 3/4) but cannot make a model immune.

## Known gaps
- Token randomness uses OS-seeded SipHash keys (no third-party crates allowed); switch to the platform CSPRNG before shipping.
- No in-page `navigator.luno` API yet, so web-origin requests have a broker but no entry point.
- No approval UI: CLI flags are the approval. The persistent "agent active" indicator is modelled (`Session::status_card`, `active_sessions`) but not drawn.
- Isolation of the renderer, network and GPU processes is not implemented.

Report vulnerabilities privately (see SECURITY.md). Automation bugs are treated as critical.
