// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
// usage: render.cjs OUT_DIR WIDTH HEIGHT SAMPLES FROM TO [STEP]   (frame numbers at 24 a second)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const [out, width, height, samples, from, to, step = 1] = [process.argv[2], ...process.argv.slice(3).map(Number)];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  page.on("pageerror", e => { console.error(e); process.exit(1); });
  await page.setContent("<canvas></canvas>");
  await page.addScriptTag({ path: path.join(__dirname, "scene.js") });
  await page.evaluate(([w, h]) => {
    const canvas = document.querySelector("canvas");
    canvas.width = w; canvas.height = h;
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
    const draw = Scene.create(gl), pixels = new Uint8Array(w * h * 4), flat = document.createElement("canvas");
    flat.width = w; flat.height = h;
    const plain = flat.getContext("2d");
    window.shoot = (t, n) => {
      const sum = new Float32Array(w * h * 4);
      for (let s = 0; s < n; s++) {
        draw(t, w, h, s);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        for (let i = 0; i < sum.length; i++) sum[i] += pixels[i];
      }
      const image = plain.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w * 4; x++) image.data[y * w * 4 + x] = sum[(h - 1 - y) * w * 4 + x] / n + .5;
      plain.putImageData(image, 0, 0);
      return flat.toDataURL("image/png").slice(22);
    };
  }, [width, height]);
  for (let f = from; f < to; f += step) {
    const file = path.join(out, `${String(f).padStart(4, "0")}.png`);
    if (fs.existsSync(file)) continue;
    const start = Date.now();
    fs.writeFileSync(file, Buffer.from(await page.evaluate(([t, n]) => window.shoot(t, n), [f / 24, samples]), "base64"));
    console.log(f, Date.now() - start, "ms");
  }
  await browser.close();
})();
