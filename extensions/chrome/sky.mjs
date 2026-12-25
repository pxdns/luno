/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What a new tab looks like: the sky as the person wants it, the time, and the sites. */

import { $, favicon, make } from "./parts.mjs";
import { changed, load } from "./store.mjs";

const night = matchMedia("(prefers-color-scheme: dark)");

export function clock() {
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hour = now.getHours();
  document.body.dataset.light = hour >= 5 && hour < 8 ? "early" : hour >= 17 && hour < 21 ? "late" : "day";
  $("day").textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  setTimeout(clock, 60000 - (Date.now() % 60000) + 20); // on the minute, not every second
}

/** Puts it all on the page, and tells what is remembered. */
export async function dressed() {
  const state = await load(), { mode, newtab } = state;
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
  $("tiles").hidden = !newtab.tiles;
  if (newtab.tiles) {
    $("tiles").replaceChildren(...(await chrome.topSites.get()).filter(one => /^https?:/.test(one.url)).slice(0, 5).map(({ url, title }) => make("a", { href: url, title: title || url }, make("b", {}, favicon(url)), make("span", { textContent: title || new URL(url).hostname }))));
  }
  return state;
}

/** Calls `heard` when any of it changes. */
export function watched(heard) {
  changed(heard);
  chrome.storage.local.onChanged.addListener(({ picture }) => picture && heard());
  night.addEventListener("change", heard);
}
