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
    process.env.LUNO_LOUD && page.on("console", m => /uBOL/.test(m.text()) || console.error("PAGE", m.text()));
    page.on("pageerror", e => wrong.push(`${page.url()}: ${e.message}`));
    page.on("console", m => m.type() == "error" && !/ERR_BLOCKED_BY_CLIENT|404/.test(m.text()) && wrong.push(`${page.url()}: ${m.text()}`));
    return page;
  };
  context.setDefaultTimeout(8000);
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    process.env.LUNO_LOUD && worker.on("console", m => /uBOL/.test(m.text()) || console.error("BG", m.text()));
    worker.on("console", m => m.type() == "error" && !/shutting down/.test(m.text()) && wrong.push(`background: ${m.text()}`));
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
    const side = watched(await context.newPage());
    await side.goto(own("player.html"));
    await side.locator("body[data-ready]").waitFor();

    await t.test("no logo of luno's anywhere", async () => {
      const files = await fs.readdir(extension, { recursive: true });
      assert.deepEqual(files.filter(name => /luno-(day|night)/i.test(name)), []);
    });

    await t.test("a Space's tabs take the place of the others in the row", async () => {
      const here = await worker.evaluate(async () => (await chrome.tabs.query({ url: chrome.runtime.getURL("player.html") }))[0].windowId);
      await worker.evaluate(async id => { for (const one of await chrome.windows.getAll()) { if (one.id != id) { await chrome.windows.remove(one.id); } } }, here);
      /** The row of the window: a door as its Space in brackets, and the tab in front with a star. */
      const row = (id = here) => worker.evaluate(async windowId => {
        const { luno } = await chrome.storage.local.get("luno");
        return (await chrome.tabs.query({ windowId })).filter(tab => !tab.pinned).map(tab => {
          const url = tab.pendingUrl || tab.url, door = url.split("space.html#")[1];
          return (tab.active ? "*" : "") + (door ? `[${luno?.spaces.find(one => one.id == door)?.name}]` : url.replace(/^.*\/(?=.)/, "").replace("newtab.html", "newtab").replace(/^newtab\/$/, "newtab").replace(/\/$/, ""));
        }).join(" ");
      }, id);
      const is = async (what, id) => {
        let seen;
        await until(async () => (seen = await row(id)) == what, what).catch(() => assert.equal(seen, what));
      };
      const press = (part, id = here) => worker.evaluate(async ([url, windowId]) => { // as a press, or scrolling along the row, does
        const tab = (await chrome.tabs.query({ windowId })).find(one => (one.pendingUrl || one.url).includes(url));
        await chrome.tabs.update(tab.id, { active: true });
      }, [part, id]);
      const door = async (name, id) => press(await worker.evaluate(async one => `space.html#${(await chrome.storage.local.get("luno")).luno.spaces.find(space => space.name == one).id}`, name), id);
      const add = url => worker.evaluate(async ([address, windowId]) => (await chrome.tabs.create({ windowId, url: address })).id, [url, here]);
      const make = async name => {
        await side.getByRole("button", { name: "New Space" }).click();
        await side.locator("#name").fill(name);
        await side.locator("#name").press("Enter");
      };
      await worker.evaluate(async () => chrome.tabs.remove((await chrome.tabs.query({})).filter(tab => !tab.url.includes("player.html")).map(tab => tab.id)));
      const pin = await worker.evaluate(async () => (await chrome.tabs.query({ url: chrome.runtime.getURL("player.html") }))[0].id);
      await worker.evaluate(id => chrome.tabs.update(id, { pinned: true }), pin); // it stands for the window under the button
      const a = await add("http://tea.example/a"), b = await add("http://tea.example/b");
      const group = await worker.evaluate(async id => { const groupId = await chrome.tabs.group({ tabIds: [id] }); await chrome.tabGroups.update(groupId, { title: "Mine" }); return groupId; }, a);
      await is("a *b");

      await make("Work");
      await is("[Space] *newtab");
      const c = await add("http://tea.example/c");
      await is("[Space] newtab *c");
      assert.deepEqual(await worker.evaluate(async () => (await chrome.tabGroups.query({})).map(one => one.title)), ["Mine"], "only the person's own group");
      const kept = () => worker.evaluate(async () => (await chrome.tabs.query({ url: chrome.runtime.getURL("waiting.html") })).map(tab => tab.windowId));
      assert.equal((await kept()).length, 1);
      assert.notEqual((await kept())[0], here); // headless Chromium minimises no windows, a real one does

      await door("Space");
      await is("a *b [Work]");
      assert.equal(await worker.evaluate(async id => (await chrome.tabs.get(id)).groupId, a), group, "the person's group went and came whole");
      assert.equal(await worker.evaluate(async id => (await chrome.tabs.get(id)).id, b), b, "the same tab, not a new one");
      const d = await add("http://tea.example/d"); // Chrome puts it after the door
      await is("a b *d [Work]");
      await worker.evaluate(id => chrome.tabs.remove(id), d); // now Chrome goes to the door by itself
      await is("a *b [Work]");

      await make("Trip");
      await is("[Space] [Work] *newtab");
      await door("Work");
      await is("[Space] newtab *c [Trip]");
      await side.locator("#space").getByText("Work").waitFor();
      assert.equal((await kept()).length, 1);

      // A search and Halo find tabs that wait.
      await side.evaluate(async id => (await import("./spaces.mjs")).reveal(id), a);
      await is("*a b [Work] [Trip]");
      await side.evaluate(async ([id, name]) => { const { moveTab } = await import("./spaces.mjs"), { load } = await import("./store.mjs"); await moveTab(id, (await load()).spaces.find(one => one.name == name).id); }, [b, "Work"]);
      await is("*a [Work] [Trip]");
      await door("Work");
      await is("[Space] newtab *c b [Trip]").catch(() => is("[Space] newtab c *b [Trip]"));

      // After a new start Chrome has other numbers for its tabs and luno has forgotten where it was.
      await worker.evaluate(async () => {
        const { luno } = await chrome.storage.local.get("luno");
        luno.waiting = { room: 1, tabs: luno.waiting.tabs.map(one => ({ ...one, id: one.id + 5000 })) };
        await chrome.storage.session.remove("now");
        await chrome.storage.local.set({ luno });
      });
      await door("Trip");
      await is("[Space] [Work] *newtab");
      await door("Space");
      await is("*a [Work] [Trip]");

      // Chrome opens pinned tabs again at every start: the page of the waiting window, which was pinned once, may come back in the wrong window.
      await worker.evaluate(id => chrome.tabs.create({ windowId: id, url: "waiting.html", pinned: true, active: false }), here);
      const extra = await worker.evaluate(async () => (await chrome.windows.create({})).id);
      await until(async () => !(await kept()).includes(here), "the page gone from the window in front");
      await worker.evaluate(id => chrome.windows.remove(id), extra);
      await is("*a [Work] [Trip]");
      assert.equal((await kept()).length, 1);

      // An update of luno closes its own pages, the doors too, and Chrome forgets what luno noted for the time it is open.
      await door("Work");
      await until(async () => (await row()).startsWith("[Space]"), "Work in front");
      const before = await row();
      await worker.evaluate(windowId => navigator.locks.request("luno", async () => { // all at once, before luno looks again
        await chrome.tabs.remove((await chrome.tabs.query({ windowId })).filter(tab => (tab.pendingUrl || tab.url).includes("space.html#")).map(tab => tab.id));
        await chrome.storage.session.remove("now");
      }), here);
      await is(before);
      await door("Space");
      await is("*a [Work] [Trip]");

      // A Space that is deleted takes only its own tabs along; without a second one there are no doors and no other window.
      const remove = name => side.evaluate(async one => { const { remove: end } = await import("./spaces.mjs"), { load } = await import("./store.mjs"); await end((await load()).spaces.find(space => space.name == one).id); }, name);
      await remove("Trip");
      await is("*a [Work]");
      await door("Work");
      await until(async () => (await row()).startsWith("[Space]"), "Work in front");
      await remove("Work");
      await is("*a");
      await until(async () => !(await kept()).length, "no window for waiting tabs");
      assert.equal(await worker.evaluate(id => chrome.tabs.get(id).then(() => true, () => false), c), false);
      await worker.evaluate(id => chrome.tabs.update(id, { pinned: false }), pin);
      await worker.evaluate(id => chrome.tabs.remove(id), a);
    });

    await t.test("the new tab says chrome, with the Spaces and tabs in it", async () => {
      const page = watched(await context.newPage());
      await page.goto(own("newtab.html"));
      await page.locator("body[data-ready]").waitFor();
      assert.equal(await page.title(), "chrome");
      assert.equal(await page.locator("h1").textContent(), "chrome");
      assert.equal(await page.locator("img[src*=luno]").count(), 0);
      const beside = page.frameLocator("#side");
      await beside.locator("#open .tab.shown").getByText("New Tab").waitFor();
      await beside.getByRole("button", { name: "Aide" }).click();
      await beside.frameLocator('iframe[title="Aide"]').locator("#words").waitFor();
      await page.locator("#fold").click();
      await page.locator("#side").waitFor({ state: "hidden" });
      await page.locator("#fold").click();
      await page.locator("#side").waitFor();

      // After a new start of Chrome it may load in the window where tabs wait, and come to the one in front later.
      const other = await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: ["chrome://newtab/", chrome.runtime.getURL("newtab.html")] });
        const { id } = await chrome.windows.create({ url: "http://tea.example/other" });
        await chrome.tabs.move(tab.id, { windowId: id, index: -1 });
        await chrome.tabs.update(tab.id, { active: true });
        return id;
      });
      await until(async () => {
        const wanted = await worker.evaluate(async id => (await chrome.tabs.query({ windowId: id })).length, other);
        const names = await beside.locator("#open .tab").evaluateAll(all => all.map(one => one.textContent));
        return wanted == names.length && names.some(name => /tea|other/i.test(name));
      }, "the side with the tabs of the window it is in");
      await worker.evaluate(id => chrome.windows.remove(id), other).catch(() => {});
      await page.close().catch(() => {});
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
      const box = page.frameLocator("#side").locator("#player");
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
      const player = watched(await context.newPage()); // what the button in the toolbar opens
      await player.goto(own("player.html"));
      await player.locator(".words strong").first().waitFor();
      await player.getByText("Film").first().waitFor();
      await Promise.all([page, film, song, player].map(one => one.close()));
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
      await side.goto(own("aide/panel.html"));
      await side.locator("#words").waitFor();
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
