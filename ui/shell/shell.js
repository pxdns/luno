"use strict";
let S = null, settingsOpen = false;
const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl";
const folderClosed = new Set();       // folder ids the user collapsed (open by default)

// ---------- helpers ----------
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids) if (k !== "" && k != null) e.append(k);
  return e;
}
const ic = (name, size = 16) => iconNode(name, size, Appearance.A.customIcons);
const space = () => S.spaces.find((s) => s.id === S.space);
const activeTab = () => { const s = space(); return s && s.tabs.find((t) => t.id === s.active); };
function toast(m, kind) { const t = $("toast"); t.textContent = m; t.className = "show " + (kind || ""); clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = ""), 3200); }
async function post(op) {
  const r = await fetch("/api/do", { method: "POST", headers: { "content-type": "application/json", "x-luno": "1" }, body: JSON.stringify(op) });
  return r.json();
}
// Run several ops in order; stop at the first error; render the final state once.
async function chain(ops) {
  let last = null;
  for (const op of ops) { last = await post(op); if (last.error) { toast(last.error); if (S) { await refresh(); } return false; } }
  if (last) { S = last; render(); }
  return true;
}
async function api(op) { const j = await post(op); if (j.error) { toast(j.error); return false; } S = j; render(); return true; }
async function refresh() { S = await (await fetch("/api/state")).json(); render(); }
const hostOf = (u) => { try { return new URL(u).host || u; } catch { return u; } };
function tabLabel(t) {
  if (t.terminal) return "Terminal";
  if (t.title) return t.title;
  if (t.url === "about:newtab") return "New Tab";
  if (t.url.startsWith("file://")) return decodeURIComponent(t.url.split("/").pop()) || t.url;
  return hostOf(t.url);
}
function favRef(t) { return t.terminal ? "terminal" : t.url === "about:newtab" ? "sparkle" : t.url.startsWith("file://") ? "file" : "globe"; }

