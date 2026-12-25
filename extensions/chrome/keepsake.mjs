/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Keepsake's page, after fork/overlay/content/clipboard.mjs. */

import { CHANGES } from "./clip.mjs";
import { clear, drop, items, pin, turn } from "./copied.mjs";
import { $, make } from "./parts.mjs";
import { changed, load } from "./store.mjs";

const KINDS = { "": "All", text: "Text", link: "Links", code: "Code", colour: "Colours" };
let kind = "", chosen = 0, shown = [];

function ago(time) {
  const minutes = Math.round((Date.now() - time) / 60000);
  const words = new Intl.RelativeTimeFormat([], { numeric: "auto", style: "short" });
  return minutes < 60 ? words.format(-minutes, "minute") : minutes < 1440 ? words.format(-Math.round(minutes / 60), "hour") : words.format(-Math.round(minutes / 1440), "day");
}

async function copy(item, change) {
  await navigator.clipboard.writeText(change ? CHANGES[change](item.text) : item.text);
  $("help").textContent = "Copied.";
  setTimeout(() => { $("help").textContent = "Enter copies. Arrows move."; }, 1800);
}

function row(item, i) {
  const line = make("li", { id: item.id, className: item.kind }, make("span", { className: "what", textContent: item.text.trim().slice(0, 400) }));
  line.setAttribute("role", "option");
  if (item.kind == "colour") {
    const swatch = make("i");
    swatch.style.background = item.text.trim();
    line.prepend(swatch);
  }
  const change = make("select", { ariaLabel: "Copy it changed" }, make("option", { textContent: "Copy as…", value: "" }), ...Object.keys(CHANGES).filter(name => (name == "Clean link") == (item.kind == "link")).map(name => make("option", { textContent: name, value: name })));
  change.addEventListener("change", () => copy(item, change.value));
  change.addEventListener("click", event => event.stopPropagation());
  const button = (textContent, action) => {
    const node = make("button", { type: "button", textContent });
    node.addEventListener("click", event => {
      event.stopPropagation();
      action();
    });
    return node;
  };
  line.append(make("small", { textContent: `${item.pinned ? "Pinned, " : ""}${ago(item.at)}` }), make("span", { className: "tools" }, change, button(item.pinned ? "Unpin" : "Pin", () => pin(item.id)), button("Delete", () => drop(item.id))));
  line.addEventListener("click", () => copy(item));
  line.setAttribute("aria-selected", i == chosen);
  return line;
}

async function show() {
  const { keepsake } = await load();
  $("off").hidden = keepsake;
  $("history").hidden = !keepsake;
  const words = $("find").value.toLowerCase().split(/\s+/).filter(Boolean);
  shown = (await items()).filter(item => (!kind || item.kind == kind) && words.every(word => item.text.toLowerCase().includes(word)));
  chosen = Math.max(0, Math.min(chosen, shown.length - 1));
  $("list").replaceChildren(...shown.map(row));
  $("empty").hidden = !!shown.length;
  $("empty").textContent = words.length || kind ? "Nothing like that." : "Copy something on a web page and it shows up here.";
  for (const button of $("kinds").children) {
    button.setAttribute("aria-pressed", button.value == kind);
  }
  $("find").setAttribute("aria-activedescendant", shown[chosen]?.id ?? "");
  $("list").children[chosen]?.scrollIntoView({ block: "nearest" });
}

for (const [value, textContent] of Object.entries(KINDS)) {
  const button = make("button", { type: "button", value, textContent });
  button.addEventListener("click", () => {
    kind = value;
    chosen = 0;
    show();
  });
  $("kinds").append(button);
}
$("on").addEventListener("click", () => turn(true));
$("stop").addEventListener("click", () => turn(false));
$("clear").addEventListener("click", clear);
$("find").addEventListener("input", () => {
  chosen = 0;
  show();
});
$("find").addEventListener("keydown", event => {
  const across = getComputedStyle($("list")).gridTemplateColumns.split(" ").length;
  const by = { ArrowDown: across, ArrowUp: -across, ...($("find").value ? {} : { ArrowRight: 1, ArrowLeft: -1 }) }[event.key];
  if (by) {
    event.preventDefault();
    chosen += by;
    show();
  } else if (event.key == "Enter" && shown[chosen]) {
    copy(shown[chosen]);
  }
});
changed(show);
chrome.storage.local.onChanged.addListener(({ copied }) => copied && show());
await show();
$("find").focus();
