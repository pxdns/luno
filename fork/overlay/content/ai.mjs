/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno://aide */

const { CHANGED, LunoAgent } = ChromeUtils.importESModule("resource:///modules/LunoAgent.sys.mjs");

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const settings = JSON.stringify({ mcpServers: { luno: LunoAgent.command } }, null, 2);
const time = at => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function show() {
  const { enabled } = LunoAgent;
  $("switch").textContent = enabled ? "Turn off" : "Turn on";
  $("switch").setAttribute("aria-checked", enabled);
  $("on").hidden = !enabled;
  const sessions = LunoAgent.sessions.filter(session => session.name);
  $("empty").hidden = !!sessions.length;
  $("list").replaceChildren(...sessions.map(({ name, level, space, since, stop }) => {
    const button = make("button", { type: "button", textContent: "Stop" });
    button.addEventListener("click", stop);
    const may = { act: "Can look and act", look: "Can look", refused: "Refused" }[level] ?? "Waiting for your answer";
    return make("li", {}, make("div", { className: "who" }, make("strong", { textContent: name }), make("small", { textContent: `${may}${space || /look|act/.test(level) ? ` in ${space ?? "every Space that is not locked"}` : ""}, since ${time(since)}` })), button);
  }));
  $("log").replaceChildren(...LunoAgent.log.toReversed().map(({ at, who, tool, where, ok }) =>
    make("li", { textContent: `${time(at)}  ${who}: ${tool.replace("browser_", "").replaceAll("_", " ")}${where ? `, ${where}` : ""}${ok ? "" : " (did not happen)"}` })));
}

$("settings").textContent = settings;
$("switch").addEventListener("click", () => Services.prefs.setBoolPref("luno.ai.enabled", !LunoAgent.enabled));
$("copy").addEventListener("click", () => {
  Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(settings);
  $("say").textContent = "Copied.";
});
Services.obs.addObserver(show, CHANGED);
window.addEventListener("unload", () => Services.obs.removeObserver(show, CHANGED), { once: true });
show();
