/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Spaces in Chrome. Each is a group of tabs, folded away while another one is in front, so they stand where
 * Chrome has its tabs: along the top, or down the left with vertical tabs. As long as there is only one Space,
 * nothing is grouped. The first one also has every tab that is in no group of luno's. Pinned tabs are the Essentials.
 */

import { edit, load, loadNow } from "./store.mjs";

export const NEW_TAB = chrome.runtime.getURL("newtab.html");
const isNew = url => !url || url == NEW_TAB || /^(chrome|edge|brave):\/\/newtab/.test(url);
export const addressOf = tab => tab.pendingUrl || tab.url || "";
const isPage = url => /^(https?|file):/.test(url);
const GROUPS = { red: 25, orange: 60, yellow: 95, green: 150, cyan: 200, blue: 257, purple: 300, pink: 350 };

function nearest({ h, s }) {
  const away = hue => Math.min(Math.abs(hue - h), 360 - Math.abs(hue - h));
  return s < 0.15 ? "grey" : Object.entries(GROUPS).sort((a, b) => away(a[1]) - away(b[1]))[0][0];
}

/** Chrome numbers its groups anew at every start; then they are known by their names. */
async function match(state, now) {
  const groups = await chrome.tabGroups.query({});
  for (const id of Object.keys(now.groups)) {
    if (!groups.some(group => group.id == id) || !state.spaces.some(space => space.id == now.groups[id])) {
      delete now.groups[id];
    }
  }
  for (const { id, title, windowId } of groups) {
    const space = !now.groups[id] && title && state.spaces.length > 1 && state.spaces.find(one => one.name == title);
    if (space && !groups.some(other => other.windowId == windowId && now.groups[other.id] == space.id)) {
      now.groups[id] = space.id;
    }
  }
}

const spaceOf = (tab, state, now) => now.groups[tab.groupId] ?? state.spaces[0].id;
const groupIn = async (windowId, id, now) => (await chrome.tabGroups.query({ windowId })).find(group => now.groups[group.id] == id)?.id;

/** Puts tabs of one window into a Space. */
async function put(tabIds, windowId, id, state, now) {
  if (!tabIds.length) {
    return;
  }
  if (state.spaces.length == 1) {
    await chrome.tabs.ungroup(tabIds);
    return;
  }
  const there = await groupIn(windowId, id, now);
  if (there !== undefined) {
    await chrome.tabs.group({ tabIds, groupId: there });
    return;
  }
  const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
  now.groups[groupId] = id;
  const { name, colour } = state.spaces.find(space => space.id == id);
  await chrome.tabGroups.update(groupId, { title: name, color: nearest(colour), collapsed: false });
}

/** With a second Space the first one gets a group too; with the last one it goes again. The person's own groups stay as they are. */
async function gather(state, now) {
  const loose = (await chrome.tabs.query({ windowType: "normal" })).filter(tab => !tab.pinned && (state.spaces.length == 1 ? now.groups[tab.groupId] : tab.groupId == -1));
  for (const windowId of new Set(loose.map(tab => tab.windowId))) {
    await put(loose.filter(tab => tab.windowId == windowId).map(tab => tab.id), windowId, state.spaces[0].id, state, now);
  }
}

async function fold(windowId, id, now) {
  for (const group of await chrome.tabGroups.query({ windowId })) {
    if (now.groups[group.id] && group.collapsed != (now.groups[group.id] != id)) {
      await chrome.tabGroups.update(group.id, { collapsed: now.groups[group.id] != id });
    }
  }
}

async function show(windowId, id, state, now) {
  const tabs = (await chrome.tabs.query({ windowId })).filter(tab => !tab.pinned && spaceOf(tab, state, now) == id);
  now.at[windowId] = id;
  const last = tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  if (last) {
    await chrome.tabs.update(last.id, { active: true });
  } else {
    const tab = await chrome.tabs.create({ windowId, active: true });
    await put([tab.id], windowId, id, state, now);
  }
  await fold(windowId, id, now);
}

// ---- what happens in Chrome ----

const normal = async windowId => (await chrome.windows.get(windowId).catch(() => null))?.type == "normal";

/** A new tab belongs to the Space in front. */
export const opened = tab => edit(async (state, now) => {
  if (tab.pinned || !(await normal(tab.windowId))) {
    return;
  }
  await match(state, now);
  const fresh = await chrome.tabs.get(tab.id).catch(() => null);
  const { id } = state.spaces.find(space => space.id == now.at[tab.windowId]) ?? state.spaces[0];
  if (fresh && !fresh.pinned && fresh.groupId == -1 && state.spaces.length > 1) {
    await put([tab.id], fresh.windowId, id, state, now);
  }
});

