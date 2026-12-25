/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Small helpers that every page of luno uses, and the colours of a Space. */

import { changed, load } from "./store.mjs";

export const $ = id => document.getElementById(id);
export const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
};

/** One of luno's own icons, in the colour of the words around it. */
export function icon(name) {
  const node = make("i", { className: "icon", ariaHidden: "true" });
  node.style.setProperty("--icon", `url("${chrome.runtime.getURL(`icons/${name}.svg`)}")`);
  return node;
}

export function button(name, title, action, ...more) {
  const node = make("button", { type: "button", title, ariaLabel: title }, icon(name), ...more);
  if (action) {
    node.addEventListener("click", action);
  }
  return node;
}

/** A Space's icon: one of luno's, or an emoji. */
export const mark = text => (/^[a-z][a-z\d-]*$/.test(text) ? icon(`spaces/${text}`) : text ? make("span", { className: "emoji", textContent: text }) : make("span", { className: "dot" }));

export function favicon(url) {
  const address = new URL(chrome.runtime.getURL("/_favicon/"));
  address.searchParams.set("pageUrl", url);
  address.searchParams.set("size", "32");
  return make("img", { className: "favicon", src: address.href, alt: "" });
}

export function paint({ h, s, n }, root = document.documentElement) {
  root.style.setProperty("--h", h);
  root.style.setProperty("--h2", n > 1 ? (h + 55) % 360 : h);
  root.style.setProperty("--h3", n > 2 ? (h + 305) % 360 : h);
  root.style.setProperty("--s", s);
}

/** Light or dark, and the person's font. */
export async function dress() {
  const { mode, font } = await load();
  document.documentElement.style.colorScheme = mode == "auto" ? "light dark" : mode;
  document.documentElement.dataset.mode = mode;
  dress.sheet?.remove();
  if (font) {
    const { fontFile } = await chrome.storage.local.get("fontFile");
    dress.sheet = make("style", { textContent: `@font-face { font-family: "Own"; src: url("${fontFile}"); font-weight: 100 900; }\n:root { --font: "Own", system-ui; }` });
    document.head.append(dress.sheet);
  }
}
document.documentElement.toggleAttribute("data-inside", parent != window); // in the window under the button, whose sky shows through
dress();
changed(dress);

/**
 * Scrolling right or left goes to the next Space or the one before; over `row`, where the Spaces are, up and down too.
 * One move of the fingers is one Space, however long it runs on.
 */
export function scrolling(row, go) {
  let sum = 0, done = false, still;
  const wait = () => {
    clearTimeout(still);
    still = setTimeout(() => { sum = 0; done = false; }, 160);
  };
  document.addEventListener("visibilitychange", () => { // the rest of the move that led here still arrives
    done = true;
    wait();
  });
  addEventListener("wheel", event => {
    const over = row.contains(event.target);
    const by = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey || over ? event.deltaY : 0;
    if (!by || event.ctrlKey || (event.target.closest?.("input, textarea, select") && !over)) {
      return;
    }
    event.preventDefault(); // Chrome would go back a page
    wait();
    sum += by * (event.deltaMode ? 30 : 1);
    if (!done && Math.abs(sum) >= 40) {
      done = true;
      go(Math.sign(sum));
    }
  }, { passive: false });
}

/** Lets `node` come in from the side that the person went to. */
export function slide(node, by) {
  if (by && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    node.animate([{ transform: `translateX(${by * 28}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 220, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
  }
}

/** A menu beside what was pressed: `[[words, action], …]`, with null for a line between. */
export function menu(event, lines) {
  event.preventDefault();
  event.stopPropagation();
  document.querySelector(".menu")?.remove();
  const box = make("div", { className: "menu", role: "menu", popover: "auto" }, ...lines.filter((line, i) => line !== undefined && !(line === null && !i)).map(line => {
    if (!line) {
      return make("hr");
    }
    const [words, action] = line;
    const node = make("button", { type: "button", role: "menuitem", textContent: words });
    node.addEventListener("click", () => {
      box.hidePopover();
      Promise.resolve(action()).catch(tell);
    });
    return node;
  }));
  document.body.append(box);
  box.addEventListener("toggle", ({ newState }) => newState == "closed" && box.remove());
  box.addEventListener("keydown", key => {
    const all = [...box.querySelectorAll("button")];
    const by = { ArrowDown: 1, ArrowUp: -1 }[key.key];
    if (by) {
      key.preventDefault();
      all[(all.indexOf(document.activeElement) + by + all.length) % all.length].focus();
    }
  });
  box.showPopover();
  const place = event.currentTarget.getBoundingClientRect();
  const [x, y] = event.type == "contextmenu" && event.clientX ? [event.clientX, event.clientY] : [place.left, place.bottom + 4];
  const { width, height } = box.getBoundingClientRect();
  box.style.left = `${Math.max(6, Math.min(x, innerWidth - width - 6))}px`;
  box.style.top = `${Math.max(6, Math.min(y, innerHeight - height - 6))}px`;
  box.querySelector("button")?.focus();
}

/** Says a problem in a line at the bottom. */
export function tell(problem) {
  console.warn(problem);
  document.querySelector(".tell")?.remove();
  const line = make("p", { className: "tell", role: "alert", textContent: problem.message ?? String(problem) });
  document.body.append(line);
  setTimeout(() => line.remove(), 6000);
}
