// Drives the website (site/). Run via ./scripts/test-site.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const root = path.join(__dirname, "../../site");
const types = { html: "text/html", js: "text/javascript", css: "text/css", webp: "image/webp", woff2: "font/woff2", svg: "image/svg+xml", txt: "text/plain", mp4: "video/mp4" };
let n = 0;
const ok = (m) => console.log(`ok ${++n} - ${m}`);
(async () => {
  const server = http.createServer((q, r) => {
    let f = path.join(root, q.url.split("?")[0]);
    if (f.endsWith("/")) f += "index.html";
    fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { "content-type": types[f.split(".").pop()] || "application/octet-stream" }); r.end(d); });
  }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}/`, browser = await chromium.launch(), errors = [];
  const open = async (width, height, page = "", options = {}) => {
    const p = await browser.newPage({ viewport: { width, height }, ...options });
    p.on("pageerror", (e) => errors.push(String(e)));
    p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    p.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
    p.on("request", (r) => !r.url().startsWith(base) && errors.push(`outside request ${r.url()}`));
    await p.goto(base + page);
    await p.evaluate(() => document.fonts.ready);
    return p;
  };
  const scroll = async (p, selector, part) => {
    await p.evaluate(([s, k]) => { const e = document.querySelector(s); scrollTo({ top: e.getBoundingClientRect().top + scrollY + k * (e.offsetHeight - innerHeight), behavior: "instant" }); }, [selector, part]);
    await p.waitForTimeout(250);
  };

  const p = await open(1440, 900);
  assert.ok(await p.evaluate(() => document.fonts.check('700 40px "Schibsted Grotesk"')));
  assert.equal(await p.locator("h1").innerText(), "The calm browser.");
  assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--night")), "0.0000");
  ok("opens by day, in its own typeface");

  for (const [part, name] of [[0, "Home"], [0.4, "Travel"], [0.7, "Study"], [1, "Weekend"]]) {
    await scroll(p, ".spaces", part);
    assert.equal(await p.locator(".names .now").innerText(), name);
  }
  assert.match(await p.evaluate(() => getComputedStyle(document.querySelector(".spaces .stack img:last-child")).clipPath), /^inset\((0px ?)+0%\)$/);
  ok("scrolling goes through all four Spaces");

  await p.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await p.mouse.move(700, 500);
  await p.mouse.wheel(0, 600);
  const seen = [];
  for (let i = 0; i < 12; i++) { seen.push(Math.round(await p.evaluate(() => scrollY))); await p.waitForTimeout(90); }
  assert.ok(new Set(seen).size > 4 && seen.every((y, i) => !i || y >= seen[i - 1]) && seen.at(-1) > 550, `glides: ${seen}`);
  await p.click('header a[href="#break"]');
  await p.waitForFunction(() => Math.abs(document.querySelector("#break").getBoundingClientRect().top) < 3, null, { timeout: 8000 });
  await p.waitForFunction(() => !document.documentElement.classList.contains("lenis-scrolling"));
  ok("the wheel glides to a stop, and menu links glide to their section");

  const opened = () => p.evaluate(() => [Number(document.querySelector(".inside").style.getPropertyValue("--e")), [...document.querySelectorAll(".inside li")].map((l) => [l.querySelector("b").innerText, Number(getComputedStyle(l).opacity), l.getBoundingClientRect()])]);
  await scroll(p, ".inside", 0);
  assert.equal((await opened())[0], 0);
  let before = -1;
  for (const place of [0.2, 0.32, 0.42, 0.52, 0.62, 0.74]) { // one more layer at each step
    await scroll(p, ".inside", place);
    const seen = (await opened())[1].filter((l) => l[1] > 0.5).length;
    assert.ok(seen > before && seen <= before + 2, `${seen} names after ${before}`);
    before = seen;
  }
  await scroll(p, ".inside", 0.78);
  const [apart, named] = await opened();
  assert.equal(apart, 1);
  assert.deepEqual(named.map((l) => l[0]), ["The sky", "The page", "uBlock Origin", "Spaces", "Search", "Halo"]);
  assert.ok(named.every(([, seen, box], i) => seen == 1 && box.right < 1440 && box.bottom < 900 && (!i || box.bottom <= named[i - 1][2].top + 1)), JSON.stringify(named));
  await scroll(p, ".inside", 1);
  assert.equal((await opened())[0], 0);
  ok("the window comes apart layer by layer as the page is scrolled, each with its name, and closes again");

  await scroll(p, ".late", 0);
  const dark = () => p.evaluate(() => [document.documentElement.classList.contains("night-now"), getComputedStyle(document.querySelector(".sky .night")).opacity, getComputedStyle(document.querySelector(".late .stack img:last-child")).opacity]);
  assert.deepEqual(await dark(), [false, "0", "0"]);
  await scroll(p, ".late", 1);
  assert.deepEqual(await dark(), [true, "1", "1"]);
  ok("day turns to night around the page and inside the window");

  await p.evaluate(async () => { for (const i of document.images) { i.loading = "eager"; await i.decode(); } });
  assert.deepEqual(await p.evaluate(() => [...document.images].filter((i) => !i.naturalWidth || !i.hasAttribute("alt")).map((i) => i.src)), []);
  ok("every picture loads and has a description, or is marked as decoration");

  let links = 0;
  for (const page of ["index.html", "chrome.html", "help.html", "legal.html", "privacy.html", "terms.html"]) {
    const q = await open(1000, 800, page);
    assert.equal(await q.locator("h1").count(), 1);
    for (const l of await q.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")))) {
      links++;
      const [file, id] = l.split("#");
      if (!/^https:/.test(l)) {
        assert.ok(!file || fs.existsSync(path.join(root, file)), l);
        if (id) assert.match(fs.readFileSync(path.join(root, file || page), "utf8"), new RegExp(`id="${id}"`));
      }
    }
    await q.close();
  }
  ok(`every link leads somewhere (${links})`);

  // Each system's own files, by the names the release gives them.
  const made = fs.readFileSync(path.join(root, "../.github/workflows/_package.yml"), "utf8").match(/(?<=name: )(linux|macos|windows)-\w+/g)
    .flatMap((s) => ({ l: ["deb", "tar.xz"], m: ["dmg"], w: ["msi"] })[s[0]].map((kind) => `luno-${s}.${kind}`));
  const latest = "https://github.com/pxdns/luno/releases/latest/download/";
  const offered = await p.$$eval(".downloads a", (all) => all.map((a) => a.href));
  assert.deepEqual(offered.map((a) => a.replace(latest, "")).sort(), made.sort());
  ok(`every download is offered, by its real name (${offered.length})`);

  // one press from the browser to the extension and back, on a phone too
  for (const width of [1440, 360]) {
    const w = await open(width, 800, "index.html");
    for (const [name, title] of [["Chrome", "luno for Chrome"], ["Browser", /^luno/]]) {
      await w.click(`.which a:text-is("${name}")`);
      await w.waitForURL(name == "Chrome" ? /chrome\.html$/ : /index\.html$/);
      assert.equal(await w.locator('.which [aria-current="page"]').innerText(), name);
      assert.match(await w.title(), new RegExp(title));
      const [bar, last] = await w.evaluate(() => [document.querySelector("header"), document.querySelector(".which")].map((e) => e.getBoundingClientRect().right));
      assert.ok(last <= bar, `the switch fits at ${width}`);
    }
    await w.close();
  }
  ok("one press leads from the browser to the extension and back");

  const c = await open(1440, 900, "chrome.html");
  const space = () => c.evaluate(() => [document.body.dataset.space, document.querySelector(".pick [aria-pressed=true]").innerText]);
  assert.equal(await c.locator("video").first().evaluate((v) => v.closest("section").className), "first", "the trailer comes first");
  for (const file of await c.$$eval("video", (all) => all.flatMap((v) => [v.getAttribute("poster"), v.querySelector("source").getAttribute("src")]))) assert.ok(fs.existsSync(path.join(root, file)), file);
  await c.locator(".swipe").scrollIntoViewIfNeeded();
  await c.locator(".swipe").hover();
  await c.mouse.wheel(1300, 0);
  await c.waitForFunction(() => document.body.dataset.space == 1);
  assert.deepEqual(await space(), ["1", "Work"]);
  await c.click(".pick button:last-child");
  await c.waitForFunction(() => document.body.dataset.space == 3);
  await c.waitForTimeout(1200);
  assert.deepEqual(await space(), ["3", "Garden"]);
  assert.equal(await c.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(6, 53, 29)");
  await c.locator(".wipe input").scrollIntoViewIfNeeded();
  const box = await c.locator(".wipe").boundingBox();
  await c.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  assert.ok(Math.abs(await c.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".wipe"), "::after").left)) / box.width - 0.2) < 0.02);
  await c.evaluate(async () => { for (const i of document.images) { i.loading = "eager"; await i.decode(); } });
  const zips = await c.$$eval("#get .btn", (all) => all.map((a) => a.href.replace("https://github.com/pxdns/luno/raw/main/", "")));
  assert.equal(zips.length, 2);
  for (const zip of zips) assert.ok(fs.existsSync(path.join(root, "..", zip)), zip);
  ok("the extension's own page: a swipe changes the Space and the page's colour, the line uncovers the ads, and its downloads exist");

  // The scripts are only read here; tests/fork/installers.py runs them on the build machines.
  const { execFileSync } = require("node:child_process");
  for (const script of ["install.sh", "fix/fix.sh"]) execFileSync("sh", ["-n", path.join(root, script)]);
  const terms = execFileSync("python3", ["-c", "import sys; sys.path.insert(0, 'fork/package'); import terms; sys.stdout.write(terms.text())"], { cwd: path.join(root, ".."), encoding: "utf8" });
  assert.equal(fs.readFileSync(path.join(root, "terms.txt"), "utf8"), terms, "site/terms.txt is not what site/terms.html says");
  for (const line of await p.locator(".line code").allInnerTexts()) assert.ok(fs.existsSync(path.join(root, line.match(/vercel\.app\/(\S+)/)[1])), line);
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await p.locator("#fix button").click();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), "curl -fsSL https://thebrowserluno.vercel.app/fix/fix.sh | sh");
  ok("the terminal lines lead to scripts that are there, with the same terms, and Copy copies them");

  // The address the browser itself opens for its licences, privacy and terms.
  const edits = fs.readFileSync(path.join(root, "../fork/edits.py"), "utf8");
  for (const [, file] of edits.matchAll(/\{SITE\}\/([a-z]+\.html)/g)) assert.ok(fs.existsSync(path.join(root, file)), file);
  const notice = fs.readFileSync(path.join(root, "legal.html"), "utf8");
  for (const version of ["1.27.1b", "162.0.1", "1.78.0"]) assert.ok(notice.includes(version), version);
  ok("the pages the browser links to exist, and name the versions it is built from");

  for (const [w, h] of [[1920, 1080], [768, 1024], [390, 844], [360, 640]]) {
    for (const page of ["", "chrome.html", "privacy.html"]) {
      const m = await open(w, h, page);
      assert.equal(await m.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `overflow at ${w} ${page}`);
      await m.close();
    }
  }
  ok("no sideways scrolling from 360 to 1920 px");

  const still = await open(1440, 900, "", { reducedMotion: "reduce" });
  assert.equal(await still.evaluate(() => document.getAnimations().filter((a) => a.effect.getTiming().iterations == Infinity).length), 0);
  const plain = await open(1440, 900, "", { javaScriptEnabled: false });
  assert.ok((await plain.locator(".spaces img").last().boundingBox()).height > 300);
  ok("nothing moves by itself with reduced motion, and everything is there without scripts");

  assert.deepEqual(errors, []);
  ok("no errors, and nothing loaded from other sites");
  await browser.close();
  server.close();
})().catch((e) => { console.error("FAIL:", e.stack || e.message); process.exit(1); });
