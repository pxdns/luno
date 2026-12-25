// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

// All of luno for Chrome, in a real Chromium with Playwright. The sites are local, some under names from the filter lists.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch (e) {}

/** A quiet tone, as a sound file. */
function tone(seconds) {
  const rate = 8000, data = Buffer.alloc(44 + seconds * rate, 128);
  data.write("RIFF", 0); data.writeUInt32LE(data.length - 8, 4); data.write("WAVEfmt ", 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate, 28);
  data.writeUInt16LE(1, 32); data.writeUInt16LE(8, 34); data.write("data", 36); data.writeUInt32LE(seconds * rate, 40);
  for (let i = 44; i < data.length; i++) {
    data[i] = 128 + 20 * Math.sin((i / rate) * 2 * Math.PI * 330);
  }
  return data;
}

const PAGES = {
  "/": `<title>Tea</title><h1>Tea</h1><p id="words">Leaves and water</p><div class="textads" id="advert" style="height:20px">Buy!</div><script src="http://googleads.g.doubleclick.net/pagead/ads.js"></script>`,
  "/song": `<title>Player</title><button id="go">Play</button><script>
    const sound = new Audio("/tone.wav"); let at = 0;
    const show = () => { navigator.mediaSession.metadata = new MediaMetadata({ title: ["First song", "Second song"][at], artist: "A band" }); };
    navigator.mediaSession.setActionHandler("nexttrack", () => { at = 1; show(); });
    go.onclick = () => { show(); sound.play(); };</script>`,
  "/plain": `<title>Film</title><button id="go" onclick="a.play()">Play</button><audio id="a" src="/tone.wav" controls></audio>`,
};

