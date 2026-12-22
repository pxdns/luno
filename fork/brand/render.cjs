// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
// Draws the PNG, ICO and ICNS files from make.py's SVGs, with Chromium. Run make.py first.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const here = __dirname;
const svg = name => fs.readFileSync(path.join(here, name), "utf8").replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  async function png(source, width, height = width, background = "transparent") {
    await page.setViewportSize({ width, height });
    await page.setContent(`<style>html,body{margin:0;height:100%;background:${background};display:grid;place-items:center}svg{display:block}</style>${source}`);
    return page.screenshot({ omitBackground: background == "transparent" });
  }
  const app = {};
  for (const size of [16, 32, 48, 64, 128, 256, 512, 1024]) app[size] = await png(svg(size < 64 ? "app-icon-small.svg" : "app-icon.svg"), size);
  const save = (name, data) => fs.writeFileSync(path.join(here, "app", name), data);
  for (const size of [16, 32, 48, 64, 128]) save(`icon${size}.png`, app[size]);
  save("about-logo.png", app[512]);
  save("about-logo@2x.png", app[1024]);
  save("about-logo-private.png", await png(svg("app-icon-private.svg"), 192));
  save("about-logo-private@2x.png", await png(svg("app-icon-private.svg"), 384));
  save("about.png", await png(`<div style="width:120px;height:120px">${svg("app-icon.svg")}</div>`, 300, 236, "#e6f2ff"));

  // ICO: a directory of PNG images.
  const sizes = [16, 32, 48, 64, 128, 256];
  function ico(images) {
    const head = Buffer.alloc(6 + 16 * sizes.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(sizes.length, 4);
    let at = head.length;
    sizes.forEach((size, i) => {
      const entry = 6 + 16 * i;
      head[entry] = head[entry + 1] = size % 256;
      head.writeUInt16LE(1, entry + 4);
      head.writeUInt16LE(32, entry + 6);
      head.writeUInt32LE(images[size].length, entry + 8);
      head.writeUInt32LE(at, entry + 12);
      at += images[size].length;
    });
    return Buffer.concat([head, ...sizes.map(s => images[s])]);
  }
  fs.writeFileSync(path.join(here, "luno.ico"), ico(app));
  const page_ = {};
  for (const size of sizes) {
    page_[size] = await png(
      `<svg viewBox="0 0 96 96" width="100%" height="100%"><path d="M20 4H58L78 24V86A6 6 0 0 1 72 92H20A6 6 0 0 1 14 86V10A6 6 0 0 1 20 4Z" fill="#F4F9FF" stroke="#8a9cb8" stroke-width="2"/><g transform="translate(22 34) scale(.5)">${svg("app-icon.svg").replace(/width="100%" height="100%"/, 'width="96" height="96"')}</g></svg>`, size);
  }
  save("document.ico", ico(page_));

  // ICNS: tagged PNG images.
  const chunks = [["ic11", 32], ["ic12", 64], ["ic07", 128], ["ic13", 256], ["ic08", 256], ["ic14", 512], ["ic09", 512], ["ic10", 1024]].map(([tag, size]) => {
    const head = Buffer.alloc(8);
    head.write(tag, 0, "latin1");
    head.writeUInt32BE(8 + app[size].length, 4);
    return Buffer.concat([head, app[size]]);
  });
  const total = Buffer.alloc(8);
  total.write("icns", 0, "latin1");
  total.writeUInt32BE(8 + chunks.reduce((n, c) => n + c.length, 0), 4);
  fs.writeFileSync(path.join(here, "luno.icns"), Buffer.concat([total, ...chunks]));
  await browser.close();
})();
