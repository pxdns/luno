/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno's sidebar, beside every page in Chrome's side panel. */

import { halo, timers } from "./halo.mjs";
import { ICONS } from "./icons.mjs";
import { $, button, favicon, icon, make, mark, menu, paint, scrolling, slide, tell } from "./parts.mjs";
import { searching } from "./search.mjs";
import { addressOf, alter, create, go, isNew, isPage, keep, look, moveTab, openKept, order, remove, reopen, save, step, unkeep } from "./spaces.mjs";
import { changed } from "./store.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
const own = page => chrome.runtime.getURL(page);
const open = page => chrome.tabs.create({ windowId, url: own(page) });
const doing = action => event => Promise.resolve(action(event)).catch(tell);
let now = null;

// ---- the top and the bottom ----

const back = button("back", "Back", () => chrome.tabs.goBack(now.active.id).catch(() => {}));
const forward = button("forward", "Forward", () => chrome.tabs.goForward(now.active.id).catch(() => {}));
$("bar").append(
  button("menu", "Menu", event => menu(event, [
    ["Settings", () => open("settings.html")],
    ["Saved Spaces", () => open("settings.html#saved")],
    ["Downloads", () => chrome.tabs.create({ windowId, url: "chrome://downloads" })],
    ["Extensions", () => chrome.tabs.create({ windowId, url: "chrome://extensions" })],
  ])),
  make("span", { className: "gap" }), back, forward, button("reload", "Reload", () => chrome.tabs.reload(now.active.id)),
);
$("tools").append(
  button("tracking-protection", "Blocker", doing(() => page("shield"))),
  button("sparkles", "Aide", doing(() => page("aide"))),
  button("clipboard", "Keepsake", doing(() => page("keepsake"))),
  button("leaf", "Lull", doing(() => open("lull.html"))),
  button("island/timer", "Timer", timers),
);
$("fresh").prepend(icon("plus"));
$("fresh").addEventListener("click", () => chrome.tabs.create({ windowId }));
halo($("halo"));
scrolling($("spaces"), by => $("page").hidden && $("edit").hidden && step(windowId, by).catch(tell));

searching($("find"), $("found"), { windowId, shown(any) {
  $("found").hidden = !any;
  $("lists").hidden = any;
  $("find").setAttribute("aria-expanded", any);
} });

// ---- Aide, Keepsake and the blocker in the sidebar's place ----

const PAGES = { aide: ["aide/panel.html", "Aide"], keepsake: ["keepsake.html", "Keepsake"], shield: ["shield.html", "Blocker"] };
const frames = {};
$("frame").remove();
$("page").append(make("nav", {}, button("back", "Back to your tabs", () => page(null), make("span", { textContent: "Tabs" }))));

async function page(name) {
  if (name && !frames[name]) { // each stays as it is while the other is looked at
    frames[name] = make("iframe", { src: PAGES[name][0], title: PAGES[name][1], allow: "clipboard-read; clipboard-write" });
    $("page").append(frames[name]);
  }
  for (const [one, frame] of Object.entries(frames)) {
    frame.hidden = one != name;
  }
  $("page").hidden = !name;
  (name ? $("page").querySelector("button") : $("find")).focus();
}

/** The keys for Aide, and the plus on the new tab, open the sidebar and leave word of what it should show. */
async function asked({ view } = {}) {
  if (view?.at > Date.now() - 4000) {
    await chrome.storage.session.remove("view");
    await (view.name == "new" ? editing(null) : page(view.name));
  }
}
chrome.storage.session.onChanged.addListener(({ view }) => asked({ view: view?.newValue }).catch(tell));

// ---- the lists ----

const name = tab => (isNew(addressOf(tab)) ? "New Tab" : tab.title || addressOf(tab));
const close = id => chrome.tabs.remove(id);

