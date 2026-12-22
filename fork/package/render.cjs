// Draws the installers' pictures: the Mac disk's window, and the two of the Windows installer.
// usage: NODE_PATH=$(npm root -g) node fork/package/render.cjs
const { chromium } = require("playwright");
const fs = require("node:fs"), path = require("node:path");
const site = path.join(__dirname, "../../site/assets");
const data = (type, file) => `data:${type};base64,${fs.readFileSync(path.join(site, file)).toString("base64")}`;
const font = `<style>@font-face{font-family:"Schibsted Grotesk";font-weight:400 900;src:url(${data("font/woff2", "SchibstedGrotesk.woff2")})}*{box-sizing:border-box}body{margin:0}svg{display:block}</style>`;
const sky = data("image/webp", "sky/sky-day.webp"), luno = data("image/svg+xml", "sky/luno-day.svg");
const mac = fs.readFileSync(path.join(__dirname, "background.svg"), "utf8");
const page = `<body style="width:493px;height:312px;background:#fff"><div style="width:164px;height:312px;background:url(${sky}) 30% 50%/auto 100%;display:grid;place-items:center"><img src="${luno}" width="104"></div>`;
const banner = `<body style="width:493px;height:58px;background:#fff"><img src="${luno}" width="42" style="position:absolute;right:12px;top:8px">`;
(async () => {
  const browser = await chromium.launch();
  for (const [html, width, height, scale, file] of [[mac, 640, 660, 1, "background.png"], [mac, 640, 660, 2, "background@2x.png"],
    [page, 493, 312, 2, "installer-page.jpg"], [banner, 493, 58, 2, "installer-banner.jpg"]]) {
    const p = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    await p.setContent(font + html);
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(__dirname, file), ...(file.endsWith("jpg") && { type: "jpeg", quality: 92 }) });
  }
  await browser.close();
})();
