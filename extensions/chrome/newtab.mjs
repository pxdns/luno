/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The new tab: a search and the person's sites on luno's sky. */

import { halo } from "./halo.mjs";
import { $, favicon, icon, make, paint, tell } from "./parts.mjs";
import { searching } from "./search.mjs";
import { go, look } from "./spaces.mjs";
import { changed, edit, load } from "./store.mjs";
import { blend, swiping } from "./swipe.mjs";

// ---- from Space to Space: the whole page goes along ----

let now = null;
const scenes = [...document.querySelectorAll(".scene")];
function move(pos) {
  const { spaces } = now.state;
  blend(spaces, pos);
  const seen = [Math.floor(pos), Math.ceil(pos)];
  for (const [n, scene] of scenes.entries()) { // each takes every other Space, so that none changes on the way
    const i = seen.find(one => ((one % 2) + 2) % 2 == n);
    const there = i === undefined ? undefined : spaces[i];
    scene.toggleAttribute("data-shown", i !== undefined);
    if (i !== undefined) {
      paint((there ?? spaces[Math.round(pos)] ?? spaces[0]).colour, scene); // past the last one is more of the same sky
      scene.style.setProperty("--off", i - pos);
      scene.style.setProperty("--soft", Math.sin(Math.PI * (pos - Math.floor(pos))));
      scene.style.zIndex = i + 1;
    }
  }
  $("side").contentWindow?.follow?.(pos);
}
const swipe = globalThis.swipe = swiping({
  many: () => now.state.spaces.length,
  move,
  land: async i => {
    const { id, windowId } = await chrome.tabs.getCurrent();
    await go(windowId, now.state.spaces[i].id, id).catch(tell); // this tab comes along, so that a next swipe goes on from here
    setTimeout(() => draw().catch(tell));
  },
});
/** Only the part above the search is for Spaces, and the side. Elsewhere a swipe is Chrome's own, back and forward. */
const upper = y => y < $("home").querySelector(".ask").getBoundingClientRect().top;
addEventListener("wheel", event => now && !$("over") && upper(event.clientY) && swipe.wheel(event), { passive: false });
swipe.touch(document.body, upper);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { // for when somebody comes back: this tab belongs to the Space that it had
    swipe.set(now.state.spaces.findIndex(space => space.id == now.space.id));
  } else {
    draw().catch(tell);
  }
});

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
  if (document.hidden && now) {
    return;
  }
  now = await look((await chrome.windows.getCurrent()).id);
  swipe.set(now.state.spaces.indexOf(now.space));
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
await draw();
$("side").src = "player.html#side"; // now that there is something for it to follow

/** All Spaces over this page, as over any other. */
chrome.runtime.onMessage.addListener(message => {
  if (message.what == "luno:here" && !document.hidden && parent == window) {
    chrome.windows.getCurrent().then(({ id }) => {
      if (id != message.windowId) {
        return;
      }
      if ($("over")) {
        $("over").remove();
      } else {
        const frame = make("iframe", { id: "over", src: "all.html", title: "All Spaces" });
        document.body.append(frame);
        frame.focus();
      }
    });
  }
});
globalThis.shut = () => $("over")?.remove();
document.body.dataset.ready = "true";
