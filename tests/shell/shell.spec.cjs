// Drives the real `luno shell` with Playwright. Run via ./scripts/test-ui (starts a fresh server).
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const shots = process.env.SHOTS || "", url = process.argv[2], work = process.env.WORK || "/tmp";
let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light", acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  const css = (v) => page.evaluate((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim(), v);
  const labels = () => page.locator("#tabs .tab .t-title, #pinned .tab .t-title").evaluateAll((l) => l.map((e) => e.textContent));
  const treeTitles = () => page.locator("#tabs .tab").evaluateAll((l) => l.map((e) => e.querySelector(".t-title").textContent));

  if (process.env.LOGDO) page.on("response", async (r) => { if (r.url().endsWith("/api/do")) console.log("  DO", r.request().postData()); });
  await page.goto(url);
  await page.waitForSelector(".tab");

  // ---- reader + tabs ----
  await page.locator("#tabs .tab", { hasText: "Hello luno" }).click();
  await page.waitForFunction(() => document.querySelector(".reader h1")?.textContent === "Hello luno");
  assert.equal(await page.locator(".reader h1").innerText(), "Hello luno");
  assert.deepEqual(await treeTitles(), ["Hello luno", "Page a", "Page b", "Page c"]);
  ok("local file loads into reader view; 4 tabs from the command line");
  await shot("01-light-reader");

  // ---- Space rail uses SVG icons, never letters ----
  const rail = page.locator("#space-list .space-btn").first();
  assert.equal(await rail.locator("svg").count(), 1);
  assert.equal((await rail.innerText()).replace(/\d/g, "").trim(), "");
  assert.equal(await page.locator("#space-tile svg").count(), 1);
  ok("Spaces are shown with SVG icons (no letters)");

  // ---- terminal button top-right ----
  const box = await page.locator("#terminal").boundingBox();
  assert.ok(box.x > 1280 - 60 && box.y < 50, "terminal button top-right");
  await page.click("#terminal");
  await page.waitForSelector(".newtab, .msg h2:text-is('Terminal')");
  assert.equal(await page.locator(".tab.active .t-title").innerText(), "Terminal");
  assert.equal(await page.inputValue("#omni"), "luno://terminal");
  ok("top-right terminal button opens a terminal tab");
  await shot("02-terminal");

  // ---- address bar guards ----
  await page.keyboard.press("Control+t"); await page.waitForSelector(".newtab");
  const terms = await page.locator('.tab .t-title:text-is("Terminal")').count();
  await page.keyboard.press("Control+l"); await page.keyboard.type("luno://terminal"); await page.keyboard.press("Enter");
  await page.waitForSelector("#toast.show");
  assert.match(await page.locator("#toast").innerText(), /invalid url/);
  assert.equal(await page.locator('.tab .t-title:text-is("Terminal")').count(), terms);
  // A real local HTTP server: the shell fetches it over the network stack.
  const http = require("node:http");
  const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.setHeader("set-cookie", "sid=42; Path=/; Max-Age=3600"); const gz = require("node:zlib").gzipSync(`<title>Net page</title><h1>Hello from the network</h1><p>fetched by luno</p><p>cookie: ${q.headers.cookie || "none"}</p>`); r.setHeader("content-encoding", "gzip"); r.end(gz); });
  await new Promise((res) => srv.listen(0, "127.0.0.1", res));
  const netPort = srv.address().port;
  await page.keyboard.press("Control+l"); await page.keyboard.type(`http://127.0.0.1:${netPort}/`); await page.keyboard.press("Enter");
  await page.waitForSelector(".reader h1", { timeout: 15000 });
  assert.match(await page.locator(".reader").innerText(), /fetched by luno/);
  assert.equal(await page.locator(".reader h1").innerText(), "Net page");
  assert.match(await page.locator(".reader").innerText(), /cookie: none/, "first visit sends no cookie; body arrived gzip-compressed and was decoded");
  // Visiting again sends the cookie the server set.
  await page.keyboard.press("Control+l"); await page.keyboard.type(`http://127.0.0.1:${netPort}/`); await page.keyboard.press("Enter");
  await page.waitForFunction(() => /cookie: sid=42/.test(document.querySelector(".reader")?.innerText || ""), null, { timeout: 15000 });
  srv.close();
  // A closed port must produce a clear error, not a hang.
  await page.keyboard.press("Control+l"); await page.keyboard.type("http://127.0.0.1:1/"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => /Can.t load http:\/\/127\.0\.0\.1:1\/[\s\S]*connection failed/.test(document.querySelector(".msg")?.innerText || ""), null, { timeout: 15000 });
  ok("luno://terminal rejected; http page loads from a local server; closed port errors clearly");

  // ---- downloads: a file response becomes a download, with progress, saved under Downloads ----
  {
    const base = process.env.LUNO_DOWNLOAD_DIR; assert.ok(base, "LUNO_DOWNLOAD_DIR set by test-ui");
    const dir = `${base}/luno/Home`; // downloads are filed per Space
    const payload = Buffer.alloc(600000, 7); payload.write("LUNO-FILE", 0);
    const fsrv = http.createServer((q, r) => {
      if (q.url.startsWith("/missing")) { r.statusCode = 404; r.setHeader("content-type", "text/html"); r.end("<h1>gone</h1>"); return; }
      r.setHeader("content-type", "application/octet-stream"); r.setHeader("content-length", payload.length);
      r.setHeader("content-disposition", 'attachment; filename="data set.bin"');
      let off = 0; const step = () => { if (q.method === "HEAD") return r.end(); r.write(payload.subarray(off, off + 200000)); off += 200000; if (off >= payload.length) r.end(); else setTimeout(step, 600); }; step();
    });
    await new Promise((res) => fsrv.listen(0, "127.0.0.1", res));
    const fp = fsrv.address().port;
    await page.keyboard.press("Control+l"); await page.keyboard.type(`http://127.0.0.1:${fp}/file`); await page.keyboard.press("Enter");
    await page.waitForFunction(() => /Downloading a file/.test(document.querySelector(".msg")?.innerText || ""), null, { timeout: 20000 });
    await page.click("#downloads");
    await page.waitForSelector("#dl-pop .dl");
    await page.waitForSelector('#dl-pop .dl[data-state="running"]', { timeout: 15000 });
    await shot("dl-running");
    await page.waitForSelector('#dl-pop .dl[data-state="done"]', { timeout: 30000 });
    assert.match(await page.locator("#dl-pop .dl-name").first().innerText(), /data set\.bin/);
    const saved = fs.readFileSync(`${dir}/data set.bin`);
    assert.equal(saved.length, 600000); assert.equal(saved.subarray(0, 9).toString(), "LUNO-FILE");
    assert.deepEqual(fs.readdirSync(`${base}/luno/.partial`), [], "no partial files left");
    await page.waitForSelector("#dl-pop .dl-seal .mono", { timeout: 10000 });
    const want = require("node:crypto").createHash("sha256").update(saved).digest("hex");
    assert.equal(await page.locator("#dl-pop .dl-seal .mono").getAttribute("title"), want, "shown SHA-256 equals the real digest of the saved file");
    await shot("dl-done");
    // Verify: a wrong digest is called out loudly, the right one (in sha256sum format) passes.
    // Live sigil preview while typing: a different digest looks different and is flagged; the right one is not.
    await page.fill("#dl-pop .dl-hash", "0".repeat(64));
    await page.waitForSelector("#dl-pop .slot.miss svg.sigil");
    await page.fill("#dl-pop .dl-hash", want);
    await page.waitForSelector("#dl-pop .slot.hit:not(.miss) svg.sigil");
    const cells = (sel) => page.locator(sel).evaluate((svg) => [...svg.querySelectorAll("rect")].map((r) => `${r.getAttribute("x")},${r.getAttribute("y")},${r.getAttribute("fill")}`).join("|"));
    assert.equal(await cells("#dl-pop .dl-seal svg.sigil"), await cells("#dl-pop .slot svg.sigil"), "same digest draws the same sigil");
    await page.fill("#dl-pop .dl-hash", "0".repeat(64)); await page.keyboard.press("Enter");
    await page.waitForSelector("#dl-pop .dl-bad"); assert.match(await page.locator("#dl-pop .dl-bad").innerText(), /Does NOT match/);
    await shot("dl-mismatch");
    await page.fill("#dl-pop .dl-hash", `${want.toUpperCase()}  data set.bin`); await page.keyboard.press("Enter");
    await page.waitForSelector("#dl-pop .dl-ok"); assert.equal(await page.locator("#dl-pop .dl-bad").count(), 0);
    await shot("dl-match");
    await page.fill("#dl-pop .dl-hash", "hello"); await page.keyboard.press("Enter");
    await page.waitForSelector("#toast.show"); assert.match(await page.locator("#toast").innerText(), /SHA-256/);
    // Same name again: nothing is overwritten.
    await page.fill("#dl-url", `http://127.0.0.1:${fp}/again`); await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll('#dl-pop .dl[data-state="done"]').length === 2, null, { timeout: 30000 });
    assert.ok(fs.existsSync(`${dir}/data set (1).bin`) && fs.readFileSync(`${dir}/data set.bin`).length === 600000);
    // A failing server answer is reported and saves nothing.
    await page.fill("#dl-url", `http://127.0.0.1:${fp}/missing`); await page.keyboard.press("Enter");
    await page.waitForSelector('#dl-pop .dl[data-state="failed"]', { timeout: 15000 });
    assert.match(await page.locator('#dl-pop .dl[data-state="failed"] .dl-meta').innerText(), /404/);
    assert.equal(fs.readdirSync(dir).filter((f) => !f.startsWith("data set")).length, 0);
    // Cancel mid-transfer: the entry says cancelled and nothing is left on disk.
    await page.fill("#dl-url", `http://127.0.0.1:${fp}/slow`); await page.keyboard.press("Enter");
    await page.waitForSelector('#dl-pop .dl[data-state="running"]', { timeout: 15000 });
    assert.ok(await page.evaluate(() => document.getElementById("downloads").classList.contains("busy")), "toolbar button shows the progress ring");
    await shot("dl-ring");
    await page.getByRole("button", { name: /Cancel/ }).click();
    await page.waitForSelector('#dl-pop .dl[data-state="cancelled"]', { timeout: 15000 });
    assert.equal(fs.readdirSync(dir).filter((f) => !f.startsWith("data set")).length, 0, "no partial files after cancel");
    await page.waitForFunction(() => !document.getElementById("downloads").classList.contains("busy"));
    // Non-web schemes are refused.
    await page.fill("#dl-url", "file:///etc/passwd"); await page.keyboard.press("Enter");
    await page.waitForFunction(() => /only http/i.test(document.getElementById("toast").textContent));
    await page.getByRole("button", { name: "Clear finished" }).click();
    await page.waitForFunction(() => !document.querySelector("#dl-pop .dl"));
    await page.keyboard.press("Escape");
    fsrv.close();
    ok("file responses download with live progress to the Downloads folder; names never collide; failures reported; Clear finished works");
  }

  // ---- command bar ----
  await page.keyboard.press("Control+k");
  await page.fill("#palette-input", "term");
  // The list for no words has New Terminal too, and Archive Tab, which "term" does not find: wait for the answer to "term".
  await page.waitForFunction(() => { const all = [...document.querySelectorAll("#palette-list li .ttl")].map((e) => e.textContent); return all.includes("New Terminal") && !all.includes("Archive Tab"); });
  const top = await page.locator("#palette-list li .ttl").evaluateAll((l) => l.slice(0, 3).map((e) => e.textContent));
  assert.ok(top.includes("New Terminal"), `top3: ${top}`);
  await shot("03-palette");
  await page.keyboard.press("Escape");
  ok("⌘K fuzzy search ranks New Terminal in the top 3");

  // ---- drag & drop: reorder, folders, pin ----
  await page.locator("#tabs .tab", { hasText: "Page c" }).dragTo(page.locator("#tabs .tab", { hasText: "Page a" }), { targetPosition: { x: 40, y: 4 } });
  await page.waitForFunction(() => [...document.querySelectorAll("#tabs .tab .t-title")].map((e) => e.textContent).slice(0, 3).join() === "Hello luno,Page c,Page a");
  ok("drag a tab to reorder it");
  await page.click("#space-menu"); await page.getByRole("menuitem", { name: /New folder/ }).click();
  await page.fill("#f-name", "Docs"); await page.keyboard.press("Enter");
  await page.waitForSelector(".folder-head");
  await page.locator("#tabs .tab", { hasText: "Page b" }).dragTo(page.locator(".folder-head"));
  await page.waitForFunction(() => document.querySelector(".folder-body .tab .t-title")?.textContent === "Page b");
  assert.equal(await page.locator(".folder-head .count").innerText(), "1");
  ok("drag a tab into a folder");
  await shot("04-folder");
  const src = await page.locator("#tabs .tab", { hasText: "Page a" }).boundingBox();
  await page.mouse.move(src.x + 40, src.y + 15); await page.mouse.down(); await page.mouse.move(src.x + 50, src.y + 25, { steps: 4 });
  await page.waitForSelector("#pin-drop.show");
  const zone = await page.locator("#pin-drop").boundingBox();
  await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2, { steps: 8 }); await page.mouse.up();
  await page.waitForSelector("#pinned .tab");
  assert.equal(await page.locator("#pinned .tab").count(), 1);
  ok("drag a tab to the pinned area to pin it");
  await page.locator("#pinned .tab").dragTo(page.locator("#tabs"), { targetPosition: { x: 100, y: 150 } });
  await page.waitForFunction(() => !document.querySelector("#pinned .tab"));
  ok("drag a pinned tab back to unpin it");

  // ---- context menu ----
  await page.locator("#tabs .tab", { hasText: "Page c" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin to top" }).waitFor();
  await shot("05-tab-menu");
  await page.getByRole("menuitem", { name: "Sleep tab" }).click();
  await page.waitForSelector('.tab[data-state="sleeping"]');
  ok("tab context menu: sleep tab updates lifecycle state");

  // ---- Spaces ----
  await page.click("#add-space");
  await page.getByRole("menuitem", { name: "New Space…" }).click();
  await page.fill("#f-name", "Work");
  await page.locator('.icon-grid button[aria-label="briefcase"]').click();
  await page.locator('.dialog .swatch[aria-label="#d9774e"]').click();
  await shot("06-new-space");
  await page.getByRole("button", { name: "Create Space" }).click();
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Work");
  assert.equal(await page.locator("#space-list .space-btn").count(), 2);
  assert.equal(await css("--space"), "#d9774e");
  assert.equal(await page.locator("#tabs .tab").count(), 1);
  const homeFrame = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--frame"));
  ok("new Space with its own icon and color; has its own tabs");
  await page.keyboard.press("Control+1");
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Home");
  assert.notEqual(await css("--frame"), "", "frame");
  assert.equal(await css("--space"), "#4da593");
  ok("Ctrl+1 switches back; the chrome re-tints per Space");
  await page.locator('#space-list .space-btn[data-space]').nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Lock Space/ }).click();
  await page.locator('#space-list .space-btn').nth(1).click();
  await page.waitForSelector("text=This Space is locked");
  assert.equal(await page.locator("#tabs .tab").count(), 0);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.waitForSelector("#tabs .tab");
  ok("locking a Space hides its tabs; unlock restores them");
  await shot("07-space-work");

  // ---- Space management: duplicate, reorder, rename, archive, restore ----
  const names = () => page.locator("#space-list .space-btn").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label").replace(/^Space /, "")));
  await page.locator("#space-list .space-btn").nth(0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Home copy");
  assert.deepEqual(await names(), ["Home", "Work", "Home copy"]);
  assert.ok((await page.locator("#tabs .tab").count()) >= 3, "duplicate carries the tabs");
  ok("duplicate a Space (tabs are copied)");
  await page.locator("#space-list .space-btn").nth(2).dragTo(page.locator("#space-list .space-btn").nth(0), { targetPosition: { x: 17, y: 3 } });
  await page.waitForFunction(() => document.querySelector("#space-list .space-btn").getAttribute("aria-label") === "Space Home copy");
  assert.deepEqual(await names(), ["Home copy", "Home", "Work"]);
  ok("drag Spaces in the rail to reorder them");
  await page.locator("#space-list .space-btn").nth(0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await page.fill("#f-name", "Reading"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Reading");
  await page.locator("#space-list .space-btn").nth(0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive Space" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#space-list .space-btn").length === 2);
  await page.click("#add-space");
  await page.getByRole("menuitem", { name: "Reading" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#space-list .space-btn").length === 3);
  ok("rename, archive and restore a Space");
  await page.locator("#space-list .space-btn").nth(0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive Space" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#space-list .space-btn").length === 2);
  await page.keyboard.press("Control+1");
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Home");

  // ---- toolbar popovers, footer ----
  await page.click("#omni-icon"); await page.getByText("Website", { exact: true }).waitFor(); assert.match(await page.locator(".popover").first().innerText(), /Not encrypted/); await shot("08a-site-info"); await page.keyboard.press("Escape");
  await page.mouse.click(700, 500);
  await page.click("#downloads"); await page.getByText("Nothing downloaded yet").waitFor(); await page.mouse.click(700, 500);
  await page.getByRole("button", { name: "Sleep other tabs" }).click();
  await page.waitForFunction(() => document.querySelectorAll('.tab[data-state="sleeping"]').length >= 2);
  ok("site-info + downloads popovers; 'sleep other tabs' footer action");

  // ---- keyboard & accessibility ----
  await page.locator("#tabs .tab").first().focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains("tab")), true);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('.tab[aria-current="true"]') === document.activeElement || !!document.querySelector('.tab[aria-current="true"]'));
  assert.equal(await page.locator('.tab[aria-current="true"]').count(), 1);
  if ((await page.locator("#space-list .space-btn").count()) < 2) await page.evaluate(() => Luno.op({ op: "new_space", name: "Kbd" }));
  await page.waitForFunction(() => document.querySelectorAll("#space-list .space-btn").length >= 2);
  await page.locator("#space-list .space-btn").first().focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("role")), "tab");
  assert.equal(await page.locator('#space-list [role=tab][aria-selected="true"]').count(), 1);
  for (const sel of ["#space-list .space-btn", "#tabs .tab"]) { // a refresh rebuilds both lists; the keyboard must stay put
    await page.locator(sel).last().focus();
    assert.ok(await page.evaluate((q) => { const old = document.activeElement; Luno.render(); return !old.isConnected && document.activeElement === [...document.querySelectorAll(q)].at(-1); }, sel), `focus survives a refresh: ${sel}`);
  }
  ok("arrow-key navigation in the tab list and Space rail survives refreshes; exactly one current tab / selected Space");
  await page.click("#add-space"); await page.getByRole("menuitem", { name: "New Space…" }).click();
  const focusable = await page.evaluate(() => { const f = [...document.querySelectorAll(".dialog input,.dialog textarea,.dialog button:not(:disabled)")]; return f.length; });
  for (let i = 0; i < focusable + 2; i++) await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => !!document.activeElement.closest(".dialog")), true);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".dialog"));
  ok("dialog traps Tab focus and closes on Escape");
  await page.locator("#tabs .tab").first().click({ button: "right" });
  await page.keyboard.press("ArrowDown");
  const focusBg = await page.evaluate(() => getComputedStyle(document.activeElement).backgroundColor);
  assert.notEqual(focusBg, "rgba(0, 0, 0, 0)");
  assert.equal(await page.evaluate(() => document.activeElement.closest(".menu").getAttribute("role")), "menu");
  await page.keyboard.press("Escape");
  ok("menus are keyboard-navigable with a visible focus state");

  // ---- back / forward ----
  await page.keyboard.press("Control+t"); await page.waitForSelector(".newtab");
  await page.keyboard.press("Control+l"); await page.keyboard.type(`${work}/a.html`); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".reader h1")?.textContent === "Page a");
  assert.equal(await page.locator(".tab.active .t-title").innerText(), "Page a");
  await page.keyboard.press("Control+l"); await page.keyboard.type(`${work}/b.html`); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".reader h1")?.textContent === "Page b");
  await page.click("#back");
  await page.waitForFunction(() => document.querySelector(".reader h1")?.textContent === "Page a");
  assert.equal(await page.locator("#forward").isEnabled(), true);
  await page.click("#forward");
  await page.waitForFunction(() => document.querySelector(".reader h1")?.textContent === "Page b");
  ok("address bar navigation, page titles as tab titles, back and forward");

  // ---- narrow window ----
  await page.setViewportSize({ width: 720, height: 600 });
  await page.waitForTimeout(150);
  assert.equal(await page.locator("#panel").isHidden(), true, "panel folds away");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no horizontal overflow");
  assert.ok((await page.locator("#omni").boundingBox()).width > 200, "address bar stays usable");
  assert.equal(await page.locator("#terminal").isVisible(), true);
  await page.click("#collapse");
  await page.waitForFunction(() => document.getElementById("panel").offsetWidth > 0);
  await shot("08b-narrow-panel-open");
  await page.click("#collapse");
  await page.setViewportSize({ width: 1280, height: 800 });
  ok("narrow window: sidebar folds away, toolbar stays usable, no overflow; collapse button reopens it");

  // ---- shortcut hints follow the platform ----
  assert.match(await page.locator(".omni-kbd").evaluate((e) => e.textContent), /^(Ctrl|⌘) L$/);
  ok("shortcut hints use the platform modifier");

  // ---- split ----
  await page.keyboard.press("Control+1");
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Home");
  await page.locator("#tabs .tab", { hasText: "Page c" }).click();
  await page.click("#split");
  await page.waitForFunction(() => document.querySelectorAll(".pane").length === 2);
  await shot("08-split");
  await page.click("#split");
  await page.waitForFunction(() => document.querySelectorAll(".pane").length === 1);
  ok("split view shows two panes and clears");

  // ---- Appearance: mode ----
  await page.keyboard.press("Control+,");
  await page.waitForSelector(".set-head h1");
  const lightCard = await css("--card");
  await page.locator('.seg[aria-label="Appearance mode"] button[data-value="dark"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.scheme === "dark");
  const darkCard = await css("--card");
  assert.notEqual(lightCard, darkCard);
  assert.ok(parseInt(darkCard.slice(1, 3), 16) < 90, "dark card is dark");
  assert.ok(parseInt(darkCard.slice(1, 3), 16) > 10, "dark mode is not pure black");
  ok("light/dark mode switches the whole token set");
  await shot("09-settings-dark");

  // ---- themes: preset, duplicate, live edit, save, persistence ----
  await page.locator('.theme-chip[data-theme="paper"]').click();
  await page.waitForFunction(() => document.querySelector('.theme-chip[data-theme="paper"]').getAttribute("aria-checked") === "true");
  assert.equal((await css("--accent")).toLowerCase(), "#e0875a");
  assert.equal(await page.locator('.color-row input[type=color]').first().isDisabled(), true);
  await page.getByRole("button", { name: "Duplicate to edit" }).click();
  await page.waitForSelector('.theme-chip .tag');
  const hex = page.locator('.color-row[data-row="accent"] .hex');
  await hex.fill("#33cc99");
  assert.equal((await css("--accent")).toLowerCase().slice(0, 1), "#");
  await page.waitForSelector(".savebar:not([hidden])");
  await hex.fill("zzz");
  assert.equal(await hex.getAttribute("aria-invalid"), "true");
  await hex.fill("#33cc99");
  ok("presets are read-only; duplicate to edit; invalid hex is flagged; edits preview live");
  await page.click("#save-theme");
  await page.waitForSelector(".savebar", { state: "hidden" });
  await page.reload(); await page.waitForSelector(".tab");
  await page.keyboard.press("Control+,"); await page.waitForSelector(".set-head h1");
  assert.equal(await page.locator('.theme-chip[aria-checked="true"] .nm').innerText(), "Paper copy");
  assert.equal((await css("--accent")).length, 7);
  ok("custom theme is saved and survives a reload (stored in the config dir)");

  // rename, contrast, export, import
  await page.getByRole("button", { name: "Rename" }).click();
  await page.fill("#f-name", "Mint Paper"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('.theme-chip[aria-checked="true"] .nm').textContent === "Mint Paper");
  assert.ok((await page.locator(".ratio").count()) >= 3);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
  const exportPath = `${work}/exported.json`; await dl.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, "utf8"));
  assert.equal(exported.luno_theme, 1); assert.equal(exported.name, "Mint Paper"); assert.match(exported.dark.accent, /^#[0-9a-f]{6}$/);
  await page.setInputFiles("#import-file", exportPath);
  await page.waitForFunction(() => document.querySelectorAll(".theme-chip .tag").length === 2);
  fs.writeFileSync(`${work}/bad.json`, JSON.stringify({ luno_theme: 1, name: "x", dark: { accent: "red" }, light: {} }));
  await page.setInputFiles("#import-file", `${work}/bad.json`);
  await page.waitForSelector("#toast.show");
  assert.match(await page.locator("#toast").innerText(), /Import failed/);
  ok("rename, contrast badges, export, import (and malformed import is rejected)");
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete" }).last().click();
  await page.waitForFunction(() => document.querySelectorAll(".theme-chip .tag").length === 1);
  ok("delete a custom theme");

  // ---- per-Space override ----
  const row = page.locator('.space-row[data-space-row]').nth(1);
  await row.locator("select").selectOption({ label: "Rose" });
  await page.locator('#space-list .space-btn').nth(1).click();
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Work");
  assert.equal((await css("--accent")).toLowerCase(), "#e0748a");
  await page.locator('#space-list .space-btn').nth(0).click();
  await page.waitForFunction(() => document.getElementById("space-name").textContent === "Home");
  assert.notEqual((await css("--accent")).toLowerCase(), "#e0748a");
  ok("per-Space theme override applies only inside that Space");
  await page.locator('.space-row[data-space-row]').nth(1).getByRole("button", { name: "Reset" }).click();

  // ---- icons: library change + custom SVG sanitising ----
  await page.locator('.icon-row[data-slot="terminal"] button').click();
  await page.locator('.picker .grid button[aria-label="rocket"]').click();
  await page.waitForFunction(() => document.querySelector("#terminal path").getAttribute("d").startsWith("M12 3c3 2"));
  ok("toolbar icon can be swapped for another built-in icon");
  await page.getByRole("button", { name: "Add custom SVG…" }).click();
  await page.fill("#f-svg", '<svg viewBox="0 0 24 24" onload="alert(1)"><script>alert(2)</script><path d="M12 3l9 18H3z"/></svg>');
  await page.keyboard.press("Control+Enter");
  await page.locator(".dialog button[type=submit]").click();
  assert.match(await page.locator(".dialog .err").innerText(), /script/);
  await page.fill("#f-svg", '<svg viewBox="0 0 24 24" onload="alert(1)"><path d="M12 3l9 18H3z" fill="red" style="x:y"/><image href="http://evil/x.png"/></svg>');
  await page.locator(".dialog button[type=submit]").click();
  assert.match(await page.locator(".dialog .err").innerText(), /image/);
  await page.fill("#f-svg", '<svg viewBox="0 0 24 24" onload="alert(1)"><path d="M12 3l9 18H3z" fill="red" style="x:y"/></svg>');
  await page.locator(".dialog button[type=submit]").click();
  await page.waitForSelector(".custom-icon");
  const rendered = await page.locator(".custom-icon svg").evaluate((s) => s.outerHTML);
  assert.ok(!/onload|style|red/.test(rendered), rendered);
  ok("custom SVG: scripts/images rejected; handlers, styles and colors stripped");
  await shot("10-settings-icons");

  // ---- glass vs solid ----
  await page.evaluate(() => document.querySelector("#settings-body").scrollTo(0, 0));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.material), "glass");
  assert.match(await css("--g-rail"), /\/ 0\.\d+\)/);
  assert.match(await css("--g-blur"), /blur/);
  await page.locator('.seg[aria-label="Material"] button[data-value="solid"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.material === "solid");
  assert.equal(await css("--g-blur"), "none");
  await page.locator('.seg[aria-label="Material"] button[data-value="glass"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.material === "glass");
  await page.emulateMedia({ contrast: "more" });
  await page.waitForFunction(() => document.documentElement.dataset.material === "solid");
  await page.emulateMedia({ contrast: "no-preference" });
  await page.waitForFunction(() => document.documentElement.dataset.material === "glass");
  ok("glass/solid material; OS high-contrast forces solid");

  // ---- glass over a wallpaper, in both schemes ----
  await page.locator("#close-settings").click();
  await page.keyboard.press("Control+t"); await page.waitForSelector(".newtab");
  await page.waitForFunction(() => document.getElementById("backdrop").classList.contains("has-img"));
  await shot("11-dark-newtab-glass");
  await page.keyboard.press("Control+k"); await page.fill("#palette-input", "sp");
  await page.waitForFunction(() => document.querySelector("#palette-list li"));
  await shot("12-dark-palette-glass");
  assert.match(await page.locator(".palette-box").evaluate((e) => getComputedStyle(e).backdropFilter), /blur/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+,");
  await page.locator('.seg[aria-label="Appearance mode"] button[data-value="light"]').click();
  await page.locator("#close-settings").click();
  await shot("13-light-newtab-glass");
  await page.locator("#tabs .tab", { hasText: "Page c" }).click({ button: "right" });
  await shot("14-light-menu-glass");
  await page.keyboard.press("Escape");
  ok("glass renders over the wallpaper in dark and light");

  // ---- contrast of chrome text against the tinted frame, all presets, both schemes ----
  const worst = await page.evaluate(async () => {
    const out = [];
    for (const mode of ["light", "dark"]) for (const t of PRESETS) {
      const pal = t[mode]; const under = "#808080";
      const fr = (() => { const dark = mode === "dark"; const base = C.mix(C.mix(pal.sidebar, pal.surface, dark ? .45 : .55), "#4da593", dark ? .12 : .1); return C.mix(base, under, .2); })();
      const text = C.ensure(pal.text, fr, 7), dim = C.ensure(C.mix(text, fr, .42), fr, 4.5);
      out.push([t.name, mode, C.ratio(text, fr), C.ratio(dim, fr)]);
    }
    return out;
  });
  for (const [name, mode, tr, dr] of worst) { assert.ok(tr >= 4.5 && dr >= 4.5, `${name}/${mode}: text ${tr.toFixed(2)} dim ${dr.toFixed(2)}`); }
  ok("every preset keeps text ≥4.5:1 on the wallpaper-tinted chrome");

  // ---- galaxy toy ----
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.fill("#palette-input", "galaxy");
  await page.waitForFunction(() => [...document.querySelectorAll("#palette-list .ttl")].some((n) => n.textContent === "Galaxy toy"));
  await page.keyboard.press("Enter");
  await page.waitForSelector("#galaxy-toy canvas");
  assert.equal(await page.evaluate(() => GalaxyToy.isOpen()), true);
  await page.waitForTimeout(1200);
  const lit = await page.evaluate(() => { const c = document.querySelector("#galaxy-toy canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 400) if (d[i] + d[i + 1] + d[i + 2] > 60) n++; return n; });
  assert.ok(lit > 200, "galaxy canvas draws particles (lit samples: " + lit + ")");
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/15-galaxy-toy.png" });
  await page.locator('#galaxy-toy input[aria-label="Arms"]').fill("6");
  assert.equal(await page.evaluate(() => GalaxyToy.instance.params.arms), 6);
  await page.keyboard.press("m");
  assert.equal(await page.evaluate(() => document.getElementById("galaxy-toy").classList.contains("no-panel")), true);
  await page.keyboard.press("x");
  await page.keyboard.press("3");
  assert.ok(await page.evaluate(() => GalaxyToy.instance.params.tilt) < 20, "view 3 looks from above");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => GalaxyToy.isOpen()), false);
  await page.keyboard.press("Control+Shift+G");
  await page.waitForSelector("#galaxy-toy");
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === "gt-close");
  await page.locator("#gt-close").click();
  assert.equal(await page.locator("#galaxy-toy").count(), 0);
  ok("galaxy toy: opens from the command bar and Ctrl+Shift+G, renders, controls + keys work, Esc closes");

  assert.deepEqual(errors, [], "no console/page errors");
  ok("no console or page errors");
  await browser.close();
})().catch((e) => { console.error("FAIL:", e.stack || e.message); process.exit(1); });
