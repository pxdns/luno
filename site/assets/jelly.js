/* luno jelly type — soft-body letters (DOM + spring physics, no dependencies).
 * Each letter is a damped spring on scale / offset / rotation. Letters drop in with
 * squash-and-stretch, get shoved by the pointer, and pulse on Jelly.beat().
 * Typeface: Archivo Black (SIL OFL 1.1), see OFL-ArchivoBlack.txt.
 * Idea and feel inspired by moji.dance; this is an independent Canvas-free DOM implementation.
 */
(function (root) {
  "use strict";
  const words = new Set();
  let raf = 0, last = 0, pointer = { x: -1e4, y: -1e4, vx: 0, vy: 0, t: 0 }, reduce = false;
  try { reduce = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (_) {}
  const PALETTE = ["#efe9dd"]; // one flat colour; pass opts.colors to override

  function shade(hex, k) { // k>0 lighter, k<0 darker
    const n = parseInt(hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k)));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  function make(text, opts) {
    opts = opts || {};
    const pal = opts.colors && opts.colors.length ? opts.colors : PALETTE;
    const wrap = document.createElement("span");
    wrap.className = "jl"; wrap.setAttribute("aria-label", text); wrap.setAttribute("role", "text");
    const letters = [];
    let ci = opts.seed || 0;
    for (const ch of text) {
      const s = document.createElement("span");
      s.className = "ch"; s.setAttribute("aria-hidden", "true");
      if (ch === " ") { s.className += " sp"; s.innerHTML = "&nbsp;"; wrap.appendChild(s); continue; }
      const c = pal[ci++ % pal.length];
      s.textContent = ch;
      s.style.setProperty("--hi", shade(c, 0.45)); s.style.setProperty("--c", c); s.style.setProperty("--lo", shade(c, -0.35));
      wrap.appendChild(s);
      letters.push({ el: s, sx: 1, sy: 1, vsx: 0, vsy: 0, ox: 0, oy: 0, vox: 0, voy: 0, rot: 0, vrot: 0, delay: 0, started: false });
    }
    const word = { wrap, letters, opts, age: 0 };
    // entrance: drop from above, stretched, with a stagger
    letters.forEach((l, i) => {
      if (opts.still || reduce) return;
      l.oy = -(opts.drop || 0.9); l.sy = 1.35; l.sx = 0.8; l.delay = (opts.delay || 0) + i * 0.04; l.el.style.opacity = "0";
    });
    words.add(word);
    kick();
    return word;
  }

  function beat(strength) {
    strength = strength == null ? 1 : strength;
    words.forEach((w) => w.letters.forEach((l, i) => { l.vsy += 5.5 * strength * (1 + (i % 3) * 0.08); l.vsx -= 3.2 * strength; l.vrot += ((i % 2) ? 1 : -1) * 0.5 * strength; }));
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.033, Math.max(0.001, (now - last) / 1000)); last = now;
    pointer.vx *= 0.9; pointer.vy *= 0.9;
    for (const w of [...words]) {
      if (!w.wrap.isConnected) { if (w.age > 0.2) { words.delete(w); continue; } }
      w.age += dt;
      const em = parseFloat(getComputedStyle(w.wrap).fontSize) || 40;
      const rect = w.wrap.getBoundingClientRect();
      for (const l of w.letters) {
        if (!l.started) { if (w.age < l.delay) continue; l.started = true; l.el.style.opacity = ""; }
        // springs towards rest (k = stiffness, c = damping) — deliberately under-damped → jelly
        const k = 190, c = 9.5;
        l.vsx += (-(l.sx - 1) * k - l.vsx * c) * dt; l.sx += l.vsx * dt;
        l.vsy += (-(l.sy - 1) * k - l.vsy * c) * dt; l.sy += l.vsy * dt;
        l.vox += (-l.ox * 120 - l.vox * 8) * dt; l.ox += l.vox * dt;
        const wasUp = l.oy < -0.02;
        l.voy += (-l.oy * 170 + 38 - l.voy * 6.5) * dt; // +gravity: pulls down (oy is in em, positive = down)
        l.oy += l.voy * dt;
        if (l.oy > 0) { // landed: squash
          if (wasUp || l.voy > 0.6) { l.vsy -= Math.min(7, l.voy * 4.2); l.vsx += Math.min(5, l.voy * 2.6); }
          l.oy = 0; l.voy *= -0.28;
        }
        l.vrot += (-l.rot * 160 - l.vrot * 9) * dt; l.rot += l.vrot * dt;
        // pointer shove
        if (rect.width) {
          const r = l.el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const dx = cx - pointer.x, dy = cy - pointer.y, d = Math.hypot(dx, dy), reach = em * 1.4;
          if (d < reach && now - pointer.t < 400) {
            const f = (1 - d / reach), sp = Math.min(3, Math.hypot(pointer.vx, pointer.vy) / 600 + 0.35);
            l.vox += (dx / (d + 1)) * f * sp * 14 * dt * 60 * 0.02 * 5; l.voy += (dy / (d + 1)) * f * sp * 14 * dt * 60 * 0.02 * 5 * 0.6;
            l.vsy -= f * sp * 3 * dt * 60 * 0.1; l.vsx += f * sp * 2.4 * dt * 60 * 0.1; l.vrot += (dx / (d + 1)) * f * 0.35;
          }
        }
        const sx = Math.max(0.2, l.sx), sy = Math.max(0.2, l.sy);
        l.el.style.transform = `translate(${(l.ox * em).toFixed(1)}px,${(l.oy * em).toFixed(1)}px) rotate(${(l.rot * 57.3).toFixed(2)}deg) scale(${sx.toFixed(3)},${sy.toFixed(3)})`;
      }
    }
    if (!words.size) { cancelAnimationFrame(raf); raf = 0; }
  }
  function kick() { if (!raf && !reduce) { last = performance.now(); raf = requestAnimationFrame(tick); } }

  if (typeof addEventListener === "function") {
    addEventListener("pointermove", (e) => {
      const t = performance.now(), dt = Math.max(8, t - pointer.t);
      pointer.vx = ((e.clientX - pointer.x) / dt) * 1000; pointer.vy = ((e.clientY - pointer.y) / dt) * 1000;
      pointer.x = e.clientX; pointer.y = e.clientY; pointer.t = t;
    }, { passive: true });
  }

  /** Replace every <span data-jelly="text" data-size="…" data-delay="…"> inside root. */
  function mountAll(rootEl) {
    rootEl.querySelectorAll("[data-jelly]").forEach((n) => {
      const cs = n.getAttribute("data-colors");
      const w = make(n.getAttribute("data-jelly"), { colors: cs ? cs.split(",") : null, delay: parseFloat(n.getAttribute("data-delay") || "0"), seed: parseInt(n.getAttribute("data-seed") || "0", 10), still: n.hasAttribute("data-still") });
      n.replaceChildren(w.wrap);
    });
  }
  root.Jelly = { make, beat, mountAll, PALETTE };
})(window);