// ---------- menus & dialogs ----------
const ui = {
  closeMenu() { $("menu-root").replaceChildren(); document.removeEventListener("mousedown", ui._outside, true); },
  menu(x, y, items, label) {
    ui.closeMenu();
    const m = el("div", { class: "menu", role: "menu", "aria-label": label || "Menu" });
    for (const it of items) {
      if (it === "-") { m.append(el("hr")); continue; }
      if (it.label && it.header) { m.append(el("div", { class: "menu-label" }, it.label)); continue; }
      m.append(el("button", { type: "button", role: "menuitem", class: it.danger ? "danger" : "", ...(it.disabled ? { disabled: "" } : {}), onclick: () => { ui.closeMenu(); it.run && it.run(); } }, el("span", { class: "ic" }, it.icon ? ic(it.icon, 16) : ""), el("span", {}, it.label), el("span", { class: "kb" }, it.kbd || "")));
    }
    $("menu-root").append(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + "px";
    m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + "px";
    const btns = [...m.querySelectorAll("button:not(:disabled)")]; btns[0] && btns[0].focus();
    m.onkeydown = (e) => {
      const i = btns.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { btns[(i + 1) % btns.length].focus(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { btns[(i - 1 + btns.length) % btns.length].focus(); e.preventDefault(); }
      else if (e.key === "Escape") { ui.closeMenu(); e.stopPropagation(); }
    };
    ui._outside = (e) => { if (!m.contains(e.target)) ui.closeMenu(); };
    setTimeout(() => document.addEventListener("mousedown", ui._outside, true));
  },
  popover(anchor, node) {
    const r = anchor.getBoundingClientRect();
    ui.menu(r.left, r.bottom + 6, [], "Details");
    const m = $("menu-root").firstChild; m.classList.add("popover"); m.setAttribute("role", "dialog"); m.append(node);
    m.style.left = Math.max(4, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + "px";
  },
  menuAt(button, items, label) { const r = button.getBoundingClientRect(); ui.menu(r.left, r.bottom + 4, items, label); },
  dialog({ title, body, fields = [], ok = "OK", onok, danger, extra }) {
    const root = $("dialog-root"); const prev = document.activeElement;
    const close = () => { root.replaceChildren(); prev && prev.focus && prev.focus(); };
    const err = el("div", { class: "err", role: "alert" });
    const inputs = {};
    const form = el("form", { class: "dialog", role: "dialog", "aria-modal": "true", "aria-label": title, onsubmit: async (e) => {
      e.preventDefault();
      const vals = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
      if (extra) Object.assign(vals, extra.values());
      try { const r = await (onok && onok(vals)); if (r === false) return; close(); } catch (x) { err.textContent = x.message; }
    } }, el("h3", {}, title), body ? el("p", {}, body) : "");
    for (const f of fields) {
      const inp = f.textarea ? el("textarea", { id: "f-" + f.name, spellcheck: "false", placeholder: f.placeholder || "" }) : el("input", { type: "text", id: "f-" + f.name, maxlength: String(f.max || 80), autocomplete: "off", spellcheck: "false" });
      inp.value = f.value || ""; inputs[f.name] = inp;
      form.append(el("div", { class: "field" }, el("label", { for: "f-" + f.name }, f.label), inp));
    }
    if (extra) form.append(extra.node);
    form.append(err, el("div", { class: "btns" }, el("button", { type: "button", class: "btn", onclick: close }, "Cancel"), el("button", { type: "submit", class: "btn " + (danger ? "danger" : "primary") }, ok)));
    form.onkeydown = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      else if (e.key === "Tab") { const f = [...form.querySelectorAll("input,textarea,button:not(:disabled)")]; const i = f.indexOf(document.activeElement); const n = f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]; n.focus(); e.preventDefault(); }
    };
    const ov = el("div", { class: "overlay", onmousedown: (e) => e.target === ov && close() }, form);
    root.replaceChildren(ov);
    const first = form.querySelector("input,textarea") || form.querySelector("button[type=submit]"); first.focus(); first.select && first.select();
    return { close, err };
  },
  iconPicker(anchor, current, onpick) {
    const items = el("div", { class: "grid" });
    const add = (ref, label) => items.append(el("button", { type: "button", title: label, "aria-label": label, "aria-pressed": String(ref === current), onclick: () => { ui.closeMenu(); onpick(ref); } }, ic(ref, 17)));
    ICON_NAMES.forEach((n) => add(n, n));
    Appearance.A.customIcons.forEach((c) => add("custom:" + c.id, c.name));
    const foot = el("div", { class: "foot" }, el("button", { type: "button", onclick: () => { ui.closeMenu(); ui.svgDialog(() => { Appearance.apply(); render(); }); } }, "Add custom SVG…"));
    const r = anchor.getBoundingClientRect();
    ui.menu(r.left, r.bottom + 4, [], "Icons");
    const m = $("menu-root").firstChild; m.classList.add("picker"); m.append(items, foot);
    const b = m.getBoundingClientRect(); m.style.left = Math.max(4, Math.min(r.left, innerWidth - b.width - 4)) + "px"; m.style.top = Math.max(4, Math.min(r.bottom + 4, innerHeight - b.height - 4)) + "px";
  },
  svgDialog(done) {
    const prev = el("div", { class: "svg-preview" }, el("span", { class: "dim small" }, "Preview appears here"));
    let spec = null;
    const d = ui.dialog({ title: "Add custom icon", body: "Paste SVG markup. Only shapes are kept (path, circle, rect, line, polygon…); scripts, images, styles and external references are removed, and colors follow the theme.",
      fields: [{ name: "name", label: "Name", value: "My icon", max: 30 }, { name: "svg", label: "SVG", textarea: true, placeholder: '<svg viewBox="0 0 24 24"><path d="M12 3l9 18H3z"/></svg>' }],
      extra: { node: prev, values: () => ({}) }, ok: "Add icon",
      onok: (v) => {
        const r = sanitizeSvg(v.svg); if (!r.ok) { d.err.textContent = r.error; return false; }
        Appearance.A.customIcons.push({ id: Math.random().toString(36).slice(2, 10), name: v.name.trim() || "Icon", svg: v.svg, spec: r.spec });
        return Appearance.save().then(() => { done && done(); });
      } });
    const ta = document.getElementById("f-svg");
    ta.addEventListener("input", () => { const r = sanitizeSvg(ta.value); prev.replaceChildren(); if (r.ok) { prev.append(el("span", { class: "icon-tile" }, customIcon(r.spec, 22)), el("span", { class: "dim small" }, "Looks good")); d.err.textContent = ""; } else prev.append(el("span", { class: "dim small" }, ta.value.trim() ? r.error : "Preview appears here")); });
  },
  spaceDialog(existing, renameOnly) {
    const colors = SPACE_COLORS; let color = existing ? existing.color : colors[S.spaces.length % colors.length]; let icon = existing ? existing.icon : SPACE_ICONS[(S.spaces.length * 5 + 1) % SPACE_ICONS.length];
    const sw = el("div", { class: "swatches", role: "radiogroup", "aria-label": "Space color" });
    const grid = el("div", { class: "icon-grid", role: "group", "aria-label": "Space icon" });
    const paintSw = () => { sw.replaceChildren(...colors.map((c) => { const b = el("button", { type: "button", class: "swatch", role: "radio", "aria-checked": String(c === color), "aria-label": c, onclick: () => { color = c; grid.style.setProperty("--space", c); grid.style.setProperty("--on-space", C.on(c)); paintSw(); paintIc(); } }); b.style.background = c; return b; })); };
    const paintIc = () => grid.replaceChildren(...[...SPACE_ICONS, ...Appearance.A.customIcons.map((c) => "custom:" + c.id)].map((n) => el("button", { type: "button", title: n, "aria-label": n, "aria-pressed": String(n === icon), onclick: () => { icon = n; paintIc(); } }, ic(n, 17))));
    grid.style.setProperty("--space", color); grid.style.setProperty("--on-space", C.on(color)); paintSw(); paintIc();
    const node = el("div", {}, el("div", { class: "field" }, el("label", {}, "Color"), sw), el("div", { class: "field" }, el("label", {}, "Icon"), grid));
    ui.dialog({ title: existing ? (renameOnly ? "Rename Space" : "Edit Space") : "New Space", fields: [{ name: "name", label: "Name", value: existing ? existing.name : "", max: 40 }], extra: { node, values: () => ({}) }, ok: existing ? "Save" : "Create Space",
      onok: async (v) => {
        const name = v.name.trim(); if (!name) throw new Error("Give the Space a name");
        if (existing) { if (name !== existing.name && !(await api({ op: "rename_space", space: existing.id, name }))) return false; return api({ op: "space_style", space: existing.id, color, icon }); }
        return api({ op: "new_space", name, color, icon });
      } });
  },
};

// ---------- rendering ----------
function tabCtxItems(t, s) {
  const items = [
    { label: "Duplicate", icon: "layers", run: () => api({ op: "duplicate", tab: t.id }) },
    { label: t.pinned ? "Unpin" : "Pin to top", icon: "pin", run: () => api({ op: "pin", tab: t.id, pinned: !t.pinned }) },
    { label: "Sleep tab", icon: "moon", disabled: t.state === "sleeping", run: () => api({ op: "sleep", tab: t.id }) },
    "-",
  ];
  if (s.folders.length) {
    items.push({ label: "Move to folder", header: true });
    s.folders.forEach((f) => items.push({ label: f.name, icon: "folder", disabled: t.folder === f.id, run: () => api({ op: "to_folder", tab: t.id, folder: f.id }) }));
    if (t.folder !== null) items.push({ label: "Remove from folder", icon: "x", run: () => api({ op: "to_folder", tab: t.id, folder: null }) });
    items.push("-");
  }
  items.push({ label: "Close tab", icon: "x", kbd: `${MOD} W`, danger: true, run: () => api({ op: "close", tab: t.id }) });
  return items;
}

let dragId = null, spaceDrag = null, lastSpace = null;
function showPinZone(t) {
  let z = document.getElementById("pin-drop");
  if (!z) { z = el("div", { id: "pin-drop", "aria-hidden": "true" }, "Drop here to pin"); document.body.append(z); }
  const anchor = $("new-tab").getBoundingClientRect();
  Object.assign(z.style, { left: anchor.left + "px", top: anchor.top + "px", width: anchor.width + "px", height: anchor.height + "px" });
  z.classList.toggle("show", !t.pinned && !space().tabs.some((x) => x.pinned));
  z.ondragover = (e) => { e.preventDefault(); z.classList.add("over"); };
  z.ondragleave = () => z.classList.remove("over");
  z.ondrop = async (e) => { e.preventDefault(); const id = dragId; z.classList.remove("over", "show"); document.body.classList.remove("dragging-tab"); if (id != null) await chain([{ op: "pin", tab: id, pinned: true }]); };
}
function clearDrop() { document.querySelectorAll(".drop-before,.drop-after,.drop-target").forEach((e) => e.classList.remove("drop-before", "drop-after", "drop-target")); }
async function dropOnTab(id, targetId, after) {
  const s = space(); if (id == null || id === targetId) return;
  const dragged = s.tabs.find((t) => t.id === id), target = s.tabs.find((t) => t.id === targetId);
  if (!dragged || !target) return;
  const ops = [];
  if (dragged.pinned !== target.pinned) ops.push({ op: "pin", tab: id, pinned: target.pinned });
  if (dragged.folder !== target.folder) ops.push({ op: "to_folder", tab: id, folder: target.folder });
  const rest = s.tabs.filter((t) => t.id !== id);
  ops.push({ op: "move", tab: id, index: rest.findIndex((t) => t.id === targetId) + (after ? 1 : 0) });
  await chain(ops);
}
function renderTab(t, s, inPinned) {
  const row = el("div", { class: `tab st-${t.state} ${s.active === t.id ? "active" : ""} ${t.loading ? "loading" : ""}`, role: "listitem", tabindex: "0", draggable: "true", "aria-current": s.active === t.id ? "true" : "false", "data-tab": t.id, "data-state": t.state, "data-pinned": String(t.pinned), title: `${tabLabel(t)}\n${t.url}`,
    onclick: () => api({ op: "focus", tab: t.id }),
    onauxclick: (e) => { if (e.button === 1) api({ op: "close", tab: t.id }); },
    oncontextmenu: (e) => { e.preventDefault(); ui.menu(e.clientX, e.clientY, tabCtxItems(t, s), "Tab actions"); },
    onkeydown: (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); api({ op: "focus", tab: t.id }); }
      else if (e.key === "Delete") api({ op: "close", tab: t.id });
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { const all = [...document.querySelectorAll("#panel .tab")]; const n = all[all.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)]; if (n) { n.focus(); e.preventDefault(); } }
    },
    ondragstart: (e) => { dragId = t.id; document.body.classList.add("dragging-tab"); showPinZone(t); e.dataTransfer.setData("text/plain", String(t.id)); e.dataTransfer.effectAllowed = "move"; setTimeout(() => row.classList.add("dragging"), 0); },
    ondragend: () => { dragId = null; document.body.classList.remove("dragging-tab"); row.classList.remove("dragging"); clearDrop(); },
    ondragover: (e) => { if (dragId == null || dragId === t.id) return; e.preventDefault(); e.stopPropagation(); clearDrop(); const r = row.getBoundingClientRect(); const after = inPinned ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2; row.classList.add(after ? "drop-after" : "drop-before"); },
    ondrop: (e) => { e.preventDefault(); e.stopPropagation(); const after = row.classList.contains("drop-after"); clearDrop(); document.body.classList.remove("dragging-tab"); dropOnTab(dragId, t.id, after); } },
    el("span", { class: "fav" }, ic(favRef(t), 16)),
    inPinned ? el("span", { class: "pin-label" }, tabLabel(t)) : "",
    el("span", { class: "t-title" }, tabLabel(t)),
    t.state === "sleeping" ? el("span", { class: "zz", title: "Sleeping", "aria-label": "Sleeping" }, ic("moon", 12)) : "",
    el("button", { type: "button", class: "t-close", title: "Close tab", "aria-label": `Close ${tabLabel(t)}`, tabindex: "-1", onclick: (e) => { e.stopPropagation(); api({ op: "close", tab: t.id }); } }, ic("x", 13)));
  return row;
}

