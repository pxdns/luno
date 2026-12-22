// Drives the front page (site/index.html). Run via ./scripts/test-site.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const root = path.join(__dirname, "../../site"), shots = process.env.SHOTS;
const types = { html: "text/html", js: "text/javascript", css: "text/css", jpg: "image/jpeg", woff2: "font/woff2", svg: "image/svg+xml", txt: "text/plain", ttf: "font/ttf" };
let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);
(async () => {
  const srv = http.createServer((q, r) => { let f = path.join(root, q.url.split("?")[0]); if (f.endsWith("/")) f += "index.html"; fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { "content-type": types[f.split(".").pop()] || "application/octet-stream" }); r.end(d); }); }).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch(), errors = [];
  const open = async (width, height, colorScheme = "light") => { const c = await b.newContext({ viewport: { width, height }, colorScheme, permissions: ["clipboard-read", "clipboard-write"], deviceScaleFactor: shots ? 2 : 1 }); const p = await c.newPage(); p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && errors.push(m.text())); p.on("response", (r) => r.status() >= 400 && errors.push(r.status() + " " + r.url())); p.on("request", (r) => !r.url().startsWith(base) && errors.push("outside request " + r.url())); await p.goto(base); await p.evaluate(() => document.fonts.ready); return p; };
  const p = await open(1440, 900);
  const seen = () => p.evaluate(() => { const i = [...document.querySelectorAll("#view img")].filter((x) => x.offsetParent); return [i.length, i[0].dataset.s, i[0].naturalWidth, getComputedStyle(document.querySelector(".top")).backgroundColor]; });
  assert.ok(await p.evaluate(() => document.fonts.check('700 40px "Schibsted Grotesk"')));
  const home = await seen(); assert.deepEqual(home.slice(0, 2), [1, "home"]); assert.ok(home[2] > 1000);
  ok("opens on the Home Space with its own typeface and a real screenshot");
  if (shots) await p.screenshot({ path: `${shots}/site-hero.png` });
  await p.click("#t-work"); await p.waitForTimeout(450); const work = await seen(); assert.equal(work[1], "work"); assert.notEqual(work[3], home[3]);
  if (shots) await p.screenshot({ path: `${shots}/site-work.png` });
  await p.keyboard.press("ArrowRight"); assert.equal((await seen())[1], "study"); await p.keyboard.press("End"); assert.equal((await seen())[1], "play"); await p.keyboard.press("ArrowRight"); assert.equal((await seen())[1], "home");
  assert.equal(await p.locator('#pick [aria-selected="true"]').count(), 1); ok("choosing a Space (mouse or arrow keys) changes the picture and the page colour");
  await p.click("#copy"); await p.waitForFunction(() => document.getElementById("copied").textContent === "Copied."); assert.match(await p.evaluate(() => navigator.clipboard.readText()), /^git clone https:\/\/github\.com\/pxdns\/luno\ncd luno\n/);
  for (const s of ["setup", "run-desktop"]) assert.ok(fs.existsSync(path.join(root, "../scripts", s)), s); ok("the build commands copy, and the scripts they name exist");
  const links = await p.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")));
  for (const l of links) if (l[0] === "#") assert.equal(await p.locator(l).count(), 1, l); else if (!l.startsWith("http")) assert.ok(fs.existsSync(path.join(root, l)), l); else assert.ok(!/releases/.test(l), "no link to a release that does not exist"); ok(`every link on the page leads somewhere (${links.length})`);
  // contrast of text on the page: WCAG AA, in every Space colour and both themes
  const low = () => p.evaluate(() => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); const rgb = (s) => { c.clearRect(0, 0, 1, 1); c.fillStyle = s; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; }; const L = (q) => q.slice(0, 3).map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0); const bad = []; for (const e of document.querySelectorAll("body *")) { if (!e.offsetParent || ![...e.childNodes].some((t) => t.nodeType === 3 && t.data.trim())) continue; let q = e; while (q && rgb(getComputedStyle(q).backgroundColor)[3] < 255) q = q.parentElement; const s = getComputedStyle(e), a = L(rgb(s.color)), z = L(rgb(getComputedStyle(q || document.body).backgroundColor)); if ((Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05) < 4.5) bad.push(e.className + " " + e.textContent.slice(0, 30)); } return bad; });
  for (const scheme of ["light", "dark"]) { await p.emulateMedia({ colorScheme: scheme }); for (const s of ["home", "work", "study", "play"]) { await p.click("#t-" + s); await p.waitForTimeout(400); assert.deepEqual(await low(), [], `${scheme} ${s}`); } } ok("text contrast meets WCAG AA in all four colours, light and dark");
  for (const [w, h, scheme] of [[1440, 900, "light"], [1440, 900, "dark"], [768, 1024, "light"], [390, 844, "light"], [360, 740, "dark"]]) {
    const m = await open(w, h, scheme); assert.equal(await m.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `overflow at ${w}`);
    if (shots) { for (const i of await m.locator("img[loading=lazy]").all()) await i.scrollIntoViewIfNeeded(); await m.evaluate(() => scrollTo(0, 0)); await m.waitForTimeout(700); await m.screenshot({ path: `${shots}/site-${w}-${scheme}.png`, fullPage: true }); } await m.close();
  } ok("no sideways scrolling from 360 to 1440 px");
  assert.deepEqual(errors, []); ok("no errors, and nothing loaded from other sites");
  await b.close(); srv.close();
})().catch((e) => { console.error("FAIL:", e.stack || e.message); process.exit(1); });
