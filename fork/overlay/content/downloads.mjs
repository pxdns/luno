/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno://downloads */

const { CHANGED, LunoDownloads } = ChromeUtils.importESModule("resource:///modules/LunoDownloads.sys.mjs");
const { DownloadUtils } = ChromeUtils.importESModule("resource://gre/modules/DownloadUtils.sys.mjs");

const $ = id => document.getElementById(id);
const top = window.browsingContext.topChromeWindow;
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const open = new Set();

async function attempt(action) {
  $("say").textContent = "";
  try {
    $("say").textContent = (await action()) ?? "";
  } catch (e) {
    $("say").textContent = e.message;
  }
}

function row(item) {
  const facts = make("dl");
  const fact = (name, ...value) => value[0] && facts.append(make("dt", { textContent: name }), make("dd", {}, ...value));
  fact("From", item.url);
  fact("Found on", item.page);
  fact("Space", item.space?.name);
  fact("Saved in", PathUtils.parent(item.path));
  fact("SHA-256", item.sha256 && make("code", { textContent: item.sha256 }));
  if (item.same) {
    fact("Seen before", `The same file as ${item.same}.`);
  }
  if (item.differs) {
    fact("Changed", `Not the same as the one of this name from ${new Date(item.differs).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.`);
  }
  if (item.verified !== null) {
    fact("Checked", item.verified ? "It is the file that the SHA-256 belongs to." : "It is not the file that the SHA-256 belongs to. Do not open it.");
  }

  const pasted = make("input", { type: "text", placeholder: "Paste the SHA-256 its maker gives", ariaLabel: `SHA-256 for ${item.name}`, spellcheck: false });
  const check = make("form", {}, pasted, " ", make("button", { textContent: "Check" }));
  check.addEventListener("submit", event => {
    event.preventDefault();
    attempt(async () => ((await LunoDownloads.verify(item.id, pasted.value)) ? `${item.name} is right.` : `${item.name} is not the file you expected. Do not open it.`));
  });
  const move = make("select", { ariaLabel: `Move ${item.name} to a Space's folder` }, make("option", { value: "", textContent: "Move to a Space…" }),
    ...top.gZenWorkspaces.getWorkspaces().filter(s => s.uuid != item.space?.id && !top.gZenWorkspaces.isSpaceLocked(s.uuid)).map(s => make("option", { value: s.uuid, textContent: s.name })));
  move.addEventListener("change", () => attempt(() => LunoDownloads.move(item.id, { id: move.value, name: move.selectedOptions[0].textContent })));

  const when = new Date(item.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const about = make("small", { textContent: [DownloadUtils.convertByteUnits(item.size).join(" "), item.page || item.url ? new URL(item.page || item.url).host : "", when].filter(Boolean).join(", ") });
  const details = make("details", { open: open.has(item.id) }, make("summary", {}, item.name, about), facts, check, move);
  details.addEventListener("toggle", () => (details.open ? open.add(item.id) : open.delete(item.id)));
  const show = make("button", { type: "button", textContent: "Show in folder" });
  show.addEventListener("click", () => attempt(() => LunoDownloads.show(item.id)));
  return make("li", { id: item.id }, details, show);
}

function show() {
  const list = LunoDownloads.list(top);
  $("empty").hidden = !!list.length;
  $("clear").hidden = !list.length;
  $("list").replaceChildren(...list.map(row));
}

$("clear").addEventListener("click", () => LunoDownloads.forget(() => true));
Services.obs.addObserver(show, CHANGED);
window.addEventListener("unload", () => Services.obs.removeObserver(show, CHANGED), { once: true });
await LunoDownloads.start();
show();
