/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno's search: open tabs, Spaces, bookmarks, what was visited, luno's own places, or the web with the person's search engine. */

import { favicon, icon, make, mark } from "./parts.mjs";
import { load } from "./store.mjs";
import { go } from "./spaces.mjs";

export const PLACES = { Lull: ["lull.html", "leaf"], Keepsake: ["keepsake.html", "clipboard"], "Filter lists": ["dashboard.html", "security"], "Saved Spaces": ["settings.html#saved", "library"], Settings: ["settings.html", "settings"] };

/** The address that the words are, or null when they are to be searched for. */
export function address(words) {
  const text = words.trim();
  if (/^https?:\/\/\S+$/i.test(text)) {
    return URL.parse(text)?.href ?? null;
  }
  if (/^(localhost|[\w-]+(\.[\w-]+)*\.[a-z]{2,}|\d{1,3}(\.\d{1,3}){3}|\[[\da-f:]+\])(:\d+)?([/?#]\S*)?$/i.test(text)) {
    return URL.parse(`${/^(localhost|\d|\[)/.test(text) ? "http" : "https"}://${text}`)?.href ?? null;
  }
  return null;
}

/** Where a page opens: in this tab if it is a new one, else in one of its own. */
async function visit(windowId, url, here) {
  await (here ? chrome.tabs.update({ url }) : chrome.tabs.create({ windowId, url }));
}

export async function find(words, windowId, here) {
  const text = words.trim();
  if (!text) {
    return [];
  }
  const parts = text.toLowerCase().split(/\s+/);
  const fits = (...all) => parts.every(part => all.join(" ").toLowerCase().includes(part));
  const url = address(text);
  const list = [url
    ? { draw: () => icon("globe"), text: url.replace(/^https?:\/\//, "").replace(/\/$/, ""), about: "Open", run: () => visit(windowId, url, here) }
    : { draw: () => icon("search-glass"), text, about: "Search the web", run: () => chrome.search.query({ text, ...(here ? { disposition: "CURRENT_TAB" } : { disposition: "NEW_TAB" }) }) }];
  const seen = new Set();
  for (const tab of (await chrome.tabs.query({ windowType: "normal" })).filter(tab => fits(tab.title, tab.url) && !tab.url.startsWith(chrome.runtime.getURL(""))).slice(0, 5)) {
    seen.add(tab.url);
    list.push({ draw: () => favicon(tab.url), text: tab.title, about: "Open tab", run: async () => {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } });
  }
  const { spaces } = await load();
  list.push(...spaces.filter(({ name }) => fits(name)).map(({ id, name, icon: drawn }) => ({ draw: () => mark(drawn), text: name, about: "Space", run: () => go(windowId, id) })));
  list.push(...Object.entries(PLACES).filter(([name]) => fits(name)).map(([name, [page, drawn]]) => ({ draw: () => icon(drawn), text: name, about: "luno", run: () => visit(windowId, chrome.runtime.getURL(page), here) })));
  const pages = [...(await chrome.bookmarks.search(text)).filter(one => one.url).slice(0, 6).map(one => [one, "Bookmark"]), ...(await chrome.history.search({ text, maxResults: 12 })).map(one => [one, "Visited"])];
  for (const [{ url: page, title }, about] of pages) {
    if (/^https?:/.test(page) && !seen.has(page) && list.length < 14) {
      seen.add(page);
      list.push({ draw: () => favicon(page), text: title || page, about, run: () => visit(windowId, page, here) });
    }
  }
  return list;
}

/** Joins a field and a list: what is typed is looked for, arrows choose and Enter opens. */
export function searching(field, list, { windowId, here = false, shown }) {
  let found = [], chosen = 0, turn = 0;
  const choose = i => {
    chosen = (i + found.length) % found.length;
    [...list.children].forEach((node, n) => node.setAttribute("aria-selected", n == chosen));
    field.setAttribute("aria-activedescendant", list.children[chosen].id);
    list.children[chosen].scrollIntoView({ block: "nearest" });
  };
  const run = async one => {
    field.value = "";
    look();
    await one.run();
  };
  async function look() {
    const mine = ++turn;
    const next = await find(field.value, windowId, here);
    if (mine != turn) {
      return;
    }
    found = next;
    list.replaceChildren(...found.map((one, i) => {
      const node = make("li", { id: `found-${i}` }, one.draw(), make("span", { textContent: one.text }), make("small", { textContent: one.about }));
      node.setAttribute("role", "option");
      node.addEventListener("mousemove", () => chosen != i && choose(i));
      node.addEventListener("click", () => run(one));
      return node;
    }));
    shown(!!found.length);
    if (found.length) {
      choose(0);
    } else {
      field.removeAttribute("aria-activedescendant");
    }
  }
  field.addEventListener("input", look);
  field.addEventListener("keydown", async event => {
    if (event.key == "Escape" && field.value) {
      event.preventDefault();
      field.value = "";
      look();
    } else if (found.length && (event.key == "ArrowDown" || event.key == "ArrowUp")) {
      event.preventDefault();
      choose(chosen + (event.key == "ArrowDown" ? 1 : -1));
    } else if (event.key == "Enter" && !event.isComposing && field.value.trim()) {
      event.preventDefault();
      await run((await find(field.value, windowId, here))[found.length ? chosen : 0] ?? found[0]); // Enter may come before the list does
    }
  });
}