function renderRail() {
  const list = $("space-list"); list.replaceChildren();
  S.spaces.forEach((x, i) => {
    const b = el("button", { type: "button", class: "space-btn", role: "tab", draggable: "true",
      ondragstart: (e) => { spaceDrag = x.id; e.dataTransfer.setData("text/plain", "space:" + x.id); e.dataTransfer.effectAllowed = "move"; setTimeout(() => b.classList.add("dragging"), 0); },
      ondragend: () => { spaceDrag = null; b.classList.remove("dragging"); clearDrop(); },
      ondragover: (e) => { if (spaceDrag == null || spaceDrag === x.id) return; e.preventDefault(); clearDrop(); const r = b.getBoundingClientRect(); b.classList.add(e.clientY > r.top + r.height / 2 ? "drop-after" : "drop-before"); },
      ondrop: (e) => { e.preventDefault(); const after = b.classList.contains("drop-after"), id = spaceDrag; clearDrop(); const rest = S.spaces.filter((q) => q.id !== id); api({ op: "move_space", space: id, index: rest.findIndex((q) => q.id === x.id) + (after ? 1 : 0) }); }, "aria-selected": String(x.id === S.space), "data-space": x.id, title: `${x.name}${i < 9 ? `  (Ctrl+${i + 1})` : ""}`, "aria-label": `Space ${x.name}${x.locked ? " (locked)" : ""}`,
      onclick: () => api({ op: "switch_space", space: x.id }),
      onkeydown: (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { const all = [...document.querySelectorAll("#space-list .space-btn")]; const n = all[all.indexOf(b) + (e.key === "ArrowDown" ? 1 : -1)]; if (n) { n.focus(); e.preventDefault(); } } },
      oncontextmenu: (e) => { e.preventDefault(); spaceMenu(e.clientX, e.clientY, x); } },
      ic(x.icon, 19), i < 9 ? el("span", { class: "num", "aria-hidden": "true" }, String(i + 1)) : "", x.locked ? el("span", { class: "lock" }, ic("lock", 8)) : "");
    b.style.setProperty("--c", x.color); b.style.setProperty("--on-c", C.on(x.color));
    list.append(b);
  });
}
function spaceMenu(x, y, sp) {
  const idx = S.spaces.findIndex((q) => q.id === sp.id), only = S.spaces.length <= 1;
  ui.menu(x, y, [
    { label: "Rename…", icon: "pencil", run: () => ui.spaceDialog(sp, true) },
    { label: "Change icon & color…", icon: "palette", run: () => ui.spaceDialog(sp) },
    { label: "Duplicate", icon: "copy", disabled: sp.locked, run: () => api({ op: "duplicate_space", space: sp.id }) },
    "-",
    { label: "Move up", icon: "up", disabled: idx === 0, run: () => api({ op: "move_space", space: sp.id, index: idx - 1 }) },
    { label: "Move down", icon: "down", disabled: idx === S.spaces.length - 1, run: () => api({ op: "move_space", space: sp.id, index: idx + 1 }) },
    "-",
    { label: "New folder…", icon: "folder", disabled: sp.locked, run: () => spaceMenuAction("folder", sp) },
    { label: sp.locked ? "Unlock Space" : "Lock Space", icon: "lock", run: () => api({ op: sp.locked ? "unlock_space" : "lock_space", space: sp.id }) },
    { label: "Appearance for this Space…", icon: "palette", run: () => openSettings() },
    "-",
    { label: only ? "Archive Space (can’t archive the last one)" : "Archive Space", icon: "archive", danger: true, disabled: only, run: () => api({ op: "archive_space", space: sp.id }) },
  ], `${sp.name} options`);
}

