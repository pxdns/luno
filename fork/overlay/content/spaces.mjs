/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno://spaces */

const { CHANGED, LunoSpaces } = ChromeUtils.importESModule("resource:///modules/LunoSpaces.sys.mjs");

const $ = id => document.getElementById(id);
const browserWindow = () => window.browsingContext.topChromeWindow;

function button(textContent, action) {
  const node = Object.assign(document.createElement("button"), { type: "button", textContent });
  node.addEventListener("click", () => attempt(action));
  return node;
}

async function attempt(action) {
  $("say").textContent = "";
  try {
    $("say").textContent = (await action()) ?? "";
  } catch (e) {
    $("say").textContent = e.message;
  }
}

async function show() {
  const list = await LunoSpaces.list();
  $("empty").hidden = !!list.length;
  $("list").replaceChildren(...list.map(({ id, name, at, archived, tabs }) => {
    const item = document.createElement("li");
    const words = document.createElement("details");
    const summary = document.createElement("summary");
    const about = document.createElement("small");
    const when = new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    about.textContent = `${tabs.length} ${tabs.length == 1 ? "tab" : "tabs"}, ${archived ? "archived" : "saved"} ${when}`;
    summary.append(name, about);
    const titles = document.createElement("ol");
    titles.append(...tabs.map(({ title, url }) => {
      const line = document.createElement("li");
      line.textContent = title || url;
      line.title = url;
      return line;
    }));
    words.append(summary, titles);
    item.append(words, button("Open", async () => { await LunoSpaces.open(browserWindow(), id); }), button("Delete", () => LunoSpaces.remove(id)));
    return item;
  }));
}

$("save").addEventListener("click", () => attempt(async () => `Saved ${(await LunoSpaces.save(browserWindow())).name}.`));
$("archive").addEventListener("click", () => attempt(async () => { await LunoSpaces.archive(browserWindow()); }));
Services.obs.addObserver(show, CHANGED);
window.addEventListener("unload", () => Services.obs.removeObserver(show, CHANGED), { once: true });
show();
