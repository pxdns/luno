// Downloads UI: the tray (Recent / History), the dock, tiles that fill by kind,
// checksum sigils, drag-to-Space and drag-to-compare. Uses shell.js globals
// (S, el, ic, api, toast, ui, $).
const Downloads = (() => {
  const fmtBytes = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
  const list = () => (typeof S !== "undefined" && S && S.downloads) || [];
  const sawRunning = new Set(), justDone = new Set(), dockUntil = new Map(), openProv = new Set();
  let tab = "recent", dockHidden = false, pollTimer = 0, histPos = 0, histQ = "";
  const dockPos = () => (localStorage.getItem("luno.dock") === "bottom" ? "bottom" : "top");
  const active = (d) => d.state === "running" || d.state === "paused" || d.state === "held";
  const pctOf = (d) => (d.total ? Math.min(100, Math.round((d.bytes / d.total) * 100)) : null);

  // ---- checksum sigil: mirrored 6x6 pattern + hue from the digest, comparable at a glance ----
  function sigil(hex, px, animate) {
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 6 6"); svg.setAttribute("width", px); svg.setAttribute("height", px);
    svg.setAttribute("class", "sigil" + (animate ? " draw" : "")); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("shape-rendering", "crispEdges");
    const hue = Math.round(parseInt(hex.slice(0, 2), 16) / 255 * 360), hue2 = (hue + 40 + (parseInt(hex.slice(2, 4), 16) % 80)) % 360;
    const bg = document.createElementNS(NS, "rect"); bg.setAttribute("width", 6); bg.setAttribute("height", 6); bg.setAttribute("fill", `hsl(${hue} 35% 18%)`); svg.append(bg);
    let n = 0;
    for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) {
      const nib = parseInt(hex[4 + r * 3 + c], 16); if (!(nib & 8)) continue;
      for (const x of [c, 5 - c]) {
        const q = document.createElementNS(NS, "rect");
        q.setAttribute("x", x); q.setAttribute("y", r); q.setAttribute("width", 1); q.setAttribute("height", 1); q.setAttribute("class", "cell");
        q.setAttribute("fill", `hsl(${nib & 4 ? hue : hue2} 80% ${55 + (nib & 3) * 6}%)`);
        if (animate) q.style.animationDelay = `${(r * 3 + c) * 38 + (x > 2 ? 20 : 0)}ms`;
        svg.append(q); n++;
      }
    }
    return svg;
  }

  const extOf = (name) => { const e = name.includes(".") ? name.split(".").pop() : ""; return /^[A-Za-z0-9]{1,4}$/.test(e) ? e : "···"; };
  const baseName = (d) => (d.state === "running" && /^https?:/.test(d.name) ? (d.name.split("?")[0].split("/").pop() || "") : d.name);
  const hostOf2 = (u) => { try { return new URL(u).host; } catch { return u; } };
  const when = (t) => (t ? new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
  const dayKey = (t) => new Date(t * 1000).toLocaleDateString(undefined, { dateStyle: "medium" });

  // ---- tile: a file that fills like a vessel; its look depends on the kind of file ----
  function tile(d, size = "lg") {
    const p = pctOf(d), running = d.state === "running";
    const fill = el("div", { class: `dl-fill${running && p === null ? " ind" : ""}`, style: running && p !== null ? `--lvl:${p}%;--p:${p / 100}` : `--p:1` });
    const t = el("div", { class: `dl-tile ${size}`, "aria-hidden": "true" }, fill,
      el("span", { class: "dl-ext" }, d.state === "failed" ? "!" : d.state === "paused" ? "II" : d.state === "held" ? "?" : extOf(baseName(d))));
    if (d.sha256 && (d.state === "done" || d.state === "held") && size === "lg") t.append(el("span", { class: "dl-emblem" }, sigil(d.sha256, 16)));
    return t;
  }

  function dragPreview(d) {
    const p = el("div", { class: "dl-dragimg" }, tile(d, "sm"), el("span", {}, d.name));
    document.body.append(p); setTimeout(() => p.remove(), 0); return p;
  }
  function makeDraggable(node, d) {
    node.draggable = true;
    node.addEventListener("dragstart", (e) => {
      window.__dlDrag = d.id; e.dataTransfer.setData("text/plain", `download:${d.id}`); e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setDragImage(dragPreview(d), 18, 18); document.body.classList.add("dl-dragging");
    });
    node.addEventListener("dragend", () => { window.__dlDrag = null; document.body.classList.remove("dl-dragging"); document.querySelectorAll(".cmp-target").forEach((n) => n.classList.remove("cmp-target")); });
  }

  // ---- compare two finished files by sigil ----
  function compare(a, b) {
    const same = a.sha256 && a.sha256 === b.sha256;
    const side = (d) => el("div", { class: "cmp-side" }, d.sha256 ? sigil(d.sha256, 88) : el("div", { class: "cmp-none" }, "…"), el("div", { class: "cmp-name" }, d.name), el("div", { class: "cmp-meta" }, `${fmtBytes(d.bytes)} · ${d.space_name}`), el("div", { class: "cmp-hash mono" }, d.sha256 ? `${d.sha256.slice(0, 12)}…${d.sha256.slice(-8)}` : "checksum pending"));
    const node = el("div", { id: "dl-compare", class: `cmp ${same ? "same" : "diff"}` }, el("div", { class: "cmp-row" }, side(a), el("div", { class: "cmp-mid", "aria-hidden": "true" }, same ? "=" : "≠"), side(b)),
      el("div", { class: "cmp-verdict", role: "status" }, !a.sha256 || !b.sha256 ? "A checksum isn’t ready yet. Try again in a moment." : same ? "Identical. These two files have the same SHA-256, byte for byte." : "Different. These files do not have the same contents."));
    ui.dialog({ title: "Compare downloads", extra: { node, values: () => ({}) }, ok: "Close" });
  }

  // ---- provenance ----
  function provenance(d) {
    const conn = d.tls ? `${d.http} · ${d.tls}${d.cipher ? ` · ${d.cipher}` : ""}` : d.http ? `${d.http} · not encrypted (plain http)` : "unknown";
    const row = (k, v, cls) => [el("dt", {}, k), el("dd", { class: cls || "" }, v)];
    const rows = [...row("Source", d.url, "mono"), ...(d.final_url && d.final_url !== d.url ? row("After redirects", d.final_url, "mono") : []), ...row("Connection", conn), ...row("Downloaded", when(d.started)), ...row("Space", d.space_name), ...(d.path ? row("Saved to", d.path, "mono") : [])];
    const det = el("details", { class: "dl-prov" }, el("summary", {}, "Where did this come from?"), el("dl", {}, ...rows));
    if (openProv.has(d.id)) det.open = true;
    det.addEventListener("toggle", () => { det.open ? openProv.add(d.id) : openProv.delete(d.id); });
    return det;
  }

  // ---- a full card ----
  function card(d) {
    const p = pctOf(d);
    const meta = {
      running: `${fmtBytes(d.bytes)}${d.total ? ` of ${fmtBytes(d.total)} · ${p}%` : ""}`,
      paused: `Paused at ${fmtBytes(d.bytes)}${d.total ? ` of ${fmtBytes(d.total)}` : ""}${d.error ? ` · ${d.error}` : ""}`,
      held: `${fmtBytes(d.bytes)} · held for review`,
      done: `${fmtBytes(d.bytes)} · saved`,
      cancelled: "Cancelled", failed: d.error,
    }[d.state] || "";
    const t = tile(d);
    const body = [];
    const xbtn = (label, text, fn, cls = "") => el("button", { class: `dl-b sm ${cls}`, type: "button", "aria-label": label, onclick: fn }, text);
    const top = el("div", { class: "dl-top" }, el("div", { class: "dl-name", title: d.state === "done" ? d.path : d.url }, d.name));
    if (d.state === "running") top.append(xbtn(`Pause ${d.name}`, "Pause", async () => { await api({ op: "pause_download", id: d.id }); poke(); }), xbtn(`Cancel ${d.name}`, "✕", async () => { await api({ op: "cancel_download", id: d.id }); poke(); }, "round"));
    if (d.state === "paused") top.append(xbtn(`Resume ${d.name}`, "Resume", async () => { await api({ op: "resume_download", id: d.id }); poke(); }), xbtn(`Cancel ${d.name}`, "✕", async () => { await api({ op: "cancel_download", id: d.id }); poke(); }, "round"));
    body.push(top, el("div", { class: "dl-meta" }, meta));
    if (d.state === "running") body.push(el("div", { role: "progressbar", "aria-label": `Downloading ${d.name}`, "aria-valuenow": p ?? "", "aria-valuemin": "0", "aria-valuemax": "100", class: "sr-only" }));
    if (d.state === "held") body.push(el("div", { class: "dl-hold", role: "note" }, "Held for review. Installers and scripts can run code on your computer, and luno hasn’t opened it. Check the source below, then decide."),
      el("div", { class: "dl-actions" }, xbtn(`Keep ${d.name}`, "Keep", async () => { await api({ op: "keep_download", id: d.id }); poke(true); }, "primary"), xbtn(`Discard ${d.name}`, "Discard", async () => { await api({ op: "discard_download", id: d.id }); poke(true); })));
    if (d.state === "done" || d.state === "held") {
      body.push(el("div", { class: "dl-seal" }, d.sha256 ? sigil(d.sha256, 30, justDone.has(d.id)) : "",
        d.sha256 ? el("span", { class: "mono", title: d.sha256 }, el("em", {}, "SHA-256"), `${d.sha256.slice(0, 8)}…${d.sha256.slice(-6)}`) : el("span", { class: "mono" }, "Computing SHA-256…"),
        d.sha256 ? el("button", { class: "dl-b sm", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(d.sha256); toast("SHA-256 copied"); } catch { toast("Couldn’t copy"); } } }, "Copy") : ""));
      if (d.sha256) {
        const slot = el("span", { class: "slot", title: "Pattern of the checksum you paste. It should look identical to the file’s." });
        if (d.verified === true) { slot.append(sigil(d.sha256, 24)); slot.className = "slot hit"; }
        const hin = el("input", { type: "text", class: "dl-hash", "data-id": d.id, placeholder: "Paste expected SHA-256", "aria-label": `Expected SHA-256 for ${d.name}`, spellcheck: "false", autocomplete: "off" });
        const parse = () => (hin.value.match(/(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/) || [""])[0].toLowerCase();
        hin.oninput = () => { const h = parse(); slot.replaceChildren(h ? sigil(h, 24) : ""); slot.className = "slot" + (h ? (h === d.sha256 ? " hit" : " hit miss") : ""); };
        const check = async () => { if (hin.value.trim()) { await api({ op: "verify_download", id: d.id, hash: hin.value }); poke(true); } };
        hin.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); check(); } };
        body.push(el("div", { class: "dl-check" }, slot, hin, el("button", { class: "dl-b sm", type: "button", onclick: check }, "Check")));
      }
      if (d.verified === true) body.push(el("div", { class: "dl-ok", role: "status" }, "Matches the checksum you pasted. The file is intact."));
      if (d.verified === false) body.push(el("div", { class: "dl-bad", role: "alert" }, "Does NOT match. The file differs from what the publisher signed off on. Don’t open it."));
    }
    if (d.state === "done" || d.state === "held") body.push(el("div", { class: "dl-chips" }, el("span", { class: "chip", title: "Downloaded in this Space" }, d.space_name), el("span", { class: "chip dim", title: d.url }, hostOf2(d.final_url || d.url))), provenance(d));
    const c = el("div", { class: `dl dl-${d.state}${justDone.has(d.id) ? " just" : ""}`, "data-state": d.state, "data-id": d.id, "data-kind": d.kind }, t, el("div", { class: "dl-body" }, ...body));
    if (d.state === "done") {
      makeDraggable(t, d); t.title = "Drag onto a Space to file it there, or onto another download to compare";
      c.addEventListener("dragover", (e) => { const o = list().find((x) => x.id === window.__dlDrag); if (o && o.id !== d.id && o.state === "done") { e.preventDefault(); c.classList.add("cmp-target"); } });
      c.addEventListener("dragleave", () => c.classList.remove("cmp-target"));
      c.addEventListener("drop", (e) => { const o = list().find((x) => x.id === window.__dlDrag); if (o && o.id !== d.id && o.state === "done") { e.preventDefault(); c.classList.remove("cmp-target"); compare(o, d); } });
    }
    return c;
  }

  // ---- history: search + a scrubbable timeline ----
  function history() {
    const q = histQ.trim().toLowerCase();
    const items = list().filter((d) => d.state !== "cancelled" && (!q || `${d.name} ${d.url} ${d.space_name}`.toLowerCase().includes(q)));
    if (histPos > items.length - 1) histPos = Math.max(0, items.length - 1);
    const qIn = el("input", { type: "text", id: "dl-q", placeholder: "Search name, source or Space", "aria-label": "Search downloads", spellcheck: "false", autocomplete: "off", value: histQ });
    qIn.oninput = () => { histQ = qIn.value; histPos = 0; rebuildTray(true); };
    const rows = el("div", { class: "dl-hrows", id: "dl-hrows" });
    const rowFor = (d) => {
      const r = el("button", { type: "button", class: "dl-hrow", "data-id": d.id, title: d.url, onclick: () => { tab = "recent"; focusId = d.id; rebuildTray(true); } },
        d.sha256 ? sigil(d.sha256, 22) : el("span", { class: "nosig" }), el("span", { class: "hn" }, el("b", {}, d.name), el("small", {}, `${d.space_name} · ${hostOf2(d.url)} · ${when(d.started)}`)), el("span", { class: "hs" }, d.state === "done" ? fmtBytes(d.bytes) : d.state));
      return r;
    };
    items.forEach((d) => rows.append(rowFor(d)));
    const label = el("div", { class: "dl-scrub-label", id: "dl-scrub-label" }, items[histPos] ? when(items[histPos].started) : "");
    const slider = el("input", { type: "range", min: 0, max: Math.max(0, items.length - 1), value: histPos, id: "dl-scrub", "aria-label": "Scrub through download history", class: "scrub" });
    slider.value = items.length - 1 - histPos;
    const go = (idx) => { histPos = idx; const r = rows.children[idx]; if (r) rows.scrollTo({ top: r.offsetTop - rows.offsetTop, behavior: "auto" }); label.textContent = items[idx] ? when(items[idx].started) : ""; markDay(); };
    slider.oninput = () => go(items.length - 1 - Number(slider.value));
    // day strip: one bar per day, taller = more downloads; click to jump
    const days = []; items.forEach((d, i) => { const k = dayKey(d.started); const last = days[days.length - 1]; if (last && last.k === k) last.n++; else days.push({ k, n: 1, first: i }); });
    const maxN = Math.max(1, ...days.map((x) => x.n));
    const strip = el("div", { class: "dl-days", role: "group", "aria-label": "Downloads by day" });
    [...days].reverse().slice(-30).forEach((dy) => strip.append(el("button", { type: "button", class: "day", "data-first": dy.first, title: `${dy.k}: ${dy.n} download${dy.n > 1 ? "s" : ""}`, "aria-label": `${dy.k}, ${dy.n} downloads`, style: `--h:${Math.round(20 + (dy.n / maxN) * 80)}%`, onclick: () => { slider.value = items.length - 1 - dy.first; go(dy.first); } })));
    function markDay() { const cur = items[histPos] && dayKey(items[histPos].started); strip.querySelectorAll(".day").forEach((b) => b.classList.toggle("on", days.find((x) => x.first === Number(b.dataset.first))?.k === cur)); }
    setTimeout(markDay, 0);
    return el("div", { class: "dl-hist" }, qIn, items.length ? el("div", { class: "dl-scrub-wrap" }, strip, slider, label) : "", items.length ? rows : el("div", { class: "dl-empty" }, el("p", {}, q ? "No downloads match." : "No downloads in history yet.")));
  }

  let focusId = null;
  function trayNode() {
    const all = list();
    const urlIn = el("input", { type: "text", placeholder: "Paste a link to download", "aria-label": "Address to download", id: "dl-url" });
    const go = async () => { const u = urlIn.value.trim(); if (!u) return; if (await api({ op: "download", url: u })) { urlIn.value = ""; poke(true); } };
    urlIn.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
    const nRun = all.filter((d) => d.state === "running").length, nHeld = all.filter((d) => d.state === "held").length;
    const tabBtn = (id, label) => el("button", { type: "button", role: "tab", class: "dl-tab", "aria-selected": String(tab === id), onclick: () => { tab = id; rebuildTray(true); } }, label);
    const head = el("h4", {}, "Downloads", el("small", {}, nRun ? `${nRun} in progress` : nHeld ? `${nHeld} held` : all.length ? `${all.length} total` : ""));
    const shown = all.slice(0, 12);
    // active items first, then newest
    shown.sort((a, b) => (active(b) - active(a)));
    const recent = shown.length ? el("div", { class: "dl-list" }, ...shown.map(card)) : el("div", { class: "dl-empty" }, ic("download", 26), el("p", {}, "Nothing downloaded yet."), el("p", {}, "Files that aren’t web pages land here, filed under the Space you downloaded them in."));
    const node = el("div", { id: "dl-pop" }, head, el("div", { class: "dl-add" }, urlIn, el("button", { class: "dl-b", type: "button", onclick: go }, "Download")),
      el("div", { class: "dl-tabs", role: "tablist" }, tabBtn("recent", "Recent"), tabBtn("history", "History")),
      tab === "recent" ? recent : history(),
      tab === "recent" && all.some((d) => !active(d)) ? el("div", { class: "dl-foot" }, el("span", {}, "Drag a file onto a Space to file it there."), el("button", { class: "dl-b sm", type: "button", onclick: async () => { await api({ op: "clear_downloads" }); poke(true); } }, "Clear finished")) : "");
    return node;
  }

  let trayKey = "";
  function rebuildTray(force) {
    const pop = $("dl-pop"); if (!pop) return;
    // Don't disturb a drag, and don't rebuild when nothing visible changed.
    if (window.__dlDrag != null) return;
    const key = JSON.stringify([tab, histQ, histPos, list().map((d) => [d.id, d.state, d.bytes, d.name, d.sha256, d.verified, d.space, d.error])]);
    if (!force && key === trayKey) return;
    trayKey = key;
    // keep what the user is typing
    const keep = {}; let focusKey = null, caret = 0;
    pop.querySelectorAll("input").forEach((i) => { const k = i.id || `h${i.dataset.id}`; keep[k] = i.value; if (document.activeElement === i) { focusKey = k; caret = i.selectionStart; } });
    const n = trayNode();
    pop.replaceChildren(...n.childNodes);
    pop.querySelectorAll("input").forEach((i) => { const k = i.id || `h${i.dataset.id}`; if (keep[k] && i.value !== keep[k]) { i.value = keep[k]; i.oninput && i.oninput(); } if (k === focusKey) { i.focus(); try { i.setSelectionRange(caret, caret); } catch { /* not text */ } } });
    if (focusId != null) { const c = pop.querySelector(`.dl[data-id="${focusId}"]`); if (c) { c.scrollIntoView({ block: "nearest" }); c.classList.add("flash"); } focusId = null; }
  }

  // ---- dock: fresh tiles land under the address bar (or at the bottom) ----
  function dock() {
    let d = $("dl-dock");
    if (!d) { d = el("div", { id: "dl-dock", class: "dock", role: "region", "aria-label": "Recent downloads", hidden: "" }); const content = $("content"); content.parentNode.insertBefore(d, content); }
    d.className = `dock ${dockPos()}`;
    return d;
  }
  const seenDock = new Set();
  function renderDock() {
    const d = dock(), now = Date.now();
    const items = list().filter((x) => active(x) || (dockUntil.get(x.id) || 0) > now);
    if (!items.length || dockHidden) { d.hidden = true; d.dataset.sig = ""; d.replaceChildren(); return; }
    // Rebuild only when something visible changed, so buttons stay clickable.
    const sig = JSON.stringify([dockPos(), items.slice(0, 6).map((x) => [x.id, x.state, pctOf(x), x.name, justDone.has(x.id)])]);
    if (d.dataset.sig === sig && !d.hidden) return;
    d.dataset.sig = sig; d.hidden = false;
    const btn = $("downloads").getBoundingClientRect();
    const tiles = items.slice(0, 6).map((x) => {
      const p = pctOf(x);
      const meta = x.state === "running" ? (p === null ? fmtBytes(x.bytes) : `${p}%`) : x.state === "paused" ? "Paused" : x.state === "held" ? "Held · review" : "Saved";
      const b = el("button", { type: "button", class: `dk dk-${x.state}${justDone.has(x.id) ? " just" : ""}`, "data-id": x.id, "data-kind": x.kind, title: `${x.name}\n${meta}`, "aria-label": `${x.name}: ${meta}. Open downloads`, onclick: () => openTray(b) }, tile(x, "sm"), el("span", { class: "dk-t" }, el("b", {}, x.name), el("small", {}, meta)));
      if (x.state === "done") makeDraggable(b, x);
      if (!seenDock.has(x.id)) { seenDock.add(x.id); requestAnimationFrame(() => { const r = b.getBoundingClientRect(); b.style.setProperty("--dx", `${btn.left + btn.width / 2 - (r.left + 20)}px`); b.style.setProperty("--dy", `${btn.top - r.top}px`); b.classList.add("enter"); }); }
      return b;
    });
    const pos = el("button", { type: "button", class: "dk-ctl", "aria-label": dockPos() === "top" ? "Move downloads dock to the bottom" : "Move downloads dock to the top", title: dockPos() === "top" ? "Move to bottom" : "Move to top", onclick: () => { localStorage.setItem("luno.dock", dockPos() === "top" ? "bottom" : "top"); renderDock(); } }, ic(dockPos() === "top" ? "down" : "up", 13));
    const close = el("button", { type: "button", class: "dk-ctl", "aria-label": "Hide downloads dock", title: "Hide", onclick: () => { dockHidden = true; renderDock(); } }, ic("x", 12));
    d.replaceChildren(...tiles, el("span", { class: "dk-sp" }), pos, close);
  }

  // ---- toolbar ring ----
  function ring() {
    const run = list().filter((d) => d.state === "running"), b = $("downloads");
    b.classList.toggle("busy", run.length > 0);
    const tot = run.reduce((a, d) => a + (d.total || 0), 0), got = run.reduce((a, d) => a + (d.total ? d.bytes : 0), 0);
    b.classList.toggle("indet", run.length > 0 && !tot);
    b.style.setProperty("--dl-p", tot ? `${Math.round((got / tot) * 360)}deg` : "0deg");
    b.classList.toggle("held", list().some((d) => d.state === "held"));
  }

  // ---- state transitions drive the dock and the completion burst ----
  function sync() {
    const now = Date.now();
    for (const d of list()) {
      if (d.state === "running") { sawRunning.add(d.id); if (dockHidden) dockHidden = false; }
      if (d.state === "paused" || d.state === "held") { if (!seenDock.has(d.id)) dockHidden = false; }
      if ((d.state === "done" || d.state === "held") && sawRunning.has(d.id) && !justDone.has(d.id) && !dockUntil.has(d.id)) {
        justDone.add(d.id); dockUntil.set(d.id, now + 9000); dockHidden = false;
        setTimeout(() => { justDone.delete(d.id); }, 1600);
        setTimeout(() => { renderDock(); }, 9100);
      }
    }
    ring(); renderDock();
    if ($("dl-pop")) rebuildTray();
    if (list().some((d) => d.state === "running") || $("dl-pop") || [...dockUntil.values()].some((t) => t > Date.now())) schedule();
  }
  function schedule() { if (!pollTimer) pollTimer = setTimeout(async () => { pollTimer = 0; try { S = await (await fetch("/api/state")).json(); } catch { return; } sync(); }, 500); }
  function poke() { setTimeout(async () => { try { S = await (await fetch("/api/state")).json(); } catch { return; } sync(); }, 120); }

  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("dl-pop") && !$("dialog-root").childElementCount) ui.closeMenu(); });
  function openTray(anchor) { trayKey = ""; ui.popover(anchor, trayNode()); trayKey = JSON.stringify([tab, histQ, histPos, list().map((d) => [d.id, d.state, d.bytes, d.name, d.sha256, d.verified, d.space, d.error])]); schedule(); }
  return { sync, openTray, poke, sigil, compare };
})();
