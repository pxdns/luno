(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const store = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };

  /* theme + accent */
  const ACCENTS = [["Vermilion", "#e8512b"], ["Moss", "#4f7a3a"], ["Ochre", "#c98a14"], ["Ink blue", "#2c5d8f"]];
  const sw = $("#sw");
  ACCENTS.forEach(([n, c]) => { const b = document.createElement("button"); b.type = "button"; b.style.setProperty("--c", c); b.title = n; b.setAttribute("aria-label", "Accent: " + n); b.dataset.c = c; sw.appendChild(b); });
  const syncSw = () => { const cur = getComputedStyle(root).getPropertyValue("--g").trim().toLowerCase(); $$("button", sw).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.c === cur))); };
  sw.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; root.style.setProperty("--g", b.dataset.c); store("luno-accent", b.dataset.c); syncSw(); };
  const effTheme = () => root.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const syncTheme = () => $$("#themeseg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === effTheme())));
  $("#themeseg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; root.dataset.theme = b.dataset.t; store("luno-theme", b.dataset.t); syncTheme(); };
  syncSw(); syncTheme();

  /* image stacks: crossfade between real screenshots */
  function stack(imgsEl, key) { $$("img", imgsEl).forEach((i) => i.classList.toggle("off", i.dataset.k !== key)); }
  const CAPS = {
    home: "Home Space: two pinned pages, a new tab, the waterfall wallpaper.",
    work: "Work Space: its own colour, a Specs folder, a page open as text.",
    split: "Split view in the Work Space. The orange frame marks the focused pane.",
    cmd: "The command bar, searching for \"re\".",
    light: "Light theme, glass material."
  };
  const hseg = $("#heroseg"), himgs = $("#win .imgs"), hcap = $("#herocap");
  hcap.textContent = CAPS.home;
  hseg.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    $$("button", hseg).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    stack(himgs, b.dataset.k); hcap.textContent = CAPS[b.dataset.k];
  };
  const SP = ["Home: teal, house icon. Two pinned pages and one open tab.", "Work: orange, briefcase. A Specs folder and three pages.", "Research: blue, book. A page open in the reader view.", "Play: violet, game controller. One page."];
  const rail = $("#sprail"), spi = $("#spImgs"), spcap = $("#spcap");
  spcap.textContent = SP[0];
  rail.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    $$("button", rail).forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    stack(spi, b.dataset.k); spcap.textContent = SP[+b.dataset.k];
  };
  rail.onkeydown = (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const all = $$("button", rail), i = all.indexOf(document.activeElement); if (i < 0) return;
    const n = all[(i + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]; n.focus(); n.click(); e.preventDefault();
  };
  const mt = { v: "light", m: "glass" }, mi = $("#matImgs");
  const msync = () => { stack(mi, mt.v + "-" + mt.m); $$("#matTheme button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === mt.v))); $$("#matMat button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === mt.m))); };
  $("#matTheme").onclick = (e) => { const b = e.target.closest("button"); if (b) { mt.v = b.dataset.v; msync(); } };
  $("#matMat").onclick = (e) => { const b = e.target.closest("button"); if (b) { mt.m = b.dataset.v; msync(); } };

  /* hero: a little tilt that follows the pointer */
  const stage = $("#stage"), win = $("#win");
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches && matchMedia("(hover: hover)").matches) {
    stage.addEventListener("pointermove", (e) => { const r = stage.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5; win.style.transform = `rotateY(${(x * 2.4).toFixed(2)}deg) rotateX(${(-y * 2.4).toFixed(2)}deg)`; });
    stage.addEventListener("pointerleave", () => { win.style.transform = ""; });
  }

  /* real `luno mcp` output */
  fetch("assets/mcp-transcript.txt").then((r) => r.text()).then((t) => {
    const pre = $("#mcp"); pre.textContent = "";
    t.trim().split("\n").forEach((l) => {
      const s = document.createElement("span"); s.textContent = l + "\n";
      if (l.startsWith("$")) s.style.fontWeight = "700"; else if (l.startsWith(">")) s.className = "c"; else if (/isError|denied/.test(l)) s.className = "e";
      pre.appendChild(s);
    });
  }).catch(() => { $("#mcp").textContent = "(transcript unavailable offline; run site/tools/mcp-transcript.sh)"; });
})();
