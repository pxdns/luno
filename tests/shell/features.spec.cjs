// Fonts (upload + Google Fonts), uploads API hardening, New Tab bookmarks/wallpaper, first-run tutorial.
// Runs against a shell started on a FRESH config dir, so the tutorial really is the first launch.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const url = process.argv[2], work = process.env.WORK || "/tmp";
const TTF = path.join(__dirname, "../../site/assets/ArchivoBlack-Regular.ttf");
let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);

function png(w, h, rgb) {
  const crcT = new Uint32Array(256).map((_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && !(process.env.LUNO_REAL_GOOGLE === "1" && /blocked by CORS policy/.test(m.text())) && errors.push(m.text()));
  await page.goto(url);
  await page.waitForSelector(".newtab, .tab");

  // ---------------------------------------------------------------- tutorial
  await page.waitForSelector("#tour");
  assert.equal(await page.locator("#tour-title").innerText(), "Welcome to luno");
  assert.match(await page.locator(".tour-card").innerText(), /can’t load websites yet/);
  await page.waitForFunction(() => document.activeElement.id === "tour-next");
  await page.click("#tour-next");
  assert.equal(await page.locator("#tour-title").innerText(), "Spaces");
  await page.waitForFunction(() => { const h = document.querySelector(".tour-hole").getBoundingClientRect(), r = document.querySelector("#rail").getBoundingClientRect(); return h.left <= r.left && h.top <= r.top && h.right >= r.right && h.bottom >= r.bottom; }, null, { timeout: 3000 });
  const hole = await page.locator(".tour-hole").boundingBox(), rail = await page.locator("#rail").boundingBox();
  assert.ok(hole.x <= rail.x && hole.y <= rail.y && hole.x + hole.width >= rail.x + rail.width, "spotlight surrounds the Spaces rail");
  const card = await page.locator(".tour-card").boundingBox();
  assert.ok(card.x >= 0 && card.y >= 0 && card.x + card.width <= 1280 && card.y + card.height <= 800, "card stays on screen");
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator("#tour-title").innerText(), "Tabs live on the side");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator("#tour-title").innerText(), "Spaces");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#tour").count(), 0);
  await page.reload(); await page.waitForSelector(".tab, .newtab");
  assert.equal(await page.locator("#tour").count(), 0, "skipping is remembered");
  ok("tutorial shows on first launch, spotlights real UI, keyboard works, skip persists");

  await page.keyboard.press("Control+k"); await page.fill("#palette-input", "tutorial");
  await page.waitForFunction(() => /Show tutorial/.test(document.querySelector("#palette-list li")?.innerText || ""));
  assert.match(await page.locator("#palette-list li").first().innerText(), /Show tutorial/);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#tour");
  const total = Number((await page.locator(".tour-count").innerText()).split(" of ")[1]);
  for (let i = 1; i < total; i++) await page.click("#tour-next");
  assert.equal(await page.locator("#tour-title").innerText(), "That’s it");
  assert.equal(await page.locator("#tour-skip").count(), 0);
  await page.click("#tour-next");
  assert.equal(await page.locator("#tour").count(), 0);
  ok(`tutorial replays from the command bar and walks all ${total} steps`);

  // ---------------------------------------------------------------- uploads API hardening
  const api = (p, o = {}) => page.evaluate(async ([p, o]) => {
    const r = await fetch(p, { method: o.method || "GET", headers: o.headers || {}, body: o.body ? new Uint8Array(o.body) : undefined });
    return { status: r.status, type: r.headers.get("content-type"), text: (await r.text()).slice(0, 20000) };
  }, [p, o]);
  const H = { "x-luno": "1" }, ttf = [...fs.readFileSync(TTF)];
  assert.equal((await api("/api/upload?kind=font", { method: "POST", body: ttf })).status, 403, "needs X-Luno");
  assert.equal((await api("/api/upload?kind=font", { method: "POST", headers: H, body: [...Buffer.from("<svg onload=alert(1)>")] })).status, 400);
  assert.equal((await api("/api/upload?kind=font", { method: "POST", headers: H, body: [...png(2, 2, [1, 2, 3])] })).status, 400, "image is not a font");
  assert.equal((await api("/api/upload?kind=image", { method: "POST", headers: H, body: ttf })).status, 400, "font is not an image");
  assert.equal((await api("/api/upload?kind=image", { method: "POST", headers: H, body: [...Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>")] })).status, 400, "svg rejected");
  assert.equal((await api("/api/upload?kind=other", { method: "POST", headers: H, body: ttf })).status, 400);
  assert.equal((await api("/api/upload?kind=font", { method: "POST", headers: H, body: [0, 1, 0, 0, ...new Array(4 * 1024 * 1024)].map((x) => x || 0) })).status, 400, "over 4 MB");
  for (const bad of ["/uploads/fonts/../appearance.json", "/uploads/fonts/%2e%2e/appearance.json", "/uploads/fonts/0123456789abcdef.html", "/uploads/images/zzzzzzzzzzzzzzzz.png", "/uploads/../../etc/passwd"]) {
    assert.equal((await api(bad)).status, 404, bad);
  }
  assert.equal((await api("/api/upload/delete", { method: "POST", headers: H, body: [...Buffer.from('{"file":"../appearance.json"}')] })).status, 400);
  ok("uploads: wrong type/size/kind, SVG, missing header and path traversal are all rejected");

  // ---------------------------------------------------------------- custom font upload
  await page.keyboard.press("Control+,"); await page.waitForSelector("#upload-font");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.click("#upload-font")]);
  await chooser.setFiles(TTF);
  await page.waitForSelector("#f-family");
  await page.fill("#f-family", "bad<name>"); await page.click(".dialog button[type=submit]");
  assert.match(await page.locator(".dialog .err").innerText(), /letters, numbers/);
  await page.fill("#f-family", "Archivo Black"); await page.fill("#f-weight", "450"); await page.click(".dialog button[type=submit]");
  assert.match(await page.locator(".dialog .err").innerText(), /Weight must be/);
  await page.fill("#f-weight", "400"); await page.click(".dialog button[type=submit]");
  await page.waitForSelector('.font-list li[data-family="Archivo Black"]');
  await page.selectOption('select[data-font-slot="ui"]', "Archivo Black");
  const loaded = await page.evaluate(async () => { await document.fonts.load('16px "Archivo Black"'); return document.fonts.check('16px "Archivo Black"'); });
  assert.ok(loaded, "browser loaded the uploaded font");
  assert.match(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sans")), /^"Archivo Black",/);
  assert.match(await page.evaluate(() => getComputedStyle(document.querySelector("#space-name")).fontFamily), /Archivo Black/);
  const file = await page.evaluate(() => Appearance.A.fonts.files[0].file);
  const served = await api("/uploads/" + file);
  assert.equal(served.status, 200); assert.equal(served.type, "font/ttf");
  await page.reload(); await page.waitForSelector(".tab, .newtab");
  assert.match(await page.evaluate(() => getComputedStyle(document.querySelector("#space-name")).fontFamily), /Archivo Black/, "font choice survives reload");
  ok("upload a font file: validated, stored, served as font/ttf, applied to the UI, persists");

  // ---------------------------------------------------------------- Google Fonts (mocked unless LUNO_REAL_GOOGLE=1)
  const real = process.env.LUNO_REAL_GOOGLE === "1";
  if (!real) {
    await ctx.route("https://fonts.googleapis.com/css2*", (r) => {
      const fam = new URL(r.request().url()).searchParams.get("family").split(":")[0];
      if (fam === "Not A Real Font") return r.fulfill({ status: 400, body: "Invalid", headers: { "access-control-allow-origin": "*" } });
      const face = (sub, w, f) => `/* ${sub} */\n@font-face {\n  font-family: '${fam}';\n  font-style: normal;\n  font-weight: ${w};\n  font-display: swap;\n  src: url(https://fonts.gstatic.com/s/x/${f}.woff2) format('woff2');\n  unicode-range: U+0000-00FF;\n}\n`;
      r.fulfill({ status: 200, contentType: "text/css", body: face("cyrillic", 400, "cy") + face("latin", 400, "a") + face("latin", 700, "b"), headers: { "access-control-allow-origin": "*" } });
    });
    await ctx.route("https://fonts.gstatic.com/**", (r) => r.fulfill({ status: 200, contentType: "font/woff2", body: fs.readFileSync(TTF), headers: { "access-control-allow-origin": "*" } }));
  }
  await page.keyboard.press("Control+,"); await page.waitForSelector("#browse-google");
  await page.click("#browse-google"); await page.waitForSelector(".gf-list li");
  assert.match(await page.locator(".dialog.gf").innerText(), /tells Google your IP address/, "privacy notice is shown before anything is requested");
  const googleHits = []; page.on("request", (r) => /fonts\.g(oogleapis|static)\.com/.test(r.url()) && googleHits.push(r.url()));
  assert.equal(googleHits.length, 0, "no Google request before pressing Add");
  await page.fill('.dialog.gf input[type=search]', "inte");
  assert.ok((await page.locator(".gf-list li").count()) >= 1);
  await page.click('.gf-list button[aria-label="Add Inter"]');
  await page.waitForFunction(() => /Added Inter/.test(document.querySelector(".gf-status").textContent), null, { timeout: 30000 });
  assert.match(await page.locator(".gf-status").innerText(), /Added Inter \(400, 700\)/);
  assert.ok(await page.locator('.gf-list button[aria-label="Added Inter"]').isDisabled());
  const interFiles = await page.evaluate(() => Appearance.A.fonts.files.filter((f) => f.family === "Inter"));
  assert.deepEqual(interFiles.map((f) => f.weight).sort(), [400, 700]);
  assert.ok(interFiles.every((f) => f.source === "google" && /^fonts\/[0-9a-f]{16}\.(woff2|ttf)$/.test(f.file)));
  if (!real) assert.ok(googleHits.some((u) => u.includes("css2?family=Inter")), "CSS requested only after Add");
  await page.fill('.dialog.gf input[type=search]', "Not A Real Font");
  await page.click('.gf-list button[aria-label="Add Not A Real Font"]');
  // Google's 400 for an unknown family has no CORS headers, so against the real service the browser reports a network failure instead of a status.
  await page.waitForFunction(() => /isn’t on Google Fonts|Couldn’t fetch/.test(document.querySelector(".gf-status").textContent), null, { timeout: 30000 });
  await page.keyboard.press("Escape");
  await page.waitForSelector('.font-list li[data-family="Inter"]');
  await page.click('.font-list li[data-family="Inter"] button:has-text("Use for monospace")');
  assert.match(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--mono")), /^"Inter",/);
  await page.click('.font-list li[data-family="Inter"] button[aria-label="Remove Inter"]');
  await page.waitForFunction(() => !document.querySelector('.font-list li[data-family="Inter"]'));
  assert.doesNotMatch(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--mono")), /Inter/, "removing resets the slot");
  ok(real ? "Google Fonts (REAL network): Inter downloaded, stored locally, removable" : "Google Fonts browser (mocked network): private until Add, latin subset only, 400+700 stored, errors reported, removable");

  // ---------------------------------------------------------------- New Tab: bookmarks + wallpaper upload
  await page.keyboard.press("Escape").catch(() => {});
  await page.click("#close-settings");
  await page.keyboard.press("Control+t"); await page.waitForSelector(".newtab");
  assert.equal(await page.locator(".tiles .tile").count(), 1, "just the Add tile at first");
  assert.equal(await page.locator("#nt-customize").count(), 1);
  const html = path.join(work, "bm.html");
  fs.writeFileSync(html, "<!doctype html><title>Bookmarked page</title><h1>Bookmarked page</h1>");
  await page.click("#add-bookmark"); await page.waitForSelector("#f-url");
  await page.fill("#f-title", "Spec"); await page.fill("#f-url", "javascript:alert(1)"); await page.click(".dialog button[type=submit]");
  assert.match(await page.locator(".dialog .err").innerText(), /Only http, https and file/);
  await page.fill("#f-url", html); await page.click(".dialog button[type=submit]");
  await page.waitForSelector('.tile[data-bookmark] .tile-t:text-is("Spec")');
  await page.click('.tile[data-bookmark] .tile-open');
  await page.waitForFunction(() => document.querySelector(".reader h1")?.textContent === "Bookmarked page");
  await page.keyboard.press("Control+d");
  await page.waitForFunction(() => /Bookmark removed/.test(document.querySelector("#toast").textContent), null, { timeout: 5000 }); // Ctrl+D toggles an existing bookmark
  await page.keyboard.press("Control+d");
  await page.waitForFunction(() => /Bookmarked/.test(document.querySelector("#toast").textContent) && Appearance.A.bookmarks.length === 1);
  await page.keyboard.press("Control+t"); await page.waitForSelector(".newtab");
  assert.equal(await page.locator(".tile[data-bookmark]").count(), 1);
  const saved = await api("/api/appearance");
  assert.match(saved.text, /bookmarks/);
  await page.hover(".tile[data-bookmark]"); await page.click(".tile-more");
  await page.click('.menu button:has-text("Remove")');
  await page.waitForFunction(() => document.querySelectorAll(".tile[data-bookmark]").length === 0);
  ok("bookmarks: add (invalid scheme rejected), open, Ctrl+D toggles, tile menu removes, persisted");

  await page.click("#nt-customize"); await page.waitForSelector("#upload-image");
  const img = path.join(work, "wall.png"); fs.writeFileSync(img, png(16, 16, [200, 60, 40]));
  const [c2] = await Promise.all([page.waitForEvent("filechooser"), page.click("#upload-image")]);
  await c2.setFiles(img);
  await page.waitForSelector(".nt-image");
  const wp = await page.evaluate(() => Appearance.A.wallpaper);
  assert.equal(wp.kind, "image"); assert.match(wp.name, /^images\/[0-9a-f]{16}\.png$/);
  const r = await api("/uploads/" + wp.name); assert.equal(r.status, 200); assert.equal(r.type, "image/png");
  await page.click("#close-settings"); await page.keyboard.press("Control+t"); await page.waitForSelector(".newtab");
  assert.match(await page.locator(".newtab").evaluate((e) => e.style.backgroundImage), /\/uploads\/images\//);
  const bad = path.join(work, "fake.png"); fs.writeFileSync(bad, "not really a png");
  await page.keyboard.press("Control+,"); await page.waitForSelector("#upload-image");
  const [c3] = await Promise.all([page.waitForEvent("filechooser"), page.click("#upload-image")]);
  await c3.setFiles(bad);
  await page.waitForFunction(() => /not an image file/.test(document.querySelector("#toast").textContent));
  await page.click('.nt-image button:has-text("Remove")');
  await page.waitForFunction(() => !document.querySelector(".nt-image"));
  assert.equal((await api("/uploads/" + wp.name)).status, 404, "removed image is deleted from disk");
  assert.equal(await page.evaluate(() => Appearance.A.wallpaper.kind), "auto");
  ok("wallpaper upload: PNG validated by content, applied to New Tab, fake PNG rejected, removal deletes the file");

  assert.deepEqual(errors, [], errors.join("\n"));
  ok("no console or page errors");
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
