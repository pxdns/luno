"use strict";
// Appearance engine: color math, presets, persisted store, live token application,
// and the Settings → Appearance view. Everything the shell paints comes from the
// CSS variables set here, so every surface follows the selected scheme.

// ---------- color math ----------
const hexRe = /^#[0-9a-fA-F]{6}$/;
const C = {
  rgb(h) { return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); },
  hex(r) { return "#" + r.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join(""); },
  mix(a, b, t) { const x = C.rgb(a), y = C.rgb(b); return C.hex(x.map((v, i) => v + (y[i] - v) * t)); },
  lum(h) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; const [r, g, b] = C.rgb(h); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); },
  ratio(a, b) { const x = C.lum(a), y = C.lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); },
  // move fg toward black/white until it reaches `min` contrast on bg
  ensure(fg, bg, min) {
    if (C.ratio(fg, bg) >= min) return fg;
    const to = C.lum(bg) > 0.4 ? "#000000" : "#ffffff";
    for (let t = 0.05; t <= 1.001; t += 0.05) { const c = C.mix(fg, to, t); if (C.ratio(c, bg) >= min) return c; }
    return to;
  },
  on(bg) { return C.ratio("#ffffff", bg) >= C.ratio("#111111", bg) ? "#ffffff" : "#111111"; },
};
C.a = (h, a) => { const [r, g, b] = C.rgb(h); return `rgb(${r} ${g} ${b} / ${a})`; };
const PALETTE_KEYS = ["accent", "bg", "surface", "text", "border", "sidebar"];
const KEY_LABEL = { accent: "Accent", bg: "Background", surface: "Surface", text: "Text", border: "Border", sidebar: "Sidebar" };
const KEY_HELP = { accent: "Focus rings, selection, primary actions", bg: "Page area behind content", surface: "Tabs, menus, fields, dialogs", text: "Primary text and icons", border: "Separators and outlines", sidebar: "Space rail and window frame" };
const SPACE_COLORS = ["#4da593", "#d9774e", "#7c8ce0", "#c9a24a", "#b66fa8", "#5a9fd0", "#d0626f", "#8c9a5b"];

const P = (name, dark, light) => ({ id: name.toLowerCase().replace(/\W+/g, "-"), name, builtin: true, dark, light });
const PRESETS = [
  P("Luno", { accent: "#4da593", bg: "#212227", surface: "#2d2e35", text: "#e7e8ec", border: "#393b44", sidebar: "#141519" },
            { accent: "#23806f", bg: "#ffffff", surface: "#ffffff", text: "#1d1f24", border: "#d8dadf", sidebar: "#e2e3e8" }),
  P("Paper", { accent: "#e0875a", bg: "#26231f", surface: "#322e29", text: "#ede7df", border: "#443f38", sidebar: "#1a1815" },
             { accent: "#c2552f", bg: "#fffdf9", surface: "#ffffff", text: "#2a2520", border: "#e0d9ce", sidebar: "#ebe4d7" }),
  P("Moss",  { accent: "#8db36a", bg: "#1f2420", surface: "#2a312b", text: "#e4eadf", border: "#37403a", sidebar: "#131712" },
             { accent: "#4c7a2e", bg: "#fbfdf8", surface: "#ffffff", text: "#1e261c", border: "#d5ddcf", sidebar: "#e1e8da" }),
  P("Frost", { accent: "#5fb4c9", bg: "#1e2327", surface: "#293036", text: "#e4eaee", border: "#364048", sidebar: "#12161a" },
             { accent: "#1f7f99", bg: "#ffffff", surface: "#ffffff", text: "#1b2328", border: "#d3dce1", sidebar: "#dfe7eb" }),
  P("Rose",  { accent: "#e0748a", bg: "#261f22", surface: "#322a2e", text: "#efe6e9", border: "#443a3f", sidebar: "#191416" },
             { accent: "#b83f5b", bg: "#fffdfd", surface: "#ffffff", text: "#2a2023", border: "#e5d6da", sidebar: "#eee1e4" }),
  P("High Contrast", { accent: "#ffd84d", bg: "#000000", surface: "#141414", text: "#ffffff", border: "#ffffff", sidebar: "#000000" },
                     { accent: "#0033cc", bg: "#ffffff", surface: "#ffffff", text: "#000000", border: "#000000", sidebar: "#f0f0f0" }),
];

