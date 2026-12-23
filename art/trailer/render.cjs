// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
// usage: render.cjs CAPTURE_DIR OUT_DIR WIDTH HEIGHT FPS [SECOND,SECOND]   (the pictures of capture.py)
const { chromium } = require("playwright");
const fs = require("fs");
const os = require("os");
const path = require("path");
const [captures, out] = process.argv.slice(2, 4), [width, height, fps] = process.argv.slice(4, 7).map(Number);
const root = path.join(__dirname, "../..");
const logo = fs.readFileSync(path.join(root, "fork/brand/logo.svg"), "utf8").match(/ d="([^"]+)"/)[1];
const data = (file, kind) => `data:${kind};base64,${fs.readFileSync(file).toString("base64")}`;

const icons = Object.fromEntries(["tracking-protection", "extension", "sparkles"].map(name =>
  [name, fs.readFileSync(path.join(root, "fork/icons/interface", name + ".svg"), "utf8").match(/ d="([^"]+)"/)[1]]));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  let times = null, next = 0;
  await Promise.all(os.cpus().map(async () => {
    const page = await browser.newPage();
    page.on("pageerror", e => { console.error(e); process.exit(1); });
    await page.setContent("<canvas></canvas>");
    await page.addScriptTag({ path: path.join(__dirname, "trailer.js") });
    await page.exposeFunction("picture", name => data(path.join(captures, name + ".png"), "image/png"));
    const length = await page.evaluate(async ([w, h, logo, font, icons]) => {
      document.fonts.add(await new FontFace("luno", `url(${font})`, { weight: "400 900" }).load());
      const held = new Map(); // the pictures in use; each is 20 MB
      let missing;
      const get = name => {
        const found = held.get(name);
        if (found) {
          held.delete(name);
          held.set(name, found);
        } else {
          missing.add(name);
        }
        return found;
      };
      const canvas = Object.assign(document.querySelector("canvas"), { width: w, height: h });
      const c = canvas.getContext("2d", { willReadFrequently: true });
      const draw = Trailer.create(c, logo, get, icons);
      // Fine grain keeps the dark gradients from showing steps once the film is compressed.
      const grain = new OffscreenCanvas(256, 256), g = grain.getContext("2d"), dots = g.createImageData(256, 256);
      for (let i = 0, n = 7; i < dots.data.length; i += 4) {
        n = (n * 1664525 + 1013904223) >>> 0;
        dots.data.set([255 * (n >>> 31), 255 * (n >>> 31), 255 * (n >>> 31), (n >>> 8) % 7], i);
      }
      g.putImageData(dots, 0, 0);
      window.shoot = async t => {
        for (;;) {
          missing = new Set();
          draw(t, w, h);
          if (!missing.size) break;
          for (const name of missing) {
            held.set(name, await createImageBitmap(await (await fetch(await picture(name))).blob()));
          }
          while (held.size > 12) {
            const [oldest, image] = held.entries().next().value;
            image.close();
            held.delete(oldest);
          }
        }
        c.globalAlpha = 1;
        c.fillStyle = c.createPattern(grain, "repeat");
        c.fillRect(0, 0, w, h);
        return canvas.toDataURL("image/jpeg", .97).slice(23);
      };
      return Trailer.DURATION;
    }, [width, height, logo, data(path.join(root, "site/assets/SchibstedGrotesk.woff2"), "font/woff2"), icons]);
    times ??= process.argv[7] ? process.argv[7].split(",").map(Number) : Array.from({ length: length * fps }, (_, i) => i / fps);
    while (next < times.length) { // a run of frames at a time: they share their pictures
      const from = next, to = next = Math.min(next + 24, times.length);
      for (let i = from; i < to; i++) {
        fs.writeFileSync(path.join(out, `${String(i).padStart(4, "0")}.jpg`), Buffer.from(await page.evaluate(t => window.shoot(t), times[i]), "base64"));
      }
    }
  }));
  await browser.close();
})();
