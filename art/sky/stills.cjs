// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
// usage: stills.cjs OUT_DIR [SIZE] [POSE,POSE]   The seal in each pose, on a clear background.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const [out, size = 480] = [process.argv[2], Number(process.argv[3] || 480)];
const POSES = {
  happy: { t: 9.95, far: 6.6, yaw: .55, shift: [.1, 0, 0] },
  moon: { t: 14.8, far: 9.2, rise: -.55, moon: true, shift: [.12, 0, 0] },
  worried: { t: 3.02, far: 6.8, yaw: .62, shift: [.1, 0, 0] },
  // These two are placed in the new tab's sky by newtab.py, so they take its light: low sun from below left, and the moon.
  skyday: { t: 2.35, far: 8.2, yaw: .30, rise: -.5, light: [-.55, .55, .45], lightCol: [1.22, 1.16, 1.05], shift: [.1, 0, 0] },
  skynight: { t: 14.8, far: 8.6, rise: -.55, moon: true, film: true, shift: [.12, 0, 0] },
  asleep: { t: 14.8, far: 6.4, rise: -.3, yaw: .3, blink: true, shift: [.12, -.1, 0] },
};
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  page.on("pageerror", e => { console.error(e); process.exit(1); });
  await page.setContent("<canvas></canvas>");
  await page.addScriptTag({ path: path.join(__dirname, "scene.js") });
  const images = await page.evaluate(([poses, n]) => {
    const canvas = document.querySelector("canvas");
    canvas.width = canvas.height = n;
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, alpha: true, premultipliedAlpha: true });
    const draw = Scene.create(gl), pixels = new Uint8Array(n * n * 4), flat = document.createElement("canvas");
    flat.width = flat.height = n;
    const plain = flat.getContext("2d"), out = {}, samples = 9;
    for (const [name, { t, ...still }] of Object.entries(poses)) {
      const sum = new Float32Array(n * n * 4);
      for (let s = 0; s < samples; s++) {
        draw(t, n, n, s, still);
        gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        for (let i = 0; i < sum.length; i++) sum[i] += pixels[i] / samples;
      }
      const image = plain.createImageData(n, n);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const from = ((n - 1 - y) * n + x) * 4, to = (y * n + x) * 4, a = sum[from + 3];
        for (let c = 0; c < 3; c++) image.data[to + c] = a ? sum[from + c] * 255 / a : 0;
        image.data[to + 3] = a;
      }
      plain.putImageData(image, 0, 0);
      out[name] = flat.toDataURL("image/png").slice(22);
    }
    return out;
  }, [Object.fromEntries(Object.entries(POSES).filter(([name]) => !process.argv[4] || process.argv[4].split(",").includes(name))), size]);
  for (const [name, data] of Object.entries(images)) fs.writeFileSync(path.join(out, name + ".png"), Buffer.from(data, "base64"));
  await browser.close();
})();