function renderPanel(s) {
  const tile = $("space-tile"); tile.replaceChildren(ic(s.icon, 18));
  $("space-name").textContent = s.name;
  const sleeping = s.tabs.filter((t) => t.state === "sleeping").length;
  $("space-meta").textContent = s.locked ? "Locked" : `${s.tabs.length} ${s.tabs.length === 1 ? "tab" : "tabs"}${sleeping ? ` · ${sleeping} asleep` : ""}`;
  const pinned = $("pinned"), list = $("tabs");
  pinned.replaceChildren(); list.replaceChildren();
  if (s.locked) {
    list.append(el("div", { class: "panel-empty" }, el("div", { class: "msg-icon", style: "margin-bottom:8px" }, ic("lock", 18)), el("strong", {}, "This Space is locked"), el("p", { class: "meta" }, "Its tabs are hidden and unavailable to agents."), el("button", { class: "btn", style: "margin-top:10px", onclick: () => api({ op: "unlock_space", space: s.id }) }, "Unlock")));
    return;
  }
  const pins = s.tabs.filter((t) => t.pinned);
  if (pins.length) pinned.append(el("div", { class: "section-label first", style: "grid-column:1/-1" }, "Pinned", el("span", { class: "n" }, String(pins.length))));
  pins.forEach((t) => pinned.append(renderTab(t, s, true)));
  const loose = s.tabs.filter((t) => !t.pinned);
  if (loose.length) list.append(el("div", { class: `section-label ${pins.length ? "" : "first"}` }, "Tabs", el("span", { class: "n" }, String(loose.length))));
  for (const f of s.folders) {
    const inF = loose.filter((t) => t.folder === f.id), open = !folderClosed.has(f.id);
    const head = el("button", { type: "button", class: "folder-head", "aria-expanded": String(open), "data-folder": f.id,
      onclick: () => { open ? folderClosed.add(f.id) : folderClosed.delete(f.id); renderPanel(s); },
      ondragover: (e) => { if (dragId == null) return; e.preventDefault(); e.stopPropagation(); clearDrop(); head.classList.add("drop-target"); },
      ondrop: async (e) => { e.preventDefault(); e.stopPropagation(); clearDrop(); const id = dragId, t = s.tabs.find((x) => x.id === id); if (!t) return; folderClosed.delete(f.id); await chain([...(t.pinned ? [{ op: "pin", tab: id, pinned: false }] : []), { op: "to_folder", tab: id, folder: f.id }]); } },
      el("span", { class: "chev" }, ic("chevron", 13)), ic(Appearance.A.icons.folder, 15), el("span", {}, f.name), el("span", { class: "count" }, String(inF.length)));
    const body = el("div", { class: "folder-body" }); inF.forEach((t) => body.append(renderTab(t, s)));
    list.append(el("div", { class: `folder ${open ? "open" : ""}` }, head, body));
  }
  loose.filter((t) => t.folder === null).forEach((t) => list.append(renderTab(t, s)));
  if (!s.tabs.length) list.append(el("div", { class: "panel-empty" }, "No tabs in this Space."));
  renderFoot(s);
  // drop zones
  pinned.ondragover = (e) => { if (dragId == null) return; e.preventDefault(); clearDrop(); pinned.classList.add("drop-target"); };
  pinned.ondrop = async (e) => { e.preventDefault(); clearDrop(); const id = dragId; const t = s.tabs.find((x) => x.id === id); if (t && !t.pinned) await chain([{ op: "pin", tab: id, pinned: true }]); };
  list.ondragover = (e) => { if (dragId == null) return; e.preventDefault(); clearDrop(); list.classList.add("drop-target"); };
  list.ondrop = async (e) => { e.preventDefault(); clearDrop(); const id = dragId, t = s.tabs.find((x) => x.id === id); if (!t) return; await chain([...(t.pinned ? [{ op: "pin", tab: id, pinned: false }] : []), ...(t.folder !== null ? [{ op: "to_folder", tab: id, folder: null }] : []), { op: "move", tab: id, index: s.tabs.length }]); };
}

