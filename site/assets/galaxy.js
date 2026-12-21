/* luno galaxy — a small dependency-free particle galaxy (Canvas 2D).
 * Original implementation: differential rotation around a black hole, particles
 * spiral inward and re-seed on the arms, drawn as additive streaks.
 * Used by the luno browser's "Galaxy" toy and by the luno website trailer.
 * API: LunoGalaxy.create(canvas, opts) -> { params, set, randomise, view, start, stop, destroy, fps, active }
 */
(function (root) {
  "use strict";
  const TAU = Math.PI * 2;
  const DEFAULTS = {
    count: 9000,      // particles
    arms: 4,          // spiral arms
    turns: 1.6,       // how far the arms wind
    swirl: 1,         // angular speed multiplier
    spread: 0.22,     // arm width
    thickness: 0.05,  // disk thickness
    flow: 0.012,      // inward drift
    hole: 0.12,       // event-horizon radius (disk radius = 1)
    tilt: 62,         // camera pitch, degrees
    yaw: 0,           // camera yaw, degrees
    zoom: 1,
    streak: 2.2,      // streak length multiplier
    size: 1.1,        // dot / line width
    glow: 0.9,        // brightness
    trail: 0.22,      // 0 = no persistence … 1 = long trails
    spin: 0.04,       // slow auto-orbit of the camera (rad/s)
    color: "#27e07b", // outer colour (accent)
    core: "#fff3d6",  // inner, hot colour
    well: 1           // pointer gravity well strength (0 = off)
  };
  const LIMITS = {
    count: [500, 40000], arms: [1, 8], turns: [0.2, 4], swirl: [0, 4], spread: [0.02, 0.8], thickness: [0, 0.3],
    flow: [0, 0.08], hole: [0.04, 0.3], tilt: [0, 90], yaw: [-180, 180], zoom: [0.4, 3], streak: [0, 8],
    size: [0.4, 3], glow: [0.1, 2], trail: [0, 0.9], spin: [-0.4, 0.4], well: [0, 3]
  };
  const hex = /^#[0-9a-fA-F]{6}$/;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  function rgb(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  function mixc(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function gauss(rnd) { return (rnd() + rnd() + rnd() - 1.5) / 1.5; }

  function sanitize(p) {
    const o = {};
    for (const k in DEFAULTS) {
      let v = p && k in p ? p[k] : DEFAULTS[k];
      if (k === "color" || k === "core") { o[k] = typeof v === "string" && hex.test(v) ? v : DEFAULTS[k]; continue; }
      v = Number(v); if (!Number.isFinite(v)) v = DEFAULTS[k];
      if (k === "count" || k === "arms") v = Math.round(v);
      o[k] = clamp(v, LIMITS[k][0], LIMITS[k][1]);
    }
    return o;
  }

  function create(canvas, opts) {
    opts = opts || {};
    const ctx = canvas.getContext("2d", { alpha: false });
    let P = sanitize(opts.params);
    const MAXN = LIMITS.count[1];
    // particle state (struct of arrays)
    const R = new Float32Array(MAXN), A = new Float32Array(MAXN), Z = new Float32Array(MAXN), W = new Float32Array(MAXN);
    const OX = new Float32Array(MAXN), OY = new Float32Array(MAXN), VX = new Float32Array(MAXN), VY = new Float32Array(MAXN);
    const PX = new Float32Array(MAXN), PY = new Float32Array(MAXN), SEEN = new Uint8Array(MAXN);
    let seed = (opts.seed >>> 0) || 20240614;
    const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

    let w = 0, h = 0, dpr = 1, running = false, raf = 0, last = 0, tAcc = 0;
    let yawV = (P.yaw * Math.PI) / 180, pitchV = (P.tilt * Math.PI) / 180, yawT = yawV, pitchT = pitchV, zoomT = P.zoom, zoomV = P.zoom;
    let active = P.count, fps = 60, slow = 0, fast = 0;
    const pointer = { x: 0, y: 0, in: false, down: false, lx: 0, ly: 0 };
    let cOuter = rgb(P.color), cCore = rgb(P.core);

    function seedParticle(i, spawn) {
      const arm = Math.floor(rnd() * P.arms);
      const r = spawn ? Math.pow(rnd(), 0.62) * 0.92 + P.hole : 0.7 + rnd() * 0.3;
      const rr = Math.max(P.hole * 1.15, r);
      R[i] = rr;
      A[i] = (arm / P.arms) * TAU + P.turns * TAU * rr * 0.55 + gauss(rnd) * P.spread * (0.4 + rr);
      Z[i] = gauss(rnd) * P.thickness * (0.3 + rr);
      W[i] = 0.6 + rnd() * 0.8; // per-particle brightness
      OX[i] = OY[i] = VX[i] = VY[i] = 0; SEEN[i] = 0;
    }
    function reseed() { for (let i = 0; i < MAXN; i++) seedParticle(i, true); }
    reseed();

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(opts.maxDpr || 1.5, root.devicePixelRatio || 1);
      const nw = Math.max(2, Math.round(rect.width * dpr)), nh = Math.max(2, Math.round(rect.height * dpr));
      if (nw !== w || nh !== h) { w = canvas.width = nw; h = canvas.height = nh; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h); SEEN.fill(0); }
    }

    function step(dt) {
      const ease = 1 - Math.exp(-dt * 6);
      yawT += P.spin * dt * (pointer.down ? 0 : 1);
      yawV += (yawT - yawV) * ease; pitchV += (pitchT - pitchV) * ease; zoomV += (zoomT - zoomV) * ease;
      const n = Math.min(active, P.count);
      const cy = Math.cos(yawV), sy = Math.sin(yawV), cp = Math.cos(pitchV), sp = Math.sin(pitchV);
      const scale = Math.min(w, h) * 0.46 * zoomV;
      const f = 2.6; // focal length in disk radii
      // pointer → point on the disk plane (inverse of the projection, z = 0)
      let hx = 0, hy = 0, hasWell = false;
      if (pointer.in && P.well > 0) {
        const sx = (pointer.x * dpr - w / 2) / scale, syy = (pointer.y * dpr - h / 2) / scale;
        // screen y ≈ -(x',y'·sp)… approximate by undoing the pitch squash and yaw
        const px = sx, py = syy / Math.max(0.15, sp);
        hx = px * cy + py * sy; hy = -px * sy + py * cy; hasWell = true;
      }
      // fade previous frame
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = `rgba(0,0,0,${(1 - P.trail * 0.92).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      const NB = 6, buckets = [];
      for (let b = 0; b < NB; b++) buckets.push([]);
      const lw = Math.max(0.6, P.size * dpr * 0.9);
      const swirl = P.swirl;
      for (let i = 0; i < n; i++) {
        let r = R[i];
        const om = swirl * 0.55 / Math.pow(r + 0.05, 1.5); // Keplerian
        A[i] += om * dt;
        r -= P.flow * dt * (0.4 + 0.6 / (r + 0.2)) * (0.5 + W[i] * 0.5);
        R[i] = r;
        if (r < P.hole * 1.05) { seedParticle(i, false); r = R[i]; }
        // pointer well: pull in the plane, then spring back
        let ox = OX[i], oy = OY[i], vx = VX[i], vy = VY[i];
        if (hasWell) {
          const bx = r * Math.cos(A[i]) + ox, by = r * Math.sin(A[i]) + oy;
          const dx = hx - bx, dy = hy - by, d2 = dx * dx + dy * dy + 0.01;
          if (d2 < 0.25) { const k = (P.well * 0.9 * dt) / d2 * 0.05; vx += dx * k; vy += dy * k; }
        }
        vx += -ox * 14 * dt; vy += -oy * 14 * dt; const damp = Math.exp(-3.2 * dt); vx *= damp; vy *= damp;
        ox += vx * dt; oy += vy * dt; OX[i] = ox; OY[i] = oy; VX[i] = vx; VY[i] = vy;
        const x0 = r * Math.cos(A[i]) + ox, y0 = r * Math.sin(A[i]) + oy;
        const x1 = x0 * cy - y0 * sy, y1 = x0 * sy + y0 * cy;
        const yy = y1 * sp + Z[i] * cp, zz = -y1 * cp + Z[i] * sp; // depth (towards the camera is negative)
        const k = f / (f + zz);
        const sx = w / 2 + x1 * k * scale, sY = h / 2 + yy * k * scale;
        // photon-ring / hole occlusion: hide what is "behind" the hole in front of the camera
        const sxp = PX[i], syp = PY[i], seen = SEEN[i];
        PX[i] = sx; PY[i] = sY; SEEN[i] = 1;
        if (sx < -50 || sx > w + 50 || sY < -50 || sY > h + 50) continue;
        const heat = clamp(1 - (r - P.hole) / 0.9, 0, 1);
        const b = Math.min(NB - 1, Math.floor(heat * heat * (NB - 0.001)));
        const arr = buckets[b];
        if (!seen || P.streak <= 0) arr.push(sx, sY, sx + 0.01, sY);
        else { const dx = sx - sxp, dy = sY - syp; if (dx * dx + dy * dy > 40000) arr.push(sx, sY, sx + 0.01, sY); else arr.push(sx, sY, sx - dx * P.streak, sY - dy * P.streak); }
      }
      ctx.lineCap = "round";
      for (let b = 0; b < NB; b++) {
        const arr = buckets[b]; if (!arr.length) continue;
        const t = (b + 0.5) / NB, c = mixc(cOuter, cCore, Math.pow(t, 1.4));
        ctx.strokeStyle = `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(0.1 + t * 0.55 * P.glow, 0.05, 1).toFixed(3)})`;
        ctx.lineWidth = lw * (0.8 + t * 0.9);
        ctx.beginPath();
        for (let j = 0; j < arr.length; j += 4) { ctx.moveTo(arr[j], arr[j + 1]); ctx.lineTo(arr[j + 2], arr[j + 3]); }
        ctx.stroke();
      }
      // black hole + photon ring
      const cx = w / 2, cyy = h / 2, hr = P.hole * scale * (f / f);
      ctx.globalCompositeOperation = "source-over";
      const sqr = Math.max(0.18, sp);
      ctx.save(); ctx.translate(cx, cyy); ctx.scale(1, 1);
      const g = ctx.createRadialGradient(0, 0, hr * 0.7, 0, 0, hr * 1.9);
      g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(0.55, "rgba(0,0,0,.92)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, hr * 1.9, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = `rgba(${cCore[0]},${cCore[1]},${cCore[2]},${(0.28 * P.glow).toFixed(3)})`; ctx.lineWidth = Math.max(1, hr * 0.06);
      ctx.beginPath(); ctx.arc(0, 0, hr * 1.04, 0, TAU); ctx.stroke();
      ctx.restore();
      void sqr;
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (!running) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
      resize();
      const t0 = performance.now();
      step(dt);
      const cost = performance.now() - t0;
      tAcc += dt; fps += (1 / dt - fps) * 0.05;
      // adaptive quality: shrink / grow the number of drawn particles to hold ~60 fps
      if (cost > 14) { slow++; fast = 0; } else if (cost < 6) { fast++; slow = 0; } else { slow = fast = 0; }
      if (slow > 20) { active = Math.max(1500, Math.floor(active * 0.8)); slow = 0; }
      else if (fast > 90 && active < P.count) { active = Math.min(P.count, Math.floor(active * 1.15) + 50); fast = 0; }
    }

    function onDown(e) { pointer.down = true; pointer.lx = e.clientX; pointer.ly = e.clientY; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} }
    function onMove(e) {
      const r = canvas.getBoundingClientRect(); pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; pointer.in = true;
      if (pointer.down) { yawT += (e.clientX - pointer.lx) * 0.006; pitchT = clamp(pitchT + (e.clientY - pointer.ly) * 0.005, 0.05, Math.PI / 2); pointer.lx = e.clientX; pointer.ly = e.clientY; }
    }
    function onUp() { pointer.down = false; }
    function onLeave() { pointer.in = false; }
    function onWheel(e) { e.preventDefault(); zoomT = clamp(zoomT * Math.exp(-e.deltaY * 0.001), LIMITS.zoom[0], LIMITS.zoom[1]); P.zoom = zoomT; }
    if (opts.interactive !== false) {
      canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointermove", onMove);
      canvas.addEventListener("pointerup", onUp); canvas.addEventListener("pointercancel", onUp); canvas.addEventListener("pointerleave", onLeave);
      canvas.addEventListener("wheel", onWheel, { passive: false });
    }
    const onVis = () => { last = performance.now(); };
    document.addEventListener("visibilitychange", onVis);

    const api = {
      get params() { return Object.assign({}, P); },
      get fps() { return Math.round(fps); },
      get active() { return Math.min(active, P.count); },
      set(patch) {
        const prev = P; P = sanitize(Object.assign({}, P, patch || {}));
        cOuter = rgb(P.color); cCore = rgb(P.core);
        if (patch && ("tilt" in patch)) pitchT = (P.tilt * Math.PI) / 180;
        if (patch && ("yaw" in patch)) yawT = (P.yaw * Math.PI) / 180;
        if (patch && ("zoom" in patch)) zoomT = P.zoom;
        if (["arms", "turns", "spread", "thickness", "hole"].some((k) => k in (patch || {}) && prev[k] !== P[k])) reseed();
        if (P.count < active) active = P.count; else if (active < P.count && !running) active = P.count;
        return api;
      },
      randomise() {
        const r = (a, b) => a + rnd() * (b - a);
        return api.set({ arms: 1 + Math.floor(rnd() * 6), turns: r(0.6, 3), swirl: r(0.5, 2), spread: r(0.08, 0.5), thickness: r(0.01, 0.15), flow: r(0.004, 0.04), hole: r(0.07, 0.2), streak: r(0.8, 5), tilt: r(35, 80) });
      },
      view(name) {
        const v = { hero: [62, 0, 1], ground: [86, 0, 1.15], above: [8, 0, 1], frame: [55, 20, 0.7] }[name];
        if (v) { pitchT = (v[0] * Math.PI) / 180; yawT = (v[1] * Math.PI) / 180; zoomT = v[2]; P.tilt = v[0]; P.zoom = v[2]; }
        return api;
      },
      /** frame-accurate render for tests / reduced motion: advance the sim and draw */
      advance(seconds) { resize(); for (let t = 0; t < seconds; t += 1 / 30) step(1 / 30); return api; },
      start() { if (running) return api; running = true; last = performance.now(); if (!raf) raf = requestAnimationFrame(frame); return api; },
      stop() { running = false; return api; },
      destroy() {
        running = false; cancelAnimationFrame(raf); raf = 0; document.removeEventListener("visibilitychange", onVis);
        canvas.removeEventListener("pointerdown", onDown); canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp); canvas.removeEventListener("pointercancel", onUp);
        canvas.removeEventListener("pointerleave", onLeave); canvas.removeEventListener("wheel", onWheel);
      }
    };
    return api;
  }
  root.LunoGalaxy = { create, DEFAULTS, LIMITS, sanitize };
})(typeof window !== "undefined" ? window : globalThis);
