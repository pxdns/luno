// Island (music player + visualiser + download progress) and Clipboard history overlay.
// The Island belongs to the screen, not the page: luno-desktop shows this file in its own window at
// the notch (/native?view=island) and the clipboard in a menu-bar popup (/native?view=clip). In a
// plain browser tab there is no Island unless you ask for one with Ctrl/⌘+Shift+I.
// Uses shell.js (or native.js) globals (S, el, api, toast, $).
const Island = (() => {
  // shell.js's el() sets attributes, so disabled:false would still disable; handle it as a property here.
  const el = (tag, props = {}, ...kids) => { const { disabled, ...rest } = props; const n = window.Luno.el(tag, rest, ...kids); if (disabled !== undefined) n.disabled = !!disabled; return n; };
  const clip = () => (typeof S !== "undefined" && S && S.clipboard) || { enabled: false, available: false, backend: "none", items: [] };
  const downloads = () => (typeof S !== "undefined" && S && S.downloads) || [];
  const isMac = /Mac/i.test(navigator.platform || "");
  const mod = isMac ? "⌘" : "Ctrl";
  const VIEW = new URLSearchParams(location.search).get("view"), NATIVE = !!window.LUNO_NATIVE;
  const post = (m) => window.ipc && window.ipc.postMessage(m);
  const px = (k) => Number(new URLSearchParams(location.search).get(k)) || 0;
  const NW = px("nw"), NH = px("nh"); // the real notch, measured by luno-desktop (0 = no notch)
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
  audio.addEventListener("timeupdate", () => { const r = panel && panel.querySelector("#isl-seek"); if (r && !r.dragging) { r.max = audio.duration || 0; r.value = audio.currentTime; } const t = panel && panel.querySelector("#isl-time"), c = panel && panel.querySelector("#isl-cur"); if (t) t.textContent = fmtT(audio.duration); if (c) c.textContent = fmtT(audio.currentTime); });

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
      if (a && !pill.hidden) bars(a, 6); if (b && expanded) bars(b, 14);
      if (!audio.paused || expanded) raf = requestAnimationFrame(step);
    };
    step();
  }

  // ---------------- other apps (macOS Music/Spotify via osascript, Linux MPRIS via playerctl) ----------------
  let source = "local", media = { supported: "", track: null }, mediaTimer = 0;
  async function pollMedia() {
    try { const m = await (await fetch("/api/media", { headers: { "x-luno": "1" } })).json(); media = m; if (expanded || VIEW) paint(); } catch { /* shell restarting */ }
  }
  const mediaCmd = (cmd) => window.Luno.op({ op: "media_cmd", cmd }).then(() => setTimeout(pollMedia, 400));

  // ---------------- download progress in the pill ----------------
  const running = () => downloads().filter((d) => d.state === "running");

  // ---------------- UI ----------------
  // A notch-style island: one black shape fused to the top edge (concave "ears"), compact when
  // something is happening, wider when opened.
  const hue = (str) => { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const art = (title, size) => { const h = hue(title || "luno"); const a = el("div", { class: "isl-art", "aria-hidden": "true", style: `width:${size}px;height:${size}px;background:linear-gradient(135deg,hsl(${h} 60% 42%),hsl(${(h + 50) % 360} 65% 28%))` }); a.textContent = "♪"; return a; };
  function build() {
    root = el("div", { id: "island", class: "idle" + (isMac && !VIEW ? " mac" : "") + (NW ? " notch" : ""), "aria-label": "Island" });
    pill = el("button", { id: "isl-pill", type: "button", "aria-label": "Open Island", "aria-expanded": "false", onclick: () => (expanded ? collapse() : expand()) },
      el("span", { class: "isl-mini" }), el("canvas", { width: 36, height: 14, "aria-hidden": "true" }), el("span", { class: "isl-dl", "aria-hidden": "true" }));
    panel = el("div", { id: "isl-panel", role: "region", "aria-label": "Island", hidden: "" });
    if (NH) pill.style.height = `${NH}px`;
    root.append(pill, panel);
    document.body.append(root);
    root.addEventListener("mouseenter", () => { clearTimeout(hideTimer); if (!expanded) hideTimer = setTimeout(expand, 250); });
    root.addEventListener("mouseleave", () => { clearTimeout(hideTimer); if (expanded) hideTimer = setTimeout(collapse, 500); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && expanded) collapse(); });
    paint();
  }
  const expand = () => { expanded = true; pollMedia(); clearInterval(mediaTimer); mediaTimer = setInterval(pollMedia, 3000); panel.hidden = false; pill.setAttribute("aria-expanded", "true"); root.classList.add("open"); paint(); draw(); setTimeout(fit, 340); };
  const collapse = () => { expanded = false; clearInterval(mediaTimer); panel.hidden = true; pill.setAttribute("aria-expanded", "false"); root.classList.remove("open"); paint(); };

  let painted = "", sent = "", shrink = 0;
  // In its own window the page tells luno-desktop how big to be: grow first, shrink after the animation.
  function fit() {
    if (VIEW !== "island") return;
    const idle = root.classList.contains("idle"), ear = idle && !expanded ? 6 : 14;
    const w = expanded ? Math.max(400, NW + 130) : idle ? NW || 64 : NW ? NW + 92 : 190;
    root.style.width = `${w}px`; root.style.setProperty("--ear", `${ear}px`);
    const size = [w + 2 * ear, root.querySelector("#isl-pill").offsetHeight + (expanded ? panel.scrollHeight : 0)];
    const m = `size ${size[0]} ${Math.min(700, Math.max(12, Math.ceil(size[1])))}`;
    if (m === sent) return;
    const grows = size[0] * size[1] >= (fit.area || 0); fit.area = size[0] * size[1]; sent = m;
    clearTimeout(shrink); shrink = setTimeout(() => post(m), grows ? 0 : 340);
  }
  function paint() {
    if (!root) return;
    const playing = !audio.paused && cur >= 0, sysPlaying = !!(media.track && media.track.playing), dls = running();
    const tr = cur >= 0 ? queue[cur] : null, label = tr ? tr.title : media.track ? media.track.title : "";
    const showSys = VIEW === "island" && sysPlaying;
    root.classList.toggle("idle", !playing && !showSys && !dls.length && !expanded);
    root.classList.toggle("playing", playing);
    const dl = pill.querySelector(".isl-dl");
    if (dls.length) { const t = dls.reduce((a, d) => a + (d.total || 0), 0), b = dls.reduce((a, d) => a + d.bytes, 0); dl.textContent = t ? `${Math.round((b / t) * 100)}%` : `${dls.length}↓`; dl.hidden = false; } else dl.hidden = true;
    pill.querySelector("canvas").hidden = !playing;
    pill.querySelector(".isl-mini").replaceChildren(playing || showSys || expanded ? art(label, 18) : "");
    if (!expanded) { painted = ""; fit(); return; }
    // Rebuild only when something visible changed, so polling can't steal focus or a slider drag.
    const sig = JSON.stringify([cur, queue.length, audio.paused, audio.duration, source, media, dls]);
    if (sig === painted) return;
    painted = sig;
    const both = !!media.track && !!tr, sys = !!media.track && (!tr || source === "system");
    const meta = !sys && tr ? { title: tr.title, sub: "On this device" } : media.track ? { title: media.track.title, sub: `${media.track.artist ? media.track.artist + " · " : ""}${media.track.source}` } : { title: "Nothing playing", sub: "Add music, or play something in another app" };
    const isPlay = sys ? sysPlaying : !audio.paused;
    const ctl = (id, lbl, glyph, fn, dis) => el("button", { type: "button", id, "aria-label": lbl, disabled: dis, onclick: fn }, glyph);
    panel.replaceChildren(
      el("div", { class: "isl-top" },
        art(meta.title, 64),
        el("div", { class: "isl-meta" }, el("div", { class: "isl-title", id: "isl-title" }, meta.title), el("div", { class: "isl-sub" }, meta.sub)),
        sys ? "" : el("canvas", { id: "isl-viz", width: 96, height: 40, "aria-hidden": "true" })),
      sys ? "" : el("div", { class: "isl-prog" }, el("span", { id: "isl-cur" }, tr ? fmtT(audio.currentTime) : "0:00"),
        el("input", { id: "isl-seek", type: "range", min: 0, max: audio.duration || 0, step: 0.1, value: audio.currentTime || 0, disabled: !tr || sys, "aria-label": "Seek", oninput: (e) => { e.target.dragging = true; audio.currentTime = Number(e.target.value); }, onchange: (e) => { e.target.dragging = false; } }),
        el("span", { id: "isl-time" }, tr ? fmtT(audio.duration) : "0:00")),
      el("div", { class: "isl-ctl" },
        sys ? ctl("isl-sys-prev", "Previous (system)", "⏮", () => mediaCmd("previous")) : ctl("isl-prev", "Previous", "⏮", () => play(cur - 1), cur <= 0),
        sys ? ctl("isl-sys-play", "Play or pause (system)", isPlay ? "⏸" : "▶", () => mediaCmd("play-pause")) : ctl("isl-play", isPlay ? "Pause" : "Play", isPlay ? "⏸" : "▶", toggle),
        sys ? ctl("isl-sys-next", "Next (system)", "⏭", () => mediaCmd("next")) : ctl("isl-next", "Next", "⏭", () => play(cur + 1), cur + 1 >= queue.length)),
      queue.length > 1 ? el("ul", { class: "isl-queue" }, ...queue.map((q, i) => el("li", { class: i === cur ? "now" : "" }, el("button", { type: "button", onclick: () => play(i) }, q.title)))) : "",
      !media.track && !media.supported ? el("div", { class: "isl-sub", id: "isl-sys-none" }, "Controlling other apps’ music isn’t available on Windows yet.") : "",
      ...dls.map((d) => el("div", { class: "isl-dlrow" }, el("span", {}, d.name), el("progress", { max: 100, value: d.total ? Math.round((d.bytes / d.total) * 100) : 0 }))),
      el("div", { class: "isl-foot" },
        both ? el("button", { type: "button", id: "isl-src", onclick: () => { source = sys ? "local" : "system"; paint(); } }, sys ? "Play from this device" : `Control ${media.track.source}`) : "",
        el("label", { class: "isl-add" }, "Add music…", el("input", { id: "isl-file", type: "file", accept: "audio/*", multiple: "", class: "sr-only", onchange: addFiles })),
        VIEW ? el("button", { type: "button", id: "isl-clip", onclick: () => { collapse(); post("clip-toggle"); } }, "Clipboard") : "",
        el("button", { type: "button", id: "isl-hide", title: VIEW ? "Hide the Island. Bring it back from the tray menu, or with " + mod + "+Shift+I in luno." : `Hide Island (show again with ${mod}⇧I)`, onclick: hide }, "Hide")));
    draw(); fit();
  }
  function hide() {
    collapse();
    if (VIEW) return post("island-toggle");
    root.hidden = true; localStorage.removeItem("luno.island"); toast(`Island hidden. ${mod}+Shift+I brings it back.`);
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
  const outside = (e) => { if (ov && !ov.contains(e.target) && !e.target.closest("#clipbtn")) closeClipboard(); };
  function placeClip() {
    if (VIEW) return; // fills its own window
    const b = $("clipbtn"), r = b && b.offsetParent ? b.getBoundingClientRect() : null;
    ov.style.top = r ? `${r.bottom + 6}px` : "12vh";
    if (r) { ov.style.left = `${Math.max(8, Math.min(innerWidth - 8 - 380, r.right - 380))}px`; ov.style.transform = "none"; } else { ov.style.left = "50%"; ov.style.transform = "translateX(-50%)"; }
  }
  function closeClipboard() { if (!ov) return; if (VIEW) post("clip-hide"); ov.remove(); ov = null; q = ""; document.removeEventListener("mousedown", outside, true); const b = $("clipbtn"); b && b.setAttribute("aria-expanded", "false"); }
  function openClipboard() {
    if (ov) return closeClipboard();
    sel = 0; q = "";
    // A menu-style dropdown under the toolbar button (like a menu-bar extra); centred when the button is hidden.
    ov = el("div", { id: "clip", role: "dialog", "aria-label": "Clipboard history" });
    document.body.append(ov); placeClip(); paintClip(); const i = ov.querySelector("#clip-q"); i && i.focus();
    if (!VIEW) setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
  }
  function paintClip() {
    if (!ov) return;
    const c = clip(), keep = ov.querySelector("#clip-q") ? ov.querySelector("#clip-q").value : q;
    const box = el("div", { class: "clip-box" }); const cb = $("clipbtn"); cb && cb.setAttribute("aria-expanded", "true");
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
          el("span", { class: "clip-n", "aria-hidden": "true" }, i < 9 ? `${mod}${i + 1}` : ""), el("span", { class: "clip-text" }, it.text.length > 220 ? it.text.slice(0, 220) + "…" : it.text),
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
    if (m && e.shiftKey && k === "v" && VIEW !== "island") { e.preventDefault(); openClipboard(); return; }
    if (m && e.shiftKey && k === "i" && !VIEW) {
      e.preventDefault();
      if (NATIVE) return post("island-toggle");
      if (!root) build();
      if (root.hidden) root.hidden = false;
      localStorage.setItem("luno.island", "window"); expanded ? collapse() : expand(); return;
    }
    if (!ov) return;
    const list = matches();
    if (m && /^[1-9]$/.test(e.key) && list[Number(e.key) - 1]) { e.preventDefault(); e.stopPropagation(); pick(list[Number(e.key) - 1]); return; }
    if (e.key === "Escape") { e.preventDefault(); closeClipboard(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(list.length - 1, sel + 1); paintClip(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); paintClip(); }
    else if (e.key === "Enter" && list[sel]) { e.preventDefault(); pick(list[sel]); }
    else if (e.key === "Backspace" && e.target.id === "clip-q" && !e.target.value && list[sel]) { e.preventDefault(); api({ op: "clip_delete", id: list[sel].id }).then(paintClip); }
    else if (m && k === "p" && list[sel]) { e.preventDefault(); api({ op: "clip_pin", id: list[sel].id }).then(paintClip); }
  }, true);

  function mountButton() {
    const b = $("clipbtn"); if (!b) return;
    b.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M9 4.5h6v2.5H9z"/><path d="M8.5 12h7M8.5 15.5h5"/></svg>';
    b.onclick = () => openClipboard();
  }
  function sync() { if (root) paint(); if (ov) paintClip(); }
  document.addEventListener("DOMContentLoaded", () => {
    if (VIEW) document.body.className = `view-${VIEW}`;
    if (VIEW === "clip") return;
    if (VIEW === "island") { build(); setInterval(pollMedia, 4000); pollMedia(); return; }
    mountButton();
    if (!NATIVE && localStorage.getItem("luno.island") === "window") build();
  });
  // luno-desktop calls this each time it shows the clipboard window.
  const nativeShow = async () => { await refresh(); if (!ov) openClipboard(); };
  // The clipboard watcher runs in the shell process; refresh state while the overlay is open.
  setInterval(() => { if (ov && clip().enabled && typeof refresh === "function") refresh(); }, 1500);
  return { sync, nativeShow, openClipboard, expand, collapse, queue, audio };
})();
