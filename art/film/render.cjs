// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
// usage: render.cjs OUT_DIR WIDTH HEIGHT FPS [SECOND,SECOND]   (all of the film, or only these moments)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const [out, width, height, fps] = [process.argv[2], ...process.argv.slice(3, 6).map(Number)];
const logo = fs.readFileSync(path.join(__dirname, "../../fork/brand/logo.svg"), "utf8").match(/ d="([^"]+)"/)[1];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on("pageerror", e => { console.error(e); process.exit(1); });
  await page.setContent("<canvas></canvas>");
  await page.addScriptTag({ path: path.join(__dirname, "film.js") });
  const length = await page.evaluate(([w, h, logo]) => {
    const canvas = Object.assign(document.querySelector("canvas"), { width: w, height: h });
    const draw = Film.create(canvas.getContext("2d", { willReadFrequently: true }), logo);
    window.shoot = t => { draw(t, w, h); return canvas.toDataURL("image/jpeg", .97).slice(23); };
    return Film.DURATION;
  }, [width, height, logo]);
  const times = process.argv[6] ? process.argv[6].split(",").map(Number) : Array.from({ length: Math.round(length * fps) }, (_, i) => i / fps);
  for (const [i, t] of times.entries()) fs.writeFileSync(path.join(out, `${String(i).padStart(4, "0")}.jpg`), Buffer.from(await page.evaluate(t => window.shoot(t), t), "base64"));
  await browser.close();
})();
