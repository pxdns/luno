/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What the button at the top of Chrome opens: the Spaces, the player, and the ways on. The blocker, Keepsake and the form for a Space open in its place.
 * The new tab has it too, down its left side, where it also lists the tabs (player.html#side). */

import { deck } from "./deck.mjs";
import { spaceForm } from "./form.mjs";
import { halo, timers } from "./halo.mjs";
import { $, button, make, paint, tell } from "./parts.mjs";
import { go, lookAll } from "./spaces.mjs";
import { changed } from "./store.mjs";
import { blend, swiping } from "./swipe.mjs";

let { id: windowId } = await chrome.windows.getCurrent(); // a new tab goes from one window to another with its Space
const open = page => chrome.tabs.create({ windowId, url: chrome.runtime.getURL(page) });
const doing = action => event => Promise.resolve(action(event)).catch(tell);
const word = textContent => make("span", { textContent });
const side = location.hash == "#side";
let now = null;

document.documentElement.toggleAttribute("data-side", side);

$("tools").append(
  ...(side ? [] : [button("split", "All Spaces", doing(() => chrome.runtime.sendMessage({ what: "luno:over" }).then(open => open ? close() : tell("Chrome lets no extension onto this page. Your Spaces are all here too."))), word("Spaces"))]),
  button("tracking-protection", "Blocker", () => page("shield"), word("Blocker")),
  button("sparkles", "Aide", () => side ? page("aide") : chrome.sidePanel.open({ windowId }).then(() => close(), tell), word("Aide")), // beside a website, as it has to stay open there
  button("clipboard", "Keepsake", () => page("keepsake"), word("Keepsake")),
  button("island/timer", "Timer", timers, word("Timer")),
  button("leaf", "Lull", doing(() => open("lull.html")), word("Lull")),
  button("sliders", "Settings", doing(() => open("settings.html")), word("Settings")),
);
halo($("player"));

// ---- the blocker and Keepsake ----

const PAGES = { shield: ["shield.html", "Blocker"], keepsake: ["keepsake.html", "Keepsake"], aide: ["aide/panel.html", "Aide"] };
$("page").append(make("nav", {}, button("back", "Back", () => page(null), word("Back"))));
const grow = () => document.body.toggleAttribute("data-tall", !$("page").hidden || !$("edit").hidden);

function page(name) {
  $("page").querySelector("iframe")?.remove();
  if (name) {
    const frame = make("iframe", { src: PAGES[name][0], title: PAGES[name][1], allow: "clipboard-read; clipboard-write" });
    frame.addEventListener("load", () => now && paint(now.space.colour, frame.contentDocument.documentElement));
    $("page").append(frame);
  }
  $("page").hidden = !name;
  grow();
  (name ? $("page") : $("tools")).querySelector("button").focus();
}

// ---- the Spaces ----

const form = spaceForm(() => windowId, () => {
  grow();
  later();
});
const cards = deck($("deck"), $("spaces"), {
  at: () => windowId,
  to: i => swipe.to(i),
  edit(space) {
    form(space, now.state.spaces);
    grow();
  },
});
/** On the new tab the whole page goes along, so it leads. */
const swipe = side ? parent.swipe : swiping({
  many: () => now.state.spaces.length,
  move(pos) {
    blend(now.state.spaces, pos);
    cards.place(pos);
  },
  land: i => go(windowId, now.state.spaces[i].id).catch(tell).finally(() => setTimeout(later)),
});
const busy = () => !$("page").hidden || !$("edit").hidden;
addEventListener("wheel", event => busy() || swipe.wheel(event), { passive: false });
swipe.touch($("deck"));

/** What the new tab tells when its page moves. */
globalThis.follow = pos => {
  if (now) {
    blend(now.state.spaces, pos);
    cards.place(pos);
  }
};

let drawing = 0;
async function draw() {
  const mine = ++drawing;
  windowId = (await chrome.windows.getCurrent()).id;
  const next = await lookAll(windowId);
  if (mine != drawing || (side && document.hidden && now)) { // out of sight, a new tab stays as it was
    return;
  }
  now = next;
  cards.draw(now);
  if (side) {
    globalThis.follow(swipe.at);
  } else {
    swipe.set(now.state.spaces.indexOf(now.space));
  }
}

let soon;
const later = () => {
  clearTimeout(soon);
  soon = setTimeout(() => draw().catch(console.error), 40);
};
for (const event of ["onCreated", "onRemoved", "onUpdated", "onMoved", "onActivated", "onAttached", "onDetached", "onReplaced"]) {
  chrome.tabs[event].addListener(later);
}
changed(later);
document.addEventListener("visibilitychange", later);

await draw();
document.body.dataset.ready = "true";
