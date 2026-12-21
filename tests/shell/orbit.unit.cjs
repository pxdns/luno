// Physics checks for the gravity lab against known results (runs in plain Node).
const assert = require("node:assert/strict");
const { Sim, load, PRESETS, H, MAX_BODIES } = require("../../ui/shell/orbit.js");
let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);
const run = (s, t) => { for (let i = 0, k = Math.round(t / H); i < k; i++) s.step(H); };
const close = (a, b, e, m) => assert.ok(Math.abs(a - b) < e, `${m}: ${a} vs ${b}`);

{ // Kepler's third law: T = 2 pi sqrt(a^3 / M)
  const s = new Sim(), M = 40, m = 0.01, a = 2; s.add({ m: M, p: [0, 0, 0], v: [0, 0, 0] });
  const b = s.add({ m, r: 0.01, p: [a, 0, 0], v: [0, 0, Math.sqrt((M + m) / a)] });
  const T = 2 * Math.PI * Math.sqrt(a ** 3 / (M + m)); let t = 0, prev = b.p[2], crossed = 0;
  while (t < T * 1.5) { s.step(H); t += H; if (prev < 0 && b.p[2] >= 0) { crossed = t - H * b.p[2] / (b.p[2] - prev); break; } prev = b.p[2]; }
  close(crossed, T, T * 0.002, "orbital period"); ok(`a circular orbit takes the time Kepler's third law gives (${crossed.toFixed(3)} vs ${T.toFixed(3)})`);
}
{ // the figure-eight choreography is periodic with T = 6.32591398
  const s = new Sim(); load(s, "eight"); const p0 = s.bodies.map((b) => [...b.p]); run(s, 6.32591398);
  s.bodies.forEach((b, i) => b.p.forEach((x, k) => close(x, p0[i][k], 0.01, "figure-eight returns"))); ok("three bodies on the figure-eight return to their start after one period");
}
for (const k of ["moons", "system", "binary", "eight"]) {
  const s = new Sim(); load(s, k); const e0 = s.energy(), p0 = s.momentum(); run(s, 30);
  assert.equal(s.merges, 0, k); assert.ok(Math.abs((s.energy() - e0) / e0) < 1e-3, `${k} energy`);
  s.momentum().forEach((x, i) => close(x, p0[i], 1e-9, `${k} momentum`));
}
ok("energy stays within 0.1% and momentum is conserved over 30 time units in every closed scene");
{ // merging
  const s = new Sim(); s.add({ m: 3, r: 0.3, p: [-1, 0, 0], v: [1, 0, 0] }); s.add({ m: 1, r: 0.2, p: [1, 0, 0], v: [-1, 0.2, 0] });
  const p0 = s.momentum(); run(s, 2); assert.equal(s.bodies.length, 1); assert.equal(s.bodies[0].m, 4);
  close(s.bodies[0].r, Math.cbrt(0.3 ** 3 + 0.2 ** 3), 1e-12, "volume"); s.momentum().forEach((x, i) => close(x, p0[i], 1e-9, "merge momentum")); ok("colliding bodies merge, keeping mass, momentum and volume");
}
{ // the preview shown while aiming is the path actually flown
  const s = new Sim(); load(s, "moons"); const o = { m: 0.05, p: [3.2, 0, 0], v: [0, 0.4, 3.2] };
  const path = s.predict(o, 300, H); s.add(o); const b = s.bodies.at(-1); s.collide = false; run(s, 298 * H);
  path.at(-1).forEach((x, k) => close(x, b.p[k], 1e-6, "prediction")); ok("the aiming preview matches the path the body then flies");
}
{ const s = new Sim(); load(s, "rings", (() => { let x = 1; return () => (x = (x * 16807) % 2147483647) / 2147483647; })()); const before = s.dustN; for (let i = 0; i < 300; i++) s.advance(1 / 60);
  assert.ok(s.dustN > before * 0.97, `rings hold together ${s.dustN}/${before}`); ok("ring dust stays in orbit"); }
{ const s = new Sim(); for (let i = 0; i < 40; i++) s.add({ m: 0.01, p: [i, 0, 0], v: [0, 0, 0] }); assert.equal(s.bodies.length, MAX_BODIES); assert.equal(Object.keys(PRESETS).length, 6); ok("body count is capped"); }
{ const s = new Sim(); load(s, "flyby"); const n0 = s.dustN; let min = 99; for (let i = 0; i < 360; i++) { s.advance(1 / 60); const [a, b] = s.bodies; if (b) min = Math.min(min, Math.hypot(...a.p.map((x, k) => x - b.p[k]))); }
  assert.equal(s.merges, 0); assert.ok(min < 3.4, "passes inside the disc: " + min); const p = s.bodies[0]; let out = 0; for (let i = 0; i < s.dustN; i++) if (Math.hypot(s.dust[i * 6] - p.p[0], s.dust[i * 6 + 1] - p.p[1], s.dust[i * 6 + 2] - p.p[2]) > 5) out++;
  assert.ok(out > n0 * 0.05, `dust thrown out: ${out}`); ok(`the flyby misses the planet (closest ${min.toFixed(1)}) and drags ${out} of ${n0} grains out of the disc`); }
