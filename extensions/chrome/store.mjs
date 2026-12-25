/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What luno for Chrome remembers. Every change goes through a lock, as the sidebar, the new tab and the background all make them. */

const USUAL = {
  spaces: [{ id: "first", name: "Space", icon: "", colour: { h: 247, s: 0.6, n: 1 }, folder: "", kept: [] }], // the first holds every tab that is in no other
  saved: [],
  mode: "auto",
  tabs: "auto", // where Chrome has its tabs: "left", "top", or what the new tab finds out
  newtab: { blur: 6, sky: "night", tiles: true },
  font: "",
  keepsake: false,
  calendars: [],
  timer: null,
};

export async function load() {
  return { ...structuredClone(USUAL), ...(await chrome.storage.local.get("luno")).luno };
}

/** Where things are now: which group of tabs is which Space, the Space of each window, the open tab of each kept page, which tabs were heard, and whether Chrome's tabs stand on the left. */
export async function loadNow() {
  return { groups: {}, at: {}, links: {}, heard: [], beside: false, ...(await chrome.storage.session.get("now")).now };
}

/** Changes what is remembered. Not to be called from within another change. */
export function edit(change) {
  return navigator.locks.request("luno", async () => {
    const state = await load(), now = await loadNow();
    const before = [JSON.stringify(state), JSON.stringify(now)];
    const answer = await change(state, now);
    if (JSON.stringify(state) != before[0]) {
      await chrome.storage.local.set({ luno: state });
    }
    if (JSON.stringify(now) != before[1]) {
      await chrome.storage.session.set({ now });
    }
    return answer;
  });
}

/** Calls `heard` when any of it changes. */
export function changed(heard) {
  chrome.storage.onChanged.addListener(changes => {
    if (changes.luno || changes.now) {
      heard();
    }
  });
}
