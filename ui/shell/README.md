# luno shell UI

HTML/CSS/JS chrome for luno, embedded in the `luno` binary and served by `luno shell`
on loopback (token cookie, `SameSite=Strict`, strict `Host` check, `X-Luno` header on writes).

* `shell.js` — Spaces rail, sidebar, tabs, drag-and-drop, menus, dialogs, command bar
* `appearance.js` — color math, presets, token engine, glass/solid material, Settings → Appearance
* `icons.js` — built-in icon set and the custom-SVG sanitizer (allowlist rebuild, monochrome)
* `shell.css`, `appearance.css` — styling; everything reads the tokens set by `appearance.js`

All state is the Rust `luno-browser` model; appearance settings persist to
`$LUNO_CONFIG_DIR` (default `~/.config/luno`). Not a native window — see `docs/ROADMAP.md`.
