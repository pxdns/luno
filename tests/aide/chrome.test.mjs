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
  const zip = path.join(top, "aide-for-chrome.zip");
  execFileSync(path.join(root, "scripts", "pack-chrome"), [top]);
  const extension = path.join(top, "aide");
  execFileSync("python3", ["-m", "zipfile", "-e", zip, extension]);
  const site = http.createServer((request, response) => {
    if (request.url == "/mcp") {
      let body = "";
      request.on("data", part => { body += part; });
      request.on("end", () => {
        const { id, method, params } = JSON.parse(body || "{}");
        response.writeHead(id === undefined ? 202 : 200, { "Content-Type": "application/json" });
        const result = { initialize: { protocolVersion: "2025-06-18" }, "tools/list": { tools: [{ name: "stock", description: "What is left", inputSchema: { type: "object", properties: { kind: { type: "string" } } } }] }, "tools/call": { content: [{ type: "text", text: `12 of ${params?.arguments?.kind}` }] } }[method];
        response.end(id === undefined ? "" : JSON.stringify({ jsonrpc: "2.0", id, result }));
      });
      return;
    }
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
  const context = await chromium.launchPersistentContext(path.join(top, "profile"), { channel: "chromium", headless: true, viewport: { width: 420, height: 800 }, deviceScaleFactor: process.env.LUNO_SHOTS ? 2 : 1, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const shop = await context.newPage();
    await shop.goto(url);
    const panel = await context.newPage();
    const wrong = [];
    panel.on("pageerror", e => wrong.push(e.message));
    panel.on("console", m => m.type() == "error" && wrong.push(m.text()));
    // A slow start: a press on Settings before the panel is ready has to count all the same.
    await panel.addInitScript(() => {
      const get = chrome.storage?.local.get.bind(chrome.storage.local);
      if (get) {
        chrome.storage.local.get = async key => { await new Promise(done => setTimeout(done, 800)); return get(key); };
      }
    });
    await panel.addInitScript(() => { globalThis.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("work", { create: true }); });
    await panel.goto(`chrome-extension://${new URL(worker.url()).host}/panel.html`);
    await panel.getByRole("button", { name: "Settings", exact: true }).click();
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
    const shot = async name => process.env.LUNO_SHOTS && panel.screenshot({ path: path.join(process.env.LUNO_SHOTS, `aide-look-${name}.png`) });
    await shot("chat-light");

    // every theme, light and dark: words are easy to read (WCAG AA) wherever they stand
    await panel.getByRole("button", { name: "Settings", exact: true }).click();
    await panel.getByRole("tab", { name: "Appearance" }).click();
    for (const mode of ["Light", "Dark", "Black"]) {
      await panel.locator("#modes label").filter({ hasText: mode }).click();
      for (const theme of ["Graphite", "Forest", "Lavender", "Rose", "Sand", "Sky"]) {
        await panel.locator("#themes label").filter({ hasText: theme }).click();
        const low = await panel.evaluate(() => {
          const canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
          const probe = document.body.appendChild(document.createElement("i"));
          const light = name => {
            probe.style.color = `var(--${name})`;
            canvas.fillStyle = getComputedStyle(probe).color;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const pairs = [["on-accent", "accent"], ...["paper", "card", "soft"].flatMap(back => ["ink", "quiet"].map(ink => [ink, back])), ...["paper", "card"].flatMap(back => ["accent", "less", "more"].map(ink => [ink, back]))];
          const all = pairs.map(([ink, back]) => {
            const [a, b] = [light(ink), light(back)].sort((x, y) => y - x);
            return [ink, back, (a + 0.05) / (b + 0.05)];
          });
          probe.remove();
          return all.filter(([, , ratio]) => ratio < 4.5);
        });
        assert.deepEqual(low, [], `${theme}, ${mode}`);
        if (theme == "Lavender" || theme == "Sky") {
          await shot(`${theme}-${mode}`.toLowerCase());
        }
      }
    }
    await panel.locator("#size").fill("16");
    assert.equal(await panel.locator("#sample").evaluate(node => getComputedStyle(node).fontSize), "16px");
    await panel.locator("#size").fill("14");
    await panel.locator("#modes label").filter({ hasText: "Dark" }).click();

    // a server on the web gives it more tools
    await panel.getByRole("tab", { name: "MCP" }).click();
    await panel.locator("#servername").fill("tea");
    await panel.locator("#serverline").fill(`${url}mcp`);
    await panel.getByRole("button", { name: "Add server" }).click();
    await panel.locator("#servers").getByText("1 tool", { exact: true }).waitFor();
    await shot("servers");
    await panel.getByRole("button", { name: "Back to the chat" }).click();
    await shot("chat-dark");
    model.script.push({ calls: [["mcp__tea__stock", { kind: "green" }]] }, { text: "There are **12** left.\n\n```\ngreen 12\n```\n\n| Tea | Left |\n|---|---|\n| Green | 12 |" });
    await panel.getByRole("button", { name: "New chat" }).click();
    await shot("start-dark");
    await panel.locator("#words").fill("How much green tea is left?");
    await panel.keyboard.press("Enter");
    await panel.locator("#ask").getByText("On the MCP server tea.").waitFor();
    await shot("ask-dark");
    await panel.locator("#ask").getByRole("button", { name: "Yes", exact: true }).click();
    await panel.locator("#chat").getByText("There are 12 left.").waitFor();
    await shot("answer-dark");
    assert.match(model.seen.at(-1).body.messages.at(-1).content, /12 of green/);

    // the chat before is still there, and goes on
    await panel.getByRole("button", { name: "Old chats" }).click();
    await panel.locator("#chatlist li").nth(1).waitFor();
    await shot("chats-dark");
    await panel.locator("#chatlist").getByRole("button", { name: /Greet me on the tea page/ }).click();
    await panel.locator("#chat").getByText("All done.").waitFor();
    assert.equal(await panel.locator("#title").textContent(), "Greet me on the tea page");
    model.script.push({ text: "Glad to." });
    await panel.locator("#words").fill("Thanks");
    await panel.keyboard.press("Enter");
    await panel.locator("#chat").getByText("Glad to.").waitFor();
    assert.ok(model.seen.at(-1).body.messages.some(m => /Greet me on the tea page/.test(m.content)));
    await panel.getByRole("button", { name: "Old chats" }).click();
    await panel.locator("#chatlist").getByRole("button", { name: "Remove" }).nth(1).click();
    await panel.locator("#chatlist li").nth(1).waitFor({ state: "detached" });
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
