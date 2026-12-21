"use strict";
// Fonts (upload + Google Fonts), New Tab customisation (bookmarks, uploaded wallpapers)
// and the first-launch tutorial. Loaded before shell.js; touches window.Luno lazily.
(() => {
const FILE_RE = /^fonts\/[0-9a-f]{16}\.(woff2|woff|ttf|otf)$/;
const IMG_RE = /^images\/[0-9a-f]{16}\.(png|jpg|webp|gif)$/;
const FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;
const FORMAT = { woff2: "woff2", woff: "woff", ttf: "truetype", otf: "opentype" };
// Family names offered in the Google Fonts browser. Any other family can be typed in.
const GOOGLE_FONTS = ["Inter", "Roboto", "Open Sans", "Lato", "Montserrat", "Poppins", "Source Sans 3", "Nunito", "Raleway", "Work Sans", "DM Sans", "Manrope", "IBM Plex Sans", "Fira Sans", "Space Grotesk", "Rubik", "Karla", "Barlow", "Cabin", "Quicksand", "Mulish", "Outfit", "Sora", "Lexend", "Figtree", "Archivo", "Public Sans", "Instrument Sans", "Bricolage Grotesque", "Atkinson Hyperlegible", "Noto Sans", "Ubuntu", "PT Sans", "Josefin Sans", "Oswald", "Bebas Neue", "Anton", "Comfortaa", "Playfair Display", "Merriweather", "Lora", "Source Serif 4", "EB Garamond", "Cormorant Garamond", "Crimson Text", "Libre Baskerville", "Noto Serif", "PT Serif", "Bitter", "Roboto Slab", "DM Serif Display", "Instrument Serif", "Newsreader", "Fraunces", "JetBrains Mono", "Fira Code", "IBM Plex Mono", "Roboto Mono", "Space Mono", "DM Mono", "Inconsolata", "Source Code Pro", "Ubuntu Mono", "Caveat", "Dancing Script", "Pacifico"];

const $ = (id) => document.getElementById(id);
const L = () => window.Luno;
const A = () => Appearance.A;
const h = (tag, props, ...kids) => L().el(tag, props || {}, ...kids);
const uid = () => Math.random().toString(36).slice(2, 10);
const okUrl = (u) => typeof u === "string" && u.length <= 2000 && /^(https?:\/\/|file:\/\/)/i.test(u);

function defaults() {
  return { fonts: { ui: null, mono: null, files: [] }, bookmarks: [], newtab: { tiles: true, clock: true, images: [] }, onboarding: { done: false } };
}
function sanitize(j) {
  const d = defaults(), f = j.fonts && typeof j.fonts === "object" ? j.fonts : {};
  const files = (Array.isArray(f.files) ? f.files : []).filter((x) => x && FILE_RE.test(x.file) && FAMILY_RE.test(x.family) && Number.isInteger(x.weight) && x.weight >= 100 && x.weight <= 900)
    .slice(0, 80).map((x) => ({ file: x.file, family: x.family, weight: x.weight, source: x.source === "google" ? "google" : "upload" }));
  const fams = new Set(files.map((x) => x.family)), fam = (v) => (typeof v === "string" && fams.has(v) ? v : null);
  const nt = j.newtab && typeof j.newtab === "object" ? j.newtab : {};
  return {
    fonts: { ui: fam(f.ui), mono: fam(f.mono), files },
    bookmarks: (Array.isArray(j.bookmarks) ? j.bookmarks : []).filter((b) => b && okUrl(b.url)).slice(0, 60).map((b) => ({ id: String(b.id || uid()).slice(0, 16).replace(/[^\w-]/g, ""), title: String(b.title || b.url).slice(0, 60), url: b.url })),
    newtab: { tiles: nt.tiles !== false, clock: nt.clock !== false, images: (Array.isArray(nt.images) ? nt.images : []).filter((x) => x && IMG_RE.test(x.file)).slice(0, 40).map((x) => ({ file: x.file, name: String(x.name || "Image").slice(0, 40) })) },
    onboarding: { done: !!(j.onboarding && j.onboarding.done === true) || d.onboarding.done },
  };
}

// ---------------------------------------------------------------- helpers
async function upload(kind, blob) {
  const r = await fetch(`/api/upload?kind=${kind}`, { method: "POST", headers: { "x-luno": "1", "content-type": "application/octet-stream" }, body: blob });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "upload failed");
  return j.file;
}
async function dropFile(file) {
  const still = A().fonts.files.some((f) => f.file === file) || A().newtab.images.some((i) => i.file === file) || A().wallpaper.name === file;
  if (!still) await fetch("/api/upload/delete", { method: "POST", headers: { "x-luno": "1", "content-type": "application/json" }, body: JSON.stringify({ file }) });
}
async function save(msg) {
  try { await Appearance.save(); msg && L().toast(msg, "ok"); } catch (e) { L().toast("Couldn’t save: " + e.message); }
}
function modal(title, build, cls = "") {
  const root = $("dialog-root"), prev = document.activeElement;
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const close = () => { document.removeEventListener("keydown", esc, true); root.replaceChildren(); prev && prev.focus && prev.focus(); };
  const box = h("div", { class: `dialog wide ${cls}`, role: "dialog", "aria-modal": "true", "aria-label": title }, h("h3", {}, title));
  build(box, close);
  box.onkeydown = (e) => {
    if (e.key === "Tab") { const f = [...box.querySelectorAll("input,button:not(:disabled),select")]; if (!f.length) return; const i = f.indexOf(document.activeElement); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); e.preventDefault(); }
  };
  // Escape works even when focus has dropped to the page (e.g. the button you pressed became disabled).
  document.addEventListener("keydown", esc, true);
  const ov = h("div", { class: "overlay", onmousedown: (e) => e.target === ov && close() }, box);
  root.replaceChildren(ov);
  (box.querySelector("input") || box.querySelector("button")).focus();
  return close;
}

