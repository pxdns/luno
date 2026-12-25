/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The new tab: a search and the person's sites on luno's sky. */

import { halo } from "./halo.mjs";
import { $, favicon, icon, make, paint, tell } from "./parts.mjs";
import { searching } from "./search.mjs";
import { look } from "./spaces.mjs";
import { changed, edit, load } from "./store.mjs";

const night = matchMedia("(prefers-color-scheme: dark)");

function tick() {
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hour = now.getHours();
  document.body.dataset.light = hour >= 5 && hour < 8 ? "early" : hour >= 17 && hour < 21 ? "late" : "day";
  $("day").textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  setTimeout(tick, 60000 - (Date.now() % 60000) + 20); // on the minute, not every second
}
tick();

async function draw() {
  paint((await look((await chrome.windows.getCurrent()).id)).space.colour);
  const { mode, newtab } = await load();
  document.body.classList.toggle("dark", mode == "dark" || (mode == "auto" && night.matches));
  document.body.dataset.sky = newtab.sky;
  document.body.style.setProperty("--blur", `${newtab.blur}px`);
  const { picture } = await chrome.storage.local.get("picture");
  document.body.toggleAttribute("data-own", !!picture);
  if (picture) {
    document.body.style.setProperty("--picture", `url("${picture}")`);
  } else {
    document.body.style.removeProperty("--picture");
  }
  const side = newtab.side !== false;
  document.body.toggleAttribute("data-side", side);
  $("fold").title = $("fold").ariaLabel = side ? "Hide the side" : "Show your Spaces and tabs";
  $("tiles").hidden = !newtab.tiles;
  if (newtab.tiles) {
    $("tiles").replaceChildren(...(await chrome.topSites.get()).filter(one => /^https?:/.test(one.url)).slice(0, 5).map(({ url, title }) => make("a", { href: url, title: title || url }, make("b", {}, favicon(url)), make("span", { textContent: title || new URL(url).hostname }))));
  }
}

$("fold").append(icon("sidebar"));
$("fold").addEventListener("click", () => edit(state => { state.newtab.side = state.newtab.side === false; }));
const wide = matchMedia("(min-width: 900px)");
halo($("island"), () => !wide.matches || !document.body.hasAttribute("data-side")); // else the side shows it
searching($("find"), $("found"), { here: true, shown(any) {
  $("found").hidden = !any;
  $("find").setAttribute("aria-expanded", any);
} });
changed(() => draw().catch(tell));
chrome.storage.local.onChanged.addListener(({ picture }) => picture && draw().catch(tell));
night.addEventListener("change", draw);
document.addEventListener("visibilitychange", () => document.hidden || draw().catch(tell)); // it may be in another window now, with another Space
await draw();
document.body.dataset.ready = "true";
