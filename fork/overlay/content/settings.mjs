/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** Settings > General > "Chrome on this computer". */

// A plain import would give this page its own copy, apart from the one the browser uses.
const { CHANGED, LunoChromeSync } = ChromeUtils.importESModule("resource:///modules/LunoChromeSync.sys.mjs");

const $ = id => document.getElementById(id);
let found = [];

function show() {
  const { linked, busy, lastTime } = LunoChromeSync;
  const problem = Services.prefs.getStringPref("luno.chrome-sync.problem", "");
  $("luno-chrome-choose").hidden = !!linked || !found.length;
  $("luno-chrome-none").hidden = !!linked || !!found.length;
  $("luno-chrome-linked").hidden = !linked;
  $("luno-chrome-name").textContent = linked?.name ?? "";
  $("luno-chrome-status").textContent = busy
    ? "Bringing things over…"
    : problem || (lastTime ? `In step since ${new Date(lastTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : "");
  $("luno-chrome-now").disabled = busy;
}

$("luno-chrome-link").addEventListener("click", () => LunoChromeSync.link(found[$("luno-chrome-profile").value]).catch(console.error));
$("luno-chrome-now").addEventListener("click", () => LunoChromeSync.sync().catch(console.error));
$("luno-chrome-unlink").addEventListener("click", () => LunoChromeSync.unlink());

Services.obs.addObserver(show, CHANGED);
window.addEventListener("unload", () => Services.obs.removeObserver(show, CHANGED), { once: true });

show();
found = await LunoChromeSync.profiles();
$("luno-chrome-profile").replaceChildren(...found.map(({ name }, i) => Object.assign(document.createElementNS("http://www.w3.org/1999/xhtml", "option"), { value: i, textContent: name })));
show();
