/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Keepsake in Chrome: the texts copied on web pages, once the person turns it on. What a text is, and how it can be changed, is luno's own code (clip.mjs). */

import { kindOf } from "./clip.mjs";
import { edit, load } from "./store.mjs";

const MOST = 200, LONGEST = 100_000;
const SCRIPT = { id: "keepsake", js: ["copy.js"], matches: ["http://*/*", "https://*/*"], allFrames: true, matchOriginAsFallback: true, runAt: "document_start" };

export async function items() {
  const { copied = [] } = await chrome.storage.local.get("copied");
  return copied.sort((a, b) => b.pinned - a.pinned || b.at - a.at);
}

const change = how => navigator.locks.request("copied", async () => chrome.storage.local.set({ copied: how(await items()) }));

export async function remember(text) {
  if (!(await load()).keepsake || !text.trim() || text.length > LONGEST) {
    return;
  }
  await change(all => {
    const same = all.find(item => item.text == text) ?? { id: crypto.randomUUID(), kind: kindOf(text), text, pinned: false };
    const rest = all.filter(item => item != same);
    const loose = new Set(rest.filter(item => !item.pinned).slice(0, MOST - 1));
    return [{ ...same, at: Date.now() }, ...rest.filter(item => item.pinned || loose.has(item))];
  });
}

export const pin = id => change(all => all.map(item => (item.id == id ? { ...item, pinned: !item.pinned } : item)));
export const drop = id => change(all => all.filter(item => item.id != id));
export const clear = () => change(all => all.filter(item => item.pinned));

export async function turn(on) {
  await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }).catch(() => {}); // it was not there
  if (on) {
    await chrome.scripting.registerContentScripts([SCRIPT]);
    for (const { id } of await chrome.tabs.query({ url: SCRIPT.matches, discarded: false })) { // the pages that are open already
      chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, files: SCRIPT.js }).catch(() => {}); // Chrome keeps some for itself
    }
  }
  await edit(state => { state.keepsake = on; });
}