// ---------------------------------------------------------------- fonts
let defaultStacks = null;
function applyFonts() {
  const root = document.documentElement, F = A().fonts;
  if (!defaultStacks) { const cs = getComputedStyle(root); defaultStacks = { sans: cs.getPropertyValue("--sans").trim(), mono: cs.getPropertyValue("--mono").trim() }; }
  let st = $("luno-fonts");
  if (!st) { st = document.createElement("style"); st.id = "luno-fonts"; document.head.append(st); }
  st.textContent = F.files.map((f) => `@font-face{font-family:"${f.family}";src:url(/uploads/${f.file}) format("${FORMAT[f.file.split(".").pop()]}");font-weight:${f.weight};font-style:normal;font-display:swap}`).join("\n");
  root.style.setProperty("--sans", F.ui ? `"${F.ui}", ${defaultStacks.sans}` : defaultStacks.sans);
  root.style.setProperty("--mono", F.mono ? `"${F.mono}", ${defaultStacks.mono}` : defaultStacks.mono);
}
const families = () => [...new Set(A().fonts.files.map((f) => f.family))];

function guessFamily(name) {
  return name.replace(/\.[^.]+$/, "").replace(/[-_ ]?(regular|bold|italic|light|medium|semibold|variable|vf)\b.*$/i, "").replace(/[^A-Za-z0-9 ._-]/g, " ").trim().slice(0, 60) || "Custom font";
}
function uploadFontDialog(done) {
  const input = h("input", { type: "file", accept: ".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf", hidden: "", "aria-label": "Choose a font file" });
  input.onchange = () => {
    const f = input.files[0]; input.value = ""; if (!f) return;
    if (f.size > 4 * 1024 * 1024) return L().toast("That file is over 4 MB.");
    L().ui.dialog({ title: "Add font", body: `Adding ${f.name}. Pick the name it will have in luno.`,
      fields: [{ name: "family", label: "Font name", value: guessFamily(f.name), max: 60 }, { name: "weight", label: "Weight (100–900, 400 is regular, 700 is bold)", value: /bold/i.test(f.name) ? "700" : "400", max: 3 }],
      ok: "Add font", onok: async (v) => {
        const family = v.family.trim(), weight = Number(v.weight);
        if (!FAMILY_RE.test(family)) throw new Error("Use letters, numbers, spaces, dots, dashes (max 60)");
        if (!Number.isInteger(weight) || weight < 100 || weight > 900 || weight % 100) throw new Error("Weight must be 100, 200 … 900");
        if (A().fonts.files.length >= 80) throw new Error("Too many fonts; remove some first");
        const file = await upload("font", f);
        const F = A().fonts; F.files = F.files.filter((x) => !(x.family === family && x.weight === weight));
        F.files.push({ file, family, weight, source: "upload" });
        applyFonts(); await save(`Added “${family}”`); done();
      } });
  };
  input.click();
  return input;
}