function renderFoot(s) {
  const f = $("panel-foot"); f.replaceChildren();
  const b = (icon, label, fn, dis) => el("button", { type: "button", class: "ghost", title: label, "aria-label": label, ...(dis ? { disabled: "" } : {}), onclick: fn }, ic(icon, 16));
  const asleep = s.tabs.filter((t) => t.state === "sleeping").length;
  f.append(
    b("folder", "New folder", () => spaceMenuAction("folder", s)),
    b("undo", "Reopen closed tab", () => api({ op: "reopen" })),
    b("moon", "Sleep other tabs", () => api({ op: "sleep_others" }), s.tabs.length < 2),
    el("span", { class: "stat" }, `${s.tabs.length} open${asleep ? ` · ${asleep} asleep` : ""}`));
}
function spaceMenuAction(kind, sp) {
  if (kind === "folder") ui.dialog({ title: "New folder", fields: [{ name: "name", label: "Name", max: 40 }], ok: "Create", onok: async (v) => { if (!v.name.trim()) throw new Error("Give the folder a name"); if (sp.id !== S.space) await api({ op: "switch_space", space: sp.id }); return api({ op: "new_folder", name: v.name.trim() }); } });
}

const fmtBytes = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
// A checksum's "sigil": a mirrored 6x6 pattern and hue derived from the digest, so two files can be compared at a glance.
function sigil(hex, px) {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 6 6"); svg.setAttribute("width", px); svg.setAttribute("height", px); svg.setAttribute("class", "sigil"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("shape-rendering", "crispEdges");
  const hue = Math.round(parseInt(hex.slice(0, 2), 16) / 255 * 360), hue2 = (hue + 40 + (parseInt(hex.slice(2, 4), 16) % 80)) % 360;
  const bg = document.createElementNS(NS, "rect"); bg.setAttribute("width", 6); bg.setAttribute("height", 6); bg.setAttribute("fill", `hsl(${hue} 35% 18%)`); svg.append(bg);
  for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) {
    const nib = parseInt(hex[4 + r * 3 + c], 16), on = nib & 8; if (!on) continue;
    for (const x of [c, 5 - c]) { const q = document.createElementNS(NS, "rect"); q.setAttribute("x", x); q.setAttribute("y", r); q.setAttribute("width", 1); q.setAttribute("height", 1); q.setAttribute("fill", `hsl(${nib & 4 ? hue : hue2} 80% ${55 + (nib & 3) * 6}%)`); svg.append(q); }
  }
  return svg;
}
function dlNode() {
  const list = (S && S.downloads) || [];
  const urlIn = el("input", { type: "text", placeholder: "Paste a link to download", "aria-label": "Address to download", id: "dl-url" });
  const go = async () => { const u = urlIn.value.trim(); if (!u) return; if (await api({ op: "download", url: u })) { urlIn.value = ""; setTimeout(dlTick, 150); } };
  urlIn.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
  const rows = list.map((d) => {
    const pct = d.total ? Math.min(100, Math.round((d.bytes / d.total) * 100)) : null;
    const base = d.state === "running" && /^https?:/.test(d.name) ? (d.name.split("?")[0].split("/").pop() || "") : d.name;
    const ext = /^[A-Za-z0-9]{1,4}$/.test(base.split(".").pop()) && base.includes(".") ? base.split(".").pop() : "···";
    const meta = d.state === "running" ? `${fmtBytes(d.bytes)}${d.total ? ` of ${fmtBytes(d.total)} · ${pct}%` : ""}` : d.state === "done" ? `${fmtBytes(d.bytes)} · saved` : d.state === "cancelled" ? "Cancelled" : d.error;
    const tile = el("div", { class: "dl-tile", "aria-hidden": "true" }, el("div", { class: `dl-fill${d.state === "running" && pct === null ? " ind" : ""}`, style: d.state === "running" && pct !== null ? `--lvl:${pct}%` : "" }),
      el("span", { class: "dl-ext" }, d.state === "failed" ? "!" : ext));
    const body = [
      el("div", { class: "dl-top" }, el("div", { class: "dl-name", title: d.state === "done" ? d.path : d.url }, d.name),
        d.state === "running" ? el("button", { class: "dl-x", type: "button", "aria-label": `Cancel ${d.name}`, title: "Cancel", onclick: async () => { await api({ op: "cancel_download", id: d.id }); dlTick(true); } }, ic("x", 12)) : ""),
      el("div", { class: "dl-meta" }, meta)];
    if (d.state === "running") body.push(el("div", { role: "progressbar", "aria-label": `Downloading ${d.name}`, "aria-valuenow": pct ?? "", "aria-valuemin": "0", "aria-valuemax": "100", class: "sr-only" }));
    if (d.state === "done") {
      body.push(el("div", { class: "dl-seal" }, d.sha256 ? sigil(d.sha256, 30) : "",
        d.sha256 ? el("span", { class: "mono", title: d.sha256 }, el("em", {}, "SHA-256"), `${d.sha256.slice(0, 8)}…${d.sha256.slice(-6)}`) : el("span", { class: "mono" }, "Computing SHA-256…"),
        d.sha256 ? el("button", { class: "dl-b", type: "button", style: "height:24px;padding:0 9px;font-size:11px", onclick: async () => { try { await navigator.clipboard.writeText(d.sha256); toast("SHA-256 copied"); } catch { toast("Couldn’t copy"); } } }, "Copy") : ""));
      if (d.sha256) {
        const slot = el("span", { class: "slot", title: "Pattern of the checksum you paste. It should look identical to the file’s." });
        if (d.verified === true) { slot.append(sigil(d.sha256, 24)); slot.className = "slot hit"; }
        const hin = el("input", { type: "text", class: "dl-hash", placeholder: "Paste expected SHA-256", "aria-label": `Expected SHA-256 for ${d.name}`, spellcheck: "false", autocomplete: "off" });
        const parse = () => (hin.value.match(/(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/) || [""])[0].toLowerCase();
        hin.oninput = () => { const h = parse(); slot.replaceChildren(h ? sigil(h, 24) : ""); slot.className = "slot" + (h ? (h === d.sha256 ? " hit" : " hit miss") : ""); };
        const check = async () => { if (hin.value.trim()) { await api({ op: "verify_download", id: d.id, hash: hin.value }); dlTick(true); } };
        hin.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); check(); } };
        body.push(el("div", { class: "dl-check" }, slot, hin, el("button", { class: "dl-b", type: "button", style: "height:28px;padding:0 10px", onclick: check }, "Check")));
      }
      if (d.verified === true) body.push(el("div", { class: "dl-ok", role: "status" }, "Matches the checksum you pasted. The file is intact."));
      if (d.verified === false) body.push(el("div", { class: "dl-bad", role: "alert" }, "Does NOT match. The file differs from what the publisher signed off on. Don’t open it."));
    }
    return el("div", { class: `dl dl-${d.state}`, "data-state": d.state, "data-id": d.id }, tile, el("div", { class: "dl-body" }, ...body));
  });
  const nRun = list.filter((d) => d.state === "running").length;
  const node = el("div", { id: "dl-pop" }, el("h4", {}, "Downloads", el("small", {}, nRun ? `${nRun} in progress` : list.length ? `${list.length} total` : "")),
    el("div", { class: "dl-add" }, urlIn, el("button", { class: "dl-b", type: "button", onclick: go }, "Download")),
    rows.length ? el("div", { class: "dl-list" }, ...rows) : el("div", { class: "dl-empty" }, ic("download", 26), el("p", {}, "Nothing downloaded yet."), el("p", {}, "Files that aren’t web pages land here, saved to your Downloads folder.")),
    list.some((d) => d.state !== "running") ? el("div", { class: "dl-foot" }, el("span", {}, "Matching patterns mean matching files."), el("button", { class: "dl-b dl-clear", type: "button", style: "height:24px;padding:0 9px;font-size:11px", onclick: async () => { await api({ op: "clear_downloads" }); dlTick(true); } }, "Clear finished")) : "");
  return node;
}
function dlRing() {
  const run = (S.downloads || []).filter((d) => d.state === "running"), b = $("downloads");
  b.classList.toggle("busy", run.length > 0);
  const tot = run.reduce((a, d) => a + (d.total || 0), 0), got = run.reduce((a, d) => a + (d.total ? d.bytes : 0), 0);
  b.classList.toggle("indet", run.length > 0 && !tot);
  b.style.setProperty("--dl-p", tot ? `${Math.round((got / tot) * 360)}deg` : "0deg");
}
async function dlTick(force) {
  clearTimeout(window.__dlPoll);
  const pop = $("dl-pop");
  const busy = S && (S.downloads || []).some((d) => d.state === "running");
  if (!busy && !pop) return;
  S = await (await fetch("/api/state")).json();
  const p2 = $("dl-pop");
  const typing = p2 && [...p2.querySelectorAll(".dl-hash")].some((i) => i.value || document.activeElement === i);
  if (p2 && !(typing && !force && !S.downloads.some((d) => d.state === "running"))) { const keep = p2.querySelector("#dl-url")?.value || ""; const f = document.activeElement?.id === "dl-url"; const n = dlNode(); p2.replaceChildren(...n.childNodes); const i = p2.querySelector("#dl-url"); if (i) { i.value = keep; if (f) i.focus(); } }
  dlRing();
  if (S.downloads.some((d) => d.state === "running") || $("dl-pop")) window.__dlPoll = setTimeout(dlTick, 500);
}
function render(light) {
  const s = space();
  Appearance.apply(s);
  if (lastSpace !== null && lastSpace !== s.id) { const p = $("panel"); p.classList.remove("switching"); void p.offsetWidth; p.classList.add("switching"); }
  lastSpace = s.id;
  document.title = `${s.name} — luno`;
  renderRail(); renderPanel(s);
  const t = activeTab(), A = Appearance.A.icons;
  const setIcon = (id, ref, size = 17) => { const b = $(id); b.replaceChildren(ic(ref, size)); };
  setIcon("collapse", "panel"); setIcon("back", "back"); setIcon("forward", "forward"); setIcon("reload", "reload");
  setIcon("downloads", "download"); dlRing(); setIcon("extensions", "puzzle"); setIcon("cmdk", A.cmdk); setIcon("split", A.split); setIcon("blocker", A.blocker); setIcon("terminal", A.terminal);
  setIcon("add-space", "plus"); setIcon("open-settings", A.settings, 18); setIcon("space-menu", "more"); setIcon("palette-icon", "search");
  $("new-tab").replaceChildren(ic("plus", 15), "New Tab", el("kbd", {}, `${MOD} T`));
  $("back").disabled = !t || !t.canBack; $("forward").disabled = !t || !t.canForward; $("reload").disabled = !t || t.terminal;
  $("split").classList.toggle("on", !!s.split); $("split").setAttribute("aria-pressed", String(!!s.split));
  $("omni-icon").replaceChildren(ic(!t ? "search" : t.terminal ? "terminal" : t.url.startsWith("file://") ? "file" : t.url === "about:newtab" ? "sparkle" : "globe", 15));
  const view = t && S.views[String(t.id)]; $("omni-icon").classList.toggle("warn", !!view && view.kind === "error");
  if (document.activeElement !== $("omni")) $("omni").value = !t ? "" : t.terminal ? "luno://terminal" : t.url === "about:newtab" ? "" : t.url;
  $("omni").disabled = !t || t.terminal;
  $("blocker").setAttribute("aria-pressed", String(S.blocker));
  $("blocker").title = S.blocker ? "Content blocker: on (not connected to a network stack yet)" : "Content blocker: off";
  $("open-settings").classList.toggle("on", settingsOpen);
  $("content").hidden = settingsOpen; $("settings").hidden = !settingsOpen;
  if (!settingsOpen) renderContent(s);
}

