/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The new tab: a search and the person's sites on luno's sky, with the Spaces where Chrome has its tabs. */

import { halo } from "./halo.mjs";
import { $, button, favicon, make, mark, paint, tell } from "./parts.mjs";
import { searching } from "./search.mjs";
import { go, look } from "./spaces.mjs";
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
 * Chrome tells extensions nothing about its vertical tabs, but they take room beside the page. So does the side
 * panel; while that is open, only the way from the window's left edge to the page counts, which the mouse gives away.
 */
async function measure(event) {
  const zoom = await chrome.tabs.getZoom();
  const panel = (await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] })).some(one => one.windowId == windowId);
  let left;
  if (event?.isTrusted) {
    const { side } = (await chrome.sidePanel.getLayout?.()) ?? {};
    left = panel && side == "left" ? undefined : event.screenX - event.clientX * zoom - screenX > 30;
  } else if (!panel) {
    left = outerWidth - innerWidth * zoom > 30;
  }
  if (left !== undefined && left != (await loadNow()).beside) {
    await edit((state, now) => { now.beside = left; });
  }
}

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
searching($("find"), $("found"), { windowId, here: true, shown(any) {
  $("found").hidden = !any;
  $("tiles").style.visibility = any ? "hidden" : "";
  $("find").setAttribute("aria-expanded", any);
} });
changed(() => draw().catch(tell));
chrome.storage.local.onChanged.addListener(({ picture }) => picture && draw().catch(tell));
night.addEventListener("change", draw);
addEventListener("resize", () => measure());
addEventListener("pointermove", measure, { once: true });
await measure();
await draw();
document.body.dataset.ready = "true";
