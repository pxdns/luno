/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Spaces in Chrome. A window's row of tabs shows one Space, and only its tabs. A swipe goes from one to the
 * next (swipe.mjs, deck.mjs), and then that one's tabs take the place of these. Chrome cannot hide tabs, so the others wait in a
 * minimised window of their own, as they are. Pinned tabs are the Essentials. The person's own groups are never changed.
 */

import { edit, load, loadNow } from "./store.mjs";

export const NEW_TAB = chrome.runtime.getURL("newtab.html");
// Up to 1.0.3 every other Space was a tab of its own in the row, its door. An update takes them away.
const DOOR = chrome.runtime.getURL("space.html#"), WAITING = chrome.runtime.getURL("waiting.html");
const isNew = url => !url || url == NEW_TAB || /^(chrome|edge|brave):\/\/newtab/.test(url);
export const addressOf = tab => tab.pendingUrl || tab.url || "";
const isPage = url => /^(https?|file):/.test(url);
const isDoor = tab => addressOf(tab).startsWith(DOOR);
const isOwn = tab => !tab.pinned && !isDoor(tab) && addressOf(tab) != WAITING;

/** Chrome changes no tabs while one is held with the mouse, and a press on a tab is already that. */
async function act(change) {
  for (let i = 0; ; i++) {
    try {
      return await change();
    } catch (e) {
      if (i == 60 || !/cannot be edited right now/.test(e.message)) {
        throw e;
      }
      await new Promise(done => setTimeout(done, 50));
    }
  }
}

// ---- which tab is in which Space ----

/**
 * An earlier version pinned the first page of the window where tabs wait. Chrome opens pinned tabs again at every start,
 * in whichever window comes first: there it says nothing about the tabs beside it.
 */
const isStray = (page, all, state) => page.pinned && all.some(tab => tab.windowId == page.windowId && tab.id != page.id)
  && !all.some(tab => tab.windowId == page.windowId && isOwn(tab) && isPage(addressOf(tab)) && state.waiting.tabs.some(one => one.url == addressOf(tab)));

/** The windows where tabs wait. There is one, or none; more only for a moment after Chrome has opened its windows again. */
async function rooms(state) {
  const all = await chrome.tabs.query({ windowType: "normal" });
  const found = new Set(all.filter(tab => addressOf(tab) == WAITING && !isStray(tab, all, state)).map(tab => tab.windowId));
  if (!found.size && all.some(tab => tab.windowId == state.waiting.room && state.waiting.tabs.some(one => one.id == tab.id && one.url == addressOf(tab)))) {
    const room = await chrome.windows.get(state.waiting.room);
    if (room.state == "minimized") { // its first page is gone, as after an update of the extension
      found.add(room.id);
    }
  } else if (!found.size && !all.some(tab => tab.windowId == state.waiting.room)) { // Chrome has started anew, and that page is gone
    const pages = state.waiting.tabs.map(one => one.url).filter(isPage);
    for (const id of pages.length ? new Set(all.map(tab => tab.windowId)) : []) {
      const here = all.filter(tab => tab.windowId == id).map(addressOf).filter(isPage);
      if (!found.size && pages.every(url => here.includes(url)) && here.every(url => pages.includes(url))) {
        found.add(id);
      }
    }
  }
  return [...found];
}

/** The waiting tabs, each with its Space. Chrome numbers its tabs anew at every start; then they are known by their addresses. */
async function waiting(state) {
  const found = await rooms(state);
  const tabs = (await chrome.tabs.query({ windowType: "normal" })).filter(tab => found.includes(tab.windowId) && isOwn(tab));
  const left = [...state.waiting.tabs];
  const take = fits => {
    const i = left.findIndex(fits);
    return i < 0 ? undefined : left.splice(i, 1)[0].space;
  };
  const known = new Map();
  for (const fits of [tab => one => one.id == tab.id && one.url == addressOf(tab), tab => one => one.url == addressOf(tab), tab => one => one.id == tab.id]) {
    for (const tab of tabs) {
      known.set(tab.id, known.get(tab.id) ?? take(fits(tab)));
    }
  }
  return tabs.map(tab => {
    const id = known.get(tab.id) ?? known.get(tab.openerTabId);
    return { tab, space: state.spaces.some(space => space.id == id) ? id : state.spaces[0].id };
  });
}

