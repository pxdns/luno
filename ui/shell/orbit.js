/* luno gravity lab: the physics. No dependencies, no DOM (also runs in Node for the tests).
 * Newtonian N-body gravity (G = 1, toy units) integrated with kick-drift-kick leapfrog, which is
 * symplectic: energy error stays bounded instead of growing. Every pair of bodies attracts every
 * other. Dust feels the bodies' gravity but has no mass of its own. Touching bodies merge,
 * conserving mass, momentum and volume. */
(function (root) {
  "use strict";
  const MAX_BODIES = 24, MAX_DUST = 6000, H = 1 / 480; // fixed step, in simulation time
  const radius = (m, dense) => (dense ? 0.16 : 0.2) * Math.cbrt(m);

  class Sim {
    constructor() { this.clear(); }
    clear() { this.bodies = []; this.dust = new Float64Array(0); this.dustN = 0; this.t = 0; this.acc = 0; this.nextId = 1; this.merges = 0; this.collide = true; this.eRef = null; }
    add(o) {
      if (this.bodies.length >= MAX_BODIES) return null;
      const b = { id: this.nextId++, name: o.name || "Moon", m: o.m, r: o.r || radius(o.m), p: [...o.p], v: [...o.v], a: [0, 0, 0], color: o.color || [0.7, 0.72, 0.78], star: !!o.star, spin: o.spin ?? 0.4, seed: o.seed ?? (this.nextId * 7.31) % 10, trail: [] };
      this.bodies.push(b); this.accel(); this.eRef = this.energy(); return b;
    }
    remove(id) { this.bodies = this.bodies.filter((b) => b.id !== id); this.accel(); this.eRef = this.energy(); }
    // Dust: x y z vx vy vz per grain.
    setDust(list) { this.dustN = Math.min(MAX_DUST, list.length); this.dust = new Float64Array(this.dustN * 6); for (let i = 0; i < this.dustN; i++) this.dust.set(list[i], i * 6); }
    accel() {
      const B = this.bodies; for (const b of B) b.a[0] = b.a[1] = b.a[2] = 0;
      for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
        const a = B[i], b = B[j], x = b.p[0] - a.p[0], y = b.p[1] - a.p[1], z = b.p[2] - a.p[2];
        const d2 = x * x + y * y + z * z + 1e-9, k = 1 / (d2 * Math.sqrt(d2));
        a.a[0] += b.m * k * x; a.a[1] += b.m * k * y; a.a[2] += b.m * k * z;
        b.a[0] -= a.m * k * x; b.a[1] -= a.m * k * y; b.a[2] -= a.m * k * z;
      }
    }
    kick(h) { for (const b of this.bodies) for (let k = 0; k < 3; k++) b.v[k] += b.a[k] * h; }
    step(h) {
      this.kick(h / 2);
      for (const b of this.bodies) for (let k = 0; k < 3; k++) b.p[k] += b.v[k] * h;
      if (this.collide) this.merge();
      this.accel(); this.kick(h / 2); this.t += h;
    }
    stepDust(h) {
      const D = this.dust, B = this.bodies, nb = B.length; let w = 0;
      for (let i = 0; i < this.dustN; i++) {
        const o = i * 6; let x = D[o] + D[o + 3] * h / 2, y = D[o + 1] + D[o + 4] * h / 2, z = D[o + 2] + D[o + 5] * h / 2, ax = 0, ay = 0, az = 0, hit = false;
        for (let j = 0; j < nb; j++) {
          const b = B[j], dx = b.p[0] - x, dy = b.p[1] - y, dz = b.p[2] - z, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < b.r * b.r) { hit = true; break; }
          const k = b.m / (d2 * Math.sqrt(d2)); ax += k * dx; ay += k * dy; az += k * dz;
        }
        if (hit) continue; // swallowed
        const vx = D[o + 3] + ax * h, vy = D[o + 4] + ay * h, vz = D[o + 5] + az * h, q = w++ * 6;
        D[q] = x + vx * h / 2; D[q + 1] = y + vy * h / 2; D[q + 2] = z + vz * h / 2; D[q + 3] = vx; D[q + 4] = vy; D[q + 5] = vz;
      }
      this.dustN = w;
    }
    merge() {
      for (let i = 0; i < this.bodies.length; i++) for (let j = i + 1; j < this.bodies.length; j++) {
        let a = this.bodies[i], b = this.bodies[j]; const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]);
        if (d >= a.r + b.r) continue;
        if (b.m > a.m) [a, b] = [b, a];
        const m = a.m + b.m;
        for (let k = 0; k < 3; k++) { a.p[k] = (a.p[k] * a.m + b.p[k] * b.m) / m; a.v[k] = (a.v[k] * a.m + b.v[k] * b.m) / m; a.color[k] = (a.color[k] * a.m + b.color[k] * b.m) / m; }
        a.r = Math.cbrt(a.r ** 3 + b.r ** 3); a.m = m; a.star = a.star || b.star; this.merges++;
        this.bodies = this.bodies.filter((x) => x !== b); this.hit = { p: [...a.p], id: a.id };
        this.accel(); this.eRef = this.energy(); // a merger turns motion into heat, so restart the drift reading
        i = -1; break;
      }
    }
    /** Advances by `dt` of simulation time in fixed steps, whatever the frame rate. Returns steps taken. */
    advance(dt, maxSteps = 60) {
      this.acc = Math.min(this.acc + dt, maxSteps * H); let n = 0;
      while (this.acc >= H) { this.step(H); this.acc -= H; n++; if (this.dustN && n % 4 === 0) this.stepDust(H * 4); }
      return n;
    }
    energy() {
      let e = 0; const B = this.bodies;
      for (let i = 0; i < B.length; i++) {
        e += 0.5 * B[i].m * (B[i].v[0] ** 2 + B[i].v[1] ** 2 + B[i].v[2] ** 2);
        for (let j = i + 1; j < B.length; j++) e -= B[i].m * B[j].m / Math.hypot(B[i].p[0] - B[j].p[0], B[i].p[1] - B[j].p[1], B[i].p[2] - B[j].p[2]);
      }
      return e;
    }
    drift() { return this.eRef ? Math.abs((this.energy() - this.eRef) / this.eRef) : 0; }
    momentum() { return [0, 1, 2].map((k) => this.bodies.reduce((s, b) => s + b.m * b.v[k], 0)); }
    centre() { const m = this.bodies.reduce((s, b) => s + b.m, 0) || 1; return [0, 1, 2].map((k) => this.bodies.reduce((s, b) => s + b.m * b.p[k], 0) / m); }
    /** Where a body thrown now would go, with every other body moving too. Ends at an impact. */
    predict(o, steps, h) {
      const s = new Sim(); s.collide = false;
      for (const b of this.bodies) s.bodies.push({ ...b, p: [...b.p], v: [...b.v], a: [0, 0, 0] });
      const me = { m: o.m, r: radius(o.m), p: [...o.p], v: [...o.v], a: [0, 0, 0] }; s.bodies.push(me); s.accel();
      const out = [[...me.p]];
      for (let i = 0; i < steps; i++) {
        s.step(h); if (i % 3 === 0) out.push([...me.p]);
        if (s.bodies.some((b) => b !== me && Math.hypot(b.p[0] - me.p[0], b.p[1] - me.p[1], b.p[2] - me.p[2]) < b.r + me.r)) { out.push([...me.p]); out.impact = true; break; }
      }
      return out;
    }
  }

  // Circular orbit around `c`: tilted by `inc` radians, starting at angle `ph`.
  function orbit(c, dist, ph, inc = 0, m = 0) {
    const s = Math.sqrt((c.m + m) / dist), ci = Math.cos(inc), si = Math.sin(inc);
    const at = (x, z) => [x, -z * si, z * ci];
    const p = at(Math.cos(ph) * dist, Math.sin(ph) * dist), v = at(-Math.sin(ph) * s, Math.cos(ph) * s);
    return { p: p.map((x, k) => x + c.p[k]), v: v.map((x, k) => x + c.v[k]) };
  }
  const O = [0, 0, 0];
  // Subtracts the drift of the centre of mass, so a scene stays put.
  function settle(sim) { const M = sim.bodies.reduce((s, b) => s + b.m, 0), P = sim.momentum(); for (const b of sim.bodies) for (let k = 0; k < 3; k++) b.v[k] -= P[k] / M; sim.accel(); sim.eRef = sim.energy(); }
  function disc(c, r0, r1, n, inc, rnd) { return Array.from({ length: n }, () => { const d = Math.sqrt(r0 * r0 + rnd() * (r1 * r1 - r0 * r0)), o = orbit(c, d, rnd() * 6.2832, inc); o.p[1] += (rnd() - 0.5) * 0.012; return [...o.p, ...o.v]; }); }

  const PRESETS = {
    moons: { title: "Planet and moons", dist: 9, build(s) {
      const c = s.add({ name: "Planet", m: 40, r: 0.75, p: O, v: O, color: [0.28, 0.5, 0.72] });
      [[1.7, 0.02, 0.4, 0.05, [0.75, 0.72, 0.68]], [2.6, 0.08, 2.4, -0.15, [0.8, 0.55, 0.36]], [3.9, 0.15, 4.4, 0.3, [0.6, 0.66, 0.74]]].forEach(([d, m, ph, inc, color], i) => s.add({ name: `Moon ${i + 1}`, m, r: 0.12 + i * 0.04, color, ...orbit(c, d, ph, inc, m) }));
      settle(s);
    } },
    system: { title: "Star and planets", dist: 17, build(s) {
      const c = s.add({ name: "Star", m: 100, r: 0.9, p: O, v: O, star: true, color: [1, 0.78, 0.42] });
      [[2, 0.05, 0.11, [0.62, 0.55, 0.5]], [3, 0.12, 0.17, [0.85, 0.68, 0.42]], [4.2, 0.14, 0.18, [0.26, 0.5, 0.74]], [5.4, 0.08, 0.14, [0.78, 0.38, 0.24]], [8, 0.9, 0.42, [0.8, 0.68, 0.52]]].forEach(([d, m, r, color], i) => s.add({ name: `Planet ${i + 1}`, m, r, color, ...orbit(c, d, i * 2.1 + 0.3, 0.02 * (i - 2), m) }));
      settle(s);
    } },
    rings: { title: "Ringed planet", dist: 8, build(s, rnd) {
      const c = s.add({ name: "Planet", m: 50, r: 0.85, p: O, v: O, color: [0.83, 0.7, 0.48] });
      s.add({ name: "Shepherd", m: 0.03, r: 0.08, color: [0.8, 0.8, 0.82], ...orbit(c, 2.6, 1, 0.35) });
      s.setDust([...disc(c, 1.25, 1.75, 2400, 0.35, rnd), ...disc(c, 1.9, 2.25, 1400, 0.35, rnd)]); settle(s);
    } },
    flyby: { title: "Flyby through the rings", dist: 13, build(s, rnd) {
      const c = s.add({ name: "Planet", m: 50, r: 0.8, p: O, v: O, color: [0.45, 0.62, 0.72] });
      s.setDust(disc(c, 1.2, 3.4, 4200, 0.12, rnd));
      s.add({ name: "Intruder", m: 14, r: 0.5, p: [-9, 1.6, 6], v: [4.5, -0.5, -1], color: [0.82, 0.4, 0.28] });
    } },
    binary: { title: "Binary stars", dist: 14, build(s) {
      const d = 2.4, v = Math.sqrt(100 / d) / 2;
      s.add({ name: "Star A", m: 50, r: 0.6, p: [-d / 2, 0, 0], v: [0, 0, -v], star: true, color: [1, 0.72, 0.4] });
      s.add({ name: "Star B", m: 50, r: 0.55, p: [d / 2, 0, 0], v: [0, 0, v], star: true, color: [0.62, 0.78, 1] });
      const c = { m: 100, p: O, v: O };
      s.add({ name: "Planet", m: 0.2, r: 0.22, color: [0.36, 0.62, 0.5], ...orbit(c, 7, 0.6, 0.1) }); settle(s);
    } },
    eight: { title: "Figure-eight", dist: 5.5, build(s) { // Chenciner & Montgomery (2000), three equal masses
      const x = 0.97000436, y = 0.24308753, u = 0.93240737, w = 0.86473146;
      const c = [[0.9, 0.5, 0.36], [0.4, 0.66, 0.85], [0.88, 0.8, 0.5]];
      s.add({ name: "One", m: 1, r: 0.07, p: [x, 0, -y], v: [u / 2, 0, w / 2], color: c[0] });
      s.add({ name: "Two", m: 1, r: 0.07, p: [-x, 0, y], v: [u / 2, 0, w / 2], color: c[1] });
      s.add({ name: "Three", m: 1, r: 0.07, p: O, v: [-u, 0, -w], color: c[2] });
    } },
  };
  function load(sim, key, rnd = Math.random) { sim.clear(); PRESETS[key].build(sim, rnd); return PRESETS[key]; }
  const api = { Sim, PRESETS, load, radius, H, MAX_BODIES };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.LunoOrbit = api;
})(typeof window !== "undefined" ? window : globalThis);