function renderContent(s) {
  const c = $("content"); c.replaceChildren();
  if (s.locked) { c.className = "content"; c.append(el("div", { class: "pane" }, el("div", { class: "msg" }, el("div", { class: "msg-icon" }, ic("lock", 20)), el("h2", {}, "Space locked"), el("p", {}, "Unlock this Space from the sidebar to see its tabs.")))); return; }
  const split = s.split;
  const ids = split ? split.panes : (s.active == null ? [] : [s.active]);
  c.className = "content " + (split ? ({ horizontal: "h", vertical: "v", grid: "g" })[split.orientation] : "");
  if (!ids.length) { c.append(el("div", { class: "pane" }, el("div", { class: "msg" }, el("div", { class: "msg-icon" }, ic("plus", 20)), el("h2", {}, "No tabs"), el("p", {}, "Press Ctrl+T to open one.")))); return; }
  for (const id of ids) {
    const tab = s.tabs.find((t) => t.id === id);
    const pane = el("div", { class: `pane ${split && id === s.active ? "focused-pane" : ""}`, "data-pane": id, onclick: () => split && id !== s.active && api({ op: "focus", tab: id }) });
    if (split) pane.append(el("span", { class: "pane-label" }, tabLabel(tab)));
    pane.append(renderView(tab, S.views[String(id)], s));
    c.append(pane);
  }
}