const note = (state, room, list) => {
  state.waiting = { room, tabs: list.map(({ tab, space }) => ({ id: tab.id, url: addressOf(tab), space })) };
};

/** The Space that a window shows: after a new start, the one that has no door there; after an update of luno there are no doors. */
function shownIn(windowId, tabs, state, now) {
  const has = id => state.spaces.some(space => space.id == id);
  if (has(now.at[windowId])) {
    return now.at[windowId];
  }
  const doors = tabs.filter(isDoor).map(tab => addressOf(tab).slice(DOOR.length));
  if (doors.length) {
    return (state.spaces.find(space => !doors.includes(space.id)) ?? state.spaces[0]).id;
  }
  if (has(state.shown[windowId])) {
    return state.shown[windowId];
  }
  // The first versions did not note it. The Space in front is one without tabs that wait.
  const first = !Object.keys(state.shown).length && state.waiting.tabs.length;
  return (first && state.spaces.find(space => !state.waiting.tabs.some(one => one.space == space.id)) || state.spaces[0]).id;
}

const inWindow = windowId => chrome.tabs.query({ windowId });

async function spaceOf(tab, state, now) {
  return (await waiting(state)).find(one => one.tab.id == tab.id)?.space ?? shownIn(tab.windowId, await inWindow(tab.windowId), state, now);
}

/** The windows that a person looks at. */
async function windows(state) {
  const found = await rooms(state);
  return (await chrome.windows.getAll({ windowTypes: ["normal"] })).filter(one => !found.includes(one.id) && !one.incognito).map(one => one.id);
}

// ---- moving them ----

/** Moves tabs to the end of another window. A group of the person's that goes whole stays a group. */
async function carry(tabs, windowId) {
  const done = new Set();
  for (const tab of tabs) {
    if (done.has(tab.id)) {
      continue;
    }
    const group = tab.groupId == -1 ? [] : await chrome.tabs.query({ groupId: tab.groupId });
    if (group.length && group.every(one => tabs.some(other => other.id == one.id))) {
      await act(() => chrome.tabGroups.move(tab.groupId, { windowId, index: -1 }));
      group.forEach(one => done.add(one.id));
    } else {
      await act(() => chrome.tabs.move(tab.id, { windowId, index: -1 }));
      done.add(tab.id);
    }
  }
}

async function room(state) {
  const [found] = await rooms(state);
  if (found !== undefined) {
    return found;
  }
  const made = await chrome.windows.create({ url: WAITING, state: "minimized", focused: false });
  return made.id;
}

/** Puts tabs away for a Space. */
async function putAway(tabs, id, state) {
  if (!tabs.length) {
    return;
  }
  const list = await waiting(state);
  const place = await room(state);
  await carry(tabs, place);
  note(state, place, [...list.filter(one => !tabs.some(tab => tab.id == one.tab.id)), ...tabs.map(tab => ({ tab, space: id }))]);
}

/** Takes the doors of an earlier version out of a window, once they have told which Space is in front. */
async function withoutDoors(windowId, state, now) {
  const tabs = await inWindow(windowId), doors = tabs.filter(isDoor);
  if (doors.length) {
    now.at[windowId] = shownIn(windowId, tabs, state, now);
    if (tabs.length == doors.length) {
      await act(() => chrome.tabs.create({ windowId, active: true }));
    }
    await act(() => chrome.tabs.remove(doors.map(tab => tab.id)));
  }
}

const lately = tabs => [...tabs].sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];

/** Goes to the tab of this window that was used last, or to a new one. */
async function front(windowId, state, now) {
  const own = lately((await inWindow(windowId)).filter(isOwn));
  const tab = own ? await act(() => chrome.tabs.update(own.id, { active: true })) : await act(() => chrome.tabs.create({ windowId, active: true }));
  now.last[windowId] = tab.id;
}

