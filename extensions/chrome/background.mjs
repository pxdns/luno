/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What goes on while no page of luno is open: tabs find their Space, downloads their folder, ads are blocked, and the timer rings. */

import "./js/background.js"; // uBlock Origin Lite: scripts/pack-chrome puts it there
import { badge } from "./badge.mjs";
import { remember } from "./copied.mjs";
import { ask as askHelper, watch } from "./helper.mjs";
import { closed, folderOf, fromGroups, looked, run, start, step, tidy } from "./spaces.mjs";
import { changed, edit, load } from "./store.mjs";

// Keys and copied texts are for luno's own pages, not for what runs beside a website.
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason == "install") {
    chrome.tabs.create({ url: "welcome.html" });
  } else if (reason == "update") {
    fromGroups().then(start).catch(console.error);
  }
});
chrome.runtime.onStartup.addListener(() => { start().catch(console.error); });
chrome.windows.onCreated.addListener(() => { setTimeout(() => start().catch(console.error), 600); }); // when its tabs are there

let soon;
const later = () => {
  clearTimeout(soon);
  soon = setTimeout(() => tidy().catch(console.error), 60);
};
for (const event of ["onCreated", "onMoved", "onAttached", "onRemoved"]) {
  chrome.tabs[event].addListener(later);
}
chrome.tabs.onActivated.addListener(({ tabId }) => { looked(tabId).catch(console.error); });
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if ("pinned" in change) {
    later();
  }
  if (change.audible) { // for Halo
    edit((state, now) => { now.heard = [tabId, ...now.heard.filter(id => id != tabId)].slice(0, 8); });
  }
});
chrome.windows.onRemoved.addListener(windowId => { closed(windowId).catch(console.error); });

changed(badge);
chrome.windows.onFocusChanged.addListener(badge);
badge();

const asked = new Set(); // tabs where a person asked for all Spaces

/** Lays all Spaces over the page in front. Chrome lets no extension onto some pages, such as its own settings: then the answer is no. */
async function over(tab) {
  if (/^chrome:\/\/newtab/.test(tab.url) || tab.url == chrome.runtime.getURL("newtab.html")) {
    await chrome.runtime.sendMessage({ what: "luno:here", windowId: tab.windowId }).catch(() => {});
    return true;
  }
  try {
    asked.add(tab.id);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["over.js"] });
  } catch (e) {
    return false;
  }
  const { mode } = await load();
  await chrome.tabs.sendMessage(tab.id, { what: "luno:scheme", scheme: mode == "auto" ? "light dark" : mode }, { frameId: 0 }).catch(() => {});
  return true;
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command == "spaces" && tab) {
    over(tab).then(done => done || chrome.action.openPopup({ windowId: tab.windowId })).catch(console.error);
    return;
  }
  if (command == "aide" && tab) {
    chrome.sidePanel.open({ windowId: tab.windowId }); // at once: Chrome allows it only right after the keys
  } else if (tab && command.endsWith("-space")) {
    step(tab.windowId, command == "next-space" ? 1 : -1).catch(console.error);
  }
});

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  chrome.windows.getLastFocused()
    .then(({ id }) => folderOf(id))
    .then(folder => (folder && !item.byExtensionId ? suggest({ filename: `${folder}/${item.filename}` }) : suggest()), () => suggest());
  return true;
});

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name == "timer") {
    edit(state => { state.timer = null; });
    chrome.notifications.create("timer", { type: "basic", iconUrl: "img/icon_128.png", title: "Time is up", message: "Your timer in Halo has ended.", priority: 2 });
  }
});

// The names have a colon, which uBlock Origin Lite leaves to others.
chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id != chrome.runtime.id) {
    return false;
  }
  if (message.what == "luno:copied" && typeof message.text == "string") {
    remember(message.text).catch(console.error);
  } else if (message.what == "luno:styles" && /^(css\.[\w.-]+|filteringModeDetails)$/.test(message.key)) {
    chrome.storage.local.get(message.key).then(found => answer(found[message.key] ?? null)); // pages get no other part of the storage
    return true;
  } else if (message.what == "luno:space" && sender.url?.startsWith(chrome.runtime.getURL(""))) {
    run(message).then(answer);
    return true;
  } else if (message.what == "luno:over" && sender.url?.startsWith(chrome.runtime.getURL(""))) {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => over(tab)).then(answer, () => answer(false));
    return true;
  } else if (message.what == "luno:asked") { // no website may show them by itself
    answer(asked.delete(sender.tab?.id));
  } else if (message.what == "luno:shut" && sender.tab && sender.url?.startsWith(chrome.runtime.getURL(""))) {
    chrome.tabs.sendMessage(sender.tab.id, { what: "luno:shut" }, { frameId: 0 }).catch(() => {});
  } else if (message.what == "luno:helper" && sender.url?.startsWith(chrome.runtime.getURL(""))) {
    askHelper(message.command);
  }
  return false;
});

chrome.runtime.onConnect.addListener(port => {
  if (port.name == "luno:helper" && port.sender.url?.startsWith(chrome.runtime.getURL(""))) {
    watch(port);
  }
});
