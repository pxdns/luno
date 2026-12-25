/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What goes on while no page of luno is open: tabs find their Space, downloads their folder, ads are blocked, and the timer rings. */

import "./js/background.js"; // uBlock Origin Lite: scripts/pack-chrome puts it there
import { remember } from "./copied.mjs";
import { ask as askHelper, watch } from "./helper.mjs";
import { closed, folderOf, looked, opened, pressed, step } from "./spaces.mjs";
import { edit } from "./store.mjs";

// Keys and copied texts are for luno's own pages, not for what runs beside a website.
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason == "install") {
    chrome.tabs.create({ url: "welcome.html" });
  }
});

chrome.tabs.onCreated.addListener(tab => { opened(tab).catch(console.error); });
chrome.tabs.onActivated.addListener(({ tabId }) => { looked(tabId).catch(console.error); });
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if ("groupId" in change) {
    looked(tabId).catch(console.error);
  }
  if (change.audible) { // for Halo
    edit((state, now) => { now.heard = [tabId, ...now.heard.filter(id => id != tabId)].slice(0, 8); });
  }
});
chrome.tabGroups.onUpdated.addListener(group => { pressed(group).catch(console.error); });
chrome.windows.onRemoved.addListener(windowId => { closed(windowId); });

chrome.commands.onCommand.addListener((command, tab) => {
  if (command == "sidebar" && tab) {
    chrome.sidePanel.open({ windowId: tab.windowId });
  } else if (command == "aide" && tab) {
    chrome.sidePanel.open({ windowId: tab.windowId }); // at once: Chrome allows it only right after the keys
    chrome.storage.session.set({ view: { name: "aide", at: Date.now() } });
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
