/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** All Spaces side by side over the page: swipe left and right between them, scroll through the tabs, and press one to go there. */

import { deck } from "./deck.mjs";
import { spaceForm } from "./form.mjs";
import { $, tell } from "./parts.mjs";
import { go, lookAll } from "./spaces.mjs";
import { changed, edit, load } from "./store.mjs";
import { blend, swiping } from "./swipe.mjs";

const home = location.ancestorOrigins[0] == location.origin; // over the new tab, and not over a website
if (!home && !(await chrome.runtime.sendMessage({ what: "luno:asked" }))) {
  throw new Error("Nobody asked for this.");
}
const { id: windowId } = await chrome.windows.getCurrent();
let now = null;

function close() {
  if (home) {
    parent.shut();
  } else {
    chrome.runtime.sendMessage({ what: "luno:shut" });
  }
}

const form = spaceForm(() => windowId, () => later());
const cards = deck($("deck"), $("spaces"), {
  at: () => windowId,
  to: i => swipe.to(i),
  edit: space => form(space, now.state.spaces),
  enter: space => enter(space),
  left: close,
});
const swipe = swiping({
  many: () => now.state.spaces.length,
  move(pos) {
    blend(now.state.spaces, pos);
    cards.place(pos);
  },
  land() {}, // looking at a Space is not yet going there
});
addEventListener("wheel", event => now && $("edit").hidden && swipe.wheel(event), { passive: false });
swipe.touch($("deck"));

const enter = space => go(windowId, space.id).then(close, tell);
document.addEventListener("click", event => {
  if ([document.body, document.documentElement, $("deck"), document.querySelector("main")].includes(event.target)) {
    close();
  }
});
$("deck").addEventListener("dblclick", event => event.target.closest(".part") && !event.target.closest("button") && enter(now.state.spaces[swipe.at]));
document.addEventListener("keydown", event => {
  if (event.defaultPrevented || !$("edit").hidden || event.target.closest(".menu")) {
    return;
  }
  if (event.key == "Escape") {
    close();
    return;
  }
  if (event.target.closest("input")) {
    return;
  }
  const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (by) {
    event.preventDefault();
    swipe.to(swipe.at + by);
  } else if (event.key == "ArrowDown" || event.key == "ArrowUp") {
    event.preventDefault();
    const all = [...$("deck").querySelectorAll(".part:not([inert]) .to")];
    const next = all.indexOf(document.activeElement) + (event.key == "ArrowDown" ? 1 : -1);
    all.at(Math.max(0, Math.min(all.length - 1, next)))?.focus();
  } else if (event.key == "Enter" && !event.target.closest("button")) {
    enter(now.state.spaces[swipe.at]);
  }
});

const size = width => $("deck").style.setProperty("--tab", `${width}px`);
$("width").addEventListener("input", () => size($("width").value));
$("width").addEventListener("change", () => edit(state => { state.tabWidth = Number($("width").value); }));
$("width").value = (await load()).tabWidth;
size($("width").value);
const { mode } = await load(), night = matchMedia("(prefers-color-scheme: dark)");
document.body.classList.toggle("dark", mode == "dark" || (mode == "auto" && night.matches));

async function draw() {
  const first = !now, { state, ...rest } = await lookAll(windowId);
  const shown = now?.state.spaces[swipe.at]?.id ?? rest.space.id;
  now = { state, ...rest };
  cards.draw(now);
  swipe.set(Math.max(0, state.spaces.findIndex(space => space.id == shown)));
  if (first) {
    document.body.dataset.ready = "true";
    $("deck").querySelector(".tab.shown .to")?.focus({ preventScroll: true });
  }
}
let soon;
const later = () => {
  clearTimeout(soon);
  soon = setTimeout(() => draw().catch(console.error), 40);
};
for (const event of ["onCreated", "onRemoved", "onUpdated", "onMoved", "onActivated", "onAttached", "onDetached"]) {
  chrome.tabs[event].addListener(later);
}
changed(later);
await draw();