/** Puts the tabs of a Space in the place of these. The tab `along`, a new tab on which somebody swipes, stays in front and comes with them. */
async function show(windowId, id, state, now, along) {
  const tabs = await inWindow(windowId);
  const from = shownIn(windowId, tabs, state, now);
  if (from == id) {
    if (!tabs.some(tab => tab.active && !isDoor(tab))) {
      await front(windowId, state, now);
    }
    return;
  }
  const list = await waiting(state);
  const coming = list.filter(one => one.space == id).map(one => one.tab);
  if (!coming.length) {
    for (const other of await windows(state)) {
      if (other != windowId && shownIn(other, await inWindow(other), state, now) == id) { // it is open in another window
        await front(windowId, state, now);
        await chrome.windows.update(other, { focused: true });
        return;
      }
    }
  }
  const companion = tabs.find(tab => tab.id == along && tab.active && !tab.pinned && isNew(addressOf(tab)));
  const going = tabs.filter(tab => isOwn(tab) && tab != companion);
  now.at[windowId] = id;
  // First the new tabs, then the old ones away: a window without tabs would close.
  let next = companion ?? lately(coming);
  if (coming.length) {
    await carry(coming, windowId);
    note(state, state.waiting.room, list.filter(one => one.space != id));
  }
  if (companion) { // it takes the place of the empty ones there
    await act(() => chrome.tabs.remove(coming.filter(tab => isNew(addressOf(tab))).map(tab => tab.id)));
    await act(() => chrome.tabs.move(companion.id, { index: -1 }));
    await act(() => chrome.tabs.update(companion.id, { active: true })); // one that was in front where it waited came to the front here
  } else if (next) {
    await act(() => chrome.tabs.update(next.id, { active: true }));
  } else {
    next = await act(() => chrome.tabs.create({ windowId, active: true }));
  }
  now.last[windowId] = next.id;
  await putAway(going, from, state);
  await withoutDoors(windowId, state, now);
}

/** After a crash Chrome may open fewer of the waiting tabs than there were. luno noted them, and opens the rest again. */
async function again(state) {
  const noted = state.waiting.tabs, [place] = await rooms(state);
  const known = new Set((await chrome.tabs.query({})).map(tab => tab.id));
  if (place === undefined || noted.some(one => known.has(one.id))) { // only luno has started anew
    return;
  }
  const here = (await inWindow(place)).filter(isOwn), urls = here.map(addressOf), gone = [];
  for (const one of noted) {
    const i = urls.indexOf(one.url);
    if (i >= 0) {
      urls.splice(i, 1);
    } else if (isPage(one.url)) {
      gone.push(one);
    }
  }
  const list = await waiting(state), short = noted.length - here.length;
  for (const { url, space } of short > 0 ? gone.slice(0, short) : []) {
    list.push({ tab: await act(() => chrome.tabs.create({ windowId: place, url, active: false })), space });
  }
  note(state, place, list);
}

/** Puts everything in order: one window for what waits, and none if nothing does. */
async function arrange(state, now) {
  if (!now.whole) { // the first time since Chrome was opened
    now.whole = true;
    await again(state);
  }
  const found = await rooms(state), seen = await windows(state);
  if (found.length) {
    const list = await waiting(state);
    for (const tab of (await chrome.tabs.query({ windowType: "normal" })).filter(tab => found.includes(tab.windowId) && isDoor(tab))) {
      await act(() => chrome.tabs.remove(tab.id));
    }
    if (state.spaces.length == 1 && seen.length && list.length) {
      await carry(list.map(one => one.tab), seen[0]);
      list.length = 0;
    }
    if (found.length > 1) {
      await carry(list.map(one => one.tab).filter(tab => tab.windowId != found[0]), found[0]);
    }
    for (const id of list.length ? found.slice(1) : seen.length ? found : []) {
      await chrome.windows.remove(id).catch(() => {});
    }
    note(state, list.length ? found[0] : null, list);
    if (list.length && !(await inWindow(found[0])).some(tab => addressOf(tab) == WAITING)) { // an update closes it, and it is the sign of this window
      await act(() => chrome.tabs.create({ windowId: found[0], url: WAITING, index: 0, active: false }));
    }
  }
  for (const id of seen) {
    await withoutDoors(id, state, now);
  }
}

// ---- what happens in Chrome ----

export const tidy = () => edit(arrange);

