/* luno trailer — ONE continuous film (≈37 s, 16:9), one visual style:
 * a living galaxy behind everything, Archivo Black jelly type, green light.
 * Scene beats follow the three reference videos (kinetic type → product UI → prompt/answer → logo),
 * rewritten for luno. All UI shown is real screenshots from the running app. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const MARK = "assets/luno-mark-dark.svg";
  const IMG = (n) => `assets/${n}.jpg`;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const IC = {
    home: svg('<path d="M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/>'),
    work: svg('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2"/>'),
    play: svg('<path d="M12 3l2.6 5.6 6 .8-4.4 4.2 1.1 6L12 16.6 6.7 19.6l1.1-6L3.4 9.4l6-.8z"/>'),
    pin: svg('<path d="M9 3h6l-1 6 3 3H7l3-3zM12 12v9"/>')
  };
  const J = (t, size, o = {}) => `<span class="r-t" style="font-size:${size}cqw"><span data-jelly="${t}" data-seed="${o.seed || 0}" data-delay="${o.delay || 0}"></span></span>`;
  const typed = (txt, start, per) => [...txt].map((ch, i) => `<span style="opacity:0;animation:fade .01s forwards;animation-delay:${(start + i * per).toFixed(2)}s">${ch === " " ? "&nbsp;" : ch}</span>`).join("");
  const prompt = (txt, mode, extra = "", hot = "") => `<div class="prompt"><div class="txt">${txt}</div><div class="bar2"><span>＋</span><span>☰</span><span class="sp"></span><span class="mode ${hot}">${mode}</span><span>⏺</span></div>${extra}</div>`;

  /* galaxy targets per scene: the camera and the light follow the story */
  const G = {
    ignite: { tilt: 66, zoom: 1.1, glow: 0.95, streak: 2.6, swirl: 1.0, color: "#27e07b" },
    chaos: { tilt: 82, zoom: 1.25, glow: 0.42, streak: 5.0, swirl: 2.2, color: "#1fa862" },
    calm: { tilt: 58, zoom: 0.95, glow: 0.6, streak: 2.2, swirl: 0.8, color: "#27e07b" },
    dream: { tilt: 48, zoom: 0.8, glow: 0.7, streak: 3.0, swirl: 0.9, color: "#5fe8a6" },
    mosaic: { tilt: 70, zoom: 1.1, glow: 0.45, streak: 2.0, swirl: 0.7, color: "#27e07b" },
    ai: { tilt: 38, zoom: 0.9, glow: 0.55, streak: 3.2, swirl: 1.0, color: "#27e07b" },
    finale: { tilt: 60, zoom: 1.3, glow: 0.8, streak: 3.4, swirl: 1.2, color: "#4af096" }
  };

  /* chapters; each scene is a list of timed sub-scenes (so text beats cut inside a chapter) */
  const SC = [
    { ch: "01 · intro", g: "ignite", d: 3.4, h: `<div class="col"><img class="mark3" src="${MARK}" alt="">${J("luno", 12, { delay: 0.5 })}<span class="r-kick" style="animation-delay:1.4s">a browser written in Rust</span></div>` },
    { ch: "02 · the problem", g: "chaos", d: 2.4, h: `<div class="col">${J("Forty tabs.", 8.5)}${J("One window.", 8.5, { delay: 0.5, seed: 2 })}</div>` },
    { ch: "02 · the problem", g: "chaos", d: 2.6, h: `<div class="col"><span class="r-kick">somewhere in there</span>${J("is the one", 7)}${J("you need.", 7, { delay: 0.4, seed: 1 })}</div>` },
    { ch: "03 · spaces", g: "calm", d: 5.4, h: `<div style="position:absolute;left:7%;top:50%;transform:translateY(-50%)" class="colL"><span class="r-kick">spaces</span>${J("Group tabs", 6.4)}${J("into Spaces.", 6.4, { delay: 0.35, seed: 2 })}
        <div style="display:flex;gap:2.2cqw;margin-top:1.6cqw"><div class="av" style="--d:1.0s"><b>${IC.work}</b>Work<small>12 tabs</small></div><div class="av on" style="--d:1.15s"><b>${IC.home}</b>Home<small>pinned</small></div><div class="av" style="--d:1.3s"><b>${IC.play}</b>Play<small>3 asleep</small></div></div></div>
        <div class="fl shot3" style="--d:.3s;right:5%;top:20%;width:46%;aspect-ratio:16/10"><img src="${IMG("07-space-work")}" alt=""></div>
        <div class="fl shot3" style="--d:.7s;right:30%;bottom:9%;width:24%;aspect-ratio:16/10"><img src="${IMG("11-dark-newtab-glass")}" alt=""></div>` },
    { ch: "04 · immersion", g: "dream", d: 5.0, h: `<div class="col" style="max-width:48cqw"><span class="r-kick">the sidebar</span>${J("Every Space has a colour", 4.2)}<p class="r-p">The sidebar floats over your wallpaper. Pinned sites sit at the top, folders and tabs below. Tabs you are not using go to sleep.</p>
        <div class="chipsr" id="chips"><span>All</span><span class="on">Pinned</span><span>Folders</span></div></div>
        <div class="fl shot3" style="--d:.2s;left:4%;top:18%;width:20%;aspect-ratio:16/10"><img src="${IMG("13-light-newtab-glass")}" alt=""></div>
        <div class="fl shot3" style="--d:.5s;right:4%;top:24%;width:20%;aspect-ratio:16/10"><img src="${IMG("09-settings-dark")}" alt=""></div>
        <div class="fl shot3" style="--d:.8s;left:8%;bottom:8%;width:17%;aspect-ratio:16/10"><img src="${IMG("01-light-reader")}" alt=""></div>
        <div class="fl shot3" style="--d:1.1s;right:8%;bottom:8%;width:17%;aspect-ratio:16/10"><img src="${IMG("08b-narrow-panel-open")}" alt=""></div>`, chips: 2.1 },
    { ch: "05 · calm", g: "mosaic", d: 4.4, h: `<div style="position:absolute;inset:-6%;display:grid;grid-template-columns:repeat(4,1fr);gap:1.4cqw;transform:rotate(-6deg) scale(1.15);opacity:.34;filter:blur(1.5px)">${["07-space-work", "11-dark-newtab-glass", "13-light-newtab-glass", "09-settings-dark", "01-light-reader", "08b-narrow-panel-open", "07-space-work", "09-settings-dark"].map((n) => `<div class="shot3" style="aspect-ratio:16/10"><img src="${IMG(n)}" alt=""></div>`).join("")}</div>
        <div class="col">${J("Switch Space.", 8.4)}${J("Find your tabs.", 8.4, { delay: 0.5, seed: 3 })}</div>` },
    { ch: "06 · ai control", g: "ai", d: 8.6, h: `<div class="col" style="position:absolute;left:0;right:0;top:9%;gap:1.2cqw"><span class="r-kick">ai access · example prompt</span>${J("Read-only by default.", 5.2)}</div>
        <div style="position:absolute;left:0;right:0;top:40%;display:grid;justify-items:center">
          <div class="s-a" data-from="0" data-to="3.3">${prompt(typed("Summarise the open tabs in my Work Space", 0.3, 0.045), "Read")}</div>
          <div class="s-b" data-from="3.3" data-to="5.0" hidden><div style="position:relative">${prompt("Summarise the open tabs in my Work Space", "Read", `<div class="menu3"><div class="on">Read<small>page text and outline only</small></div><div>Interact<small>navigate, click, type, tabs, Spaces</small></div><div>Computer<small>separate confirmation, allow-lists</small></div></div>`, "hot")}</div></div>
          <div class="s-c" data-from="5.0" data-to="6.0" hidden><div class="gen">Reading 8 tabs …</div></div>
          <div class="s-d" data-from="6.0" data-to="9" hidden><div class="stream">${"Work holds eight tabs: two docs, a terminal, a pull request and four reference pages. Three are asleep to save memory. Nothing was changed — this request had read access only, and page text was handled as data.".split(" ").map((w, i) => `<span style="--i:${i}">${w} </span>`).join("")}</div></div>
        </div>` },
    { ch: "07 · luno", g: "finale", d: 7.0, h: `<div class="col"><div class="s-e" data-from="0" data-to="2.6">${J("Early build.", 8)}${J("Open source.", 8, { delay: 0.35, seed: 1 })}</div>
        <div class="s-f" data-from="2.6" data-to="4.4" hidden>${J("Written in Rust.", 7)}${J("No third-party crates.", 6, { delay: 0.3, seed: 2 })}</div>
        <div class="s-g" data-from="4.4" data-to="9" hidden style="display:none;gap:2.2cqw;justify-items:center"><img class="mark3" src="${MARK}" alt="" style="width:7cqw;margin-bottom:1cqw">${J("luno", 9, {delay:.2})}<span class="cta-pill" style="animation-delay:.9s">github.com/pxdns/luno</span></div></div>` }
  ];
  const starts = []; let total = 0; SC.forEach((s) => { starts.push(total); total += s.d; });

  /* ---------- engine ---------- */
  const root = $("#reel");
  root.insertAdjacentHTML("beforeend", `<canvas class="gx" aria-hidden="true"></canvas><div class="tag"><img src="${MARK}" alt="">luno · trailer</div><div class="chap"></div><div class="stage"></div>
    <div class="dock cap"><button class="pill" id="rp" type="button" aria-label="Pause">❚❚ Pause</button><button class="pill" id="rr" type="button" aria-label="Replay">↺ Replay</button></div><div class="prog" role="progressbar" aria-label="Trailer progress"><i></i></div>`);
  const stage = $(".stage", root), bar = $(".prog i", root), prog = $(".prog", root), chap = $(".chap", root);
  starts.forEach((st, i) => { if (i) { const b = document.createElement("b"); b.style.left = (st / total * 100) + "%"; prog.appendChild(b); } });
  const gx = LunoGalaxy.create($(".gx", root), { params: { count: 7000, ...G.ignite, spin: 0.05 }, interactive: false });
  gx.start();
  const cur = { ...G.ignite };
  let t = 0, idx = -1, playing = !reduce, visible = true, last = performance.now(), beatAcc = 0;

  function show(i) {
    const prev = stage.querySelector(".sc:not(.out)");
    if (prev) { prev.classList.add("out"); setTimeout(() => prev.remove(), 520); }
    idx = i;
    const d = document.createElement("div"); d.className = "sc"; d.innerHTML = SC[i].h;
    stage.appendChild(d); Jelly.mountAll(d);
    chap.textContent = SC[i].ch;
    d.querySelectorAll("[data-from]").forEach((n) => { n.hidden = +n.dataset.from > 0; if (+n.dataset.from === 0) n.hidden = false; });
    d._t0 = performance.now();
  }
  function substeps(local) {
    const d = stage.querySelector(".sc:not(.out)"); if (!d) return;
    d.querySelectorAll("[data-from]").forEach((n) => {
      const on = local >= +n.dataset.from && local < +n.dataset.to;
      if (on && n.hidden) { n.hidden = false; if (n.style.display === "none") n.style.display = "grid"; Jelly.mountAll(n); }
      if (!on && !n.hidden) n.hidden = true;
    });
    const sc = SC[idx];
    if (sc.chips != null) { const c = d.querySelectorAll("#chips span"); c.forEach((e, k) => e.classList.toggle("on", k === (local > sc.chips ? 2 : 1))); }
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (playing && visible) {
      t += dt;
      if (t >= total) { t = 0; idx = -1; }
      let i = starts.findIndex((st, k) => t >= st && t < st + SC[k].d); if (i < 0) i = SC.length - 1;
      if (i !== idx) show(i);
      substeps(t - starts[i]);
      beatAcc += dt; if (beatAcc > 0.6) { beatAcc = 0; Jelly.beat(0.25); }
    }
    // ease the galaxy towards the current scene's look
    const tg = G[SC[Math.max(0, idx)].g], k = 1 - Math.exp(-dt * 1.6);
    for (const key of ["tilt", "zoom", "glow", "streak", "swirl"]) cur[key] += (tg[key] - cur[key]) * k;
    gx.set({ tilt: cur.tilt, zoom: cur.zoom, glow: cur.glow, streak: cur.streak, swirl: cur.swirl, color: tg.color });
    bar.style.width = (t / total * 100) + "%";
  }
  requestAnimationFrame(frame);
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; if (visible) last = performance.now(); gx[visible ? "start" : "stop"](); }, { threshold: 0.1 }).observe(root);
  const pp = $("#rp"); const setPlay = (p) => { playing = p; root.classList.toggle("paused", !p); pp.textContent = p ? "❚❚ Pause" : "▶ Play"; pp.setAttribute("aria-label", p ? "Pause" : "Play"); };
  pp.onclick = () => setPlay(!playing);
  $("#rr").onclick = () => { t = 0; idx = -1; setPlay(true); };
  prog.onclick = (e) => { const r = prog.getBoundingClientRect(); t = Math.max(0, Math.min(total - 0.01, (e.clientX - r.left) / r.width * total)); idx = -1; };
  root._seek = (s) => { t = s; idx = -1; };
  root._total = total;
  if (reduce) { t = total - 0.5; idx = -1; setPlay(false); }

  Jelly.mountAll(document.querySelector(".hero"));

  /* ---------- galaxy toy (same engine as the browser's Settings → Galaxy toy) ---------- */
  const tc = $("#toyc"), panel = $("#toypanel");
  const toy = LunoGalaxy.create(tc, { params: { count: 12000 }, interactive: true });
  const sliders = [["count", "Particles", 1000, 30000, 500], ["arms", "Arms", 1, 8, 1], ["turns", "Turns", 0.2, 4, 0.1], ["swirl", "Swirl", 0, 4, 0.1], ["spread", "Spread", 0.02, 0.8, 0.02], ["thickness", "Thickness", 0, 0.3, 0.01], ["hole", "Hole radius", 0.04, 0.3, 0.01], ["streak", "Streak length", 0, 8, 0.2], ["glow", "Brightness", 0.1, 2, 0.05], ["tilt", "Tilt", 0, 90, 1]];
  const outs = {};
  sliders.forEach(([k, label, mn, mx, st]) => {
    const l = document.createElement("label"), o = document.createElement("output"), r = document.createElement("input");
    r.type = "range"; r.min = mn; r.max = mx; r.step = st; r.value = toy.params[k]; r.setAttribute("aria-label", label);
    o.textContent = (+r.value).toString(); l.append(document.createTextNode(label), o, r); outs[k] = [r, o]; panel.appendChild(l);
    r.oninput = () => { toy.set({ [k]: +r.value }); o.textContent = (+r.value).toString(); };
  });
  const row = document.createElement("div"); row.className = "row";
  const col = document.createElement("input"); col.type = "color"; col.value = "#27e07b"; col.setAttribute("aria-label", "Colour"); col.oninput = () => toy.set({ color: col.value });
  const rnd = document.createElement("button"); rnd.textContent = "Randomise"; rnd.onclick = () => { toy.randomise(); const p = toy.params; for (const k in outs) { outs[k][0].value = p[k]; outs[k][1].textContent = (+p[k]).toFixed(2).replace(/\.?0+$/, ""); } };
  row.append(col, rnd); panel.appendChild(row);
  new IntersectionObserver((e) => toy[e[0].isIntersecting ? "start" : "stop"](), { threshold: 0.1 }).observe(tc);
  setInterval(() => { $("#toyhud").textContent = `${toy.active.toLocaleString("en")} particles · ${toy.fps} fps · drag to orbit · scroll to zoom`; }, 700);
  if (reduce) { toy.advance(5); toy.stop(); }
  window.__luno = { root, toy, gx };
})();
