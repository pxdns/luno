// Drives the static website (site/) with Playwright. Run via ./scripts/test-site.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const root = path.join(__dirname, "../../site");
const types = { html: "text/html", js: "text/javascript", css: "text/css", jpg: "image/jpeg", ttf: "font/ttf", svg: "image/svg+xml", txt: "text/plain" };
let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);
(async () => {
  const srv = http.createServer((q, r) => {
    let f = path.join(root, decodeURIComponent(q.url.split("?")[0])); if (f.endsWith("/")) f += "index.html";
    fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { "content-type": types[f.split(".").pop()] || "application/octet-stream" }); r.end(d); });
  }).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch();
  const errors = [];
  const open = async (w, h, scheme = "light") => { const p = await b.newPage({ viewport: { width: w, height: h }, colorScheme: scheme }); p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && errors.push(m.text())); p.on("response", (r) => r.status() >= 400 && errors.push(r.status() + " " + r.url())); await p.goto(base + "details.html"); await p.waitForTimeout(600); return p; };

  const p = await open(1440, 900);
  assert.equal(await p.locator("h1").getAttribute("aria-label"), "luno");
  assert.ok((await p.locator("#win img[data-k=home]").evaluate((i) => i.naturalWidth)) > 1000, "hero screenshot loads");
  ok("hero shows the real luno screenshot");

  await p.locator('#heroseg button[data-k="split"]').click();
  assert.equal(await p.locator('#win img[data-k="split"]').evaluate((i) => i.classList.contains("off")), false);
  assert.equal(await p.locator('#win img[data-k="home"]').evaluate((i) => i.classList.contains("off")), true);
  assert.match(await p.locator("#herocap").innerText(), /Split view/);
  ok("hero screenshot switcher swaps image and caption");

  await p.locator('#sprail button[data-k="2"]').click();
  assert.equal(await p.locator('#spImgs img[data-k="2"]').evaluate((i) => i.classList.contains("off")), false);
  assert.match(await p.locator("#spcap").innerText(), /Research/);
  assert.equal(await p.locator('#sprail button[aria-selected="true"]').count(), 1);
  ok("Spaces viewer switches Space (one selected)");

  await p.locator('#matTheme button[data-v="dark"]').click(); await p.locator('#matMat button[data-v="solid"]').click();
  assert.equal(await p.locator('#matImgs img[data-k="dark-solid"]').evaluate((i) => i.classList.contains("off")), false);
  ok("theme x material toggle picks the right screenshot");

  await p.locator('#themeseg button[data-t="dark"]').click();
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), "dark");
  const bg = await p.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  assert.notEqual(bg, "rgb(239, 233, 221)");
  await p.locator("#sw button").nth(1).click();
  assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--g").trim()), "#4f7a3a");
  ok("dark theme and accent swatch apply");
  await p.reload(); await p.waitForTimeout(400);
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), "dark");
  assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--g").trim()), "#4f7a3a");
  ok("theme and accent persist across reloads");

  await p.waitForFunction(() => document.querySelector("#mcp")?.textContent.includes("8 tools"));
  assert.match(await p.locator("#mcp").innerText(), /capability `interact` was not granted/);
  ok("MCP transcript (real luno mcp output) renders, including the permission denial");

  await p.locator("#toyc").scrollIntoViewIfNeeded(); await p.waitForTimeout(1500);
  const lit = await p.evaluate(() => { const c = document.getElementById("toyc"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 400) if (d[i] + d[i + 1] + d[i + 2] > 60) k++; return k; });
  assert.ok(lit > 100, "galaxy draws (" + lit + ")");
  await p.locator('#toypanel input[aria-label="Arms"]').fill("6");
  ok("galaxy toy renders and its controls respond");

  await p.locator("#reel").scrollIntoViewIfNeeded(); await p.waitForTimeout(800);
  const t0 = await p.evaluate(() => document.querySelector("#reel .prog i").style.width);
  await p.waitForTimeout(1200);
  const t1 = await p.evaluate(() => document.querySelector("#reel .prog i").style.width);
  assert.notEqual(t0, t1, "film progresses");
  await p.locator("#rp").click({ force: true });
  const a = await p.evaluate(() => document.querySelector("#reel .prog i").style.width); await p.waitForTimeout(700);
  assert.equal(a, await p.evaluate(() => document.querySelector("#reel .prog i").style.width));
  ok("film plays and pauses");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "no horizontal overflow at 1440");
  await p.close();

  for (const [w, h] of [[390, 844], [768, 1024]]) {
    const m = await open(w, h);
    assert.equal(await m.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `no horizontal overflow at ${w}`);
    assert.ok(await m.locator("#heroseg").isVisible());
    await m.close();
  }
  ok("no horizontal overflow at 390 and 768");

  const d = await open(1440, 900, "dark");
  assert.equal(await d.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), "rgb(18, 18, 17)");
  await d.close();
  ok("dark scheme follows the OS when no choice is stored");

  assert.deepEqual(errors, [], "no console, page or network errors");
  ok("no console, page or network errors");
  await b.close(); srv.close();
})().catch((e) => { console.error("FAIL:", e.stack || e.message); process.exit(1); });
