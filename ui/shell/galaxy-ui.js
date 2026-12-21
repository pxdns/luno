// Galaxy toy: a full-window particle galaxy (engine: galaxy.js, shared with the website).
// Opened from the command bar ("Galaxy toy"), Settings → Galaxy toy, or Ctrl/⌘+Shift+G.
// Parameters persist in appearance.json under `galaxy`. Plain Canvas 2D: no GPU API, no network.
(() => {
  "use strict";
  let inst = null, root = null, prevFocus = null, saveT = 0;
  const SLIDERS = [
    ["count", "Particles", 1000, 30000, 500], ["arms", "Arms", 1, 8, 1], ["turns", "Turns", 0.2, 4, 0.1],
    ["swirl", "Swirl", 0, 4, 0.1], ["spread", "Spread", 0.02, 0.8, 0.02], ["thickness", "Thickness", 0, 0.3, 0.01],
    ["hole", "Hole radius", 0.04, 0.3, 0.01], ["streak", "Streak length", 0, 8, 0.2], ["glow", "Brightness", 0.1, 2, 0.05],
    ["tilt", "Tilt", 0, 90, 1], ["well", "Cursor gravity", 0, 3, 0.1]
  ];
  const accentHex = () => {
    const v = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    return /^#[0-9a-f]{6}$/i.test(v) ? v : LunoGalaxy.DEFAULTS.color;
  };
  const save = (params) => {
    clearTimeout(saveT);
    saveT = setTimeout(() => { Appearance.A.galaxy = LunoGalaxy.sanitize(params); Appearance.save().catch(() => {}); }, 500);
  };
  function close() {
    if (!root) return;
    inst.destroy(); inst = null; root.remove(); root = null;
    document.removeEventListener("keydown", onKey, true);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  }
  function onKey(e) {
    if (!root) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== "range") return;
    const k = e.key.toLowerCase();
    if (k === "x") { e.preventDefault(); document.getElementById("gt-rand").click(); }
    else if (k === "m") { e.preventDefault(); root.classList.toggle("no-panel"); }
    else if (k === "1" || k === "2" || k === "3") { e.preventDefault(); inst.view({ 1: "hero", 2: "ground", 3: "above" }[k]); sync(); }
    else if (e.key === "Tab") { // keep focus inside the toy
      const f = [...root.querySelectorAll("button,input,select")].filter((n) => !n.disabled && n.offsetParent !== null);
      if (!f.length) return; const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  }
  const ctl = {};
  function sync() { const p = inst.params; for (const [k] of SLIDERS) if (ctl[k]) { ctl[k][0].value = p[k]; ctl[k][1].textContent = String(+(+p[k]).toFixed(2)); } if (ctl.color) ctl.color.value = p.color; }
  function open() {
    if (root) { close(); return; }
    const { el } = window.Luno;
    prevFocus = document.activeElement;
    const saved = Appearance.A.galaxy;
    const params = LunoGalaxy.sanitize(saved || { color: accentHex() });
    const canvas = el("canvas", { "aria-label": "Galaxy particle simulation. Drag to orbit, scroll to zoom, hover to pull stars." });
    const hud = el("div", { class: "gt-hud", "aria-live": "off" }, "");
    const panel = el("div", { class: "gt-panel", role: "group", "aria-label": "Galaxy controls" });
    SLIDERS.forEach(([k, label, mn, mx, st]) => {
      const out = el("output", {}, String(params[k]));
      const r = el("input", { type: "range", min: String(mn), max: String(mx), step: String(st), value: String(params[k]), "aria-label": label });
      r.oninput = () => { inst.set({ [k]: +r.value }); out.textContent = String(+(+r.value).toFixed(2)); save(inst.params); };
      ctl[k] = [r, out];
      panel.append(el("label", {}, el("span", {}, label), out, r));
    });
    const color = el("input", { type: "color", value: params.color, "aria-label": "Galaxy colour" });
    color.oninput = () => { inst.set({ color: color.value }); save(inst.params); }; ctl.color = color;
    const rand = el("button", { type: "button", class: "gt-btn", id: "gt-rand", onclick: () => { inst.randomise(); sync(); save(inst.params); } }, "Randomise ", el("kbd", {}, "X"));
    const reset = el("button", { type: "button", class: "gt-btn", onclick: () => { inst.set({ ...LunoGalaxy.DEFAULTS, color: accentHex() }); sync(); save(inst.params); } }, "Reset");
    panel.append(el("div", { class: "gt-row" }, color, rand, reset));
    const views = ["Hero", "Ground", "Above"].map((n, i) => el("button", { type: "button", class: "gt-btn", "aria-label": `View ${n}`, onclick: () => { inst.view(n.toLowerCase()); sync(); } }, String(i + 1)));
    const bar = el("div", { class: "gt-bar" },
      el("span", { class: "gt-title" }, "Galaxy toy"),
      el("span", { class: "gt-grow" }),
      el("span", { class: "gt-views" }, "Views ", ...views),
      el("button", { type: "button", class: "gt-btn", onclick: () => root.classList.toggle("no-panel"), "aria-label": "Toggle controls" }, "Controls ", el("kbd", {}, "M")),
      el("button", { type: "button", class: "gt-btn", id: "gt-close", onclick: close, "aria-label": "Close galaxy toy" }, "Close ", el("kbd", {}, "Esc")));
    root = el("div", { id: "galaxy-toy", class: "gt", role: "dialog", "aria-modal": "true", "aria-label": "Galaxy toy" }, canvas, bar, panel, hud);
    document.body.append(root);
    inst = LunoGalaxy.create(canvas, { params, interactive: true });
    inst.start();
    document.addEventListener("keydown", onKey, true);
    root._hud = setInterval(() => { if (!root) return; hud.textContent = `${inst.active.toLocaleString("en")} particles · ${inst.fps} fps · drag to orbit · scroll to zoom`; }, 600);
    setTimeout(() => { const c = document.getElementById("gt-close"); if (c) c.focus(); }, 60);
    const obs = new MutationObserver(() => { if (!document.getElementById("galaxy-toy")) { clearInterval(root && root._hud); obs.disconnect(); } });
    obs.observe(document.body, { childList: true });
  }
  function $(id) { return document.getElementById(id); }
  window.GalaxyToy = { open, close, isOpen: () => !!root, get instance() { return inst; } };
})();
