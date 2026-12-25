/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The door to a Space: a tab with its name and icon. The background opens the Space when somebody goes to it. */

import { $, mark, paint } from "./parts.mjs";
import { changed, load } from "./store.mjs";

async function sign({ icon, colour }) {
  const canvas = new OffscreenCanvas(64, 64), pen = canvas.getContext("2d");
  pen.fillStyle = `oklch(0.55 ${0.17 * colour.s} ${colour.h})`;
  pen.roundRect(0, 0, 64, 64, 18);
  pen.fill();
  pen.fillStyle = "#fff";
  if (/^[a-z][a-z\d-]*$/.test(icon)) {
    const drawn = await (await fetch(`icons/spaces/${icon}.svg`)).text();
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(drawn.replace("<svg ", '<svg fill="white" '))}`;
    await image.decode();
    pen.drawImage(image, 11, 11, 42, 42);
  } else if (icon) {
    pen.font = "42px system-ui";
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillText(icon, 32, 35);
  } else {
    pen.beginPath();
    pen.arc(32, 32, 11, 0, 7);
    pen.fill();
  }
  const blob = await canvas.convertToBlob();
  return new Promise(done => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.readAsDataURL(blob);
  });
}

async function draw() {
  const space = (await load()).spaces.find(one => one.id == location.hash.slice(1));
  if (space) {
    document.title = $("name").textContent = space.name;
    $("hole").replaceChildren(mark(space.icon));
    paint(space.colour);
    document.getElementById("sign").href = await sign(space);
  }
}
changed(() => draw().catch(console.error));
await draw();
