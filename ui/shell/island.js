// Island (music player + visualiser + download progress) and Clipboard history overlay.
// Uses shell.js globals (S, el, api, toast, $).
const Island = (() => {
  // shell.js's el() sets attributes, so disabled:false would still disable; handle it as a property here.
  const el = (tag, props = {}, ...kids) => { const { disabled, ...rest } = props; const n = window.Luno.el(tag, rest, ...kids); if (disabled !== undefined) n.disabled = !!disabled; return n; };
  const clip = () => (typeof S !== "undefined" && S && S.clipboard) || { enabled: false, available: false, backend: "none", items: [] };
  const downloads = () => (typeof S !== "undefined" && S && S.downloads) || [];
  const isMac = /Mac/i.test(navigator.platform || "");
  const mod = isMac ? "⌘" : "Ctrl";
  let root, pill, panel, expanded = false, hideTimer = 0;

  // ---------------- local music player ----------------
  const audio = new Audio(); audio.preload = "metadata";
  const queue = []; let cur = -1, actx = null, analyser = null, freq = null, raf = 0;
  const fmtT = (s) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
  const titleOf = (f) => f.name.replace(/\.[^.]+$/, "");

  function ensureGraph() {
    if (actx) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    actx = new AC(); const src = actx.createMediaElementSource(audio);
    analyser = actx.createAnalyser(); analyser.fftSize = 128; analyser.smoothingTimeConstant = 0.78;
    src.connect(analyser); analyser.connect(actx.destination); freq = new Uint8Array(analyser.frequencyBinCount);
  }
  function play(i) {
    if (i < 0 || i >= queue.length) return;
    cur = i; audio.src = queue[i].url; ensureGraph(); if (actx && actx.state === "suspended") actx.resume();
    audio.play().catch(() => {}); draw(); paint();
  }
  const toggle = () => { if (cur < 0) { if (queue.length) play(0); return; } if (audio.paused) { ensureGraph(); actx && actx.resume(); audio.play(); } else audio.pause(); };
  audio.addEventListener("ended", () => (cur + 1 < queue.length ? play(cur + 1) : paint()));
  for (const ev of ["play", "pause", "loadedmetadata"]) audio.addEventListener(ev, () => { paint(); draw(); });
  audio.addEventListener("timeupdate", () => { const r = panel && panel.querySelector("#isl-seek"); if (r && !r.dragging) { r.max = audio.duration || 0; r.value = audio.currentTime; } const t = panel && panel.querySelector("#isl-time"); if (t) t.textContent = `${fmtT(audio.currentTime)} / ${fmtT(audio.duration)}`; });

  // Real frequency bars from the AnalyserNode; both the pill and the panel draw from it.
  function bars(canvas, n) {
    const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height, gap = Math.max(1, Math.round(w / n / 4)), bw = (w - gap * (n - 1)) / n;
    g.clearRect(0, 0, w, h);
    const col = getComputedStyle(root).getPropertyValue("--accent").trim() || "#4da593"; g.fillStyle = col;
    for (let i = 0; i < n; i++) {
      const v = analyser && freq ? freq[Math.min(freq.length - 1, Math.floor((i / n) * freq.length * 0.7))] / 255 : 0.04;
      const bh = Math.max(2, v * h); g.fillRect(i * (bw + gap), h - bh, bw, bh);
    }
  }
  function draw() {
    cancelAnimationFrame(raf);
    const step = () => {
      if (analyser && !audio.paused) { analyser.getByteFrequencyData(freq); root.dataset.level = String(Math.max(...freq)); }
      const a = pill && pill.querySelector("canvas"), b = panel && panel.querySelector("#isl-viz");
      if (a && !pill.hidden) bars(a, 5); if (b && expanded) bars(b, 32);
      if (!audio.paused || expanded) raf = requestAnimationFrame(step);
    };
    step();
  }

  // ---------------- other apps (macOS Music/Spotify via osascript, Linux MPRIS via playerctl) ----------------
  let media = { supported: "", track: null }, mediaTimer = 0;
  async function pollMedia() {
    try { const m = await (await fetch("/api/media", { headers: { "x-luno": "1" } })).json(); media = m; if (expanded) paint(); } catch { /* shell restarting */ }
  }
  const mediaCmd = (cmd) => window.Luno.op({ op: "media_cmd", cmd }).then(() => setTimeout(pollMedia, 400));

  // ---------------- download progress in the pill ----------------
  const running = () => downloads().filter((d) => d.state === "running");

  // ---------------- UI ----------------
  function build() {
    root = el("div", { id: "island", class: "idle", "aria-label": "Island" });
    pill = el("button", { id: "isl-pill", type: "button", "aria-label": "Open Island", "aria-expanded": "false", onclick: () => (expanded ? collapse() : expand()) },
      el("canvas", { width: 30, height: 12, "aria-hidden": "true" }), el("span", { class: "isl-dl", "aria-hidden": "true" }));
    panel = el("div", { id: "isl-panel", role: "region", "aria-label": "Island", hidden: "" });
    root.append(pill, panel);
    document.body.append(root);
    root.addEventListener("mouseenter", () => { clearTimeout(hideTimer); if (!expanded && localStorage.getItem("luno.island.hover") !== "off") hideTimer = setTimeout(expand, 250); });
    root.addEventListener("mouseleave", () => { clearTimeout(hideTimer); if (expanded) hideTimer = setTimeout(collapse, 500); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && expanded) collapse(); });
    paint();
  }
  const expand = () => { expanded = true; pollMedia(); clearInterval(mediaTimer); mediaTimer = setInterval(pollMedia, 3000); panel.hidden = false; pill.setAttribute("aria-expanded", "true"); root.classList.add("open"); paint(); draw(); };
  const collapse = () => { expanded = false; clearInterval(mediaTimer); panel.hidden = true; pill.setAttribute("aria-expanded", "false"); root.classList.remove("open"); };

  function paint() {
    if (!root) return;
    const playing = !audio.paused && cur >= 0, dls = running();
    root.classList.toggle("idle", !playing && !dls.length);
    root.classList.toggle("playing", playing);
    const dl = pill.querySelector(".isl-dl");
    if (dls.length) { const t = dls.reduce((a, d) => a + (d.total || 0), 0), b = dls.reduce((a, d) => a + d.bytes, 0); dl.textContent = t ? `${Math.round((b / t) * 100)}%` : `${dls.length}↓`; dl.hidden = false; } else dl.hidden = true;
    pill.querySelector("canvas").hidden = !playing;
    if (!expanded) return;
    const c = clip(), tr = cur >= 0 ? queue[cur] : null;
    panel.replaceChildren(
      el("div", { class: "isl-row isl-media" },
        el("div", { class: "isl-art", "aria-hidden": "true" }, el("canvas", { id: "isl-viz", width: 220, height: 56 })),
        el("div", { class: "isl-meta" },
          el("div", { class: "isl-title", id: "isl-title" }, tr ? tr.title : "Nothing playing"),
          el("div", { class: "isl-sub", id: "isl-time" }, tr ? `${fmtT(audio.currentTime)} / ${fmtT(audio.duration)}` : "Add audio files from this device to play them here")),
        el("div", { class: "isl-ctl" },
          el("button", { type: "button", id: "isl-prev", "aria-label": "Previous", disabled: cur <= 0, onclick: () => play(cur - 1) }, "⏮"),
          el("button", { type: "button", id: "isl-play", "aria-label": audio.paused ? "Play" : "Pause", class: "main", onclick: toggle }, audio.paused ? "▶" : "⏸"),
          el("button", { type: "button", id: "isl-next", "aria-label": "Next", disabled: cur + 1 >= queue.length, onclick: () => play(cur + 1) }, "⏭"))),
      el("input", { id: "isl-seek", type: "range", min: 0, max: audio.duration || 0, step: 0.1, value: audio.currentTime || 0, "aria-label": "Seek", oninput: (e) => { e.target.dragging = true; audio.currentTime = Number(e.target.value); }, onchange: (e) => { e.target.dragging = false; } }),
      media.track ? el("div", { class: "isl-row isl-sys", id: "isl-sys" },
        el("div", { class: "isl-meta" }, el("div", { class: "isl-title" }, media.track.title), el("div", { class: "isl-sub" }, `${media.track.artist ? media.track.artist + " · " : ""}${media.track.source}${media.track.playing ? "" : " (paused)"}`)),
        el("div", { class: "isl-ctl" }, el("button", { type: "button", "aria-label": "Previous (system)", onclick: () => mediaCmd("previous") }, "⏮"), el("button", { type: "button", id: "isl-sys-play", "aria-label": "Play or pause (system)", onclick: () => mediaCmd("play-pause") }, media.track.playing ? "⏸" : "▶"), el("button", { type: "button", "aria-label": "Next (system)", onclick: () => mediaCmd("next") }, "⏭")))
        : el("div", { class: "isl-sub", id: "isl-sys-none" }, media.supported ? `Other apps: ${media.supported}. Nothing is playing there right now.` : "Controlling other apps’ music isn’t available on Windows yet."),
      queue.length > 1 ? el("ul", { class: "isl-queue" }, ...queue.map((q, i) => el("li", { class: i === cur ? "now" : "" }, el("button", { type: "button", onclick: () => play(i) }, q.title)))) : "",
      ...dls.map((d) => el("div", { class: "isl-dlrow" }, el("span", {}, d.name), el("progress", { max: 100, value: d.total ? Math.round((d.bytes / d.total) * 100) : 0 }))),
      el("div", { class: "isl-row isl-foot" },
        el("label", { class: "isl-add" }, "Add music…", el("input", { id: "isl-file", type: "file", accept: "audio/*", multiple: "", class: "sr-only", onchange: addFiles })),
        el("button", { type: "button", id: "isl-clip", onclick: () => { collapse(); openClipboard(); } }, `Clipboard ${mod}⇧V`),
        el("button", { type: "button", id: "isl-hide", title: `Hide Island (show again with ${mod}⇧I)`, onclick: () => { collapse(); root.hidden = true; localStorage.setItem("luno.island", "off"); toast(`Island hidden. ${mod}+Shift+I brings it back.`); } }, "Hide")));
    draw();
  }
  function addFiles(e) {
    const files = [...e.target.files].filter((f) => /^audio\//.test(f.type) || /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus)$/i.test(f.name));
    for (const f of files) queue.push({ title: titleOf(f), url: URL.createObjectURL(f) });
    if (files.length && cur < 0) play(0); else paint();
  }

  // ---------------- Clipboard overlay ----------------
  let ov = null, sel = 0, q = "";
  const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t * 1000).toLocaleDateString(); };
  const matches = () => { const c = clip().items.filter((i) => !q || i.text.toLowerCase().includes(q.toLowerCase())); return [...c.filter((i) => i.pinned), ...c.filter((i) => !i.pinned)]; };
  function closeClipboard() { if (!ov) return; ov.remove(); ov = null; q = ""; }
  function openClipboard() {
    if (ov) return closeClipboard();
    sel = 0; q = "";
    ov = el("div", { id: "clip", class: "overlay", role: "dialog", "aria-modal": "true", "aria-label": "Clipboard history" });
    ov.addEventListener("mousedown", (e) => { if (e.target === ov) closeClipboard(); });
    document.body.append(ov); paintClip(); const i = ov.querySelector("#clip-q"); i && i.focus();
  }
  function paintClip() {
    if (!ov) return;
    const c = clip(), keep = ov.querySelector("#clip-q") ? ov.querySelector("#clip-q").value : q;
    const box = el("div", { class: "clip-box" });
    if (!c.enabled) {
      box.append(el("h2", {}, "Clipboard history"),
        el("p", {}, "luno can remember the text you copy so you can paste it again later. It is off until you turn it on."),
        el("ul", { class: "clip-facts" }, el("li", {}, "Text only, the last 200 entries, 100 KB each."), el("li", {}, "Stored on this device in an owner-only file. Never uploaded."), el("li", {}, "It also sees what other apps copy, including passwords from a password manager. Turn it off, or clear it, whenever you like.")),
        c.available ? el("p", { class: "dim" }, `Reads the clipboard with ${c.backend}.`) : el("p", { class: "clip-warn", role: "alert" }, "No clipboard tool found. On Linux install wl-clipboard (Wayland) or xclip / xsel (X11)."),
        el("div", { class: "clip-actions" }, el("button", { type: "button", class: "primary", id: "clip-on", disabled: !c.available, onclick: () => api({ op: "clip_enable", on: true }).then(() => paintClip()) }, "Turn on"), el("button", { type: "button", onclick: closeClipboard }, "Not now")));
    } else {
      const list = matches(); sel = Math.min(sel, Math.max(0, list.length - 1));
      const inp = el("input", { id: "clip-q", type: "text", placeholder: "Search clipboard history…", "aria-label": "Search clipboard history", spellcheck: "false", value: keep, oninput: (e) => { q = e.target.value; sel = 0; paintClip(); } });
      box.append(el("div", { class: "clip-field" }, inp),
        el("ul", { id: "clip-list", role: "listbox" }, ...(list.length ? list.map((it, i) => el("li", { role: "option", "aria-selected": String(i === sel), class: (i === sel ? "sel " : "") + (it.pinned ? "pinned" : ""), "data-id": it.id, onclick: () => pick(it) },
          el("span", { class: "clip-text" }, it.text.length > 220 ? it.text.slice(0, 220) + "…" : it.text),
          el("span", { class: "clip-when" }, (it.pinned ? "pinned · " : "") + ago(it.at)),
          el("button", { type: "button", class: "clip-pin", "aria-label": it.pinned ? "Unpin" : "Pin", onclick: (e) => { e.stopPropagation(); api({ op: "clip_pin", id: it.id }).then(paintClip); } }, it.pinned ? "★" : "☆"),
          el("button", { type: "button", class: "clip-del", "aria-label": "Delete", onclick: (e) => { e.stopPropagation(); api({ op: "clip_delete", id: it.id }).then(paintClip); } }, "✕"))) : [el("li", { class: "clip-empty" }, q ? "Nothing matches." : "Nothing yet. Copy some text in any app and it appears here.")])),
        el("div", { class: "clip-foot" }, el("span", {}, "↑↓ choose · Enter copy · ⌫ delete · ", `${mod}+P pin · Esc close`),
          el("button", { type: "button", id: "clip-clear", onclick: () => api({ op: "clip_clear", all: false }).then(paintClip) }, "Clear unpinned"),
          el("button", { type: "button", id: "clip-off", onclick: () => api({ op: "clip_clear", all: true }).then(() => api({ op: "clip_enable", on: false })).then(paintClip) }, "Turn off & erase")));
    }
    ov.replaceChildren(box);
    const i = ov.querySelector("#clip-q"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
    const s = ov.querySelector("li.sel"); s && s.scrollIntoView({ block: "nearest" });
  }
  async function pick(it) { if (await api({ op: "clip_copy", id: it.id })) { closeClipboard(); toast("Copied to the clipboard"); } }
  document.addEventListener("keydown", (e) => {
    const m = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (m && e.shiftKey && k === "v") { e.preventDefault(); openClipboard(); return; }
    if (m && e.shiftKey && k === "i") { e.preventDefault(); root.hidden = false; localStorage.removeItem("luno.island"); expanded ? collapse() : expand(); return; }
    if (!ov) return;
    const list = matches();
    if (e.key === "Escape") { e.preventDefault(); closeClipboard(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(list.length - 1, sel + 1); paintClip(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); paintClip(); }
    else if (e.key === "Enter" && list[sel]) { e.preventDefault(); pick(list[sel]); }
    else if (e.key === "Backspace" && e.target.id === "clip-q" && !e.target.value && list[sel]) { e.preventDefault(); api({ op: "clip_delete", id: list[sel].id }).then(paintClip); }
    else if (m && k === "p" && list[sel]) { e.preventDefault(); api({ op: "clip_pin", id: list[sel].id }).then(paintClip); }
  }, true);

  function sync() { if (!root) return; paint(); if (ov) paintClip(); }
  document.addEventListener("DOMContentLoaded", () => { build(); if (localStorage.getItem("luno.island") === "off") root.hidden = true; });
  // The clipboard watcher runs in the shell process; refresh state while the overlay is open.
  setInterval(() => { if (ov && clip().enabled && typeof refresh === "function") refresh(); }, 1500);
  return { sync, openClipboard, expand, collapse, queue, audio };
})();