function parseGoogleCss(css) {
  const out = [], re = /(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const w = /font-weight:\s*(\d+)(?:\s+(\d+))?/.exec(m[2]), u = /url\((https:\/\/fonts\.gstatic\.com\/[^)\s'"]+)\)/.exec(m[2]), st = /font-style:\s*(\w+)/.exec(m[2]);
    if (w && u && (!st || st[1] === "normal")) out.push({ subset: m[1] || "", weights: w[2] ? [400, 700] : [Number(w[1])], url: u[1] });
  }
  const latin = out.filter((x) => x.subset === "latin");
  return latin.length ? latin : out;
}
async function addGoogleFont(family) {
  if (!FAMILY_RE.test(family)) throw new Error("That isn’t a valid font name");
  if (A().fonts.files.some((f) => f.family === family)) throw new Error(`“${family}” is already added`);
  if (A().fonts.files.length >= 80) throw new Error("Too many fonts; remove some first");
  const q = encodeURIComponent(family).replace(/%20/g, "+");
  let css = null, status = 0;
  for (const axis of [":wght@400;700", ":wght@400", ""]) {
    let r; try { r = await fetch(`https://fonts.googleapis.com/css2?family=${q}${axis}&display=swap`); } catch { throw new Error(`Couldn’t fetch “${family}”. It may not be a Google Fonts name, or you may be offline.`); }
    status = r.status; if (r.ok) { css = await r.text(); break; }
  }
  if (css === null) throw new Error(status === 400 || status === 404 ? `“${family}” isn’t on Google Fonts` : `Google Fonts answered ${status}`);
  const faces = parseGoogleCss(css);
  if (!faces.length) throw new Error("Google Fonts sent no usable font files");
  const added = [];
  for (const face of faces) {
    let buf; try { const r = await fetch(face.url); if (!r.ok) throw 0; buf = await r.arrayBuffer(); } catch { throw new Error("Couldn’t download the font file"); }
    const file = await upload("font", new Blob([buf]));
    for (const weight of face.weights) if (!added.some((a) => a.weight === weight)) added.push({ file, family, weight, source: "google" });
  }
  A().fonts.files.push(...added);
  applyFonts(); await save();
  return added.map((a) => a.weight);
}
function googleDialog(done) {
  modal("Browse Google Fonts", (box, close) => {
    const status = h("p", { class: "gf-status", role: "status", "aria-live": "polite" }, "");
    const search = h("input", { type: "search", placeholder: "Search, or type any Google Fonts name", "aria-label": "Search Google Fonts", autocomplete: "off", spellcheck: "false", maxlength: "60" });
    const list = h("ul", { class: "gf-list", "aria-label": "Fonts" });
    const busy = new Set();
    const render = () => {
      const q = search.value.trim(), ql = q.toLowerCase();
      const names = GOOGLE_FONTS.filter((n) => n.toLowerCase().includes(ql));
      if (q && !GOOGLE_FONTS.some((n) => n.toLowerCase() === ql) && FAMILY_RE.test(q)) names.unshift(q);
      list.replaceChildren(...names.slice(0, 60).map((n) => {
        const have = A().fonts.files.some((f) => f.family === n), custom = !GOOGLE_FONTS.includes(n);
        const b = h("button", { type: "button", class: "btn", ...(have || busy.has(n) ? { disabled: "" } : {}), "aria-label": `${have ? "Added" : "Add"} ${n}`, onclick: async () => {
          busy.add(n); status.textContent = `Downloading ${n}…`; render();
          try { const w = await addGoogleFont(n); status.textContent = `Added ${n} (${w.join(", ")}). Pick it under Interface font or Monospace font.`; done(); }
          catch (e) { status.textContent = e.message; } finally { busy.delete(n); render(); }
        } }, have ? "Added" : busy.has(n) ? "Downloading…" : "Add");
        return h("li", {}, h("span", { class: "gf-name" }, custom ? `“${n}” (any Google font)` : n), b);
      }));
      if (!names.length) list.append(h("li", { class: "dim" }, "No match. Names can use letters, numbers, spaces."));
    };
    search.oninput = render;
    box.append(
      h("p", { class: "dim small" }, "Fonts are downloaded once from Google and saved on this computer, then used offline. Downloading contacts fonts.googleapis.com and fonts.gstatic.com, which tells Google your IP address. Nothing is requested until you press Add."),
      h("div", { class: "field" }, search), list, status,
      h("div", { class: "btns" }, h("button", { type: "button", class: "btn primary", onclick: close }, "Done")));
    render();
  }, "gf");
}

function fontsSection(ctx) {
  const F = A().fonts, rerender = ctx.rerender;
  const pick = (slot, label, help) => {
    const sel = h("select", { "aria-label": label, "data-font-slot": slot, onchange: async (e) => { F[slot] = e.target.value || null; applyFonts(); L().render(true); await save(); rerender(); } },
      h("option", { value: "" }, "System default"), ...families().map((n) => h("option", { value: n, ...(F[slot] === n ? { selected: "" } : {}) }, n)));
    return h("div", { class: "field-row" }, h("label", {}, h("strong", {}, label), h("span", { class: "dim small" }, help)), sel);
  };
  const installed = h("ul", { class: "font-list", "aria-label": "Installed fonts" });
  for (const fam of families()) {
    const ws = F.files.filter((f) => f.family === fam), src = ws[0].source === "google" ? "Google Fonts" : "Uploaded";
    installed.append(h("li", { "data-family": fam }, h("span", { class: "fam", style: `font-family:"${fam}"` }, fam), h("span", { class: "dim small" }, `${src} · ${ws.map((w) => w.weight).sort().join(", ")}`), h("span", { class: "grow" }),
      h("button", { type: "button", class: "btn", onclick: async () => { F.ui = fam; applyFonts(); L().render(true); await save(); rerender(); } }, "Use for interface"),
      h("button", { type: "button", class: "btn", onclick: async () => { F.mono = fam; applyFonts(); L().render(true); await save(); rerender(); } }, "Use for monospace"),
      h("button", { type: "button", class: "btn", "aria-label": `Remove ${fam}`, onclick: async () => {
        const files = ws.map((w) => w.file); F.files = F.files.filter((f) => f.family !== fam); if (F.ui === fam) F.ui = null; if (F.mono === fam) F.mono = null;
        applyFonts(); L().render(true); await save(`Removed “${fam}”`); for (const f of new Set(files)) await dropFile(f); rerender();
      } }, "Remove")));
  }
  if (!families().length) installed.append(h("li", { class: "dim" }, "No custom fonts yet."));
  const btn = (label, fn, id) => h("button", { type: "button", class: "btn", id, onclick: fn }, label);
  return ctx.section("Fonts", "Use your own font files or download families from Google Fonts. Downloaded and uploaded fonts are stored on this computer and used offline.",
    pick("ui", "Interface font", "Sidebar, tabs, menus, dialogs, New Tab"), pick("mono", "Monospace font", "Terminal and code"),
    h("p", { class: "font-sample", "aria-hidden": "true" }, "The quick brown fox jumps over the lazy dog 0123456789"),
    h("div", { class: "row-actions" }, btn("Upload font…", () => uploadFontDialog(rerender), "upload-font"), btn("Browse Google Fonts…", () => googleDialog(rerender), "browse-google"), h("span", { class: "dim small" }, "WOFF2, WOFF, TTF or OTF, up to 4 MB")),
    installed);
}

// ---------------------------------------------------------------- new tab
function normalizeUrl(v) {
  v = v.trim(); if (!v) throw new Error("Enter an address");
  if (v.startsWith("/")) v = "file://" + v;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = "https://" + v;
  if (!okUrl(v)) throw new Error("Only http, https and file addresses can be bookmarked");
  return v;
}
function bookmarkDialog(b, done) {
  L().ui.dialog({ title: b ? "Edit bookmark" : "Add bookmark", fields: [{ name: "title", label: "Name", value: b ? b.title : "", max: 60 }, { name: "url", label: "Address", value: b ? b.url : "", max: 500 }], ok: b ? "Save" : "Add",
    onok: async (v) => {
      const url = normalizeUrl(v.url), title = v.title.trim() || (() => { try { return new URL(url).host || url; } catch { return url; } })();
      const list = A().bookmarks;
      if (b) { b.title = title; b.url = url; } else { if (list.length >= 60) throw new Error("Bookmark limit is 60"); list.push({ id: uid(), title, url }); }
      await save(); L().render(true); done && done();
    } });
}
async function importChrome(rerender) {
  let found = [];
  try { found = await (await fetch("/api/import/chrome")).json(); } catch { return L().toast("Couldn’t look for browser profiles"); }
  if (!found.length) return L().toast("No Chrome, Edge, Brave or Chromium bookmarks found on this computer");
  const have = new Set(A().bookmarks.map((b) => b.url)); let added = 0, skipped = 0;
  for (const p of found) for (const b of p.bookmarks) {
    if (have.has(b.url) || !okUrl(b.url)) continue;
    if (A().bookmarks.length >= 60) { skipped++; continue; }
    A().bookmarks.push({ id: uid(), title: b.title.slice(0, 60), url: b.url }); have.add(b.url); added++;
  }
  await save(); L().render(true); rerender && rerender();
  L().toast(`Imported ${added} bookmark${added === 1 ? "" : "s"}${skipped ? `; ${skipped} left out (limit is 60)` : ""}`);
}
function toggleBookmark() {
  const S = L().state(), s = L().space(), t = s && s.tabs.find((x) => x.id === s.active);
  if (!t || t.terminal || t.url === "about:newtab" || t.url === "about:blank") return L().toast("Open a page first, then bookmark it");
  const list = A().bookmarks, i = list.findIndex((b) => b.url === t.url);
  if (i >= 0) { list.splice(i, 1); save("Bookmark removed"); }
  else { if (list.length >= 60) return L().toast("Bookmark limit is 60"); if (!okUrl(t.url)) return L().toast("This page can’t be bookmarked"); list.push({ id: uid(), title: (t.title || t.url).slice(0, 60), url: t.url }); save("Bookmarked"); }
  L().render(true); void S;
}
function tiles(tab) {
  if (!A().newtab.tiles) return "";
  const wrap = h("div", { class: "tiles", role: "list", "aria-label": "Bookmarks" });
  for (const b of A().bookmarks) {
    let host = ""; try { host = new URL(b.url).host; } catch { /* keep empty */ }
    const open = h("button", { type: "button", class: "tile-open", title: b.url, onclick: () => L().op({ op: "navigate", tab: tab.id, url: b.url }) },
      h("span", { class: "tile-ic" }, iconNode(b.url.startsWith("file://") ? "file" : "globe", 20, A().customIcons)), h("span", { class: "tile-t" }, b.title), host ? h("span", { class: "tile-h" }, host) : "");
    const more = h("button", { type: "button", class: "tile-more", "aria-label": `Options for ${b.title}`, "aria-haspopup": "menu", onclick: (e) => { const r = e.currentTarget.getBoundingClientRect();
      L().ui.menu(r.left, r.bottom + 4, [{ label: "Edit…", icon: "gear", run: () => bookmarkDialog(b) }, { label: "Remove", icon: "trash", danger: true, run: async () => { A().bookmarks = A().bookmarks.filter((x) => x !== b); await save("Bookmark removed"); L().render(true); } }], "Bookmark options"); } }, "⋯");
    wrap.append(h("div", { class: "tile", role: "listitem", "data-bookmark": b.id }, open, more));
  }
  wrap.append(h("div", { class: "tile add", role: "listitem" }, h("button", { type: "button", class: "tile-open", id: "add-bookmark", onclick: () => bookmarkDialog(null) }, h("span", { class: "tile-ic" }, iconNode("plus", 20, A().customIcons)), h("span", { class: "tile-t" }, "Add bookmark"))));
  return wrap;
}
function customizeButton() {
  return h("button", { type: "button", class: "nt-customize", id: "nt-customize", onclick: () => openSection("New tab") }, iconNode("gear", 14, A().customIcons), "Customize");
}
function openSection(title) {
  L().openSettings();
  const t = document.getElementById("sec-" + title.replace(/ /g, "\u00a0")) || [...document.querySelectorAll(".set-sec h2")].find((x) => x.textContent === title);
  if (t) { t.scrollIntoView({ block: "start" }); t.setAttribute("tabindex", "-1"); t.focus({ preventScroll: true }); }
}
async function addImage(f, done) {
  if (!f) return;
  if (f.size > 8 * 1024 * 1024) return L().toast("That image is over 8 MB.");
  if (A().newtab.images.length >= 40) return L().toast("Image limit is 40; remove some first");
  try {
    const file = await upload("image", f);
    if (!A().newtab.images.some((i) => i.file === file)) A().newtab.images.push({ file, name: f.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Image" });
    A().wallpaper = { ...A().wallpaper, kind: "image", name: file };
    Appearance.apply(); L().render(true); await save("Wallpaper added"); done && done();
  } catch (e) { L().toast(e.message); }
}
function newTabSection(ctx) {
  const N = A().newtab, rerender = ctx.rerender;
  const check = (label, key) => h("label", { class: "check" }, h("input", { type: "checkbox", ...(N[key] ? { checked: "" } : {}), "data-nt": key, onchange: async (e) => { N[key] = e.target.checked; L().render(true); await save(); } }), label);
  const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", hidden: "", id: "nt-image-input", "aria-label": "Choose an image", onchange: (e) => { const f = e.target.files[0]; e.target.value = ""; addImage(f, rerender); } });
  const imgs = h("div", { class: "nt-images" });
  for (const im of N.images) {
    imgs.append(h("div", { class: "nt-image" }, h("img", { src: `/uploads/${im.file}`, alt: "", loading: "lazy" }), h("span", { class: "nm" }, im.name),
      h("button", { type: "button", class: "btn", "aria-label": `Remove ${im.name}`, onclick: async () => {
        N.images = N.images.filter((x) => x !== im); if (A().wallpaper.name === im.file) A().wallpaper = { ...A().wallpaper, kind: "auto", name: "" };
        Appearance.apply(); L().render(true); await save("Image removed"); await dropFile(im.file); rerender(); } }, "Remove")));
  }
  const bm = h("ul", { class: "bm-list", "aria-label": "Bookmarks" });
  for (const b of A().bookmarks) bm.append(h("li", {}, h("span", { class: "bm-t" }, b.title), h("span", { class: "dim small bm-u" }, b.url), h("span", { class: "grow" }),
    h("button", { type: "button", class: "btn", onclick: () => bookmarkDialog(b, rerender) }, "Edit"),
    h("button", { type: "button", class: "btn", "aria-label": `Remove ${b.title}`, onclick: async () => { A().bookmarks = A().bookmarks.filter((x) => x !== b); await save(); L().render(true); rerender(); } }, "Remove")));
  if (!A().bookmarks.length) bm.append(h("li", { class: "dim" }, "No bookmarks yet. Press " + (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl") + "+D on a page, or add one here."));
  return ctx.section("New tab", "Bookmarks and a background for the New Tab page.",
    check("Show bookmarks", "tiles"), check("Show clock", "clock"),
    h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn", id: "upload-image", onclick: () => file.click() }, "Upload image…"), h("span", { class: "dim small" }, "PNG, JPEG, WebP or GIF, up to 8 MB. Stored on this computer."), file),
    imgs, h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn", id: "add-bookmark-settings", onclick: () => bookmarkDialog(null, rerender) }, "Add bookmark…"), h("button", { type: "button", class: "btn", id: "import-chrome", onclick: () => importChrome(rerender) }, "Import from Chrome…"), h("span", { class: "dim small" }, "Bookmarks only, read from a Chrome, Edge, Brave or Chromium profile on this computer.")), bm);
}

// ---------------------------------------------------------------- tutorial
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
const STEPS = [
  { title: "Welcome to luno", body: "This is an early build. It opens local HTML files and shows them as readable text; it can’t load websites yet. The tour takes about a minute." },
  { sel: "#rail", title: "Spaces", body: `Each Space is its own set of tabs with its own colour. Switch with a click or ${mod}+1…9. The + button makes a new one.` },
  { sel: "#panel", title: "Tabs live on the side", body: `Tabs stack vertically here. Pin them, group them in folders, right-click for more. ${mod}+T opens a new tab, ${mod}+W closes one.` },
  { sel: "#omni-form", title: "Address bar", body: `Type a file path to open a local page. ${mod}+L focuses this box. Website addresses fail with an honest error until networking exists.` },
  { sel: "#cmdk", title: "Command bar", body: `${mod}+K searches tabs, Spaces and commands, and opens things like Settings and the tutorial.` },
  { sel: "#split", title: "Split view", body: "Show two tabs side by side. Click it again to go back to one." },
  { sel: "#blocker", title: "Content blocker", body: "A filter-list engine lives in the core. Today there is no network stack to apply it to, so this is a switch for what is coming." },
  { sel: "#open-settings", title: "Make it yours", body: `Settings has themes, glass or solid material, wallpapers, fonts (upload your own or download from Google Fonts), bookmarks and a galaxy toy. ${mod}+, opens it.` },
  { title: "That’s it", body: `You can replay this from the command bar (${mod}+K, then “tutorial”). Press ${mod}+D on a page to bookmark it.` },
];
let tour = null;
function startTour() {
  if (tour) return;
  let i = 0;
  const hole = h("div", { class: "tour-hole", "aria-hidden": "true" });
  const card = h("div", { class: "tour-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-title", "aria-describedby": "tour-body" });
  const root = h("div", { class: "tour", id: "tour" }, hole, card);
  const prev = document.activeElement;
  const finish = async () => { tour = null; root.remove(); window.removeEventListener("resize", place); document.removeEventListener("keydown", key, true); A().onboarding.done = true; await save(); prev && prev.focus && prev.focus(); };
  const target = () => { const s = STEPS[i].sel && document.querySelector(STEPS[i].sel); if (!s) return null; const r = s.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null; };
  function place() {
    const r = target(), w = Math.min(340, innerWidth - 24), pad = 6;
    card.style.width = w + "px";
    if (!r) { hole.style.cssText = "left:50%;top:50%;width:0;height:0"; card.style.left = Math.max(12, (innerWidth - w) / 2) + "px"; card.style.top = Math.max(12, innerHeight / 2 - card.offsetHeight / 2) + "px"; return; }
    hole.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + 2 * pad}px;height:${r.height + 2 * pad}px`;
    const ch = card.offsetHeight; let x, y;
    if (r.right + 16 + w < innerWidth) { x = r.right + 16; y = r.top; }
    else if (r.bottom + 16 + ch < innerHeight) { x = r.left; y = r.bottom + 16; }
    else { x = r.left; y = Math.max(12, r.top - ch - 16); }
    card.style.left = Math.max(12, Math.min(x, innerWidth - w - 12)) + "px"; card.style.top = Math.max(12, Math.min(y, innerHeight - ch - 12)) + "px";
  }
  function show() {
    const st = STEPS[i], last = i === STEPS.length - 1;
    card.replaceChildren(h("div", { class: "tour-count" }, `${i + 1} of ${STEPS.length}`), h("h3", { id: "tour-title" }, st.title), h("p", { id: "tour-body" }, st.body),
      h("div", { class: "btns" }, last ? "" : h("button", { type: "button", class: "btn", id: "tour-skip", onclick: finish }, "Skip"), h("span", { class: "grow" }),
        i > 0 ? h("button", { type: "button", class: "btn", id: "tour-back", onclick: () => { i--; show(); } }, "Back") : "",
        h("button", { type: "button", class: "btn primary", id: "tour-next", onclick: () => (last ? finish() : (i++, show())) }, last ? "Done" : i === 0 ? "Start tour" : "Next")));
    place();
    // Deferred: when opened with Enter from the command bar, that key's default action would otherwise click the new button.
    setTimeout(() => { const b = $("tour-next"); b && b.focus(); }, 60);
  }
  function key(e) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(); }
    else if (e.key === "ArrowRight" && i < STEPS.length - 1) { e.preventDefault(); i++; show(); }
    else if (e.key === "ArrowLeft" && i > 0) { e.preventDefault(); i--; show(); }
    else if (e.key === "Tab") { const f = [...card.querySelectorAll("button")]; const j = f.indexOf(document.activeElement); f[(j + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); e.preventDefault(); }
  }
  tour = { finish };
  document.body.append(root);
  window.addEventListener("resize", place); document.addEventListener("keydown", key, true);
  show();
}
function maybeTour() { if (!A().onboarding.done) startTour(); }

// ---------------------------------------------------------------- palette
function paletteHits(q) {
  const s = q.trim().toLowerCase(), out = [];
  if (!s) return out;
  const m = (re) => re.test(s);
  if (m(/tutorial|tour|welcome|guide|help|getting started/)) out.push({ kind: "action", id: "tour", title: "Show tutorial", subtitle: "A one-minute tour", run: startTour });
  if (m(/font|typeface|google|type/)) out.push({ kind: "action", id: "fonts", title: "Fonts", subtitle: "Upload or browse Google Fonts", run: () => openSection("Fonts") });
  if (m(/bookmark|star|save|favou?rite/)) out.push({ kind: "action", id: "bookmark", title: "Bookmark this page", subtitle: `${mod}+D`, run: toggleBookmark });
  if (m(/wallpaper|background|image|upload|new ?tab/)) out.push({ kind: "action", id: "newtab", title: "New tab settings", subtitle: "Wallpaper, bookmarks", run: () => openSection("New tab") });
  for (const b of A().bookmarks) if (b.title.toLowerCase().includes(s) || b.url.toLowerCase().includes(s)) out.push({ kind: "action", id: "bm-" + b.id, title: b.title, subtitle: "Bookmark · " + b.url.slice(0, 50), run: () => { const t = L().space().tabs.find((x) => x.id === L().space().active); t && !t.terminal ? L().op({ op: "navigate", tab: t.id, url: b.url }) : L().op({ op: "new_tab" }); } });
  return out;
}

window.LunoExtras = { defaults, sanitize, applyFonts, fontsSection, newTabSection, tiles, customizeButton, toggleBookmark, startTour, maybeTour, paletteHits, openSection, addImage, parseGoogleCss };
})();
