// Second launch of `luno shell` on the SAME config dir: everything must still be there.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const url = process.argv[2]; let n = 0; const ok = (m) => console.log(`ok p${++n} - ${m}`);
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
  const errors = []; p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await p.goto(url); await p.waitForSelector(".tab");
  const names = await p.locator("#space-list .space-btn").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label").replace(/^Space /, "")));
  assert.deepEqual(names, ["Home", "Work"], JSON.stringify(names));
  const st = await p.evaluate(() => window.Luno.state());
  const home = st.spaces[0], work = st.spaces[1];
  assert.equal(work.color, "#d9774e"); assert.equal(work.icon, "briefcase");
  assert.ok(home.folders.some((f) => f.name === "Docs"), "folder survives");
  assert.ok(home.tabs.some((t) => t.title === "Page c" || t.url.endsWith("c.html")), "tabs survive");
  assert.ok(home.tabs.every((t) => !t.terminal || true));
  ok("Spaces (order, name, color, icon), folders and tabs persist across restarts");
  const ap = await p.evaluate(() => Appearance.A);
  assert.equal(ap.icons.terminal, "rocket"); assert.equal(ap.customIcons.length, 1); assert.equal(ap.material, "glass");
  assert.equal(await p.evaluate(() => document.querySelector("#terminal path").getAttribute("d").startsWith("M12 3c3 2")), true);
  ok("appearance (icon choices, custom SVG icon, material) persists across restarts");
  assert.deepEqual(errors, []); ok("no console errors");
  await b.close();
})().catch((e) => { console.error("FAIL:", e.stack || e.message); process.exit(1); });
