/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The new tab: a search and the person's sites on luno's sky, with the Spaces where Chrome has its tabs. */

import { halo } from "./halo.mjs";
import { $, button, favicon, make, mark, paint, scrolling, tell } from "./parts.mjs";
import { searching } from "./search.mjs";
import { go, look, step } from "./spaces.mjs";
import { changed, edit, load, loadNow } from "./store.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
const night = matchMedia("(prefers-color-scheme: dark)");

function tick() {
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  $("day").textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  setTimeout(tick, 60000 - (Date.now() % 60000) + 20); // on the minute, not every second
}
tick();

/**
 * Chrome tells extensions nothing about its vertical tabs, but they take room to the left of the page. The mouse gives
 * that away: it knows its place on the screen and in the page. Before it moves, all that is missing beside the page counts.
 */
async function measure(event) {
  const open = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] });
  const panel = open.some(one => one.windowId == windowId || one.windowId == -1); // -1: Chrome does not say which
  if (panel && (!event || (await chrome.sidePanel.getLayout?.())?.side == "left")) {
    return; // the side panel takes room too
  }
  const zoom = await chrome.tabs.getZoom();
  const left = (event ? event.screenX - screenX - event.clientX * zoom : outerWidth - innerWidth * zoom) > 30;
  if (left != (await loadNow()).beside) {
    await edit((state, now) => { now.beside = left; });
  }
}
let gap = null;
addEventListener("pointermove", event => {
  const now = Math.round((event.screenX - event.clientX - screenX) / 30);
  if (event.isTrusted && now != gap) {
    gap = now;
    measure(event).catch(console.error);
  }
});

async function draw() {
  const { mode, newtab, tabs } = await load();
  const { beside } = await loadNow();
  document.body.classList.toggle("dark", mode == "dark" || (mode == "auto" && night.matches));
  document.body.classList.toggle("left", tabs == "left" || (tabs == "auto" && beside));
  document.body.dataset.sky = newtab.sky;
  document.body.style.setProperty("--blur", `${newtab.blur}px`);
  const { picture } = await chrome.storage.local.get("picture");
  if (picture) {
    document.body.style.setProperty("--picture", `url("${picture}")`);
  } else {
    document.body.style.removeProperty("--picture");
  }
  const { state, space } = await look(windowId);
  $("spaces").replaceChildren(...state.spaces.map(one => {
    const node = make("button", { type: "button" }, mark(one.icon), make("span", { textContent: one.name }));
    paint(one.colour, node);
    node.setAttribute("role", "tab");
    node.setAttribute("aria-selected", one == space);
    node.addEventListener("click", () => go(windowId, one.id).catch(tell));
    return node;
  }), Object.assign(button("plus", "New Space", async () => {
    chrome.sidePanel.open({ windowId });
    await chrome.storage.session.set({ view: { name: "new", at: Date.now() } });
  }), { className: "plus" }));
  $("tiles").hidden = !newtab.tiles;
  if (newtab.tiles) {
    $("tiles").replaceChildren(...(await chrome.topSites.get()).filter(one => /^https?:/.test(one.url)).slice(0, 5).map(({ url, title }) => make("a", { href: url, title: title || url }, favicon(url), make("span", { textContent: title || new URL(url).hostname }))));
  }
}

halo($("island"));
scrolling($("spaces"), by => step(windowId, by).catch(tell));
searching($("find"), $("found"), { windowId, here: true, shown(any) {
  $("found").hidden = !any;
  $("tiles").style.visibility = any ? "hidden" : "";
  $("find").setAttribute("aria-expanded", any);
} });
changed(() => draw().catch(tell));
chrome.storage.local.onChanged.addListener(({ picture }) => picture && draw().catch(tell));
night.addEventListener("change", draw);
await measure();
await draw();
document.body.dataset.ready = "true";