export const looked = tabId => edit(async (state, now) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.active && !tab.pinned && (await normal(tab.windowId))) {
    await match(state, now);
    now.at[tab.windowId] = spaceOf(tab, state, now);
  }
});

/** The person pressed a Space where Chrome shows its groups, or gave it another name there. */
export const pressed = group => edit(async (state, now) => {
  await match(state, now);
  const id = now.groups[group.id], fresh = await chrome.tabGroups.get(group.id).catch(() => null);
  if (!id || !fresh) {
    return;
  }
  const space = state.spaces.find(one => one.id == id);
  if (fresh.title && fresh.title != space.name && !state.spaces.some(one => one.name == fresh.title)) {
    space.name = fresh.title.slice(0, 40);
  }
  if (!fresh.collapsed) {
    await (now.at[fresh.windowId] == id ? fold(fresh.windowId, id, now) : show(fresh.windowId, id, state, now));
  }
});

export const closed = windowId => edit((state, now) => { delete now.at[windowId]; });

// ---- what the sidebar shows ----

export async function look(windowId) {
  const state = await load(), now = await loadNow();
  await match(state, now);
  const all = await chrome.tabs.query({ windowId });
  const active = all.find(tab => tab.active);
  const at = now.at[windowId] ?? (active && !active.pinned ? spaceOf(active, state, now) : undefined);
  const space = state.spaces.find(one => one.id == at) ?? state.spaces[0];
  const here = all.filter(tab => !tab.pinned && spaceOf(tab, state, now) == space.id);
  const used = new Set();
  const kept = space.kept.map(page => {
    const free = tab => tab && !used.has(tab.id);
    const own = here.find(tab => tab.id == now.links[page.id]) ?? here.find(tab => free(tab) && !Object.values(now.links).includes(tab.id) && addressOf(tab) == page.url);
    if (own) {
      used.add(own.id);
    }
    return { ...page, tab: own };
  });
  const groups = await chrome.tabGroups.query({ windowId });
  const folders = groups.filter(group => !now.groups[group.id]);
  return { state, space, active, essentials: all.filter(tab => tab.pinned), kept, tabs: here.filter(tab => !used.has(tab.id)), folders, beside: now.beside };
}

// ---- what a person does ----

export const go = (windowId, id) => edit(async (state, now) => {
  await match(state, now);
  await show(windowId, id, state, now);
});

/** The Space after the one in front, or before it, round and round. */
export const step = (windowId, by) => edit(async (state, now) => {
  await match(state, now);
  const { spaces } = state;
  const i = Math.max(0, spaces.findIndex(space => space.id == now.at[windowId]));
  await show(windowId, spaces[(i + by + spaces.length) % spaces.length].id, state, now);
});

const free = (name, state, own) => {
  const base = name.trim().slice(0, 40) || "Space";
  let is = base;
  for (let n = 2; state.spaces.some(space => space.id != own && space.name == is); n++) {
    is = `${base} ${n}`; // Chrome gives back its groups by name only, so two may not share one
  }
  return is;
};

