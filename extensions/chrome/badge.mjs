/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno's button beside the address bar: the icon of the Space in front, in its colour. */

import { look } from "./spaces.mjs";
import { load } from "./store.mjs";

async function drawing({ icon, colour: { h, s } }, size) {
  const canvas = new OffscreenCanvas(size, size), pen = canvas.getContext("2d", { willReadFrequently: true });
  const sky = pen.createLinearGradient(0, 0, 0, size);
  sky.addColorStop(0, `oklch(0.5 ${0.22 * s} ${h})`);
  sky.addColorStop(1, `oklch(0.7 ${0.17 * s} ${h})`);
  pen.fillStyle = sky;
  pen.roundRect(0, 0, size, size, size * 0.3);
  pen.fill();
  pen.fillStyle = "#fff";
  if (/^[a-z][a-z\d-]*$/.test(icon)) {
    const drawn = await (await fetch(chrome.runtime.getURL(`icons/spaces/${icon}.svg`))).text();
    const [, x, y, wide] = drawn.match(/viewBox="([\d.-]+) ([\d.-]+) ([\d.-]+)/).map(Number);
    const inside = size * 0.72;
    pen.translate((size - inside) / 2, (size - inside) / 2);
    pen.scale(inside / wide, inside / wide);
    pen.translate(-x, -y);
    for (const [, way] of drawn.matchAll(/<path[^>]*? d="([^"]+)"/g)) {
      pen.fill(new Path2D(way));
    }
  } else if (icon) {
    pen.font = `${size * 0.66}px system-ui`;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillText(icon, size / 2, size * 0.55);
  } else {
    pen.beginPath();
    pen.arc(size / 2, size / 2, size * 0.18, 0, 7);
    pen.fill();
  }
  return pen.getImageData(0, 0, size, size);
}

let shown = "";
async function show() {
  const front = await chrome.windows.getLastFocused().catch(() => null);
  const { waiting } = await load();
  if (!front || front.id == waiting.room) {
    return;
  }
  const { space } = await look(front.id);
  const is = JSON.stringify([space.name, space.icon, space.colour]);
  if (is != shown) {
    shown = is;
    await chrome.action.setIcon({ imageData: { 16: await drawing(space, 16), 32: await drawing(space, 32), 48: await drawing(space, 48) } });
    await chrome.action.setTitle({ title: `${space.name}, a Space in luno for Chrome` });
  }
}

let soon;
export const badge = () => {
  clearTimeout(soon);
  soon = setTimeout(() => show().catch(console.error), 80);
};
