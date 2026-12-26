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

test("luno for Chrome", { skip: !chromium && !process.env.CI && "Playwright is not installed", timeout: 60000 }, async t => {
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
    channel: "chromium", headless: true, viewport: { width: 1200, height: 800 }, reducedMotion: "reduce", ignoreDefaultArgs: ["--mute-audio"], // Chrome calls a tab that is muted this way silent
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--host-resolver-rules=MAP * 127.0.0.1:${port}`],
  });
  const wrong = [];
  const watched = page => {
    process.env.LUNO_LOUD && page.on("console", m => /uBOL/.test(m.text()) || console.error("PAGE", m.text()));
    page.on("pageerror", e => wrong.push(`${page.url()}: ${e.message}`));
    page.on("console", m => m.type() == "error" && !/ERR_BLOCKED_BY_CLIENT|404|Denying load of \S+all\.html/.test(m.text()) && wrong.push(`${page.url()}: ${m.text()}`));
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
      /** The row of the window, with a star at the tab in front. */
      const row = (id = here) => worker.evaluate(async windowId => (await chrome.tabs.query({ windowId })).filter(tab => !tab.pinned).map(tab =>
        (tab.active ? "*" : "") + (tab.pendingUrl || tab.url).replace(/^.*\/(?=.)/, "").replace("newtab.html", "newtab").replace(/\/$/, "")).join(" "), id);
      const is = async (what, id) => {
        let seen;
        await until(async () => (seen = await row(id)) == what, what).catch(() => assert.equal(seen, what));
      };
      const space = async name => {
        await new Promise(done => setTimeout(done, 250)); // the page has to know what happened before
        await side.getByRole("tab", { name, exact: true }).dispatchEvent("click"); // a real press waits long for a page that is not in front
      };
      const inFront = name => side.locator(".part:not([inert]) .name").getByText(name).waitFor();
      const add = url => worker.evaluate(async ([address, windowId]) => (await chrome.tabs.create({ windowId, url: address })).id, [url, here]);
      const make = async name => {
        await side.getByRole("button", { name: "New Space" }).click();
        await side.locator("#name").fill(name);
        await side.locator("#name").press("Enter");
        await inFront(name);
      };
      await worker.evaluate(async () => chrome.tabs.remove((await chrome.tabs.query({})).filter(tab => !tab.url.includes("player.html")).map(tab => tab.id)));
      const pin = await worker.evaluate(async () => (await chrome.tabs.query({ url: chrome.runtime.getURL("player.html") }))[0].id);
      await worker.evaluate(id => chrome.tabs.update(id, { pinned: true }), pin); // it stands for the window under the button
      const a = await add("http://tea.example/a"), b = await add("http://tea.example/b");
      const group = await worker.evaluate(async id => { const groupId = await chrome.tabs.group({ tabIds: [id] }); await chrome.tabGroups.update(groupId, { title: "Mine" }); return groupId; }, a);
      await is("a *b");

      await make("Work");
      await is("*newtab");
      const c = await add("http://tea.example/c");
      await is("newtab *c");
      assert.deepEqual(await worker.evaluate(async () => (await chrome.tabGroups.query({})).map(one => one.title)), ["Mine"], "only the person's own group");
      const kept = () => worker.evaluate(async () => (await chrome.tabs.query({ url: chrome.runtime.getURL("waiting.html") })).map(tab => tab.windowId));
      assert.equal((await kept()).length, 1);
      assert.notEqual((await kept())[0], here); // headless Chromium minimises no windows, a real one does

      await space("Space");
      await is("a *b");
      assert.equal(await worker.evaluate(async id => (await chrome.tabs.get(id)).groupId, a), group, "the person's group went and came whole");
      assert.equal(await worker.evaluate(async id => (await chrome.tabs.get(id)).id, b), b, "the same tab, not a new one");

      await make("Trip");
      await is("*newtab");
      await space("Work");
      await is("newtab *c");
      await inFront("Work");
      assert.equal((await kept()).length, 1);

      // A search and Halo find tabs that wait.
      await side.evaluate(async id => (await import("./spaces.mjs")).reveal(id), a);
      await is("*a b");
      await side.evaluate(async ([id, name]) => { const { moveTab } = await import("./spaces.mjs"), { load } = await import("./store.mjs"); await moveTab(id, (await load()).spaces.find(one => one.name == name).id); }, [b, "Work"]);
      await is("*a");
      await space("Work");
      await until(async () => /^newtab \*?c \*?b$/.test(await row()), "both tabs of Work");

      // After a new start Chrome has other numbers for its tabs and luno has forgotten where it was.
      await worker.evaluate(async () => {
        const { luno } = await chrome.storage.local.get("luno");
        luno.waiting = { room: 1, tabs: luno.waiting.tabs.map(one => ({ ...one, id: one.id + 5000 })) };
        await chrome.storage.session.remove("now");
        await chrome.storage.local.set({ luno });
      });
      await space("Trip");
      await is("*newtab");
      await space("Space");
      await is("*a");

      // After a crash Chrome may open fewer of the waiting tabs. The one that is missing comes back to its Space, and only then.
      const lose = crash => worker.evaluate(crashed => navigator.locks.request("luno", async () => {
        const { luno } = await chrome.storage.local.get("luno");
        await chrome.tabs.remove(luno.waiting.tabs.find(one => one.url.endsWith("/c")).id);
        if (crashed) {
          luno.waiting.tabs = luno.waiting.tabs.map(one => ({ ...one, id: one.id + 5000 }));
          await chrome.storage.session.remove("now");
          await chrome.storage.local.set({ luno });
        }
      }), crash);
      const cs = () => worker.evaluate(async () => (await chrome.tabs.query({ url: "http://tea.example/c" })).length);
      await lose(true);
      await until(async () => await cs() == 1, "the lost tab");
      await space("Work");
      await until(async () => /^\*?newtab \*?b \*?c$/.test(await row()), "Work whole again").catch(async () => assert.equal(await row(), "newtab b c"));
      await space("Space");
      await is("*a");
      await lose(false); // the person closed it
      await new Promise(done => setTimeout(done, 400));
      assert.equal(await cs(), 0);
      await space("Work");
      await is("newtab *b");
      await add("http://tea.example/c");
      await is("newtab b *c");
      await space("Space");
      await is("*a");

      // Chrome opens pinned tabs again at every start: the page of the waiting window, which was pinned once, may come back in the wrong window.
      await worker.evaluate(id => chrome.tabs.create({ windowId: id, url: "waiting.html", pinned: true, active: false }), here);
      const extra = await worker.evaluate(async () => (await chrome.windows.create({})).id);
      await until(async () => !(await kept()).includes(here), "the page gone from the window in front");
      await worker.evaluate(id => chrome.windows.remove(id), extra);
      await is("*a");
      assert.equal((await kept()).length, 1);

      // An update makes Chrome forget what luno noted for the time it is open.
      await space("Work");
      await until(async () => /^newtab \*?b \*?c$/.test(await row()), "Work in front");
      const before = await row();
      await worker.evaluate(() => navigator.locks.request("luno", () => chrome.storage.session.remove("now")));
      await side.reload();
      await is(before);
      await inFront("Work");

      // Up to 1.0.3 every other Space was a tab in the row. An update takes those away, and all else stays.
      await worker.evaluate(async windowId => {
        const { luno } = await chrome.storage.local.get("luno");
        for (const one of luno.spaces.filter(space => space.name != "Work")) {
          await chrome.tabs.create({ windowId, url: `space.html#${one.id}`, active: false });
        }
      }, here);
      await side.evaluate(async () => (await import("./spaces.mjs")).start());
      await is(before);
      await space("Space");
      await is("*a");

      // Two fingers to the side: a little is not enough and comes back, a whole move goes one Space on and not two.
      const fingers = (...moves) => side.evaluate(async all => {
        for (const deltaX of all) { // Chrome gives no real ones to a page that is not in front
          document.querySelector("#deck").dispatchEvent(new WheelEvent("wheel", { deltaX, bubbles: true, cancelable: true }));
          await new Promise(done => setTimeout(done, 12));
        }
      }, moves);
      await fingers(30, 30);
      await new Promise(done => setTimeout(done, 700));
      await inFront("Space");
      await fingers(...Array(14).fill(60));
      await inFront("Work");
      await is(before);
      await space("Space");
      await is("*a");

      // An update closes the page that marks the window with the waiting tabs. It comes back, and without it that window is known by its tabs.
      const unmark = room => worker.evaluate(async number => navigator.locks.request("luno", async () => {
        await chrome.tabs.remove((await chrome.tabs.query({ url: chrome.runtime.getURL("waiting.html") })).map(tab => tab.id));
        if (number) { // a new start: other numbers
          const { luno } = await chrome.storage.local.get("luno");
          luno.waiting = { room: number, tabs: luno.waiting.tabs.map(one => ({ ...one, id: one.id + 5000 })) };
          await chrome.storage.local.set({ luno });
        }
      }), room);
      await unmark(1);
      await side.evaluate(async () => (await import("./spaces.mjs")).start());
      await until(async () => (await kept()).length == 1, "the page back in the window where tabs wait");
      assert.notEqual((await kept())[0], here);
      await is("*a");

      // A swipe on a new tab takes that tab along, in the place of an empty one there, so that the next swipe goes on from it.
      const go = (name, along) => side.evaluate(async ([one, tab]) => {
        const { go: to } = await import("./spaces.mjs"), { load } = await import("./store.mjs");
        await to((await chrome.windows.getCurrent()).id, (await load()).spaces.find(space => space.name == one).id, tab);
      }, [name, along]);
      const empty = await add("chrome://newtab/");
      await is("a *newtab");
      await go("Work", empty);
      await is("b c *newtab");
      await go("Trip", empty);
      await is("*newtab");
      await go("Space", empty);
      await is("a *newtab");
      await worker.evaluate(async ([id, tab]) => { await chrome.tabs.update(id, { active: true }); await chrome.tabs.remove(tab); }, [a, empty]);
      await is("*a");

      // The wheel under the name colours the Space at once.
      const hue = () => worker.evaluate(async () => (await chrome.storage.local.get("luno")).luno.spaces[0].colour.h);
      const was = await hue();
      await side.locator(".part:not([inert]) .name", { hasText: /^Space$/ }).click();
      await side.locator(".hue .wheel").press("ArrowRight");
      await until(async () => (await hue()) == (was + 6) % 360, "the new colour kept");
      await side.keyboard.press("Escape");

      // A Space that is deleted takes only its own tabs along; without a second one there is no other window.
      const remove = name => side.evaluate(async one => { const { remove: end } = await import("./spaces.mjs"), { load } = await import("./store.mjs"); await end((await load()).spaces.find(space => space.name == one).id); }, name);
      await remove("Trip");
      await is("*a");
      await space("Work");
      await until(async () => /^\*?b \*?c$/.test(await row()), "Work in front");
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
      const taken = y => page.evaluate(clientY => !document.body.dispatchEvent(new WheelEvent("wheel", { deltaX: 5, clientY, bubbles: true, cancelable: true })), y);
      assert.equal(await taken(60), true, "a swipe at the top is for Spaces");
      assert.equal(await taken(700), false, "below, it is Chrome's own back and forward");
      const beside = page.frameLocator("#side");
      await beside.locator(".part:not([inert]) .tab.shown").getByText("New Tab").waitFor();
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
        const names = await beside.locator(".part:not([inert]) .tab").evaluateAll(all => all.map(one => one.textContent));
        return wanted == names.length && names.some(name => /tea|other/i.test(name));
      }, "the side with the tabs of the window it is in");
      await worker.evaluate(id => chrome.windows.remove(id), other).catch(() => {});
      await page.close().catch(() => {});
    });

    await t.test("all Spaces over a website, and only when a person asks", async () => {
      const page = watched(await context.newPage());
      await page.goto("http://tea.example/");
      await page.evaluate(address => { const frame = document.createElement("iframe"); frame.src = address; document.body.append(frame); }, own("all.html"));
      await page.bringToFront();
      const over = () => page.frames().filter(one => one.url().endsWith("/all.html"));
      await new Promise(done => setTimeout(done, 400));
      for (const frame of over()) { // a website that puts them in by itself gets nothing: Chrome denies it, and so does luno
        assert.equal(await frame.locator(".part").count().catch(() => 0), 0);
      }
      await page.reload();
      assert.equal(await side.evaluate(() => chrome.runtime.sendMessage({ what: "luno:over" })), true);
      const frame = await until(() => over()[0], "the Spaces over the page");
      await frame.locator("body[data-ready]").waitFor();
      await frame.locator(".part .tab.shown").getByText("Tea").waitFor();
      const wide = () => frame.locator(".tab.shown").evaluate(node => node.offsetWidth);
      const before = await wide();
      await frame.locator("#width").fill("420");
      assert.ok((await wide()) > before, "wider tabs");
      await page.keyboard.press("Escape");
      await until(() => !over().length, "the page alone again");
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

    await t.test("tabs change their look, and Keepsake remembers only when it is on", async () => {
      const settings = watched(await context.newPage());
      await settings.goto(own("settings.html"));
      assert.equal(await side.locator("html").getAttribute("data-tabs"), "tint");
      const made = page => page.locator(".tab").first().evaluate(node => getComputedStyle(node).backgroundImage);
      assert.doesNotMatch(await made(settings), /feTurbulence/);
      await settings.getByRole("button", { name: "Brushed metal" }).click();
      await until(async () => /feTurbulence/.test(await made(settings)), "a tab of metal");
      await side.locator('html[data-tabs="metal"]').waitFor({ state: "attached" });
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

    await t.test("a window that closes at any moment is no trouble", async () => {
      const count = () => worker.evaluate(async () => (await chrome.windows.getAll()).length);
      const before = await count();
      await worker.evaluate(async () => {
        const wait = time => new Promise(done => setTimeout(done, time));
        for (let i = 0; i < 24; i++) { // luno looks at a new window after 600 ms
          const { id } = await chrome.windows.create({ url: i % 2 ? "player.html" : "http://tea.example/", focused: false });
          setTimeout(() => chrome.windows.remove(id), 560 + i * 9);
          await wait(120);
        }
        await wait(1500);
      });
      assert.equal(await count(), before);
      assert.deepEqual(wrong, []);
    });
    assert.deepEqual(wrong, []);
  } finally {
    await context.close();
    site.closeAllConnections();
    site.close();
    await fs.rm(top, { recursive: true, force: true });
  }
});