// ---------- store ----------
const DEFAULTS = () => ({ version: 1, mode: "system", material: "glass", glass: 0.5, tint: 0.3, theme: "luno", themes: [], wallpaper: { kind: "auto", name: "", dim: 0.3, blur: 0 }, spaceOverrides: {}, icons: { folder: "folder", cmdk: "command", split: "split", blocker: "shield", terminal: "terminal", settings: "gear", newtab: "plus" }, customIcons: [], galaxy: null, ...window.LunoExtras.defaults() });
const Appearance = {
  A: DEFAULTS(), draft: null, mq: window.matchMedia("(prefers-color-scheme: dark)"),
  rt: window.matchMedia("(prefers-reduced-transparency: reduce)"), hc: window.matchMedia("(prefers-contrast: more)"),
  // glass only when the user wants it, the OS doesn't ask for less transparency/more contrast, and the browser can blur
  glass() { return this.A.material === "glass" && !this.rt.matches && !this.hc.matches && CSS.supports("backdrop-filter", "blur(1px)"); },
  async load() {
    try { const j = await (await fetch("/api/appearance")).json(); if (j && j.version === 1) this.A = this.sanitize(j); } catch { /* defaults */ }
    for (const m of [this.mq, this.rt, this.hc]) m.addEventListener("change", () => this.apply());
  },
  sanitize(j) {
    const d = DEFAULTS(), a = { ...d, ...j };
    a.mode = ["light", "dark", "system"].includes(a.mode) ? a.mode : "system";
    a.material = a.material === "solid" ? "solid" : "glass";
    a.glass = Math.min(1, Math.max(0, Number.isFinite(+j.glass) ? +j.glass : 0.5));
    a.tint = Math.min(1, Math.max(0, Number.isFinite(+j.tint) ? +j.tint : 0.3));
    a.themes = (Array.isArray(j.themes) ? j.themes : []).filter((t) => t && typeof t.id === "string" && PALETTE_KEYS.every((k) => hexRe.test(t.dark?.[k] || "") && hexRe.test(t.light?.[k] || ""))).map((t) => ({ id: String(t.id).slice(0, 40), name: String(t.name || "Theme").slice(0, 40), dark: pick(t.dark), light: pick(t.light) }));
    a.customIcons = (Array.isArray(j.customIcons) ? j.customIcons : []).map((c) => { const r = sanitizeSvg(c && c.svg); return r.ok ? { id: String(c.id).slice(0, 24).replace(/[^\w-]/g, ""), name: String(c.name || "Icon").slice(0, 30), svg: c.svg, spec: r.spec } : null; }).filter(Boolean);
    a.galaxy = j.galaxy && typeof j.galaxy === "object" && window.LunoGalaxy ? window.LunoGalaxy.sanitize(j.galaxy) : null;
    Object.assign(a, window.LunoExtras.sanitize(j));
    a.icons = { ...d.icons, ...(j.icons || {}) };
    a.wallpaper = { ...d.wallpaper, ...(j.wallpaper || {}) };
    a.spaceOverrides = j.spaceOverrides && typeof j.spaceOverrides === "object" ? j.spaceOverrides : {};
    return a;
  },
  async save() {
    const out = { ...this.A, customIcons: this.A.customIcons.map(({ id, name, svg }) => ({ id, name, svg })) };
    const r = await fetch("/api/appearance", { method: "POST", headers: { "content-type": "application/json", "x-luno": "1" }, body: JSON.stringify(out) });
    if (!r.ok) throw new Error((await r.json()).error || "save failed");
  },
  all() { return [...PRESETS, ...this.A.themes]; },
  byId(id) { return this.all().find((t) => t.id === id) || PRESETS[0]; },
  scheme() { return this.A.mode === "system" ? (this.mq.matches ? "dark" : "light") : this.A.mode; },
  effective(spaceId) {
    const ov = this.A.spaceOverrides[String(spaceId)] || {};
    let t = this.byId(ov.theme || this.A.theme);
    if (this.draft && this.draft.id === t.id) t = this.draft;
    const pal = { ...t[this.scheme()] };
    if (ov.accent && hexRe.test(ov.accent)) pal.accent = ov.accent;
    return { theme: t, pal };
  },
  tokens(pal, space, under) {
    const dark = this.scheme() === "dark", glass = this.glass();
    const spc = space && hexRe.test(space) ? space : pal.accent;
    const base = C.mix(C.mix(pal.sidebar, pal.surface, dark ? 0.45 : 0.55), spc, (dark ? 0.04 : 0.03) + this.A.tint * (dark ? 0.16 : 0.14));
    // With glass, contrast is computed against the frame as the wallpaper actually tints it.
    const frame = glass && under ? C.mix(base, under, 0.2) : base;
    const rail = pal.sidebar;
    const text = C.ensure(pal.text, frame, 7), dim = C.ensure(C.mix(text, frame, 0.42), frame, 4.5);
    const accent = C.ensure(pal.accent, frame, 3);
    const edge = dark ? "rgb(255 255 255 / .09)" : "rgb(0 0 0 / .09)", hl = dark ? "rgb(255 255 255 / .07)" : "rgb(255 255 255 / .75)";
    const lv = this.A.glass;
    const A = glass ? { rail: 0.93 - 0.26 * lv, frame: 0.9 - 0.34 * lv, pop: 0.9 - 0.14 * lv, dlg: 0.95 - 0.1 * lv } : { rail: 1, frame: 1, pop: 1, dlg: 1 };
    const sideBase = dark ? C.mix(base, pal.text, 0.05) : C.mix(base, "#ffffff", 0.55);
    const shadows = dark
      ? { f: "0 1px 2px rgb(0 0 0 / .22), 0 10px 28px rgb(0 0 0 / .22)", p: "0 2px 6px rgb(0 0 0 / .2), 0 14px 36px rgb(0 0 0 / .32)" }
      : { f: "0 1px 2px rgb(20 24 40 / .07), 0 10px 28px rgb(20 24 40 / .10)", p: "0 2px 6px rgb(20 24 40 / .10), 0 14px 36px rgb(20 24 40 / .18)" };
    return {
      "--side-bg": C.a(sideBase, glass ? Math.min(0.96, A.frame + 0.06) : 1), "--side-rail": C.a(pal.text, dark ? 0.035 : 0.045),
      "--shadow-float": shadows.f, "--shadow-pop": shadows.p, "--menu-hl": dark ? "rgb(255 255 255 / .10)" : "rgb(255 255 255 / .85)",
      "--g-rail": C.a(rail, A.rail), "--g-frame": C.a(base, A.frame), "--g-pop": C.a(pal.surface, A.pop), "--g-dialog": C.a(pal.surface, A.dlg),
      "--g-blur": glass ? "blur(22px) saturate(1.5)" : "none", "--g-scrim": glass ? "rgb(8 9 12 / .28)" : "rgb(8 9 12 / .5)",
      "--edge": edge, "--hl": hl, "--tint-a": glass ? "0.8" : "1",
      "--rail": rail, "--frame": frame, "--card": pal.bg, "--surface": pal.surface, "--text": text, "--dim": dim,
      "--card-text": C.ensure(pal.text, pal.bg, 7), "--card-dim": C.ensure(C.mix(pal.text, pal.bg, 0.4), pal.bg, 4.5),
      "--border": pal.border, "--accent": accent, "--on-accent": C.on(accent), "--accent-soft": C.mix(frame, accent, dark ? 0.22 : 0.16),
      "--space": spc, "--space-soft": C.mix(frame, spc, dark ? 0.24 : 0.18), "--on-space": C.on(spc),
      "--hover": C.a(text, 0.08), "--pressed": C.a(text, 0.15), "--tab-active": C.a(C.mix(frame, pal.surface, dark ? 0.85 : 1), glass ? 0.92 : 1),
      "--rail-text": C.ensure(C.mix(pal.text, rail, 0.25), rail, 4.5), "--rail-hover": C.a(pal.text, 0.1),
      "--line": C.mix(frame, pal.border, 0.7), "--danger": dark ? "#f08a8a" : "#b3342f",
      "--shadow": dark ? "0 1px 2px rgba(0,0,0,.35), 0 6px 18px rgba(0,0,0,.25)" : "0 1px 2px rgba(30,30,40,.10), 0 6px 18px rgba(30,30,40,.08)",
    };
  },
  apply(space) {
    const sp = window.Luno && window.Luno.space ? window.Luno.space() : null;
    const s = space || sp;
    const { pal } = this.effective(s ? s.id : 0);
    const src = this.backdropSrc(s);
    const tk = this.tokens(pal, s && s.color, src ? this.colorCache[src] : null);
    if (src && !this.colorCache[src] && !this._pend) { this._pend = true; this.avgColor(src).then(() => { this._pend = false; this.apply(); }).catch(() => { this._pend = false; }); }
    const root = document.documentElement;
    root.dataset.material = this.glass() ? "glass" : "solid";
    this.paintBackdrop(src, tk["--frame"]);
    for (const [k, v] of Object.entries(tk)) root.style.setProperty(k, v);
    root.style.colorScheme = this.scheme();
    root.dataset.scheme = this.scheme();
    this.favicon();
    window.LunoExtras.applyFonts();
  },
  backdropSrc(space) {
    const S = window.Luno && window.Luno.state && window.Luno.state();
    if (!S || !space || !this.glass()) return null;
    const w = this.wallpaperFor(space, S);
    return w ? this.wpUrl(w) : null;
  },
  // The wallpaper, pre-blurred once, sits behind the rail/sidebar/toolbar. Tints are translucent
  // so it shows through subtly; no per-element backdrop-filter is needed for the chrome.
  paintBackdrop(src, frame) {
    const b = document.getElementById("backdrop"); if (!b) return;
    b.style.setProperty("--bd-img", src ? `url(${src})` : "none");
    b.classList.toggle("has-img", !!src);
  },
  colorCache: {},
  async avgColor(src) {
    if (this.colorCache[src]) return this.colorCache[src];
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement("canvas"); c.width = c.height = 16;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data; let r = 0, gg = 0, bb = 0, n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; bb += d[i + 2]; }
    return (this.colorCache[src] = C.hex([r / n, gg / n, bb / n]));
  },
  favicon() {
    let l = document.querySelector("link[rel=icon]");
    if (!l) { l = document.createElement("link"); l.rel = "icon"; document.head.append(l); }
    l.type = "image/svg+xml"; l.href = "/brand/app-icon.svg";
  },
  // ----- wallpaper -----
  lumCache: {},
  async avgLum(src) {
    if (this.lumCache[src] != null) return this.lumCache[src];
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement("canvas"); c.width = c.height = 24;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data; let s = 0;
    for (let i = 0; i < d.length; i += 4) s += C.lum(C.hex([d[i], d[i + 1], d[i + 2]]));
    return (this.lumCache[src] = s / (d.length / 4));
  },
  // dim needed so white text keeps >= 4.5:1 over the average image luminance
  requiredDim(L) { return L > 0.183 ? Math.min(0.85, 1 - 0.183 / L) : 0; },
  // Bundled photos are "newtab/x" or "backgrounds/x" (served as .jpg); uploads are "images/<hash>.<ext>".
  wpUrl(name) { return name.startsWith("images/") ? `/uploads/${name}` : `/assets/${name}.jpg`; },
  wallpaperFor(space, S) {
    const w = this.A.wallpaper;
    if (w.kind === "none") return null;
    if (w.kind === "image" && w.name) return w.name;
    return "newtab/" + S.wallpapers[(space.id - 1) % S.wallpapers.length];
  },
};
function pick(p) { return Object.fromEntries(PALETTE_KEYS.map((k) => [k, p[k].toLowerCase()])); }

