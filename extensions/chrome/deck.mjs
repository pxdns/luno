/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The Spaces side by side, each with its name, the pages it keeps and its tabs. It is on the new tab, under luno's button and over any page. */

import { aboutSpace } from "./about.mjs";
import { button, favicon, icon, make, mark, menu, paint, tell } from "./parts.mjs";
import { addressOf, alter, go, isNew, isPage, keep, moveTab, openKept, order, reveal, unkeep } from "./spaces.mjs";
import { wheel } from "./wheel.mjs";

const word = textContent => make("span", { textContent });
const nameOf = tab => (isNew(addressOf(tab)) ? "New Tab" : tab.title || addressOf(tab));
function pill(textContent, action) {
  const node = make("button", { type: "button", className: "pill", textContent });
  node.addEventListener("click", doing(action));
  return node;
}
const doing = action => event => Promise.resolve(action(event)).catch(tell);

/**
 * `root` gets one part for each Space, `holes` a round window onto each. `at()` tells the window, `to(i)` moves to a Space,
 * `enter(space)` goes to one that is only being looked at, `edit(space)` opens the form for one (or a new one, for null), and `left()` hears that the person went to a tab.
 */
export function deck(root, holes, { at, to, edit, enter, left = () => {} }) {
  let now = null, pos = 0, dragged = null, chosen = null, saving = 0, pressed = false, late = null, drawn = "";
  // Nothing may change under a finger, or Chrome would not count it as a press.
  document.addEventListener("pointerdown", () => { pressed = true; }, true);
  for (const event of ["pointerup", "pointercancel", "dragend"]) {
    document.addEventListener(event, () => setTimeout(() => {
      pressed = false;
      if (late) {
        draw(late);
      }
    }), true);
  }

  // The wheel, right under the name
  const ring = make("div", { className: "wheel", role: "slider", tabIndex: 0, ariaLabel: "Colour", ariaValueMin: "0", ariaValueMax: "359" }), many = make("div", { className: "segments" });
  const hue = make("div", { className: "hue menu", popover: "auto" }, ring, many);
  const save = () => {
    clearTimeout(saving);
    saving = 0;
    alter(chosen.id, { colour: chosen.colour }).catch(tell);
  };
  const show = wheel(ring, many, colour => {
    chosen.colour = colour;
    drawn = "";
    place(pos);
    paintParts();
    clearTimeout(saving);
    saving = setTimeout(save, 150);
  });
  hue.addEventListener("toggle", ({ newState }) => newState == "closed" && saving && save());
  document.body.append(hue);

  function colours(event, space) {
    chosen = space;
    show(space.colour);
    const beside = event.currentTarget.getBoundingClientRect();
    hue.showPopover();
    hue.style.left = `${Math.max(6, Math.min(beside.left, innerWidth - hue.offsetWidth - 6))}px`;
    hue.style.top = `${Math.max(6, Math.min(beside.bottom + 6, innerHeight - hue.offsetHeight - 6))}px`;
    ring.focus({ preventScroll: true });
  }

  const about = (event, space) => aboutSpace(event, space, now, at(), () => edit(space));

  function row(tab, space) {
    const url = addressOf(tab), title = nameOf(tab), front = space.id == now.space.id;
    const go = make("button", { type: "button", className: "to", title: isPage(url) ? `${title}\n${url}` : title }, isNew(url) ? icon("tab") : favicon(url), word(title));
    const line = make("li", { className: "tab" }, go);
    line.classList.toggle("shown", front && tab.active);
    if (front && tab.active) {
      go.setAttribute("aria-current", "true");
    }
    go.addEventListener("click", doing(async () => {
      await reveal(tab.id, at());
      left();
    }));
    go.addEventListener("contextmenu", event => menu(event, [
      front && isPage(url) ? ["Keep in this Space", () => keep(tab.id)] : undefined,
      ["Pin", () => chrome.tabs.update(tab.id, { pinned: true })],
      ["Duplicate", () => chrome.tabs.duplicate(tab.id)],
      ...now.state.spaces.filter(one => one.id != space.id).map(one => [`Move to ${one.name}`, () => moveTab(tab.id, one.id)]),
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

  function part(space) {
    const { kept, tabs } = now.all[space.id];
    const name = make("button", { type: "button", className: "name", title: `Colour of ${space.name}` }, make("i", { className: "hole" }, mark(space.icon)), word(space.name));
    name.addEventListener("click", event => colours(event, space));
    const keeps = make("div", { className: "kept", hidden: !kept.length }, ...kept.map(one => {
      const node = make("button", { type: "button", title: one.title, ariaLabel: one.title }, favicon(one.url));
      node.setAttribute("aria-current", !!(one.tab?.active && space.id == now.space.id));
      node.addEventListener("click", doing(async () => {
        if (space.id != now.space.id) {
          await go(at(), space.id);
        }
        await openKept(at(), one);
        left();
      }));
      node.addEventListener("contextmenu", event => menu(event, [["Stop keeping it here", () => unkeep(one.id)]]));
      return node;
    }));
    keeps.role = "group";
    keeps.ariaLabel = `Kept in ${space.name}`;
    return make("section", { className: "part", ariaLabel: space.name },
      make("header", {}, name, ...(enter && space.id != now.space.id ? [pill(`Go to ${space.name}`, () => enter(space))] : []), button("menu", `More for ${space.name}`, event => about(event, space))),
      keeps,
      make("ul", { className: "tabs", ariaLabel: `Tabs of ${space.name}` }, ...tabs.map(tab => row(tab, space))));
  }

  const paintParts = () => now.state.spaces.forEach((space, i) => {
    paint(space.colour, root.children[i]);
    paint(space.colour, holes.children[i]);
  });

  /** Shows a place, also one between two Spaces. */
  function place(next) {
    pos = next;
    const near = Math.round(pos);
    [...root.children].forEach((node, i) => {
      node.style.setProperty("--off", i - pos);
      node.style.setProperty("--far", Math.min(1, Math.abs(i - pos)));
      node.inert = i != near;
    });
    [...holes.querySelectorAll(".hole")].forEach((node, i) => node.setAttribute("aria-selected", i == near));
  }

  /** Draws all of it anew, as `lookAll` found it. */
  function draw(next) {
    if (dragged || pressed) {
      late = next;
      return;
    }
    late = null;
    now = next;
    const page = tab => tab && [tab.id, addressOf(tab), tab.title, tab.active, tab.audible, tab.mutedInfo?.muted];
    const is = JSON.stringify([now.space.id, now.state.spaces, now.state.saved.length, now.state.spaces.map(({ id }) => [now.all[id].kept.map(one => page(one.tab)), now.all[id].tabs.map(page)])]);
    if (is == drawn) {
      return;
    }
    drawn = is;
    const { spaces } = now.state;
    const held = document.activeElement, focus = root.contains(held) || holes.contains(held) ? held.title : null;
    const scrolled = Object.fromEntries([...root.children].map(node => [node.dataset.id, node.querySelector(".tabs").scrollTop]));
    root.replaceChildren(...spaces.map(part));
    holes.replaceChildren(...spaces.map((space, i) => {
      const node = make("button", { type: "button", className: "hole", title: space.name, ariaLabel: space.name, draggable: i > 0 }, mark(space.icon));
      node.setAttribute("role", "tab");
      node.addEventListener("click", () => to(i));
      node.addEventListener("contextmenu", event => about(event, space));
      node.addEventListener("dragstart", () => { dragged = space.id; });
      node.addEventListener("dragend", () => { dragged = null; });
      node.addEventListener("dragover", event => dragged && event.preventDefault());
      node.addEventListener("drop", () => dragged && order(dragged, space.id).catch(tell));
      return node;
    }), button("plus", "New Space", () => edit(null)));
    paintParts();
    place(pos);
    spaces.forEach((space, i) => {
      root.children[i].dataset.id = space.id;
      root.children[i].querySelector(".tabs").scrollTop = scrolled[space.id] ?? 0;
    });
    holes.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
    if (focus) {
      [...root.querySelectorAll("button"), ...holes.children].find(node => node.title == focus)?.focus({ preventScroll: true });
    }
  }

  return { draw, place };
}