/** A folder inside Downloads, as Chrome lets extensions choose no other. */
const folder = text => String(text ?? "").split(/[\\/]+/).map(part => part.replace(/[<>:"|?*\x00-\x1f]/g, "").replace(/^[\s.]+|[\s.]+$/g, "")).filter(Boolean).join("/").slice(0, 120);

export const create = (windowId, { name, icon, colour, folder: place }) => edit(async (state, now) => {
  await match(state, now);
  const space = { id: crypto.randomUUID(), name: free(name, state), icon, colour, folder: folder(place), kept: [] };
  state.spaces.push(space);
  await gather(state, now);
  await show(windowId, space.id, state, now);
  return space.id;
});

export const alter = (id, { name, icon, colour, folder: place }) => edit(async (state, now) => {
  await match(state, now);
  const space = state.spaces.find(one => one.id == id);
  Object.assign(space, { name: free(name, state, id), icon, colour, folder: folder(place) });
  for (const [groupId, own] of Object.entries(now.groups)) {
    if (own == id) {
      await chrome.tabGroups.update(Number(groupId), { title: space.name, color: nearest(colour) });
    }
  }
});

export const order = (id, before) => edit(state => {
  const [first, ...rest] = state.spaces;
  const moving = rest.find(space => space.id == id);
  if (moving) {
    const others = rest.filter(space => space != moving);
    const at = others.findIndex(space => space.id == before);
    others.splice(at < 0 ? others.length : at, 0, moving);
    state.spaces = [first, ...others];
  }
});

function copyOf(space, tabs, archived) {
  const pages = tabs.map(tab => ({ url: addressOf(tab), title: tab.title })).filter(page => isPage(page.url));
  const { name, icon, colour, folder: place, kept } = space;
  return { id: crypto.randomUUID(), at: Date.now(), archived, name, icon, colour, folder: place, kept, tabs: pages };
}

/** Keeps a copy of a Space as it is now. Putting it away also closes it, which the first Space cannot be. */
export const save = (id, away = false) => edit(async (state, now) => {
  await match(state, now);
  const space = state.spaces.find(one => one.id == id);
  if (away && space == state.spaces[0]) {
    throw new Error("The first Space has to stay.");
  }
  const tabs = (await chrome.tabs.query({ windowType: "normal" })).filter(tab => !tab.pinned && spaceOf(tab, state, now) == id);
  state.saved.unshift(copyOf(space, tabs, away));
  if (away) {
    await end(space, tabs, state, now);
  }
});

export const remove = id => edit(async (state, now) => {
  await match(state, now);
  const space = state.spaces.find(one => one.id == id);
  if (space && space != state.spaces[0]) {
    await end(space, (await chrome.tabs.query({ windowType: "normal" })).filter(tab => !tab.pinned && spaceOf(tab, state, now) == id), state, now);
  }
});

async function end(space, tabs, state, now) {
  state.spaces = state.spaces.filter(one => one != space);
  for (const windowId of new Set(tabs.map(tab => tab.windowId))) {
    await show(windowId, state.spaces[0].id, state, now); // first, so that no window closes with its last tab
  }
  await chrome.tabs.remove(tabs.map(tab => tab.id));
  if (state.spaces.length == 1) {
    await gather(state, now);
    now.groups = {};
  }
}

export const reopen = (windowId, id) => edit(async (state, now) => {
  await match(state, now);
  const entry = state.saved.find(one => one.id == id);
  const space = { id: crypto.randomUUID(), name: free(entry.name, state), icon: entry.icon, colour: entry.colour, folder: entry.folder, kept: entry.kept.map(page => ({ ...page, id: crypto.randomUUID() })) };
  state.spaces.push(space);
  await gather(state, now);
  const tabs = [];
  for (const { url } of entry.tabs) {
    const tab = await chrome.tabs.create({ windowId, url, active: false }).catch(() => null); // an address that Chrome opens for no extension
    if (tab) {
      tabs.push(tab.id);
    }
  }
  await put(tabs, windowId, space.id, state, now);
  await show(windowId, space.id, state, now);
  if (entry.archived) {
    state.saved = state.saved.filter(one => one != entry);
  }
});

export const forget = id => edit(state => { state.saved = state.saved.filter(one => one.id != id); });

// ---- tabs ----

export const moveTab = (tabId, id) => edit(async (state, now) => {
  await match(state, now);
  const tab = await chrome.tabs.get(tabId);
  if (tab.pinned) {
    await chrome.tabs.update(tabId, { pinned: false });
  }
  const from = spaceOf(tab, state, now);
  await put([tabId], tab.windowId, id, state, now);
  if (tab.active && from != id) {
    await show(tab.windowId, id, state, now);
  }
});

/** Keeps a page in its Space: it stays in the list when its tab is closed. */
export const keep = tabId => edit(async (state, now) => {
  await match(state, now);
  const tab = await chrome.tabs.get(tabId);
  if (!isPage(addressOf(tab))) {
    throw new Error("Only web pages can be kept.");
  }
  if (tab.pinned) {
    await chrome.tabs.update(tabId, { pinned: false });
  }
  const at = tab.pinned ? now.at[tab.windowId] ?? state.spaces[0].id : spaceOf(tab, state, now);
  await put([tabId], tab.windowId, at, state, now);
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

export const openKept = (windowId, page) => edit(async (state, now) => {
  if (page.tab) {
    now.links[page.id] = page.tab.id;
    await chrome.tabs.update(page.tab.id, { active: true });
    return;
  }
  await match(state, now);
  const { id } = state.spaces.find(space => space.kept.some(one => one.id == page.id));
  const tab = await chrome.tabs.create({ windowId, url: page.url });
  now.links[page.id] = tab.id;
  await put([tab.id], windowId, id, state, now);
});

/** The folder in Downloads of the Space that a window shows. */
export async function folderOf(windowId) {
  const state = await load(), now = await loadNow();
  return state.spaces.find(space => space.id == now.at[windowId])?.folder ?? state.spaces[0].folder;
}

export { isNew, isPage };