/** Chrome has opened windows, maybe those of last time: each has its Space again, and the one where tabs wait is minimised. */
export const start = () => edit(async (state, now) => {
  const all = await chrome.tabs.query({});
  for (const page of all.filter(tab => tab.pinned && addressOf(tab) == WAITING)) {
    if (isStray(page, all, state)) {
      await act(() => chrome.tabs.remove(page.id));
      if ((await chrome.windows.get(page.windowId)).state == "minimized") { // that version took it for the one where tabs wait
        await chrome.windows.update(page.windowId, { state: "normal", focused: true });
      }
    } else {
      await act(() => chrome.tabs.update(page.id, { pinned: false }));
    }
  }
  // Chrome numbers its windows anew at every start, in the same order.
  const seen = await windows(state), last = Object.values(state.shown);
  if (!seen.some(id => now.at[id] || state.shown[id])) {
    for (const [i, id] of seen.entries()) {
      if (last[i] && !(await inWindow(id)).some(isDoor)) {
        now.at[id] = last[i];
      }
    }
  }
  await arrange(state, now);
  for (const id of await rooms(state)) {
    await chrome.windows.update(id, { state: "minimized" });
  }
  for (const id of await windows(state)) {
    const space = shownIn(id, await inWindow(id), state, now);
    await show(id, space, state, now);
    now.at[id] = space;
  }
});

/** The person went to a tab: it is the one to come back to. */
export const looked = tabId => edit(async (state, now) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.active && !isDoor(tab) && !(await rooms(state)).includes(tab.windowId)) {
    now.last[tab.windowId] = tab.id;
  }
});

export const closed = windowId => edit(async (state, now) => {
  delete now.at[windowId];
  delete now.last[windowId];
  await arrange(state, now);
});

/** The first version made a group of each Space. */
export const fromGroups = () => edit(async (state, now) => {
  if (state.spaces.length > 1 && !state.waiting.tabs.length) {
    for (const group of await chrome.tabGroups.query({})) {
      const space = state.spaces.find(one => one.name == group.title);
      const tabs = space ? await chrome.tabs.query({ groupId: group.id }) : [];
      if (tabs.length) {
        await act(() => chrome.tabs.ungroup(tabs.map(tab => tab.id)));
        const at = shownIn(group.windowId, await inWindow(group.windowId), state, now);
        if (space.id != at) {
          if (tabs.some(tab => tab.active)) {
            await act(() => chrome.tabs.create({ windowId: group.windowId, active: true }));
          }
          await putAway(tabs, space.id, state);
        }
      }
    }
  }
  await arrange(state, now);
});

// ---- what the player shows ----

export async function look(windowId) {
  const state = await load(), now = await loadNow();
  const all = await inWindow(windowId);
  const id = shownIn(windowId, all, state, now);
  const space = state.spaces.find(one => one.id == id);
  const here = all.filter(isOwn);
  const used = new Set();
  const kept = space.kept.map(page => {
    const free = tab => tab && !used.has(tab.id);
    const own = here.find(tab => tab.id == now.links[page.id]) ?? here.find(tab => free(tab) && !Object.values(now.links).includes(tab.id) && addressOf(tab) == page.url);
    if (own) {
      used.add(own.id);
    }
    return { ...page, tab: own };
  });
  return { state, space, active: all.find(tab => tab.active), kept, tabs: here.filter(tab => !used.has(tab.id)) };
}

/** All the Spaces side by side, each with its tabs: those of the one in front, and those that wait. */
export async function lookAll(windowId) {
  const front = await look(windowId);
  const away = await waiting(front.state);
  const all = Object.fromEntries(front.state.spaces.map(space => {
    const tabs = away.filter(one => one.space == space.id).map(one => one.tab);
    const kept = space.kept.map(page => ({ ...page, tab: tabs.find(tab => addressOf(tab) == page.url) }));
    return [space.id, { kept, tabs: tabs.filter(tab => !kept.some(page => page.tab == tab)) }];
  }));
  all[front.space.id] = { kept: front.kept, tabs: front.tabs };
  return { ...front, all };
}

// ---- what a person does ----

const tasks = {};

/** These all run in the background, wherever they are asked for: a page may close, or Chrome may slow it down, halfway. */
function task(name, run) {
  tasks[name] = run;
  return globalThis.document ? async (...all) => {
    const { problem, value } = await chrome.runtime.sendMessage({ what: "luno:space", name, all });
    if (problem) {
      throw new Error(problem);
    }
    return value;
  } : run;
}

