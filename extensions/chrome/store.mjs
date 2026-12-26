/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What luno for Chrome remembers. Every change goes through a lock, as the player, the new tab and the background all make them. */

const USUAL = {
  spaces: [{ id: "first", name: "Space", icon: "", colour: { h: 247, s: 0.6, n: 1 }, folder: "", kept: [] }], // the first holds every tab that is in no other
  saved: [],
  mode: "auto",
  waiting: { room: null, tabs: [] }, // the window with the tabs of the Spaces that are not in front, and whose they are
  shown: {}, // the Space of each window once more: Chrome forgets the other list, and closes luno's pages, when luno is updated
  tabs: "tint", // what tabs are made of: "glass", "tint" or "metal"
  tabWidth: 230, // of a tab where all Spaces are over the page
  newtab: { blur: 6, sky: "night", tiles: true },
  font: "",
  keepsake: false,
  calendars: [],
  timer: null,
};

export async function load() {
  return { ...structuredClone(USUAL), ...(await chrome.storage.local.get("luno")).luno };
}

/** Where things are now: the Space of each window and the tab it showed last, the open tab of each kept page, and which tabs were heard. */
export async function loadNow() {
  return { at: {}, last: {}, links: {}, heard: [], ...(await chrome.storage.session.get("now")).now };
}

/** Changes what is remembered. Not to be called from within another change. */
export function edit(change) {
  return navigator.locks.request("luno", async () => {
    const state = await load(), now = await loadNow();
    const before = [JSON.stringify(state), JSON.stringify(now)];
    const answer = await change(state, now);
    if (Object.keys(now.at).length) {
      state.shown = { ...now.at };
    }
    if (JSON.stringify(state) != before[0]) {
      await chrome.storage.local.set({ luno: state });
    }
    if (JSON.stringify(now) != before[1]) {
      await chrome.storage.session.set({ now });
    }
    return answer;
  });
}

/** Runs `work`. A window may close while luno looks at it: then it looks once more, at the windows that are left. */
export async function steady(work, more = 5) {
  try {
    await work();
  } catch (e) {
    if (!more || !/^No (window|tab) with id/.test(e.message)) {
      console.error(e);
      return;
    }
    await new Promise(done => setTimeout(done, 80));
    await steady(work, more - 1);
  }
}

/** Calls `heard` when any of it changes. */
export function changed(heard) {
  chrome.storage.onChanged.addListener(changes => {
    if (changes.luno || changes.now) {
      heard();
    }
  });
}
