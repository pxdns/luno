// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
// usage: render.cjs CAPTURE_DIR OUT_DIR WIDTH HEIGHT FPS [SECOND,SECOND]   (the pictures of capture.py)
const { chromium } = require("playwright");
const fs = require("fs");
const os = require("os");
const path = require("path");
const [captures, out] = process.argv.slice(2, 4), [width, height, fps] = process.argv.slice(4, 7).map(Number);
const root = path.join(__dirname, "../..");
const logo = fs.readFileSync(path.join(root, "fork/brand/logo.svg"), "utf8").match(/ d="([^"]+)"/)[1];
const data = (file, kind) => `data:${kind};base64,${fs.readFileSync(file).toString("base64")}`;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  let times = null, next = 0;
  await Promise.all(os.cpus().map(async () => {
    const page = await browser.newPage();
    page.on("pageerror", e => { console.error(e); process.exit(1); });
    await page.setContent("<canvas></canvas>");
    await page.addScriptTag({ path: path.join(root, "art/film/film.js") });
    await page.addScriptTag({ path: path.join(__dirname, "trailer.js") });
    const names = await page.evaluate(() => Trailer.PICTURES);
    const pictures = Object.fromEntries(names.map(n => [n, data(path.join(captures, n + ".png"), "image/png")]));
    const length = await page.evaluate(async ([w, h, logo, pictures, font]) => {
      document.fonts.add(await new FontFace("luno", `url(${font})`, { weight: "400 900" }).load());
      for (const [name, src] of Object.entries(pictures)) { // at the size they are shown, once, for speed and sharpness
        const image = new Image();
        image.src = src;
        await image.decode();
        const small = new OffscreenCanvas(Math.round(1240 * h / 1080), Math.round(775 * h / 1080)), c = small.getContext("2d");
        c.imageSmoothingQuality = "high";
        c.drawImage(image, 0, 0, small.width, small.height);
        pictures[name] = small;
      }
      const canvas = Object.assign(document.querySelector("canvas"), { width: w, height: h });
      const draw = Trailer.create(canvas.getContext("2d", { willReadFrequently: true }), logo, pictures);
      window.shoot = t => { draw(t, w, h); return canvas.toDataURL("image/jpeg", .97).slice(23); };
      return Trailer.DURATION;
    }, [width, height, logo, pictures, data(path.join(root, "site/assets/SchibstedGrotesk.woff2"), "font/woff2")]);
    times ??= process.argv[7] ? process.argv[7].split(",").map(Number) : Array.from({ length: length * fps }, (_, i) => i / fps);
    while (next < times.length) {
      const i = next++;
      fs.writeFileSync(path.join(out, `${String(i).padStart(4, "0")}.jpg`), Buffer.from(await page.evaluate(t => window.shoot(t), times[i]), "base64"));
    }
  }));
  await browser.close();
})();