// ---------- Settings → Appearance view ----------
function mkIcon(ref, size) { return iconNode(ref, size, Appearance.A.customIcons); }
function h(tag, props, ...kids) { return window.Luno.el(tag, props || {}, ...kids); }
function ratioBadge(a, b, min, label) {
  const r = C.ratio(a, b), ok = r >= min;
  return h("span", { class: `ratio ${ok ? "ok" : "low"}`, title: `${label}: ${r.toFixed(2)}:1 (needs ${min}:1)` }, `${r.toFixed(1)}:1 ${ok ? "AA" : "low"}`);
}
function seg(options, value, onpick, label) {
  const g = h("div", { class: "seg", role: "radiogroup", "aria-label": label });
  for (const [v, text] of options) g.append(h("button", { type: "button", role: "radio", "aria-checked": String(v === value), "data-value": v, onclick: () => onpick(v) }, text));
  return g;
}
function download(name, text) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
let editVariant = null;
const uid = () => Math.random().toString(36).slice(2, 10);

function persist(msg) { Appearance.save().then(() => msg && window.Luno.toast(msg, "ok")).catch((e) => window.Luno.toast("Couldn’t save: " + e.message)); }
function commit(msg) { persist(msg); Appearance.apply(); window.Luno.render(); }

function renderAppearance(root) {
  const L = window.Luno, S = L.state(), A = Appearance.A;
  root.replaceChildren();
  const cur = Appearance.byId(A.theme), custom = !cur.builtin;
  const variant = editVariant || Appearance.scheme();
  const dirty = !!Appearance.draft;
  const t = Appearance.draft && Appearance.draft.id === cur.id ? Appearance.draft : cur;
  const rerender = () => renderAppearance(root);

  // header
  root.append(h("header", { class: "set-head" }, h("h1", {}, "Appearance"), h("p", {}, "Colors, themes, wallpaper, Spaces and icons. Changes preview live across the whole browser.")));

  // mode
  root.append(section("Mode", "Light, dark, or follow the operating system.",
    seg([["light", "Light"], ["dark", "Dark"], ["system", "System"]], A.mode, (v) => { A.mode = v; editVariant = null; commit(); rerender(); }, "Appearance mode")));

  root.append(section("Material", "Glass lets the wallpaper tint the sidebar and chrome; menus and dialogs blur what is behind them. Solid is flat. The OS “reduce transparency” and high-contrast settings always force solid.",
    seg([["glass", "Glass"], ["solid", "Solid"]], A.material, (v) => { A.material = v; commit(); rerender(); }, "Material"),
    h("div", { class: "slider" }, h("label", { for: "glass-lv" }, "Translucency"), h("input", { type: "range", id: "glass-lv", min: "0", max: "100", value: String(Math.round(A.glass * 100)), "aria-label": "Translucency", oninput: (e) => { A.glass = e.target.value / 100; Appearance.apply(); }, onchange: () => persist() })),
    h("div", { class: "slider" }, h("label", { for: "tint-lv" }, "Space tint"), h("input", { type: "range", id: "tint-lv", min: "0", max: "100", value: String(Math.round(A.tint * 100)), "aria-label": "Space tint", oninput: (e) => { A.tint = e.target.value / 100; Appearance.apply(); }, onchange: () => persist() })),
    Appearance.rt.matches || Appearance.hc.matches ? h("p", { class: "dim small" }, "Your system asks for reduced transparency, so solid is in use.") : ""));

  // themes
  const grid = h("div", { class: "themes", role: "radiogroup", "aria-label": "Themes" });
  for (const th of Appearance.all()) {
    const p = th[Appearance.scheme()];
    const sw = h("span", { class: "sw" }, ...PALETTE_KEYS.map((k) => { const s = h("i", {}); s.style.background = p[k]; return s; }));
    grid.append(h("button", { type: "button", class: "theme-chip", role: "radio", "aria-checked": String(th.id === A.theme), "data-theme": th.id, onclick: () => { if (dirty && !confirm("Discard unsaved color changes?")) return; Appearance.draft = null; A.theme = th.id; commit(); rerender(); } }, sw, h("span", { class: "nm" }, th.name), th.builtin ? "" : h("span", { class: "tag" }, "Custom")));
  }
  const btn = (label, fn, extra = {}) => h("button", { type: "button", class: "btn", onclick: fn, ...extra }, label);
  const dupTheme = () => { const n = { id: "t-" + uid(), name: (cur.name + " copy").slice(0, 40), dark: { ...cur.dark }, light: { ...cur.light } }; A.themes.push(n); A.theme = n.id; Appearance.draft = null; commit("Duplicated as “" + n.name + "”"); rerender(); };
  const actions = h("div", { class: "row-actions" },
    btn("Duplicate", dupTheme),
    btn("Rename", () => L.ui.dialog({ title: "Rename theme", fields: [{ name: "name", label: "Name", value: cur.name, max: 40 }], ok: "Rename", onok: (v) => { if (!v.name.trim()) return; cur.name = v.name.trim(); commit("Renamed"); rerender(); } }), custom ? {} : { disabled: "", title: "Built-in themes can’t be renamed — duplicate first" }),
    btn("Delete", () => L.ui.dialog({ title: `Delete “${cur.name}”?`, body: "This can’t be undone.", ok: "Delete", danger: true, onok: () => { A.themes = A.themes.filter((x) => x.id !== cur.id); Appearance.draft = null; A.theme = "luno"; commit("Deleted"); rerender(); } }), custom ? {} : { disabled: "", title: "Built-in themes can’t be deleted" }),
    h("span", { class: "grow" }),
    btn("Import…", () => $("import-file").click()),
    btn("Export", () => download(`luno-theme-${cur.id}.json`, JSON.stringify({ luno_theme: 1, name: cur.name, dark: cur.dark, light: cur.light }, null, 2))));
  const file = h("input", { type: "file", id: "import-file", accept: "application/json,.json", hidden: "", "aria-label": "Import theme file", onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      if (f.size > 20000) throw new Error("file too large");
      const j = JSON.parse(await f.text());
      if (j.luno_theme !== 1 || ![j.dark, j.light].every((p) => p && PALETTE_KEYS.every((k) => typeof p[k] === "string" && hexRe.test(p[k])))) throw new Error("not a luno theme (needs 6 hex colors for light and dark)");
      const n = { id: "t-" + uid(), name: String(j.name || "Imported").slice(0, 40), dark: pick(j.dark), light: pick(j.light) };
      A.themes.push(n); A.theme = n.id; Appearance.draft = null; commit(`Imported “${n.name}”`); rerender();
    } catch (err) { L.toast("Import failed: " + err.message); }
  } });
  root.append(section("Theme", "Presets are read-only; duplicate one to make it your own.", grid, actions, file));

  // colors
  const ed = h("div", { class: "colors" });
  const pal = t[variant];
  ed.append(h("div", { class: "variant-row" }, h("span", { class: "dim" }, "Editing"), seg([["light", "Light colors"], ["dark", "Dark colors"]], variant, (v) => { editVariant = v; rerender(); }, "Palette variant")));
  if (!custom) ed.append(h("div", { class: "note" }, h("span", {}, `“${cur.name}” is a built-in theme.`), btn("Duplicate to edit", dupTheme)));
  for (const k of PALETTE_KEYS) {
    const color = h("input", { type: "color", value: pal[k], "aria-label": `${KEY_LABEL[k]} color`, "data-key": k }), hex = h("input", { type: "text", class: "hex", value: pal[k], maxlength: "7", spellcheck: "false", "aria-label": `${KEY_LABEL[k]} hex` });
    if (!custom) { color.disabled = true; hex.disabled = true; }
    const set = (v) => {
      if (!hexRe.test(v)) return false; v = v.toLowerCase();
      if (!Appearance.draft || Appearance.draft.id !== cur.id) Appearance.draft = { ...cur, dark: { ...cur.dark }, light: { ...cur.light } };
      Appearance.draft[variant][k] = v;
      if (variant === Appearance.scheme()) { Appearance.apply(); L.render(true); }
      return true;
    };
    color.oninput = () => { hex.value = color.value; set(color.value); updateDirty(); };
    hex.oninput = () => { if (set(hex.value)) { color.value = hex.value; hex.removeAttribute("aria-invalid"); updateDirty(); } else hex.setAttribute("aria-invalid", "true"); };
    const checks = { text: [ratioBadge(pal.text, pal.bg, 4.5, "Text on background"), ratioBadge(pal.text, pal.sidebar, 4.5, "Text on sidebar")], accent: [ratioBadge(pal.accent, pal.bg, 3, "Accent on background")], border: [ratioBadge(pal.border, pal.bg, 1.2, "Border on background")] };
    ed.append(h("div", { class: "color-row", "data-row": k }, h("div", { class: "lbl" }, h("strong", {}, KEY_LABEL[k]), h("span", { class: "dim" }, KEY_HELP[k])), h("div", { class: "ctl" }, color, hex), h("div", { class: "chk" }, ...(checks[k] || []))));
  }
  const bar = h("div", { class: "savebar", hidden: "" }, h("span", {}, "Unsaved changes — previewing live"), h("span", { class: "grow" }),
    btn("Revert", () => { Appearance.draft = null; Appearance.apply(); L.render(true); rerender(); }),
    h("button", { type: "button", class: "btn primary", id: "save-theme", onclick: () => { const d = Appearance.draft; if (!d) return; const i = A.themes.findIndex((x) => x.id === d.id); if (i >= 0) A.themes[i] = { id: d.id, name: d.name, dark: pick(d.dark), light: pick(d.light) }; Appearance.draft = null; commit("Theme saved"); rerender(); } }, "Save theme"));
  function updateDirty() { bar.hidden = !Appearance.draft; }
  ed.append(bar); updateDirty();
  root.append(section("Colors", "Six colors define the theme. Chrome, menus, tabs and dialogs all derive from them.", ed));

  // wallpaper
  const w = A.wallpaper, wp = h("div", { class: "wall" });
  const choice = (label, kind, name) => { const on = w.kind === kind && (kind !== "image" || w.name === name); const b = h("button", { type: "button", class: "wall-item", "aria-pressed": String(on), "data-kind": kind, title: label, onclick: () => { A.wallpaper = { ...w, kind, name: name || "" }; commit(); rerender(); } }, name ? h("img", { src: Appearance.wpUrl(name), loading: "lazy", alt: "" }) : h("span", {}, kind === "none" ? "None" : "Auto")); return b; };
  wp.append(choice("None", "none"), choice("Auto — a different photo per Space", "auto"));
  for (const n of S.wallpapers) wp.append(choice(n, "image", "newtab/" + n));
  for (const n of S.photos) wp.append(choice(n, "image", "backgrounds/" + n));
  for (const im of A.newtab.images) wp.append(choice(im.name, "image", im.file));
  wp.append(h("button", { type: "button", class: "wall-item wall-upload", id: "wall-upload", title: "Upload an image", onclick: () => $("wall-file").click() }, "Upload…"), h("input", { type: "file", id: "wall-file", hidden: "", accept: "image/png,image/jpeg,image/webp,image/gif", "aria-label": "Upload wallpaper", onchange: (e) => { const f = e.target.files[0]; e.target.value = ""; window.LunoExtras.addImage(f, rerender); } }));
  const dim = h("input", { type: "range", min: "0", max: "80", value: String(Math.round(w.dim * 100)), id: "dim", "aria-label": "Minimum dimming", oninput: (e) => { A.wallpaper.dim = e.target.value / 100; dimOut.textContent = e.target.value + "%"; L.render(true); }, onchange: () => persist() });
  const dimOut = h("output", { for: "dim" }, Math.round(w.dim * 100) + "%");
  const note = h("p", { class: "dim small", id: "wall-note" }, "");
  const spc = L.space();
  Appearance.wallpaperFor(spc, S) && Appearance.avgLum(Appearance.wpUrl(Appearance.wallpaperFor(spc, S))).then((lum) => { const req = Appearance.requiredDim(lum); note.textContent = req > w.dim + 0.005 ? `This photo is bright: auto-dimmed to ${Math.round(req * 100)}% so New Tab text stays readable (4.5:1).` : "Text contrast on this photo already meets 4.5:1."; }).catch(() => {});
  root.append(section("Wallpaper", "Shown on the New Tab page. Dimming is raised automatically when a photo would make text hard to read.", wp, h("div", { class: "slider" }, h("label", { for: "dim" }, "Minimum dim"), dim, dimOut), note));

  // spaces
  const sp = h("div", { class: "space-rows" });
  for (const s of S.spaces) {
    const ov = A.spaceOverrides[String(s.id)] || {};
    const row = h("div", { class: "space-row", "data-space-row": s.id });
    const ib = h("button", { type: "button", class: "icon-tile", title: "Change icon", "aria-label": `Icon for ${s.name}`, onclick: (e) => L.ui.iconPicker(e.currentTarget, s.icon, (ref) => L.op({ op: "space_style", space: s.id, icon: ref }).then(rerender)) }, mkIcon(s.icon, 18));
    ib.style.color = s.color;
    const sw = h("div", { class: "swatches", role: "radiogroup", "aria-label": `Color for ${s.name}` }, ...SPACE_COLORS.map((c) => { const b = h("button", { type: "button", class: "swatch", role: "radio", "aria-checked": String(s.color === c), "aria-label": c, onclick: () => L.op({ op: "space_style", space: s.id, color: c }).then(rerender) }); b.style.background = c; return b; }));
    const sel = h("select", { "aria-label": `Theme for ${s.name}`, onchange: (e) => { const v = e.target.value; const o = { ...(A.spaceOverrides[String(s.id)] || {}) }; if (v) o.theme = v; else delete o.theme; setOv(s.id, o); } }, h("option", { value: "" }, "Default theme"), ...Appearance.all().map((x) => h("option", { value: x.id, ...(ov.theme === x.id ? { selected: "" } : {}) }, x.name)));
    const acc = h("input", { type: "color", value: ov.accent || Appearance.effective(s.id).pal.accent, "aria-label": `Accent for ${s.name}`, oninput: (e) => { const o = { ...(A.spaceOverrides[String(s.id)] || {}), accent: e.target.value }; setOv(s.id, o, true); } });
    const reset = h("button", { type: "button", class: "btn", onclick: () => { delete A.spaceOverrides[String(s.id)]; commit(); rerender(); }, ...(ov.theme || ov.accent ? {} : { disabled: "" }) }, "Reset");
    row.append(ib, h("div", { class: "nm" }, h("strong", {}, s.name), s.locked ? h("span", { class: "tag" }, "Locked") : ""), sw, sel, acc, reset);
    sp.append(row);
  }
  function setOv(id, o, live) { A.spaceOverrides[String(id)] = o; Appearance.apply(); L.render(true); live ? clearTimeout(setOv.t) : 0; setOv.t = setTimeout(() => persist(), live ? 400 : 0); if (!live) rerender(); }
  root.append(section("Spaces", "Each Space has its own color and icon, and can override the theme or accent.", sp));

  // icons
  const ic = h("div", { class: "icon-rows" });
  const slots = [["folder", "Folders"], ["cmdk", "Command bar"], ["split", "Split view"], ["blocker", "Content blocker"], ["terminal", "Terminal"], ["settings", "Settings"]];
  for (const [k, label] of slots) ic.append(h("div", { class: "icon-row", "data-slot": k }, h("span", {}, label), h("button", { type: "button", class: "icon-tile", "aria-label": `Icon for ${label}`, onclick: (e) => L.ui.iconPicker(e.currentTarget, A.icons[k], (ref) => { A.icons[k] = ref; commit(); rerender(); }) }, mkIcon(A.icons[k], 18))));
  const cust = h("div", { class: "customs" });
  for (const c of A.customIcons) cust.append(h("div", { class: "custom-icon" }, h("span", { class: "icon-tile" }, customIcon(c.spec, 18)), h("span", { class: "nm" }, c.name), h("button", { type: "button", class: "btn", "aria-label": `Remove ${c.name}`, onclick: () => { A.customIcons = A.customIcons.filter((x) => x !== c); for (const key of Object.keys(A.icons)) if (A.icons[key] === "custom:" + c.id) A.icons[key] = DEFAULTS().icons[key]; commit(); rerender(); } }, "Remove")));
  const ctx = { section, rerender };
  root.append(window.LunoExtras.fontsSection(ctx), window.LunoExtras.newTabSection(ctx));
  root.append(section("Gravity lab", "A 3D gravity simulation. Pick a scene, follow a moon, or throw your own and see where it goes. Ctrl/⌘+Shift+O opens it.", h("div", { class: "row-actions" }, btn("Open gravity lab", () => window.GravityLab.open()))));
  root.append(section("Galaxy toy", "A particle galaxy with a black hole. Drag to orbit, scroll to zoom, hover to pull stars. Your settings are remembered.", h("div", { class: "row-actions" }, btn("Open galaxy toy", () => window.GalaxyToy.open()), h("span", { class: "dim small" }, `Shortcut: ${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"}+Shift+G`))));
  root.append(section("Icons", "One built-in set across the browser. Add your own SVG shapes (monochrome, max 8 KB).", ic, h("div", { class: "row-actions" }, btn("Add custom SVG…", () => L.ui.svgDialog(() => { commit(); rerender(); })), h("span", { class: "dim small" }, `${A.customIcons.length} custom`)), cust,
    h("div", { class: "brand-row" }, h("img", { src: "/brand/app-icon.svg", width: "36", height: "36", alt: "" }), h("div", {}, h("strong", {}, "Browser icon"), h("p", { class: "dim small" }, "The luno mark is used for the tab icon and sidebar. Replacing the app icon will come with packaging.")))));
}
function section(title, sub, ...kids) { return h("section", { class: "set-sec", "aria-labelledby": "sec-" + title }, h("div", { class: "sec-head" }, h("h2", { id: "sec-" + title }, title), h("p", {}, sub)), h("div", { class: "sec-body" }, ...kids)); }
const $ = (id) => document.getElementById(id);