test("luno for Chrome", { skip: !chromium && !process.env.CI && "Playwright is not installed", timeout: 45000 }, async t => {
  const top = await fs.mkdtemp(path.join(os.tmpdir(), "luno-chrome-"));
  const extension = path.join(top, "luno");
  execFileSync(path.join(import.meta.dirname, "..", "..", "scripts", "pack-chrome"), [top]);
  execFileSync("python3", ["-I", "-m", "zipfile", "-e", path.join(top, "luno-for-chrome.zip"), extension]);
  const asked = [], sound = tone(60);
  const site = http.createServer((request, response) => {
    asked.push(request.headers.host.split(":")[0] + request.url);
    const wav = request.url == "/tone.wav";
    response.writeHead(PAGES[request.url] || wav ? 200 : 404, { "Content-Type": wav ? "audio/wav" : "text/html" });
    response.end(wav ? sound : PAGES[request.url]);
  });
  await new Promise(done => site.listen(0, "127.0.0.1", done));
  const { port } = site.address();
  const context = await chromium.launchPersistentContext(path.join(top, "profile"), {
    channel: "chromium", headless: true, viewport: { width: 1200, height: 800 }, ignoreDefaultArgs: ["--mute-audio"], // Chrome calls a tab that is muted this way silent
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--host-resolver-rules=MAP * 127.0.0.1:${port}`],
  });
  const wrong = [];
  const watched = page => {
    page.on("pageerror", e => wrong.push(`${page.url()}: ${e.message}`));
    page.on("console", m => m.type() == "error" && !/ERR_BLOCKED_BY_CLIENT|404/.test(m.text()) && wrong.push(`${page.url()}: ${m.text()}`));
    return page;
  };
  context.setDefaultTimeout(8000);
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    worker.on("console", m => m.type() == "error" && wrong.push(`background: ${m.text()}`));
    const own = page => `chrome-extension://${new URL(worker.url()).host}/${page}`;
    const until = async (look, what) => {
      for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
        const found = await look();
        if (found) {
          return found;
        }
      }
      throw new Error(`Never happened: ${what}`);
    };
    const groups = () => worker.evaluate(async () => (await chrome.tabGroups.query({})).map(({ id, title, collapsed }) => ({ id, title, collapsed })));
    const side = watched(await context.newPage());
    await side.goto(own("sidebar.html"));
    await side.locator("body[data-ready]").waitFor();

    await t.test("no logo of luno's anywhere", async () => {
      const files = await fs.readdir(extension, { recursive: true });
      assert.deepEqual(files.filter(name => /luno-(day|night)/i.test(name)), []);
    });

    await t.test("Spaces are Chrome's tab groups", async () => {
      assert.deepEqual(await groups(), []); // one Space: nothing is grouped
      await side.getByRole("button", { name: "New Space" }).click();
      await side.locator("#name").fill("Work");
      await side.locator("#name").press("Enter");
      const two = await until(async () => { const all = await groups(); return all.length == 2 && all.filter(one => one.collapsed).length == 1 && all; }, "two groups, one folded away");
      const [work, first] = [two.find(one => one.title == "Work"), two.find(one => one.title != "Work")];
      assert.equal(work.collapsed, false);
      assert.equal(first.collapsed, true);
      await side.locator("#space").getByText("Work").waitFor();
      await worker.evaluate(id => chrome.tabGroups.update(id, { collapsed: false }), first.id); // as a press on it in Chrome's strip does
      await until(async () => (await groups()).find(one => one.title == "Work").collapsed, "Work folded away");
      await side.locator("#space").getByText(first.title).waitFor();
    });

    await t.test("the new tab says Chrome and has the Spaces", async () => {
      const page = watched(await context.newPage());
      await page.goto(own("newtab.html"));
      await page.locator("body[data-ready]").waitFor();
      assert.equal(await page.title(), "Chrome");
      assert.equal(await page.locator("h1").textContent(), "Chrome");
      assert.equal(await page.locator("iframe, img[src*=luno]").count(), 0);
      await page.getByRole("tab", { name: "Work" }).click();
      await until(async () => !(await groups()).find(one => one.title == "Work").collapsed, "Work in front");
      const place = async where => {
        await worker.evaluate(async tabs => { const { luno } = await chrome.storage.local.get("luno"); await chrome.storage.local.set({ luno: { ...luno, tabs } }); }, where);
        await page.waitForFunction(left => document.body.classList.contains("left") == left, where == "left");
        return page.locator("#spaces").boundingBox();
      };
      const left = await place("left"), above = await place("top");
      assert.ok(left.x < 20 && left.y > 200, "down the left");
      assert.ok(above.y < 20 && above.x > 200, "along the top");
      const front = async () => (await groups()).find(one => !one.collapsed).title;
      await page.locator("h1").hover();
      const before = await front();
      for (let i = 0; i < 6; i++) { // one long move of the fingers
        await page.mouse.wheel(40, 0);
      }
      await until(async () => (await front()) != before, "the next Space after scrolling right");
      await new Promise(done => setTimeout(done, 400));
      assert.notEqual(await front(), before, "one move is one Space");
      await page.bringToFront();
      await page.mouse.wheel(-120, 0);
      await until(async () => (await front()) == before, "the Space before after scrolling left");
      await page.close();
    });

    await t.test("ads are blocked, and not where that is off", async () => {
      const page = await context.newPage();
      const blocked = async () => {
        asked.length = 0;
        if (!(await page.goto("http://tea.example/").catch(() => null))) { // the panel is loading it again itself
          return new Promise(done => setTimeout(done, 300));
        }
        return !asked.some(one => one.startsWith("googleads.g.doubleclick.net"));
      };
      await until(blocked, "the ad's address blocked");
      await page.locator("#words").waitFor();
      await page.bringToFront();
      const panel = watched(await context.newPage());
      await page.bringToFront();
      await panel.goto(own("shield.html"));
      await panel.locator("#site").getByText("tea.example").waitFor();
      await until(async () => (await panel.locator("#count").textContent()) != "0", "a number of blocked things");
      await panel.locator("#power").click();
      await panel.locator('#power[aria-pressed="false"]').waitFor();
      await until(async () => (await blocked()) === false, "the ad's address asked for");
      await panel.locator("#power").click();
      await panel.locator('#power[aria-pressed="true"]').waitFor();
      await until(blocked, "the ad's address blocked again");
      await panel.close();
      await page.close();
    });

    await t.test("Halo shows everything that plays", async () => {
      const song = await context.newPage();
      await song.goto("http://song.example/song");
      await song.locator("#go").click();
      const film = await context.newPage();
      await film.goto("http://film.example/plain");
      await film.locator("#go").click();
      const page = watched(await context.newPage());
      await page.goto(own("newtab.html"));
      const box = page.locator("#island");
      await box.locator(".words strong").getByText("Film").waitFor(); // the last one to start
      await box.locator(".others button").filter({ hasText: "First song" }).click();
      await box.locator(".words strong").getByText("First song").waitFor();
      await box.getByText("A band · song.example").waitFor();
      await box.getByRole("button", { name: "Next" }).click(); // a page's own next, for sound that is nowhere in the page
      await box.locator(".words strong").getByText("Second song").waitFor();
      await box.getByRole("button", { name: "Pause" }).click();
      await box.getByRole("button", { name: "Play", exact: true }).waitFor();
      assert.equal(await box.locator(".words strong").textContent(), "Second song"); // it stays, although the film plays on
      if (process.env.LUNO_SHOTS) {
        await page.screenshot({ path: path.join(process.env.LUNO_SHOTS, "chrome-newtab.png") });
      }
      await Promise.all([page, film, song].map(one => one.close()));
    });

    await t.test("Keepsake remembers only when it is on", async () => {
      const settings = watched(await context.newPage());
      await settings.goto(own("settings.html"));
      await settings.locator("#keepsake").check();
      await until(() => worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).some(one => one.js.some(file => file.endsWith("copy.js")))), "its script for pages");
      const page = await context.newPage();
      await page.goto("http://tea.example/");
      await page.locator("#words").selectText();
      await page.keyboard.press("ControlOrMeta+c");
      const kept = watched(await context.newPage());
      await kept.goto(own("keepsake.html"));
      await kept.getByText("Leaves and water").first().waitFor();
      await Promise.all([settings, page, kept].map(one => one.close()));
    });

    await t.test("Aide and Lull open", async () => {
      await side.bringToFront();
      await side.getByRole("button", { name: "Aide" }).click();
      await side.frameLocator('iframe[title="Aide"]').locator("#words").waitFor();
      const lull = watched(await context.newPage());
      await lull.goto(own("lull.html"));
      await lull.getByRole("button", { name: "Start" }).waitFor();
      assert.equal(await lull.locator(".mark").count(), 0);
    });

    await t.test("pages cannot read the extension's storage", async () => {
      const said = await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: "http://*/*" }).then(async found => (found.length ? found : [await chrome.tabs.create({ url: "http://tea.example/" }).then(async one => { await new Promise(done => setTimeout(done, 1000)); return one; })]));
        const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => chrome.storage.local.get("luno").then(() => "read", () => "refused") });
        return result;
      });
      assert.equal(said, "refused");
    });
    assert.deepEqual(wrong, []);
  } finally {
    await context.close();
    site.closeAllConnections();
    site.close();
    await fs.rm(top, { recursive: true, force: true });
  }
});
