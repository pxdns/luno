/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno's new tab alone. Its search asks the person's own search engine, and nothing else of Chrome is touched. */

import { address } from "./address.mjs";
import { $, icon, make, paint, tell } from "./parts.mjs";
import { own } from "./picture.mjs";
import { clock, dressed, watched } from "./sky.mjs";
import { edit } from "./store.mjs";
import { wheel } from "./wheel.mjs";

$("find").form.addEventListener("submit", event => {
  event.preventDefault();
  const text = $("find").value.trim(), url = address(text);
  if (text) {
    Promise.resolve(url ? chrome.tabs.update({ url }) : chrome.search.query({ text, disposition: "CURRENT_TAB" })).catch(tell);
  }
});

let saving = 0;
const show = wheel($("wheel"), $("many"), colour => {
  paint(colour);
  clearTimeout(saving);
  saving = setTimeout(() => {
    saving = 0;
    edit(state => { state.spaces[0].colour = colour; }).catch(tell);
  }, 150);
});

const CHOICES = {
  mode: [{ auto: "As Chrome", light: "Light", dark: "Dark" }, state => state.mode, (state, value) => { state.mode = value; }],
  sky: [{ bright: "Bright", dimmed: "Dimmed", night: "Night" }, state => state.newtab.sky, (state, value) => { state.newtab.sky = value; }],
};
for (const [id, [all, , set]] of Object.entries(CHOICES)) {
  $(id).append(...Object.entries(all).map(([value, textContent]) => {
    const node = make("button", { type: "button", value, textContent });
    node.addEventListener("click", () => edit(state => set(state, value)).catch(tell));
    return node;
  }));
}
$("blur").addEventListener("change", () => edit(state => { state.newtab.blur = Number($("blur").value); }).catch(tell));
$("sites").addEventListener("change", () => edit(state => { state.newtab.tiles = $("sites").checked; }).catch(tell));
$("picture").addEventListener("click", () => $("picturefile").click());
$("picturefile").addEventListener("change", () => {
  const [file] = $("picturefile").files;
  $("picturefile").value = "";
  own(file).catch(tell);
});
$("nopicture").addEventListener("click", () => chrome.storage.local.remove("picture").catch(tell));

async function draw() {
  const state = await dressed(), { colour } = state.spaces[0];
  if (!saving) {
    paint(colour);
    show(colour);
  }
  for (const [id, [, get]] of Object.entries(CHOICES)) {
    for (const node of $(id).children) {
      node.setAttribute("aria-pressed", node.value == get(state));
    }
  }
  $("sky").hidden = !document.body.classList.contains("dark") || document.body.hasAttribute("data-own");
  $("blur").value = state.newtab.blur;
  $("sites").checked = state.newtab.tiles;
  $("nopicture").hidden = !document.body.hasAttribute("data-own");
}
$("change").append(icon("palette"));
clock();
watched(() => draw().catch(tell));
await draw();
document.body.dataset.ready = "true";