function tabMenu(event, tab, kept) {
  const { state, space } = now;
  const others = state.spaces.filter(one => one != space);
  menu(event, [
    kept ? ["Stop keeping it here", () => unkeep(kept.id)] : isPage(addressOf(tab)) ? ["Keep in this Space", () => keep(tab.id)] : undefined,
    tab && ["Add to Essentials", () => chrome.tabs.update(tab.id, { pinned: true })],
    tab && ["Duplicate", () => chrome.tabs.duplicate(tab.id)],
    tab && [tab.mutedInfo?.muted ? "Unmute" : "Mute", () => chrome.tabs.update(tab.id, { muted: !tab.mutedInfo?.muted })],
    tab && others.length ? null : undefined,
    ...(tab ? others.map(one => [`Move to ${one.name}`, () => moveTab(tab.id, one.id)]) : []),
    tab && null,
    tab && ["Close", () => close(tab.id)],
  ].map(line => line ?? (line === null ? null : undefined)));
}

function row(tab, kept) {
  const url = tab ? addressOf(tab) : kept.url;
  const title = kept && !tab ? kept.title : name(tab);
  const to = make("button", { type: "button", className: "to", title: isPage(url) ? `${title}\n${url}` : title }, isNew(url) ? icon("tab") : favicon(url), make("span", { textContent: title }));
  const line = make("li", { className: "tab", draggable: !!tab }, to);
  line.classList.toggle("shown", !!tab?.active);
  line.classList.toggle("away", !tab);
  if (tab?.active) {
    to.setAttribute("aria-current", "true");
  }
  to.addEventListener("click", doing(() => (kept ? openKept(windowId, kept) : chrome.tabs.update(tab.id, { active: true }))));
  to.addEventListener("contextmenu", event => tabMenu(event, tab, kept));
  if (tab) {
    if (tab.audible || tab.mutedInfo?.muted) {
      line.append(button(tab.mutedInfo?.muted ? "media-mute" : "volume-high", tab.mutedInfo?.muted ? "Unmute" : "Mute", doing(() => chrome.tabs.update(tab.id, { muted: !tab.mutedInfo?.muted }))));
    }
    const shut = button("close", "Close", doing(() => close(tab.id)));
    shut.className = "close";
    line.append(shut);
    line.addEventListener("auxclick", event => event.button == 1 && close(tab.id));
    drag(line, tab);
    drop(line, id => chrome.tabs.move(id, { index: now.all.find(one => one.id == id)?.index < tab.index ? tab.index - 1 : tab.index }));
  }
  return line;
}

let carried = null;
function drag(node, tab) {
  node.addEventListener("dragstart", event => {
    carried = tab.id;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/uri-list", addressOf(tab));
  });
  node.addEventListener("dragend", () => { carried = null; });
}
function drop(node, action) {
  node.addEventListener("dragover", event => {
    if (carried !== null) {
      event.preventDefault();
      node.classList.add("over");
    }
  });
  node.addEventListener("dragleave", () => node.classList.remove("over"));
  node.addEventListener("drop", event => {
    node.classList.remove("over");
    if (carried !== null) {
      event.preventDefault();
      event.stopPropagation();
      Promise.resolve(action(carried)).catch(tell);
    }
  });
}
drop($("essentials"), id => chrome.tabs.update(id, { pinned: true }));
drop($("space"), id => keep(id));

function spaceMenu(event, space) {
  const first = space == now.state.spaces[0];
  menu(event, [
    ["Edit", () => editing(space)],
    ["Save a copy", () => save(space.id)],
    first ? undefined : ["Put away", () => save(space.id, true)],
    first ? undefined : ["Delete, and close its tabs", async () => {
      if (confirm(`Delete ${space.name} and close its tabs?`)) {
        await remove(space.id);
      }
    }],
    ...(now.state.saved.length ? [null, ...now.state.saved.slice(0, 5).map(one => [`Open ${one.name}${one.archived ? "" : " (copy)"}`, () => reopen(windowId, one.id)])] : []),
  ]);
}