function renderView(tab, v, s) {
  const note = (icon, title, ...ps) => el("div", { class: "msg" }, el("div", { class: "msg-icon" }, ic(icon, 20)), el("h2", {}, title), ...ps.map((p) => el("p", {}, p)));
  if (!v) return note("file", "No view");
  if (v.kind === "newtab") {
    const src = Appearance.wallpaperFor(s, S);
    const clock = el("div", { class: "clock" }, "");
    const tick = () => { clock.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };
    tick(); const iv = setInterval(() => { if (!clock.isConnected) clearInterval(iv); else tick(); }, 10000);
    const input = el("input", { type: "text", placeholder: "Search or enter a file path", "aria-label": "Open", spellcheck: "false", autocomplete: "off" });
    const X = window.LunoExtras, NT = Appearance.A.newtab;
    const form = el("form", { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) api({ op: "navigate", tab: tab.id, url: input.value }); } }, input);
    const nt = el("div", { class: `newtab ${src ? "" : "plain"}` }, el("div", { class: "nt-main" }, NT.clock ? clock : "", el("div", { class: "hint" }, ic(s.icon, 15), s.name), form, X.tiles(tab)), X.customizeButton());
    if (src) {
      const url = Appearance.wpUrl(src);
      nt.style.backgroundImage = `url(${url})`;
      const min = Appearance.A.wallpaper.dim; nt.style.setProperty("--dim-a", Math.max(min, 0.3));
      Appearance.avgLum(url).then((L) => nt.style.setProperty("--dim-a", Math.max(min, Appearance.requiredDim(L)))).catch(() => {});
    }
    return nt;
  }
  if (v.kind === "terminal") return note("terminal", "Terminal", "The terminal tab exists in the browser model and has its own permission, but luno has no pseudo-terminal backend yet, so no shell is attached.", "Browser-level AI agents can’t see or open this tab without the terminal capability.");
  if (v.kind === "loading") { clearTimeout(window.__loadPoll); window.__loadPoll = setTimeout(refresh, 600); return note("globe", "Loading…", "Fetching the page over the network."); }
  if (v.kind === "download") { setTimeout(dlTick, 100); return note("download", "Downloading a file", `${v.message} It is being saved to your Downloads folder. Open the downloads button in the toolbar to follow it.`); }
  if (v.kind === "error") return note("globe", "Can’t open this page", v.message);
  if (v.kind === "blank") return el("div", {});
  return el("div", { class: "reader" },
    el("div", { class: "notice" }, "Reader view — luno cannot lay out or script pages in the window yet, so this shows the page’s visible text and accessibility outline."),
    v.title ? el("h1", {}, v.title) : "", el("pre", {}, v.text.trim()),
    el("details", {}, el("summary", {}, "Accessibility outline"), el("pre", {}, v.outline)));
}

// ---------- settings ----------
function openSettings() { settingsOpen = true; render(); renderAppearance($("settings-body")); $("settings-body").scrollTop = 0; }
function closeSettings() { settingsOpen = false; if (Appearance.draft) { Appearance.draft = null; } render(); }

// ---------- command bar ----------
let paletteHits = [], paletteSel = 0, paletteSeq = 0;
const kindIcon = { action: "sparkle", toy: "sparkle", command: "command", tab: "file", space: "grid", url: "globe", setting: "gear" };
async function openPalette() { $("palette").hidden = false; $("palette-input").value = ""; await runSearch(""); $("palette-input").focus(); }
function closePalette() { $("palette").hidden = true; }
async function runSearch(q) {
  const seq = ++paletteSeq; const hits = await (await fetch("/api/search?q=" + encodeURIComponent(q))).json();
  if (seq !== paletteSeq) return;
  if (/gala|star|toy|particle|black ?hole|space ?toy/i.test(q) && window.GalaxyToy) hits.unshift({ kind: "toy", id: "galaxy", title: "Galaxy toy", subtitle: "Particle galaxy · drag to orbit" });
  hits.unshift(...window.LunoExtras.paletteHits(q));
  paletteHits = hits; paletteSel = 0; renderPalette();
}
function renderPalette() {
  const ul = $("palette-list"); ul.replaceChildren();
  paletteHits.forEach((h, i) => ul.append(el("li", { role: "option", "aria-selected": String(i === paletteSel), onclick: () => choose(i),
    onmousemove: () => { if (paletteSel !== i) { paletteSel = i; [...ul.children].forEach((c, j) => c.setAttribute("aria-selected", String(j === i))); } } },
    el("span", { class: "ic" }, ic(h.kind === "tab" ? "file" : kindIcon[h.kind] || "circle", 16)), el("span", { class: "ttl" }, h.title), el("span", { class: "sub" }, h.subtitle))));
}
async function choose(i) {
  const h = paletteHits[i]; if (!h) return; closePalette();
  if (h.run) return h.run();
  if (h.kind === "command") {
    if (h.id === "Settings") return openSettings();
    if (h.id === "NewSpace") return ui.spaceDialog();
    await api({ op: "command", name: h.id });
  } else if (h.kind === "toy") GalaxyToy.open();
  else if (h.kind === "tab") await api({ op: "focus", tab: Number(h.id) });
  else if (h.kind === "space") await api({ op: "switch_space", space: Number(h.id) });
  else if (h.kind === "url") { const t = activeTab(); if (t && !t.terminal) await api({ op: "navigate", tab: t.id, url: h.id }); else await api({ op: "new_tab" }); }
  else if (h.kind === "setting") h.title === "Appearance" ? openSettings() : toast(`${h.title} settings aren’t built yet`);
}

