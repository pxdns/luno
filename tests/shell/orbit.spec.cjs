// Gravity lab in the real shell: opens, draws in 3D, scenes, throwing a moon, follow, remove, pause.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process");
const shots = process.env.SHOTS || ""; let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "luno-orb-"));
const child = spawn(path.join(__dirname, "../../target/debug/luno"), ["shell", "--config", work], { stdio: ["ignore", "pipe", "inherit"] });
const url = new Promise((r) => { let o = ""; child.stdout.on("data", (d) => { o += d; const m = /listening on (http\S+)/.exec(o); if (m) r(m[1]); }); });
(async () => {
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); const errors = [];
  page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.goto(await url); await page.waitForSelector("#tour"); await page.keyboard.press("Escape");
  const shot = (f) => shots && page.screenshot({ path: `${shots}/${f}.png` });
  await page.keyboard.press("Control+k"); await page.fill("#palette-input", "gravity");
  await page.waitForFunction(() => [...document.querySelectorAll("#palette-list .ttl")].some((t) => t.textContent === "Gravity lab")); await page.locator("#palette-list li", { hasText: "Gravity lab" }).click();
  await page.waitForSelector("#gravity-lab canvas"); await page.waitForFunction(() => GravityLab.sim.t > 0.3);
  ok("opens from the command bar and the simulation runs");
  // Pixels: the planet is lit on one side and dark on the other (real shading), sky around it.
  const px = await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const src = document.getElementById("ol-canvas"), c = document.createElement("canvas"); c.width = src.width; c.height = src.height; const g = c.getContext("2d"); g.drawImage(src, 0, 0);
    const b = GravityLab.sim.bodies[0], [x, y] = GravityLab.project(b.p), r = c.width / src.clientWidth, lum = []; for (let i = -60; i <= 60; i += 4) for (let j = -60; j <= 60; j += 4) { const d = g.getImageData((x + i) * r, (y + j) * r, 1, 1).data; lum.push(d[0] + d[1] + d[2]); } res({ hi: Math.max(...lum), lo: Math.min(...lum) });
  }))));
  assert.ok(px.hi > 250 && px.hi > px.lo + 180, JSON.stringify(px)); ok("the planet is drawn with a lit and a dark side");
  await shot("orb-moons");
  for (const [k, name] of [["2", "system"], ["3", "rings"], ["4", "flyby"], ["5", "binary"], ["6", "eight"]]) {
    await page.keyboard.press(k); assert.equal(await page.evaluate(() => GravityLab.state.preset), name); await page.waitForFunction((t) => GravityLab.sim.t > t, name === "flyby" ? 2.2 : 0.8, { timeout: 60000 }); await shot(`orb-${name}`);
  }
  ok("all six scenes load and run");
  await page.keyboard.press("1"); await page.keyboard.press("m"); await page.waitForTimeout(700);
  const before = await page.evaluate(() => GravityLab.sim.bodies.length);
  await page.click("#ol-throw"); await page.mouse.move(420, 560); await page.mouse.down(); await page.mouse.move(470, 500, { steps: 4 }); await page.mouse.move(520, 470, { steps: 4 }); await page.waitForTimeout(150); await shot("orb-aim"); await page.mouse.up();
  await page.waitForFunction((b) => GravityLab.sim.bodies.length === b + 1, before);
  const v = await page.evaluate(() => Math.hypot(...GravityLab.sim.bodies.at(-1).v)); assert.ok(v > 0.2, `thrown with speed ${v}`); ok("dragging throws a new moon with the velocity you gave it");
  await page.click("#ol-throw"); await page.keyboard.press("Escape").catch(() => {}); // Esc closes; reopen to test selection from fresh
  assert.equal(await page.evaluate(() => GravityLab.isOpen()), false);
  await page.keyboard.press("Control+Shift+O"); await page.waitForSelector("#gravity-lab"); await page.waitForTimeout(500); await page.click("#ol-pause");
  const t0 = await page.evaluate(() => GravityLab.sim.t); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => GravityLab.sim.t), t0); ok("pause stops time; Esc closes; Ctrl+Shift+O reopens");
  await page.waitForTimeout(1200); const [x, y] = await page.evaluate(() => GravityLab.project(GravityLab.sim.bodies[0].p)); await page.mouse.click(x, y);
  await page.waitForSelector("#ol-body:not([hidden])"); assert.match(await page.locator("#ol-body").innerText(), /Planet[\s\S]*mass 40/); await shot("orb-follow");
  const c = await page.evaluate(() => GravityLab.sim.bodies.length); await page.click("#ol-del"); assert.equal(await page.evaluate(() => GravityLab.sim.bodies.length), c - 1); ok("clicking a body follows it and shows its facts; Remove deletes it");
  await page.setViewportSize({ width: 390, height: 780 }); await page.waitForTimeout(300); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390)); await shot("orb-phone");
  assert.deepEqual(errors, []); ok("no console or page errors");
  await browser.close(); child.kill(); fs.rmSync(work, { recursive: true, force: true });
})().catch((e) => { console.error("FAIL:", e); child.kill(); process.exit(1); });
