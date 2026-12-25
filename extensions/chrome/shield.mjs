/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The blocker's panel. The blocking itself is uBlock Origin Lite's, by Raymond Hill: this only talks to it (js/background.js). */

import { $, button, icon, make, tell } from "./parts.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
const LEVELS = ["Off", "Basic", "Optimal", "Complete"];
const ABOUT = [
  "Nothing is blocked on this site.",
  "Ads and trackers are blocked on their way. Pages are left as they are.",
  "Also hides what is left of ads and stops their tricks.",
  "Also hides everything that looks like an ad. A page may break.",
];
let tab = null, site = null, level = 0;
const ask = (what, more = {}) => chrome.runtime.sendMessage({ what, ...more });

async function set(next) {
  level = await ask("setFilteringMode", { hostname: site.hostname, level: next });
  draw();
  await new Promise(done => setTimeout(done, 450)); // Chrome needs a moment until its new rules count for every request
  await chrome.tabs.reload(tab.id);
}

for (const [i, textContent] of LEVELS.entries()) {
  const node = make("button", { type: "button", textContent, value: i });
  node.addEventListener("click", () => set(i).catch(tell));
  $("levels").append(node);
}
$("power").append(icon("power"));
$("power").addEventListener("click", async () => {
  await set(level ? 0 : (await ask("getDefaultFilteringMode")) || 2).catch(tell);
});

const inPage = (...files) => () => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: files.map(file => `js/scripting/${file}.js`) }).catch(tell);
$("tools").append(
  button("bolt", "Remove something from the page, until it is loaded again", inPage("tool-overlay", "zapper"), "Zap"),
  button("eyedropper", "Choose something to hide on this site from now on", inPage("css-procedural-api", "tool-overlay", "picker"), "Pick"),
  button("arrow-rotate-anticlockwise", "Show things that you hid on this site", inPage("css-procedural-api", "tool-overlay", "unpicker"), "Unhide"),
);
$("lists").prepend(icon("sliders"));
$("lists").addEventListener("click", () => chrome.tabs.create({ windowId, url: "dashboard.html" }));

function draw() {
  $("off").hidden = !!site;
  $("on").hidden = !site;
  if (!site) {
    return;
  }
  $("site").textContent = site.hostname;
  $("power").setAttribute("aria-pressed", level > 0);
  $("power").title = $("power").ariaLabel = level ? "Turn off on this site" : "Turn on on this site";
  $("about").textContent = ABOUT[level];
  for (const node of $("levels").children) {
    node.setAttribute("aria-pressed", node.value == level);
  }
}

async function count() {
  if (tab && !document.hidden) {
    $("count").textContent = Number(await chrome.action.getBadgeText({ tabId: tab.id }).catch(() => 0)) || 0;
  }
}

async function look() {
  [tab] = await chrome.tabs.query({ windowId, active: true });
  const url = URL.parse(tab?.url ?? "");
  site = /^https?:$/.test(url?.protocol) ? url : null;
  if (site) {
    ({ level } = await ask("popupPanelData", { origin: site.origin, hostname: site.hostname }));
  }
  draw();
  await count();
}

chrome.tabs.onActivated.addListener(look);
chrome.tabs.onUpdated.addListener((id, change) => id == tab?.id && change.status && look());
setInterval(count, 1000);
await look();
document.body.dataset.ready = "true";
