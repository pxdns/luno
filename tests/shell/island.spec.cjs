// Island (music player, WebAudio visualiser, download progress) and clipboard history, end to end
// against the real `luno shell`. The system clipboard is replaced by a plain file
// (LUNO_CLIPBOARD_FILE) so the test is deterministic; the real OS tools (pbpaste, wl-paste, xclip,
// PowerShell) are NOT exercised here.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const shots = process.env.SHOTS || "";
let n = 0; const ok = (m) => console.log(`ok ${++n} - ${m}`);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "luno-isl-"));
const cfg = path.join(work, "cfg"), sys = path.join(work, "sysclip");
fs.writeFileSync(sys, "");

// A 2 s 440 Hz + 880 Hz mono 16-bit WAV, generated here.
function wav(sec = 2, rate = 22050) {
  const N = sec * rate, b = Buffer.alloc(44 + N * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + N * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(N * 2, 40);
  for (let i = 0; i < N; i++) b.writeInt16LE(Math.round(9000 * (Math.sin((2 * Math.PI * 440 * i) / rate) + Math.sin((2 * Math.PI * 880 * i) / rate)) / 2), 44 + i * 2);
  return b;
}
fs.writeFileSync(path.join(work, "Tone One.wav"), wav()); fs.writeFileSync(path.join(work, "Tone Two.wav"), wav(3));

// A stand-in `playerctl` (the real one needs a running MPRIS player; this container has none).
const bin = path.join(work, "bin"); fs.mkdirSync(bin);
const plog = path.join(work, "playerctl.log");
fs.writeFileSync(path.join(bin, "playerctl"), `#!/bin/sh
case "$1" in
  metadata) printf 'Playing\tfakeplayer\tTest Artist\tFake Song\n';;
  *) echo "$1" >> "${plog}";;
esac
`, { mode: 0o755 });

// A fake Chrome "User Data" directory for the bookmark import.
const chrome = path.join(work, "chrome"); fs.mkdirSync(path.join(chrome, "Default"), { recursive: true });
fs.writeFileSync(path.join(chrome, "Default", "Bookmarks"), JSON.stringify({ roots: { bookmark_bar: { type: "folder", children: [
  { type: "url", name: "Rust Lang", url: "https://www.rust-lang.org/" }, { type: "folder", name: "Dev", children: [{ type: "url", name: "MDN", url: "https://developer.mozilla.org/" }] },
  { type: "url", name: "Evil", url: "javascript:alert(1)" }] }, other: { type: "folder", children: [] }, synced: { type: "folder", children: [] } } }));

let child;
const start = () => new Promise((res, rej) => {
  child = spawn(path.join(__dirname, "../../target/debug/luno"), ["shell", "--config", cfg], { env: { ...process.env, LUNO_CLIPBOARD_FILE: sys, LUNO_CHROME_DIR: chrome, PATH: `${bin}:${process.env.PATH}` }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; const t = setTimeout(() => rej(new Error("shell did not start: " + out)), 10000);
  child.stdout.on("data", (d) => { out += d; const m = /listening on (http\S+)/.exec(out); if (m) { clearTimeout(t); res(m[1]); } });
});
const stop = () => new Promise((res) => { child.once("exit", res); child.kill(); });
const until = async (f, what) => { for (let i = 0; i < 100; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error("timeout: " + what); };

(async () => {
  let url = await start();
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.goto(url); await page.waitForSelector("#tour"); await page.keyboard.press("Escape"); await page.waitForSelector("#tour", { state: "detached" }); assert.equal(await page.locator("#island").count(), 0, "no Island inside the browser window by default");
  await page.keyboard.press("Control+Shift+I"); await page.waitForSelector("#island.open"); await page.keyboard.press("Escape"); await page.mouse.move(5, 400);
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  const state = () => page.evaluate(() => fetch("/api/state").then((r) => r.json()));

  // ---- Island: idle sliver, expands on click ----
  assert.ok(await page.locator("#island.idle").count(), "idle sliver when nothing plays");
  await page.locator("#isl-pill").click(); await page.waitForSelector("#isl-panel:not([hidden])");
  await page.waitForSelector("#isl-title");
  ok("the Island is not part of the browser window unless asked for (Ctrl+Shift+I); idle it is a sliver");

  // ---- music: add files, play, real analyser data, next/prev/seek ----
  await page.setInputFiles("#isl-file", [path.join(work, "Tone One.wav"), path.join(work, "Tone Two.wav")]);
  await page.waitForFunction(() => document.querySelector("#isl-title")?.textContent === "Tone One");
  await until(async () => (await page.evaluate(() => !Island.audio.paused && Island.audio.currentTime > 0.2)), "playing");
  assert.ok(await page.locator("#island.playing").count());
  const level = await until(async () => { const l = Number(await page.evaluate(() => document.getElementById("island").dataset.level || 0)); return l > 20 && l; }, "analyser sees a signal");
  const inked = await page.evaluate(() => { const c = document.getElementById("isl-viz"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) k++; return k; });
  assert.ok(inked > 200, "visualiser canvas has bars drawn from the audio: " + inked);
  await shot("isl-playing");
  await page.locator("#isl-next").click(); await page.waitForFunction(() => document.querySelector("#isl-title").textContent === "Tone Two");
  await page.locator("#isl-play").click(); assert.ok(await page.evaluate(() => Island.audio.paused)); await page.locator("#isl-play").click();
  await page.locator("#isl-prev").click(); await page.waitForFunction(() => document.querySelector("#isl-title").textContent === "Tone One");
  ok("local music plays with a real frequency visualiser (level " + level + "), next / previous / pause work");

  // ---- other apps' music (Linux path: playerctl) ----
  if (process.platform === "linux") {
    await page.locator("#isl-src").click(); // switch the controls to the other app
    await page.waitForSelector("#isl-sys-next");
    assert.match(await page.locator("#isl-panel").innerText(), /Fake Song[\s\S]*Test Artist · fakeplayer/);
    await page.locator("#isl-sys-next").click();
    await until(async () => fs.existsSync(plog) && /next/.test(fs.readFileSync(plog, "utf8")), "playerctl next was sent");
    ok("the Island shows what other apps are playing and can skip tracks (via playerctl; test double)");
  }

  // ---- clipboard history ----
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+V"); await page.waitForSelector("#clip");
  assert.match(await page.locator("#clip").innerText(), /off until you turn it on/);
  await shot("clip-off");
  await page.locator("#clip-on").click(); await page.waitForSelector("#clip-q");
  ok("clipboard history is off until you opt in, and says what it will see");
  fs.writeFileSync(sys, "first thing I copied");
  await until(async () => (await state()).clipboard.items.some((i) => i.text === "first thing I copied"), "watcher records");
  fs.writeFileSync(sys, "second: ünïcode \"quotes\"\nline two");
  await until(async () => (await state()).clipboard.items.some((i) => i.text.startsWith("second")), "second recorded");
  fs.writeFileSync(sys, "third copy");
  await until(async () => (await state()).clipboard.items.length >= 3, "three entries");
  await page.waitForFunction(() => document.querySelectorAll("#clip-list li[data-id]").length >= 3, null, { timeout: 8000 }).catch(async (e) => { console.log("DBG", await page.evaluate(async () => { await refresh(); return JSON.stringify(S.clipboard).slice(0,200) + "|" + document.getElementById("clip").innerText.slice(0, 80); }), errors, JSON.stringify(await state()).slice(-400)); throw e; });
  assert.match(await page.locator("#clip-list li").first().innerText(), /third copy/);
  await shot("clip-list");
  // arrows + Enter copies the chosen entry back to the system clipboard
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  await page.waitForSelector("#clip", { state: "detached" });
  const back = fs.readFileSync(sys, "utf8"); assert.ok(back !== "third copy" && /./.test(back), "wrote an older entry back: " + back);
  ok("watcher records copies from other apps; arrow keys + Enter put an entry back on the clipboard");

  // search, pin, delete
  await page.keyboard.press("Control+Shift+V"); await page.waitForSelector("#clip-q");
  await page.fill("#clip-q", "first"); await page.waitForFunction(() => document.querySelectorAll("#clip-list li[data-id]").length === 1);
  await page.locator("#clip-list li .clip-pin").click();
  await page.fill("#clip-q", ""); await until(async () => (await state()).clipboard.items.find((i) => i.text === "first thing I copied")?.pinned, "pinned");
  await page.waitForFunction(() => document.querySelector("#clip-list li")?.textContent.includes("first thing"));
  await page.locator("#clip-clear").click();
  await until(async () => (await state()).clipboard.items.length === 1, "only the pinned entry remains");
  ok("search filters, pin keeps an entry through Clear unpinned");

  // ---- persistence: private file, survives restart; turning off erases ----
  const f = path.join(cfg, "clipboard.json");
  assert.ok(fs.readFileSync(f, "utf8").includes("first thing I copied"));
  if (process.platform !== "win32") assert.equal(fs.statSync(f).mode & 0o077, 0, "owner-only");
  await page.close(); await stop(); url = await start();
  const p2 = await ctx.newPage(); await p2.goto(url); await p2.waitForSelector(".newtab, .tab");
  const st2 = await p2.evaluate(() => fetch("/api/state").then((r) => r.json()));
  assert.ok(st2.clipboard.enabled && st2.clipboard.items.find((i) => i.text === "first thing I copied")?.pinned);
  await p2.keyboard.press("Control+Shift+V"); await p2.waitForSelector("#clip-off"); await p2.locator("#clip-off").click();
  await until(async () => !(await p2.evaluate(() => fetch("/api/state").then((r) => r.json()))).clipboard.enabled, "off");
  assert.ok(!fs.readFileSync(f, "utf8").includes("first thing"), "turning off erases the stored text");
  ok("history persists privately across restarts; Turn off & erase removes it from disk");

  // ---- Chrome bookmark import ----
  await p2.keyboard.press("Escape"); await p2.waitForSelector("#clip", { state: "detached" });
  await p2.keyboard.press("Control+,"); await p2.waitForSelector("#import-chrome");
  await p2.click("#import-chrome");
  await p2.waitForFunction(() => /Imported 2 bookmarks/.test(document.getElementById("toast").textContent));
  const bms = await p2.evaluate(() => fetch("/api/appearance").then((r) => r.json()).then((a) => a.bookmarks.map((b) => b.url)));
  assert.deepEqual(bms.sort(), ["https://developer.mozilla.org/", "https://www.rust-lang.org/"]);
  await p2.click("#import-chrome"); await p2.waitForFunction(() => /Imported 0 bookmarks/.test(document.getElementById("toast").textContent));
  ok("bookmarks import from a Chrome profile (folders flattened, javascript: dropped, no duplicates on re-import)");

  // ---- the pages luno-desktop shows in native windows (window.ipc is recorded; the real windows are tested by scripts/test-desktop) ----
  const origin = new URL(url).origin, token = new URL(url).searchParams.get("t");
  const nat = async (q) => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(String(e))); await p.addInitScript(() => { window.LUNO_NATIVE = true; window.sent = []; window.ipc = { postMessage: (m) => window.sent.push(m) }; }); await p.goto(`${origin}/native?${q}&t=${token}`); return p; };
  assert.equal((await ctx.request.get(`${origin}/native?view=island`, { headers: { cookie: "luno_t=wrong" } })).status(), 403, "native pages need the token too");
  const isl = await nat("view=island&nw=185&nh=32"); await isl.waitForFunction(() => sent.length);
  const last = () => isl.evaluate(() => sent.at(-1).split(" ").slice(1).map(Number));
  await until(async () => (await last())[1] === 32, "bar as tall as the notch");
  await isl.click("#isl-pill"); await until(async () => { const [w, h] = await last(); return w === 428 && h > 150; }, "asks for a bigger window when opened");
  await isl.waitForTimeout(400); const box = await isl.locator("#isl-panel").boundingBox(); assert.ok(box.y >= 31, "content starts below the camera housing: " + box.y);
  await isl.click("#isl-clip"); assert.ok(await isl.evaluate(() => sent.includes("clip-toggle"))); await isl.close();
  const plain = await nat("view=island"); await plain.waitForFunction(() => sent.length); await plain.close();
  const cw = await nat("view=clip"); await cw.evaluate(() => Island.nativeShow()); await cw.waitForSelector("#clip .clip-box"); await cw.keyboard.press("Escape"); assert.ok(await cw.evaluate(() => sent.includes("clip-hide"))); await cw.close();
  ok("the native Island page follows the measured notch and asks for its window size; the clipboard page opens and closes its window");

  assert.deepEqual(errors, [], "no console errors");
  ok("no console or page errors");
  await browser.close(); await stop(); fs.rmSync(work, { recursive: true, force: true });
})().catch(async (e) => { console.error("FAIL:", e); try { child && child.kill(); } catch { /* gone */ } process.exit(1); });
