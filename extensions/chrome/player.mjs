/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What the button at the top of Chrome opens: the Spaces, the player, and the ways on. The blocker, Keepsake and the form for a Space open in its place.
 * The new tab has it too, down its left side, where it also lists the tabs (player.html#side). */

import { halo, timers } from "./halo.mjs";
import { ICONS } from "./icons.mjs";
import { $, button, favicon, icon, make, mark, menu, paint, scrolling, tell } from "./parts.mjs";
import { addressOf, alter, create, go, isNew, isPage, keep, look, moveTab, openKept, order, remove, reopen, save, step, unkeep } from "./spaces.mjs";
import { changed } from "./store.mjs";

let { id: windowId } = await chrome.windows.getCurrent(); // a new tab goes from one window to another with its Space
const open = page => chrome.tabs.create({ windowId, url: chrome.runtime.getURL(page) });
const doing = action => event => Promise.resolve(action(event)).catch(tell);
const word = textContent => make("span", { textContent });
const side = location.hash == "#side";
let now = null;

document.documentElement.toggleAttribute("data-side", side);

$("tools").append(
  button("tracking-protection", "Blocker", () => page("shield"), word("Blocker")),
  button("sparkles", "Aide", () => side ? page("aide") : chrome.sidePanel.open({ windowId }).then(() => close(), tell), word("Aide")), // beside a website, as it has to stay open there
  button("clipboard", "Keepsake", () => page("keepsake"), word("Keepsake")),
  button("island/timer", "Timer", timers, word("Timer")),
  button("leaf", "Lull", doing(() => open("lull.html")), word("Lull")),
  button("sliders", "Settings", doing(() => open("settings.html")), word("Settings")),
);
halo($("player"));
scrolling($("spaces"), by => $("page").hidden && $("edit").hidden && step(windowId, by).catch(tell));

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

function spaceMenu(event, space) {
  const { state, active } = now, here = space == now.space, first = space == state.spaces[0];
  const kept = here && now.kept.find(one => one.tab?.id == active?.id);
  const place = { type: "again", currentTarget: event.currentTarget, preventDefault() {}, stopPropagation() {} };
  menu(event, [
    ...(here ? [
      kept ? ["Stop keeping this page", () => unkeep(kept.id)] : isPage(addressOf(active ?? {})) ? ["Keep this page here", () => keep(active.id)] : undefined,
      ...state.spaces.filter(one => one != space).map(one => [`Move this tab to ${one.name}`, () => moveTab(active.id, one.id)]),
    ] : [[`Go to ${space.name}`, () => go(windowId, space.id)], ["Move this tab here", () => moveTab(active.id, space.id)]]),
    null,
    ["Edit", () => editing(space)],
    ["Save a copy", () => save(space.id)],
    first ? undefined : ["Put away", () => save(space.id, true)],
    first ? undefined : ["Delete, and close its tabs", () => menu(place, [[`Yes, delete ${space.name}`, () => remove(space.id)], ["No, keep it", () => {}]])],
    ...(state.saved.length ? [null, ...state.saved.slice(0, 5).map(one => [`Open ${one.name}${one.archived ? "" : " (copy)"}`, () => reopen(windowId, one.id)])] : []),
  ]);
}

const nameOf = tab => (isNew(addressOf(tab)) ? "New Tab" : tab.title || addressOf(tab));

function row(tab) {
  const url = addressOf(tab), title = nameOf(tab);
  const to = make("button", { type: "button", className: "to", title: isPage(url) ? `${title}\n${url}` : title }, isNew(url) ? icon("tab") : favicon(url), word(title));
  const line = make("li", { className: "tab" }, to);
  line.classList.toggle("shown", tab.active);
  if (tab.active) {
    to.setAttribute("aria-current", "true");
  }
  to.addEventListener("click", () => chrome.tabs.update(tab.id, { active: true }));
  to.addEventListener("contextmenu", event => menu(event, [
    isPage(url) ? ["Keep in this Space", () => keep(tab.id)] : undefined,
    ["Pin", () => chrome.tabs.update(tab.id, { pinned: true })],
    ["Duplicate", () => chrome.tabs.duplicate(tab.id)],
    ...now.state.spaces.filter(one => one != now.space).map(one => [`Move to ${one.name}`, () => moveTab(tab.id, one.id)]),
  ]));
  if (tab.audible || tab.mutedInfo?.muted) {
    line.append(button(tab.mutedInfo.muted ? "media-mute" : "volume-high", tab.mutedInfo.muted ? "Unmute" : "Mute", () => chrome.tabs.update(tab.id, { muted: !tab.mutedInfo.muted })));
  }
  const shut = button("close", `Close ${title}`, () => chrome.tabs.remove(tab.id));
  shut.className = "close";
  line.append(shut);
  line.addEventListener("auxclick", event => event.button == 1 && chrome.tabs.remove(tab.id));
  return line;
}

let drawing = 0, dragged = null;
async function draw() {
  const mine = ++drawing;
  windowId = (await chrome.windows.getCurrent()).id;
  const next = await look(windowId);
  if (mine != drawing || dragged || document.hidden) {
    return;
  }
  now = next;
  const { state, space, kept } = now;
  if ($("edit").hidden) {
    paint(space.colour);
  }
  const focus = document.activeElement?.closest("[data-key]")?.dataset.key;
  $("space").replaceChildren(word(space.name), button("menu", `More for ${space.name}`, event => spaceMenu(event, space)));
  $("spaces").replaceChildren(...state.spaces.map(one => {
    const node = make("button", { type: "button", className: "hole", title: one.name, ariaLabel: one.name, draggable: one != state.spaces[0] }, mark(one.icon));
    paint(one.colour, node);
    node.setAttribute("role", "tab");
    node.setAttribute("aria-selected", one == space);
    node.addEventListener("click", doing(() => go(windowId, one.id)));
    node.addEventListener("contextmenu", event => spaceMenu(event, one));
    node.addEventListener("dragstart", () => { dragged = one.id; });
    node.addEventListener("dragend", () => { dragged = null; });
    node.addEventListener("dragover", event => dragged && event.preventDefault());
    node.addEventListener("drop", () => dragged && order(dragged, one.id).catch(tell));
    return node;
  }), button("plus", "New Space", () => editing(null)));
  $("spaces").querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  $("kept").replaceChildren(...kept.map(one => {
    const node = make("button", { type: "button", title: one.title, ariaLabel: one.title }, favicon(one.url));
    node.setAttribute("aria-current", !!one.tab?.active);
    node.addEventListener("click", doing(() => openKept(windowId, one)));
    node.addEventListener("contextmenu", event => menu(event, [["Stop keeping it here", () => unkeep(one.id)]]));
    return node;
  }));
  $("kept").hidden = !kept.length;
  if (side) {
    const scroll = $("open").scrollTop;
    $("open").replaceChildren(...now.tabs.map(row));
    $("open").scrollTop = scroll;
    $("open").hidden = false;
  }
  [...document.querySelectorAll("#space button, #spaces button, #kept button, #open button")].forEach(node => { node.dataset.key = node.title; });
  if (focus) {
    [...document.querySelectorAll("[data-key]")].find(node => node.dataset.key == focus)?.focus({ preventScroll: true });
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

// ---- a Space's name, colour and icon ----

let form = null;
function editing(space) {
  const hues = [150, 25, 300, 85, 350, 200];
  form = { id: space?.id, icon: space?.icon ?? "", colour: space ? { ...space.colour } : { h: hues[(now.state.spaces.length - 1) % hues.length], s: 0.6, n: 1 } };
  $("edittitle").textContent = space ? `Edit ${space.name}` : "New Space";
  $("name").value = space?.name ?? "";
  $("folder").value = space?.folder ?? "";
  $("emoji").value = ICONS.includes(form.icon) ? "" : form.icon;
  $("edit").hidden = false;
  grow();
  drawForm();
  $("name").focus();
}

function drawForm() {
  const { h, s, n } = form.colour;
  paint(form.colour);
  $("sample").replaceChildren(mark(form.icon));
  $("wheel").setAttribute("aria-valuenow", Math.round(h));
  [h, h + 55, h + 305].forEach((hue, i) => {
    const dot = $("wheel").children[i], turn = (hue * Math.PI) / 180;
    dot.hidden = i >= n;
    dot.style.left = `${50 + Math.cos(turn) * s * 46}%`;
    dot.style.top = `${50 + Math.sin(turn) * s * 46}%`;
    dot.style.background = `oklch(0.75 ${0.15 * s} ${hue})`;
  });
  for (const node of $("many").children) {
    node.setAttribute("aria-pressed", node.value == n);
  }
  for (const node of $("icons").children) {
    node.setAttribute("aria-pressed", node.value == form.icon);
  }
}

const turned = event => {
  const { left, top, width } = $("wheel").getBoundingClientRect();
  const x = (event.clientX - left) / width - 0.5, y = (event.clientY - top) / width - 0.5;
  form.colour.h = Math.round((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  form.colour.s = Math.round(Math.min(1, Math.hypot(x, y) / 0.46) * 100) / 100;
  drawForm();
};
$("wheel").addEventListener("pointerdown", event => {
  $("wheel").setPointerCapture(event.pointerId);
  turned(event);
});
$("wheel").addEventListener("pointermove", event => event.buttons && turned(event));
$("wheel").addEventListener("keydown", event => {
  const [by, deep] = { ArrowRight: [6, 0], ArrowLeft: [-6, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[event.key] ?? [];
  if (by !== undefined) {
    event.preventDefault();
    form.colour.h = (form.colour.h + by + 360) % 360;
    form.colour.s = Math.min(1, Math.max(0, Math.round((form.colour.s + deep) * 10) / 10));
    drawForm();
  }
});
$("many").append(...["1 colour", "2 colours", "3 colours"].map((textContent, i) => {
  const node = make("button", { type: "button", textContent, value: i + 1 });
  node.addEventListener("click", () => {
    form.colour.n = i + 1;
    drawForm();
  });
  return node;
}));
$("icons").append(...ICONS.map(value => {
  const node = button(`spaces/${value}`, value.replaceAll("-", " "), () => {
    form.icon = form.icon == value ? "" : value;
    $("emoji").value = "";
    drawForm();
  });
  node.value = value;
  return node;
}));
$("emoji").addEventListener("input", () => {
  const [first] = new Intl.Segmenter().segment($("emoji").value.trim());
  form.icon = first && !/^[a-z]/i.test(first.segment) ? first.segment : "";
  drawForm();
});
const done = () => {
  $("edit").hidden = true;
  grow();
  later();
};
$("cancel").addEventListener("click", done);
$("edit").addEventListener("keydown", event => event.key == "Escape" && done());
$("edit").addEventListener("submit", async event => {
  event.preventDefault();
  const is = { name: $("name").value, icon: form.icon, colour: form.colour, folder: $("folder").value };
  const { id } = form;
  done();
  await (id ? alter(id, is) : create(windowId, is)).catch(tell);
});

await draw();
document.body.dataset.ready = "true";
