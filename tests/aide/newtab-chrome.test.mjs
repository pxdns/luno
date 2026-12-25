// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

// The new tab alone, in a real Chromium with Playwright.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch (e) {}

test("luno new tab for Chrome", { skip: !chromium && !process.env.CI && "Playwright is not installed", timeout: 45000 }, async () => {
  const top = await fs.mkdtemp(path.join(os.tmpdir(), "luno-newtab-"));
  const extension = path.join(top, "newtab");
  execFileSync(path.join(import.meta.dirname, "..", "..", "scripts", "pack-chrome"), [top]);
  execFileSync("python3", ["-I", "-m", "zipfile", "-e", path.join(top, "luno-newtab-for-chrome.zip"), extension]);
  const manifest = JSON.parse(await fs.readFile(path.join(extension, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.permissions, ["favicon", "search", "storage", "topSites"]);
  for (const key of ["action", "background", "content_scripts", "host_permissions", "side_panel"]) {
    assert.equal(manifest[key], undefined, `it has no ${key}`);
  }
  const context = await chromium.launchPersistentContext(path.join(top, "profile"), {
    channel: "chromium", headless: true, viewport: { width: 1200, height: 800 }, colorScheme: "light",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  context.setDefaultTimeout(8000);
  const wrong = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", e => wrong.push(e.message));
    page.on("console", m => m.type() == "error" && !/ERR_NAME_NOT_RESOLVED/.test(m.text()) && wrong.push(m.text()));
    await page.goto("chrome://newtab/");
    const ready = page.locator("body[data-ready]");
    await ready.waitFor();
    assert.equal(await page.title(), "chrome");
    assert.equal(await page.locator("iframe, img[src*=luno]").count(), 0);
    const shot = name => process.env.LUNO_SHOTS && page.screenshot({ path: path.join(process.env.LUNO_SHOTS, `newtab-${name}.png`) });
    await shot("day");

    await page.locator("#change").click();
    const hue = () => page.evaluate(() => Number(document.documentElement.style.getPropertyValue("--h")));
    const was = await hue();
    for (let i = 0; i < 9; i++) {
      await page.locator("#wheel").press("ArrowRight");
    }
    assert.equal(await hue(), (was + 54) % 360);
    await page.getByRole("button", { name: "2 colours" }).click();
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.locator("body.dark").waitFor();
    await page.locator("#sites").uncheck();
    await page.locator("#tiles").waitFor({ state: "hidden" });
    await shot("look");
    const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    await page.locator("#picturefile").setInputFiles({ name: "own.png", mimeType: "image/png", buffer: Buffer.from(pixel, "base64") });
    await page.locator("body[data-own]").waitFor();
    await page.getByRole("button", { name: "Remove it" }).click();
    await page.locator("body:not([data-own])").waitFor();

    await page.reload(); // it is all still there
    await ready.waitFor();
    await page.locator("body.dark").waitFor();
    assert.equal(await hue(), (was + 54) % 360);
    assert.equal(await page.locator("#tiles").isVisible(), false);
    await shot("night");

    await page.locator("#find").fill("tea.example/leaves");
    await page.locator("#find").press("Enter");
    await page.waitForURL(/tea\.example\/leaves/, { waitUntil: "commit" }).catch(() => {});
    assert.match(await page.evaluate(() => location.href).catch(() => page.url()), /tea\.example|chrome-error/);
    assert.deepEqual(wrong, []);
  } finally {
    await context.close();
    await fs.rm(top, { recursive: true, force: true });
  }
});
