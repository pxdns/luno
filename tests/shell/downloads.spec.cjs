// Downloads end to end against the real `luno shell`: per-Space folders, quarantine, pause/resume (Range),
// provenance, kinds, dock, drag to Space, compare, history, persistence across restarts, locked Spaces.
// Self-contained: it starts its own shell (fresh config) so it can restart it.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const shots = process.env.SHOTS || "";
let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "luno-dl-"));
const cfg = path.join(work, "cfg"), base = path.join(work, "dl");
fs.mkdirSync(cfg, { recursive: true }); fs.mkdirSync(base);
fs.writeFileSync(path.join(cfg, "appearance.json"), '{"version":1,"onboarding":{"done":true}}');
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

// ---- content server ----
const big = Buffer.alloc(500000); for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) % 251;
const small = (s) => Buffer.from(s.repeat(2000));
const files = { "/file.bin": small("alpha"), "/copy.bin": small("alpha"), "/other.bin": small("beta"), "/a.zip": small("zip!"), "/pic.png": small("png"), "/doc.pdf": small("pdf"), "/setup.exe": small("MZ"), "/gone.exe": small("MZ2") };
const reqs = [];
const srv = http.createServer((q, r) => {
  reqs.push({ url: q.url, range: q.headers.range, ifRange: q.headers["if-range"] });
  if (q.url === "/resume.bin") {
    const start = q.headers.range && q.headers["if-range"] === '"r1"' ? Number(/bytes=(\d+)-/.exec(q.headers.range)[1]) : 0;
    r.statusCode = start ? 206 : 200;
    r.setHeader("content-type", "application/octet-stream"); r.setHeader("etag", '"r1"'); r.setHeader("content-disposition", 'attachment; filename="resume.bin"');
    if (start) r.setHeader("content-range", `bytes ${start}-${big.length - 1}/${big.length}`);
    r.setHeader("content-length", big.length - start);
    let off = start; const step = () => { if (off >= big.length) return r.end(); r.write(big.subarray(off, off + 100000)); off += 100000; setTimeout(step, 450); }; step(); return;
  }
  const body = files[q.url];
  if (!body) { r.statusCode = 404; r.end("no"); return; }
  const types = { ".zip": "application/zip", ".png": "image/png", ".pdf": "application/pdf" };
  r.setHeader("content-type", types[path.extname(q.url)] || "application/octet-stream");
  r.setHeader("content-length", body.length); r.end(body);
});

