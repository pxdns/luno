/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The new tab: a search and the person's sites on luno's sky. */

import { halo } from "./halo.mjs";
import { $, favicon, make, tell } from "./parts.mjs";
import { searching } from "./search.mjs";
import { changed, load } from "./store.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
const night = matchMedia("(prefers-color-scheme: dark)");

function tick() {
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  $("day").textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  setTimeout(tick, 60000 - (Date.now() % 60000) + 20); // on the minute, not every second
}
tick();

async function draw() {
  const { mode, newtab } = await load();
  document.body.classList.toggle("dark", mode == "dark" || (mode == "auto" && night.matches));
  document.body.dataset.sky = newtab.sky;
  document.body.style.setProperty("--blur", `${newtab.blur}px`);
  const { picture } = await chrome.storage.local.get("picture");
  if (picture) {
    document.body.style.setProperty("--picture", `url("${picture}")`);
  } else {
    document.body.style.removeProperty("--picture");
  }
  $("tiles").hidden = !newtab.tiles;
  if (newtab.tiles) {
    $("tiles").replaceChildren(...(await chrome.topSites.get()).filter(one => /^https?:/.test(one.url)).slice(0, 5).map(({ url, title }) => make("a", { href: url, title: title || url }, favicon(url), make("span", { textContent: title || new URL(url).hostname }))));
  }
}

halo($("island"));
searching($("find"), $("found"), { windowId, here: true, shown(any) {
  $("found").hidden = !any;
  $("tiles").style.visibility = any ? "hidden" : "";
  $("find").setAttribute("aria-expanded", any);
} });
changed(() => draw().catch(tell));
chrome.storage.local.onChanged.addListener(({ picture }) => picture && draw().catch(tell));
night.addEventListener("change", draw);
await draw();
document.body.dataset.ready = "true";
