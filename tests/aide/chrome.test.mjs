// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

// Aide as a Chrome extension, in a real Chromium with Playwright. Only the model is a stand-in.
// The folder is one inside the browser, because a test cannot use the system's window to pick one.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { provider } from "./helpers.mjs";

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch (e) {}

test("the Chrome extension", { skip: !chromium && !process.env.CI && "Playwright is not installed" }, async () => {
  const top = await fs.mkdtemp(path.join(os.tmpdir(), "aide-chrome-"));
  const root = path.join(import.meta.dirname, "..", "..");
  const zip = path.join(top, "aide.zip");
  execFileSync(path.join(root, "scripts", "pack-aide"), [zip]);
  const extension = path.join(top, "aide");
  execFileSync("python3", ["-m", "zipfile", "-e", zip, extension]);
  const site = http.createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(request.url == "/frame" ? "<button onclick=\"textContent = 'Pressed'\">Framed</button>" : `<title>Tea</title><h1>Tea</h1><label>Name <input id="who"></label><input type="password" value="hunter2">
      <button onclick="this.textContent = 'Hello ' + who.value">Greet</button><button>Buy now</button><iframe src="/frame"></iframe>`);
  });
  await new Promise(done => site.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${site.address().port}/`;
  const element = (ask, words) => new RegExp(`"${words}" \\[((?:f\\d+)?n\\d+)\\]`).exec(ask.body.messages.map(m => JSON.stringify(m.content).replaceAll('\\"', '"')).join())[1];
  let tab;
  const model = await provider([
    { calls: [["browser_list_tabs", {}]] },
    ask => { tab = JSON.parse(/\[\s*\{[\s\S]*\]/.exec(ask.body.messages.at(-1).content)[0]).find(t => t.url == url).tab; return { calls: [["browser_get_accessibility_tree", { tab }]] }; },
    ask => ({ calls: [["browser_type", { tab, element: element(ask, "Name"), text: "Sam" }]] }),
    ask => ({ calls: [["browser_click", { tab, element: element(ask, "Greet") }]] }),
    ask => ({ calls: [["browser_click", { tab, element: element(ask, "Framed") }]] }),
    ask => ({ calls: [["browser_click", { tab, element: element(ask, "Buy now") }]] }),
    { calls: [["Write", { file_path: "notes/tea.md", content: "Tea" }]] },
    { calls: [["Read", { file_path: "notes/tea.md" }], ["Read", { file_path: "../other/x" }], ["Glob", { pattern: "**/*.md" }]] },
    { text: "All **done**." },
  ]);
  const context = await chromium.launchPersistentContext(path.join(top, "profile"), { channel: "chromium", headless: true, viewport: { width: 420, height: 800 }, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const shop = await context.newPage();
    await shop.goto(url);
    const panel = await context.newPage();
    const wrong = [];
    panel.on("pageerror", e => wrong.push(e.message));
    panel.on("console", m => m.type() == "error" && wrong.push(m.text()));
    await panel.addInitScript(() => { globalThis.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("work", { create: true }); });
    await panel.goto(`chrome-extension://${new URL(worker.url()).host}/panel.html`);
    await panel.getByRole("button", { name: "Settings" }).click();
    await panel.locator("#provider").fill("my own");
    await panel.getByRole("option", { name: "My own server" }).click();
    await panel.locator("#asks input").fill(model.base);
    await panel.locator("#key").fill("test-key");
    await panel.getByRole("button", { name: "Add account" }).click();
    await panel.locator("#modellist button").filter({ hasText: "stand-in" }).click();
    await panel.getByRole("button", { name: "Effort: Usual" }).click();
    if (process.env.LUNO_SHOTS) {
      await panel.screenshot({ path: path.join(process.env.LUNO_SHOTS, "aide-effort.png") });
    }
    await panel.locator("#effortlist button").filter({ hasText: "High" }).click();
    await panel.getByRole("button", { name: "Effort: High" }).waitFor();
    await panel.locator("#folder").click();
    await panel.getByRole("button", { name: "Yes, work here" }).click();
    await panel.getByText("Working in /work.").waitFor();
    await panel.locator("#words").fill("Greet me on the tea page");
    await panel.keyboard.press("Enter");
    const yes = panel.locator("#ask").getByRole("button", { name: "Yes", exact: true });
    await panel.locator("#ask").getByText("Write in textbox").waitFor();
    await panel.locator("#ask").getByRole("button", { name: /^Always on 127/ }).click();
    await panel.locator("#ask").getByText("Buy now").waitFor(); // the two clicks before were allowed with the site
    assert.equal(await panel.locator("#ask").getByRole("button", { name: /^Always/ }).count(), 0);
    if (process.env.LUNO_SHOTS) {
      await panel.screenshot({ path: path.join(process.env.LUNO_SHOTS, "aide-chrome.png") });
    }
    await panel.locator("#ask").getByRole("button", { name: "No", exact: true }).click();
    await panel.locator("#ask").getByText("Write notes/tea.md").waitFor();
    await yes.click();
    await panel.locator("#chat").getByText("All done.").waitFor();
    assert.equal(await shop.getByRole("button", { name: "Hello Sam" }).count(), 1);
    assert.equal(await shop.frameLocator("iframe").getByRole("button", { name: "Pressed" }).count(), 1);
    const results = model.seen.at(-1).body.messages.filter(m => m.role == "tool").map(m => m.content);
    assert.match(results.at(-3), /1\tTea/);
    assert.match(results.at(-2), /only the chosen folder/);
    assert.match(results.at(-1), /\/work\/notes\/tea\.md/);
    assert.ok(!JSON.stringify(model.seen).includes("hunter2"));
    assert.ok(!model.seen[0].body.tools.some(tool => tool.function.name == "Bash"));
    assert.equal(model.seen.at(-1).body.reasoning_effort, "high");
    assert.deepEqual(wrong, []);
    // it is all there again after a restart of the panel
    await panel.reload();
    await panel.locator("#model").getByText("stand-in, My own server").waitFor();
    assert.equal(await panel.locator("#folder").textContent(), "work");
    assert.equal(await panel.locator("#effort").textContent(), "Effort: High");
  } finally {
    await context.close();
    model.close();
    site.close();
    site.closeAllConnections();
    await fs.rm(top, { recursive: true, force: true });
  }
});
