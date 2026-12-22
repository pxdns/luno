/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno://keepsake, also opened as a small window. */

// A plain import would give this page its own copy, apart from the one the browser uses.
const { CHANGED, CHANGES, LunoClipboard } = ChromeUtils.importESModule("resource:///modules/LunoClipboard.sys.mjs");
const { LunoTray } = ChromeUtils.importESModule("resource:///modules/LunoTray.sys.mjs");

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const small = !window.browsingContext.embedderElement;
const KINDS = { "": "All", text: "Text", link: "Links", code: "Code", colour: "Colours", picture: "Pictures" };
let kind = "", chosen = 0, shown = [];

function ago(time) {
  const minutes = Math.round((Date.now() - time) / 60000);
  const words = new Intl.RelativeTimeFormat([], { numeric: "auto", style: "short" });
  return minutes < 60 ? words.format(-minutes, "minute") : minutes < 1440 ? words.format(-Math.round(minutes / 60), "hour") : words.format(-Math.round(minutes / 1440), "day");
}

function copy(item, change) {
  LunoClipboard.copy(item.id, change);
  if (small) {
    window.close();
  }
}

function row(item, i) {
  const what = item.picture ? make("img", { src: item.picture, alt: "Copied picture" }) : make("span", { className: "what", textContent: item.text.trim().slice(0, 400) });
  const line = make("li", { id: item.id, className: item.kind }, what);
  line.setAttribute("role", "option");
  if (item.kind == "colour") {
    const swatch = make("i");
    swatch.style.background = item.text.trim();
    line.prepend(swatch);
  }
  const tools = make("span", { className: "tools" });
  if (item.text) {
    const change = make("select", { ariaLabel: "Copy it changed" }, make("option", { textContent: "Copy as…", value: "" }), ...Object.keys(CHANGES).filter(name => (name == "Clean link") == (item.kind == "link")).map(name => make("option", { textContent: name, value: name })));
    change.addEventListener("change", () => copy(item, change.value));
    change.addEventListener("click", event => event.stopPropagation());
    tools.append(change);
  }
  const button = (textContent, action) => {
    const node = make("button", { type: "button", textContent });
    node.addEventListener("click", event => {
      event.stopPropagation();
      action();
    });
    tools.append(node);
  };
  button(item.pinned ? "Unpin" : "Pin", () => LunoClipboard.pin(item.id));
  button("Delete", () => LunoClipboard.remove(item.id));
  line.append(make("small", { textContent: `${item.pinned ? "Pinned, " : ""}${ago(item.at)}` }), tools);
  line.addEventListener("click", () => copy(item));
  line.setAttribute("aria-selected", i == chosen);
  return line;
}

function show() {
  const { enabled } = LunoClipboard;
  $("off").hidden = enabled;
  $("history").hidden = !enabled;
  $("icon").checked = LunoTray.enabled;
  const words = $("find").value.toLowerCase().split(/\s+/).filter(Boolean);
  shown = LunoClipboard.items.filter(item => (!kind || item.kind == kind) && words.every(word => (item.text ?? "picture").toLowerCase().includes(word)));
  chosen = Math.max(0, Math.min(chosen, shown.length - 1));
  $("list").replaceChildren(...shown.map(row));
  $("empty").hidden = !!shown.length;
  $("empty").textContent = words.length || kind ? "Nothing like that." : "Copy something and it shows up here.";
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
$("on").addEventListener("click", () => LunoClipboard.enable(true).then(() => $("find").focus()));
$("stop").addEventListener("click", () => LunoClipboard.enable(false));
$("place").textContent = LunoTray.place;
$("icon").addEventListener("change", () => { LunoTray.enabled = $("icon").checked; });
$("clear").addEventListener("click", () => LunoClipboard.clear());
$("find").addEventListener("input", () => {
  chosen = 0;
  show();
});
document.addEventListener("keydown", event => {
  if (event.key == "Escape" && small) {
    window.close();
  } else if (event.target == $("find") && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    event.preventDefault();
    chosen += event.key == "ArrowDown" ? 1 : -1;
    show();
  } else if (event.target == $("find") && event.key == "Enter" && shown[chosen]) {
    copy(shown[chosen]);
  }
});

Services.obs.addObserver(show, CHANGED);
window.addEventListener("unload", () => Services.obs.removeObserver(show, CHANGED), { once: true });
await LunoClipboard.start();
show();
$("find").focus();
