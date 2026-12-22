/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno://galaxy: gives the galaxy toy of ui/shell what it expects around it. */

const PREF = "luno.galaxy";
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) {
      node.addEventListener(name.slice(2), value);
    } else {
      node.setAttribute(name, value);
    }
  }
  node.append(...children);
  return node;
};
const toast = text => {
  const note = el("p", { class: "toast", role: "status" }, text);
  document.body.append(note);
  setTimeout(() => note.remove(), 4000);
};
window.Luno = { el, toast };
let galaxy;
try {
  galaxy = JSON.parse(Services.prefs.getStringPref(PREF, "null"));
} catch {} // a damaged setting: start with the usual galaxy
window.Appearance = { A: { galaxy }, async save() { Services.prefs.setStringPref(PREF, JSON.stringify(this.A.galaxy)); } };

const load = name => new Promise((resolve, reject) => {
  document.head.append(Object.assign(document.createElement("script"), { src: `chrome://browser/content/luno/${name}.js`, onload: resolve, onerror: reject }));
});
for (const name of ["galaxy", "galaxy-ui"]) {
  await load(name);
}
window.GalaxyToy.open();

// Closing the toy closes its tab.
new MutationObserver(() => {
  if (!document.querySelector(".gt")) {
    const { gBrowser } = window.browsingContext.topChromeWindow;
    gBrowser.removeTab(gBrowser.getTabForBrowser(window.browsingContext.embedderElement), { animate: true });
  }
}).observe(document.body, { childList: true });