let drawing = 0, dragged = null;
async function draw() {
  const mine = ++drawing;
  const next = await look(windowId);
  if (mine != drawing || carried !== null) {
    return;
  }
  const place = ({ state, space }) => state.spaces.findIndex(one => one.id == space.id);
  slide($("lists"), now ? Math.sign(place(next) - place(now)) : 0);
  now = { ...next, all: [...next.essentials, ...next.kept.map(one => one.tab).filter(Boolean), ...next.tabs] };
  const { state, space, essentials, kept, tabs, folders } = now;
  if ($("edit").hidden) {
    paint(space.colour);
  }
  $("tabs").classList.toggle("left", state.tabs == "left" || (state.tabs == "auto" && now.beside));
  const focus = document.activeElement?.closest("[data-key]")?.dataset.key;
  const scroll = $("lists").scrollTop;
  $("essentials").replaceChildren(...essentials.map(tab => {
    const node = make("button", { type: "button", title: name(tab), ariaLabel: name(tab), draggable: true }, isPage(addressOf(tab)) ? favicon(addressOf(tab)) : icon("tab"));
    node.setAttribute("aria-current", tab.active);
    node.addEventListener("click", () => chrome.tabs.update(tab.id, { active: true }));
    node.addEventListener("contextmenu", event => menu(event, [["Take out of Essentials", () => chrome.tabs.update(tab.id, { pinned: false })], ["Close", () => close(tab.id)]]));
    drag(node, tab);
    return node;
  }));
  const more = button("menu", `More for ${space.name}`, event => spaceMenu(event, space));
  $("space").replaceChildren(mark(space.icon), make("span", { textContent: space.name }), more);
  $("kept").replaceChildren(...kept.map(one => row(one.tab, one)));
  const loose = tabs.filter(tab => !folders.some(folder => folder.id == tab.groupId));
  $("open").replaceChildren(...loose.map(tab => row(tab)), ...(space == state.spaces[0] ? folders : []).flatMap(folder => [make("li", { className: "folder", textContent: folder.title || "Group" }), ...tabs.filter(tab => tab.groupId == folder.id).map(tab => {
    const line = row(tab);
    line.classList.add("in");
    return line;
  })]));
  $("spaces").replaceChildren(...state.spaces.map(one => {
    const node = make("button", { type: "button", title: one.name, ariaLabel: one.name, draggable: one != state.spaces[0] }, mark(one.icon));
    node.setAttribute("role", "tab");
    node.setAttribute("aria-selected", one == space);
    node.addEventListener("click", doing(() => go(windowId, one.id)));
    node.addEventListener("contextmenu", event => spaceMenu(event, one));
    node.addEventListener("dragstart", () => { dragged = one.id; });
    node.addEventListener("dragend", () => { dragged = null; });
    node.addEventListener("dragover", event => dragged && event.preventDefault());
    node.addEventListener("drop", () => dragged && order(dragged, one.id));
    drop(node, id => moveTab(id, one.id));
    return node;
  }), button("plus", "New Space", () => editing(null)));
  $("spaces").querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  [...document.querySelectorAll("#lists button, #spaces button")].forEach(node => { node.dataset.key = node.title; });
  $("lists").scrollTop = scroll;
  if (focus) {
    [...document.querySelectorAll("[data-key]")].find(node => node.dataset.key == focus)?.focus({ preventScroll: true });
  }
  back.disabled = forward.disabled = !isPage(addressOf(now.active ?? {}));
}

let soon;
const later = () => {
  clearTimeout(soon);
  soon = setTimeout(() => draw().catch(console.error), 40);
};
for (const event of ["onCreated", "onRemoved", "onUpdated", "onMoved", "onActivated", "onAttached", "onDetached", "onReplaced"]) {
  chrome.tabs[event].addListener(later);
}
for (const event of ["onCreated", "onRemoved", "onUpdated"]) {
  chrome.tabGroups[event].addListener(later);
}
changed(later);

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
  drawForm();
  $("name").focus();
}

function drawForm() {
  const { h, s, n } = form.colour;
  paint(form.colour);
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
await asked(await chrome.storage.session.get("view"));
document.body.dataset.ready = "true";