// ---------- wiring ----------
function wire() {
  $("new-tab").onclick = () => api({ op: "new_tab" });
  $("terminal").onclick = () => api({ op: "new_terminal" });
  $("back").onclick = () => api({ op: "back", tab: activeTab().id });
  $("forward").onclick = () => api({ op: "forward", tab: activeTab().id });
  $("reload").onclick = () => { const t = activeTab(); if (t) api({ op: "reload", tab: t.id }); else refresh(); };
  $("blocker").onclick = () => api({ op: "toggle_blocker" });
  $("cmdk").onclick = openPalette;
  $("collapse").onclick = () => $("app").classList.toggle(matchMedia("(max-width: 860px)").matches ? "open-narrow" : "collapsed");
  document.querySelectorAll("[title*='Ctrl+']").forEach((e) => e.title = e.title.replace(/Ctrl\+/g, MOD === "⌘" ? "⌘" : "Ctrl+"));
  document.querySelector(".omni-kbd").textContent = `${MOD} L`;
  $("split").onclick = () => api(space().split ? { op: "clear_split" } : { op: "command", name: "SplitView" });
  $("add-space").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const items = [{ label: "New Space…", icon: "plus", run: () => ui.spaceDialog() }];
    if (S.archived.length) { items.push("-", { label: "Restore archived", header: true }); S.archived.forEach((a) => items.push({ label: a.name, icon: a.icon, run: () => api({ op: "restore_space", space: a.id }) })); }
    ui.menu(r.right + 6, r.top, items, "Add Space");
  };
  $("omni-icon").onclick = (e) => { const t = activeTab(); const v = t && S.views[String(t.id)]; const kind = !t ? "none" : t.terminal ? "terminal" : t.url.startsWith("file://") ? "file" : t.url === "about:newtab" ? "newtab" : "remote";
    const row = (icon, k, v2) => el("div", { class: "row" }, el("span", { class: "ic" }, ic(icon, 15)), k, el("span", { class: "v" }, v2));
    const text = { terminal: ["luno built-in terminal", "Internal page. Not a website."], file: ["Local file", "This page was read from disk. It is not encrypted and has no network origin."], newtab: ["New Tab", "Internal page."], remote: ["Website", "Fetched over the network and shown as text. luno has no JavaScript or full page layout yet."], none: ["No page", ""] }[kind];
    ui.popover(e.currentTarget, el("div", {}, el("h4", {}, text[0]), el("p", {}, text[1]), el("div", { style: "height:8px" }), row("shield", "Content blocker", S.blocker ? "On" : "Off"), row("lock", "Connection", kind !== "remote" ? "Local" : t.url.startsWith("https://") ? "Encrypted (TLS)" : "Not encrypted"), row("info", "Page URL", t ? hostOf(t.url).slice(0, 22) || "—" : "—")));
  };
  $("downloads").onclick = (e) => ui.popover(e.currentTarget, dlNode());
  $("extensions").onclick = (e) => ui.popover(e.currentTarget, el("div", {}, el("h4", {}, "Extensions"), el("p", {}, "Extensions aren’t supported yet. WebExtensions are on the roadmap.")));
  $("open-settings").onclick = () => (settingsOpen ? closeSettings() : openSettings());
  $("close-settings").onclick = closeSettings;
  $("brand").onclick = () => api({ op: "new_tab" });
  $("space-menu").onclick = (e) => spaceMenu(e.currentTarget.getBoundingClientRect().left, e.currentTarget.getBoundingClientRect().bottom + 4, space());
  $("omni-form").onsubmit = (e) => { e.preventDefault(); const t = activeTab(); if (t && $("omni").value.trim()) { api({ op: "navigate", tab: t.id, url: $("omni").value }); $("omni").blur(); } };
  $("palette").onmousedown = (e) => { if (e.target === $("palette")) closePalette(); };
  $("palette-input").oninput = (e) => runSearch(e.target.value);
  $("palette-input").onkeydown = (e) => {
    if (e.key === "ArrowDown") { paletteSel = Math.min(paletteSel + 1, paletteHits.length - 1); renderPalette(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { paletteSel = Math.max(paletteSel - 1, 0); renderPalette(); e.preventDefault(); }
    else if (e.key === "Enter") choose(paletteSel); else if (e.key === "Escape") closePalette();
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Alt") $("app").classList.add("show-nums");
    const mod = e.ctrlKey || e.metaKey; if (!mod || !$("dialog-root").childElementCount === false) return;
    const k = e.key.toLowerCase(), t = activeTab();
    if (k === "g" && e.shiftKey) { e.preventDefault(); GalaxyToy.open(); }
    else if (k === "d") { e.preventDefault(); window.LunoExtras.toggleBookmark(); }
    else if (k === "k") { e.preventDefault(); $("palette").hidden ? openPalette() : closePalette(); }
    else if (k === "t") { e.preventDefault(); api({ op: "new_tab" }); }
    else if (k === "w" && t) { e.preventDefault(); api({ op: "close", tab: t.id }); }
    else if (k === "l") { e.preventDefault(); $("omni").focus(); $("omni").select(); }
    else if (k === "b") { e.preventDefault(); $("collapse").click(); }
    else if (k === ",") { e.preventDefault(); settingsOpen ? closeSettings() : openSettings(); }
    else if (/^[1-9]$/.test(k)) { const sp = S.spaces[Number(k) - 1]; if (sp) { e.preventDefault(); api({ op: "switch_space", space: sp.id }); } }
  });
  document.addEventListener("keyup", (e) => { if (e.key === "Alt") $("app").classList.remove("show-nums"); });
}

window.Luno = { el, state: () => S, space, op: api, render, toast, ui, openSettings };
(async () => { wire(); await Appearance.load(); await refresh(); window.LunoExtras.maybeTour(); })();