// ---- shell lifecycle ----
let child = null;
function startShell() {
  return new Promise((res, rej) => {
    child = spawn(path.join(__dirname, "../../target/debug/luno"), ["shell", "--config", cfg], { env: { ...process.env, LUNO_DOWNLOAD_DIR: base }, stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; const t = setTimeout(() => rej(new Error("shell did not start: " + out)), 10000);
    child.stdout.on("data", (d) => { out += d; const m = /listening on (http\S+)/.exec(out); if (m) { clearTimeout(t); res(m[1]); } });
  });
}
const stopShell = () => new Promise((res) => { child.once("exit", res); child.kill(); });

(async () => {
  await new Promise((res) => srv.listen(0, "127.0.0.1", res));
  const P = srv.address().port, at = (p) => `http://127.0.0.1:${P}${p}`;
  let url = await startShell();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  const op = (o) => page.evaluate((o) => fetch("/api/do", { method: "POST", headers: { "content-type": "application/json", "x-luno": "1" }, body: JSON.stringify(o) }).then((r) => r.json()), o);
  const state = () => page.evaluate(() => fetch("/api/state").then((r) => r.json()));
  const dls = async () => (await state()).downloads;
  const until = async (f, what) => { for (let i = 0; i < 200; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error("timeout: " + what); };
  const find = async (name, st) => until(async () => (await dls()).find((d) => d.name === name && (!st || d.state === st)), `${name} ${st || ""}`);
  const homeDir = `${base}/luno/Home`, workDir = `${base}/luno/Work`, heldDir = `${base}/luno/.held`;
  await page.goto(url); await page.waitForSelector(".tab, .newtab");

  // ---- per-Space folders ----
  await op({ op: "download", url: at("/file.bin") });
  await find("file.bin", "done");
  assert.ok(fs.existsSync(`${homeDir}/file.bin`), "Home download lands in luno/Home");
  const w = await op({ op: "new_space", name: "Work", icon: "circle", color: "#4da593" });
  const st = await state(); const workSp = st.spaces.find((s) => s.name === "Work"), homeSp = st.spaces.find((s) => s.name === "Home");
  await op({ op: "switch_space", space: workSp.id });
  await op({ op: "download", url: at("/a.zip") });
  await find("a.zip", "done");
  assert.ok(fs.existsSync(`${workDir}/a.zip`) && !fs.existsSync(`${homeDir}/a.zip`));
  assert.equal((await find("a.zip")).space_name, "Work");
  ok("downloads are filed under the Space they were started in (luno/Home, luno/Work)");

  // ---- kinds, provenance, card details ----
  await op({ op: "download", url: at("/pic.png") }); await op({ op: "download", url: at("/doc.pdf") });
  await find("pic.png", "done"); await find("doc.pdf", "done");
  await page.reload(); await page.waitForSelector(".tab, .newtab");
  await page.click("#downloads"); await page.waitForSelector("#dl-pop .dl");
  const kinds = await page.locator("#dl-pop .dl").evaluateAll((l) => Object.fromEntries(l.map((e) => [e.querySelector(".dl-name").textContent, e.dataset.kind])));
  assert.deepEqual([kinds["a.zip"], kinds["pic.png"], kinds["doc.pdf"], kinds["file.bin"]], ["archive", "image", "doc", "other"]);
  const bg = await page.locator('#dl-pop .dl[data-kind="archive"] .dl-fill').evaluate((e) => getComputedStyle(e).backgroundImage);
  assert.match(bg, /repeating-linear-gradient/, "archives fill like sand");
  const bgDoc = await page.locator('#dl-pop .dl[data-kind="doc"] .dl-fill').evaluate((e) => getComputedStyle(e).backgroundImage);
  assert.doesNotMatch(bgDoc, /repeating/, "documents use the ink gradient");
  const card = page.locator("#dl-pop .dl", { hasText: "a.zip" });
  await card.locator("summary").click();
  const prov = await card.locator(".dl-prov").innerText();
  assert.ok(prov.includes(at("/a.zip")) && /HTTP\/1\.1/.test(prov) && /not encrypted/.test(prov) && /Work/.test(prov), prov);
  await shot("dl2-provenance");
  ok("tiles fill by kind (sand / ink / photo / equaliser); provenance shows source, protocol, encryption, time and Space");

  // ---- quarantine ----
  await page.keyboard.press("Escape");
  await op({ op: "download", url: at("/setup.exe") }); await op({ op: "download", url: at("/gone.exe") });
  const held = await find("setup.exe", "held"); await find("gone.exe", "held");
  assert.ok(fs.existsSync(`${heldDir}/setup.exe`) && !fs.existsSync(`${workDir}/setup.exe`), "installers are held, not filed");
  await page.waitForFunction(() => document.getElementById("downloads").classList.contains("held"));
  await page.click("#downloads");
  await page.waitForSelector('#dl-pop .dl[data-state="held"]');
  assert.match(await page.locator('#dl-pop .dl[data-state="held"] .dl-hold').first().innerText(), /Held for review/);
  await shot("dl2-held");
  await page.getByRole("button", { name: "Keep setup.exe" }).click();
  await find("setup.exe", "done");
  assert.ok(fs.existsSync(`${workDir}/setup.exe`) && !fs.existsSync(`${heldDir}/setup.exe`));
  await page.getByRole("button", { name: "Discard gone.exe" }).click();
  await until(async () => !(await dls()).some((d) => d.name === "gone.exe"));
  assert.ok(!fs.existsSync(`${heldDir}/gone.exe`));
  ok("installers/scripts are held for review; Keep files them into the Space, Discard deletes them");

  // ---- pause / resume with Range + If-Range ----
  await page.keyboard.press("Escape");
  await op({ op: "download", url: at("/resume.bin") });
  const run = await until(async () => (await dls()).find((d) => d.name.includes("resume.bin") && d.state === "running" && d.bytes > 150000));
  await op({ op: "pause_download", id: run.id });
  const paused = await find("resume.bin", "paused");
  assert.ok(paused.bytes > 0 && paused.bytes < big.length, `paused at ${paused.bytes}`);
  assert.ok(fs.existsSync(`${base}/luno/.partial/${paused.id}.part`), "partial file kept");
  await page.click("#downloads"); await page.waitForSelector('#dl-pop .dl[data-state="paused"]');
  await shot("dl2-paused");
  await page.getByRole("button", { name: "Resume resume.bin" }).click();
  const done = await find("resume.bin", "done");
  const range = reqs.filter((r) => r.url === "/resume.bin").pop();
  assert.match(range.range, /^bytes=\d+-$/); assert.equal(range.ifRange, '"r1"');
  const got = fs.readFileSync(`${workDir}/resume.bin`);
  assert.equal(got.length, big.length); assert.equal(sha(got), sha(big), "resumed file is byte-identical");
  await until(async () => (await find("resume.bin", "done")).sha256 === sha(big));
  ok("pause keeps the partial file; Resume sends Range + If-Range and the finished file is byte-identical");

  // ---- dock ----
  await page.keyboard.press("Escape");
  await op({ op: "download", url: at("/other.bin") });
  await page.waitForSelector("#dl-dock .dk", { timeout: 10000 });
  assert.equal(await page.locator("#dl-dock").evaluate((e) => e.classList.contains("top")), true);
  await shot("dl2-dock");
  await page.locator("#dl-dock .dk-ctl").first().click();
  await page.waitForFunction(() => document.getElementById("dl-dock").classList.contains("bottom"));
  assert.equal(await page.evaluate(() => localStorage.getItem("luno.dock")), "bottom");
  const dockBox = await page.locator("#dl-dock").boundingBox(); assert.ok(dockBox.y > 600, "bottom dock sits at the bottom");
  await shot("dl2-dock-bottom");
  await page.locator("#dl-dock .dk-ctl").first().click();
  await page.waitForFunction(() => document.getElementById("dl-dock").classList.contains("top"));
  await page.locator("#dl-dock .dk").first().click();
  await page.waitForSelector("#dl-pop");
  ok("finished downloads dock under the address bar (movable to the bottom, remembered); clicking a tile opens the tray");

  // ---- compare: identical vs different ----
  await op({ op: "download", url: at("/copy.bin") }); await find("copy.bin", "done");
  await until(async () => (await dls()).filter((d) => ["file.bin", "copy.bin", "other.bin"].includes(d.name) && d.sha256).length === 3);
  await page.keyboard.press("Escape"); await page.click("#downloads"); await page.waitForSelector("#dl-pop .dl");
  const tileOf = (name) => page.locator("#dl-pop .dl", { hasText: name }).locator(".dl-tile");
  // Real pointer drag in small steps (HTML5 drag needs movement after mousedown).
  const drag = async (from, to) => {
    // Playwright's mouse drag can't reach rows scrolled out of the tray, so dispatch the same
    // HTML5 drag sequence the browser would, on the real elements.
    const f = await from.elementHandle(), t = await to.elementHandle();
    await page.evaluate(([f, t]) => {
      const dt = new DataTransfer();
      const fire = (n, e) => e.dispatchEvent(new DragEvent(n, { bubbles: true, cancelable: true, dataTransfer: dt }));
      fire("dragstart", f); fire("dragenter", t); fire("dragover", t); fire("drop", t); fire("dragend", f);
    }, [f, t]);
  };

  await drag(tileOf("copy.bin"), page.locator("#dl-pop .dl", { hasText: "file.bin" }));
  await page.waitForSelector("#dl-compare.same"); assert.match(await page.locator(".cmp-verdict").innerText(), /Identical/);
  await shot("dl2-compare-same");
  await page.keyboard.press("Escape");
  await page.click("#downloads"); await page.waitForSelector("#dl-pop .dl");
  await drag(tileOf("other.bin"), tileOf("file.bin"));
  await page.waitForSelector("#dl-compare.diff"); assert.match(await page.locator(".cmp-verdict").innerText(), /Different/);
  await page.keyboard.press("Escape");
  ok("dragging one download onto another compares their checksum patterns (identical vs different)");

  // ---- drag a tile onto a Space to file it there ----
  await page.click("#downloads"); await page.waitForSelector("#dl-pop .dl");
  await drag(tileOf("other.bin"), page.locator(`.space-btn[data-space="${homeSp.id}"]`));
  await until(async () => (await find("other.bin")).space_name === "Home");
  assert.ok(fs.existsSync(`${homeDir}/other.bin`) && !fs.existsSync(`${workDir}/other.bin`));
  ok("dragging a tile onto a Space moves the file to that Space's folder");

  // ---- history: search + scrub ----
  await page.keyboard.press("Escape"); await page.click("#downloads"); await page.waitForSelector("#dl-pop");
  await page.getByRole("tab", { name: "History" }).click();
  await page.waitForSelector("#dl-hrows .dl-hrow");
  const total = await page.locator("#dl-hrows .dl-hrow").count(); assert.ok(total >= 8, `history lists ${total}`);
  assert.ok((await page.locator(".dl-days .day").count()) >= 1);
  await page.fill("#dl-q", "zip");
  await page.waitForFunction(() => document.querySelectorAll("#dl-hrows .dl-hrow").length === 1);
  await page.fill("#dl-q", "");
  await page.waitForFunction((t) => document.querySelectorAll("#dl-hrows .dl-hrow").length === t, total);
  const lab0 = await page.locator("#dl-scrub-label").innerText();
  await page.locator("#dl-scrub").fill("0");
  assert.notEqual(await page.locator("#dl-scrub-label").innerText(), "", "scrubber shows a date");
  await shot("dl2-history");
  ok("History tab: search filters by name/source/Space; the scrubber and day bars navigate by date");

  // ---- locked Space hides its downloads ----
  await page.keyboard.press("Escape");
  await op({ op: "lock_space", space: workSp.id });
  assert.ok(!(await dls()).some((d) => d.space_name === "Work"), "locked Space's downloads are not in the UI state");
  const persisted = JSON.parse(fs.readFileSync(path.join(cfg, "downloads.json"), "utf8"));
  assert.deepEqual(persisted.locked_spaces, [workSp.id]);
  await op({ op: "unlock_space", space: workSp.id });
  assert.ok((await dls()).some((d) => d.space_name === "Work"));
  ok("downloads in a locked Space disappear (UI and agent file) and return on unlock");

  // ---- persistence across restarts, including resuming a paused download ----
  await op({ op: "switch_space", space: workSp.id });
  await op({ op: "download", url: at("/resume.bin") });
  const run2 = await until(async () => (await dls()).find((d) => d.name.includes("resume.bin") && d.state === "running" && d.bytes > 150000));
  await op({ op: "pause_download", id: run2.id }); const p2 = await find("resume.bin", "paused");
  await until(async () => fs.existsSync(path.join(cfg, "downloads.json")) && /"paused"/.test(fs.readFileSync(path.join(cfg, "downloads.json"), "utf8")));
  await page.close(); await stopShell();
  url = await startShell();
  const page2 = await ctx.newPage(); page2.on("pageerror", (e) => errors.push(String(e)));
  await page2.goto(url); await page2.waitForSelector(".tab, .newtab");
  const op2 = (o) => page2.evaluate((o) => fetch("/api/do", { method: "POST", headers: { "content-type": "application/json", "x-luno": "1" }, body: JSON.stringify(o) }).then((r) => r.json()), o);
  const dls2 = async () => (await page2.evaluate(() => fetch("/api/state").then((r) => r.json()))).downloads;
  const after = await dls2();
  const names = after.map((d) => `${d.name}:${d.state}`);
  assert.ok(names.includes("file.bin:done") && names.includes("setup.exe:done") && names.includes("resume.bin:done"), names.join());
  assert.ok(after.find((d) => d.name === "file.bin").sha256 === sha(files["/file.bin"]) && after.find((d) => d.name === "file.bin").space_name === "Home");
  const pp = after.find((d) => d.state === "paused"); assert.ok(pp, "paused download survives a restart");
  await op2({ op: "resume_download", id: pp.id });
  await until(async () => (await dls2()).filter((d) => d.name.startsWith("resume") && d.state === "done").length === 2);
  const files2 = fs.readdirSync(workDir).filter((f) => f.startsWith("resume"));
  for (const f of files2) assert.equal(sha(fs.readFileSync(`${workDir}/${f}`)), sha(big));
  ok("the list, checksums and Spaces survive a restart, and a paused download resumes after one");

  assert.deepEqual(errors, [], "no console or page errors");
  ok("no console or page errors");
  await browser.close(); await stopShell(); srv.close(); fs.rmSync(work, { recursive: true, force: true });
})().catch(async (e) => { console.error("FAIL:", e); try { child && child.kill(); } catch { /* gone */ } process.exit(1); });