export const run = async ({ name, all }) => {
  try {
    return { value: await tasks[name](...all) };
  } catch (e) {
    return { problem: e.message };
  }
};

export const go = task("go", (windowId, id, along) => edit((state, now) => show(windowId, id, state, now, along)));

/** The Space after the one in front, or before it, round and round. */
export const step = task("step", (windowId, by) => edit(async (state, now) => {
  const { spaces } = state;
  const at = shownIn(windowId, await inWindow(windowId), state, now);
  const i = spaces.findIndex(space => space.id == at);
  await show(windowId, spaces[(i + by + spaces.length) % spaces.length].id, state, now);
}));

/** Goes to a tab wherever it is. One that waits brings its Space to `windowId`, or to the window used last. */
export const reveal = task("reveal", (tabId, windowId) => edit(async (state, now) => {
  const away = (await waiting(state)).find(one => one.tab.id == tabId);
  if (away) {
    const seen = await windows(state);
    const last = await chrome.windows.getLastFocused().catch(() => null);
    await show([windowId, last?.id, seen[0]].find(id => seen.includes(id)), away.space, state, now);
  }
  const tab = await act(() => chrome.tabs.update(tabId, { active: true }));
  now.last[tab.windowId] = tab.id;
  await chrome.windows.update(tab.windowId, { focused: true });
}));

const free = (name, state, own) => {
  const base = name.trim().slice(0, 40) || "Space";
  let is = base;
  for (let n = 2; state.spaces.some(space => space.id != own && space.name == is); n++) {
    is = `${base} ${n}`;
  }
  return is;
};

/** A folder inside Downloads, as Chrome lets extensions choose no other. */
const folder = text => String(text ?? "").split(/[\\/]+/).map(part => part.replace(/[<>:"|?*\x00-\x1f]/g, "").replace(/^[\s.]+|[\s.]+$/g, "")).filter(Boolean).join("/").slice(0, 120);

export const create = task("create", (windowId, { name, icon, colour, folder: place }) => edit(async (state, now) => {
  const space = { id: crypto.randomUUID(), name: free(name, state), icon, colour, folder: folder(place), kept: [] };
  state.spaces.push(space);
  now.at[windowId] ??= state.spaces[0].id;
  await show(windowId, space.id, state, now);
  await arrange(state, now);
  return space.id;
}));

export const alter = task("alter", (id, { name, icon, colour, folder: place }) => edit(state => {
  const space = state.spaces.find(one => one.id == id);
  Object.assign(space, { name: free(name ?? space.name, state, id), icon: icon ?? space.icon, colour: colour ?? space.colour, folder: folder(place ?? space.folder) });
}));

export const order = task("order", (id, before) => edit(async (state, now) => {
  const [first, ...rest] = state.spaces;
  const moving = rest.find(space => space.id == id);
  if (moving) {
    const others = rest.filter(space => space != moving);
    const at = others.findIndex(space => space.id == before);
    others.splice(at < 0 ? others.length : at, 0, moving);
    state.spaces = [first, ...others];
    await arrange(state, now);
  }
}));

/** Every tab of a Space, in front or waiting. */
async function tabsOf(id, state, now) {
  const tabs = (await waiting(state)).filter(one => one.space == id).map(one => one.tab);
  for (const windowId of await windows(state)) {
    const here = await inWindow(windowId);
    if (shownIn(windowId, here, state, now) == id) {
      tabs.push(...here.filter(isOwn));
    }
  }
  return tabs;
}

function copyOf(space, tabs, archived) {
  const pages = tabs.map(tab => ({ url: addressOf(tab), title: tab.title })).filter(page => isPage(page.url));
  const { name, icon, colour, folder: place, kept } = space;
  return { id: crypto.randomUUID(), at: Date.now(), archived, name, icon, colour, folder: place, kept, tabs: pages };
}

/** Keeps a copy of a Space as it is now. Putting it away also closes it, which the first Space cannot be. */
export const save = task("save", (id, away = false) => edit(async (state, now) => {
  const space = state.spaces.find(one => one.id == id);
  if (away && space == state.spaces[0]) {
    throw new Error("The first Space has to stay.");
  }
  const tabs = await tabsOf(id, state, now);
  state.saved.unshift(copyOf(space, tabs, away));
  if (away) {
    await end(space, tabs, state, now);
  }
}));

export const remove = task("remove", id => edit(async (state, now) => {
  const space = state.spaces.find(one => one.id == id);
  if (space && space != state.spaces[0]) {
    await end(space, await tabsOf(id, state, now), state, now);
  }
}));

async function end(space, tabs, state, now) {
  for (const windowId of await windows(state)) {
    if (shownIn(windowId, await inWindow(windowId), state, now) == space.id) {
      await show(windowId, state.spaces[0].id, state, now); // first, so that no window closes with its last tab
    }
  }
  await act(() => chrome.tabs.remove(tabs.map(tab => tab.id)));
  state.spaces = state.spaces.filter(one => one != space);
  await arrange(state, now);
}

export const reopen = task("reopen", (windowId, id) => edit(async (state, now) => {
  const entry = state.saved.find(one => one.id == id);
  const space = { id: crypto.randomUUID(), name: free(entry.name, state), icon: entry.icon, colour: entry.colour, folder: entry.folder, kept: entry.kept.map(page => ({ ...page, id: crypto.randomUUID() })) };
  state.spaces.push(space);
  const list = await waiting(state);
  const place = entry.tabs.length ? await room(state) : null;
  for (const { url } of entry.tabs) {
    const tab = await chrome.tabs.create({ windowId: place, url, active: false }).catch(() => null); // an address that Chrome opens for no extension
    if (tab) {
      list.push({ tab: { ...tab, url }, space: space.id });
    }
  }
  if (place !== null) {
    note(state, place, list);
  }
  await show(windowId, space.id, state, now);
  await arrange(state, now);
  if (entry.archived) {
    state.saved = state.saved.filter(one => one != entry);
  }
}));

export const forget = id => edit(state => { state.saved = state.saved.filter(one => one.id != id); });

// ---- tabs ----

export const moveTab = task("moveTab", (tabId, id) => edit(async (state, now) => {
  const tab = await chrome.tabs.get(tabId);
  const from = await spaceOf(tab, state, now);
  if (tab.pinned) {
    await chrome.tabs.update(tabId, { pinned: false });
  }
  if (from == id) {
    return;
  }
  if (tab.active) { // it comes along to its new Space
    await show(tab.windowId, id, state, now);
    await carry([await chrome.tabs.get(tabId)], tab.windowId);
    await act(() => chrome.tabs.update(tabId, { active: true }));
    now.last[tab.windowId] = tabId;
  } else {
    await putAway([await chrome.tabs.get(tabId)], id, state);
  }
  await arrange(state, now);
}));

/** Keeps a page in its Space: it stays in the list when its tab is closed. */
export const keep = tabId => edit(async (state, now) => {
  const tab = await chrome.tabs.get(tabId);
  if (!isPage(addressOf(tab))) {
    throw new Error("Only web pages can be kept.");
  }
  if (tab.pinned) {
    await chrome.tabs.update(tabId, { pinned: false });
  }
  const at = await spaceOf(tab, state, now);
  const page = { id: crypto.randomUUID(), url: addressOf(tab), title: tab.title };
  state.spaces.find(space => space.id == at).kept.push(page);
  now.links[page.id] = tabId;
});

export const unkeep = pageId => edit((state, now) => {
  for (const space of state.spaces) {
    space.kept = space.kept.filter(page => page.id != pageId);
  }
  delete now.links[pageId];
});

export const openKept = task("openKept", (windowId, page) => edit(async (state, now) => {
  if (page.tab) {
    now.links[page.id] = page.tab.id;
    await act(() => chrome.tabs.update(page.tab.id, { active: true }));
    return;
  }
  const tab = await chrome.tabs.create({ windowId, url: page.url });
  now.links[page.id] = tab.id;
}));

/** The folder in Downloads of the Space that a window shows. */
export async function folderOf(windowId) {
  const state = await load(), now = await loadNow();
  const id = shownIn(windowId, await inWindow(windowId), state, now);
  return state.spaces.find(space => space.id == id).folder;
}

export { isNew, isPage };
