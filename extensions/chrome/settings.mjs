/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno's settings in Chrome. */

import { calendar } from "./halo.mjs";
import { turn } from "./copied.mjs";
import { $, icon, make, tell } from "./parts.mjs";
import { forget, reopen } from "./spaces.mjs";
import { changed, edit, load } from "./store.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
const LARGEST = 25 * 1024 * 1024;

const dataOf = blob => new Promise((done, failed) => {
  const reader = new FileReader();
  reader.onload = () => done(reader.result);
  reader.onerror = () => failed(new Error("The file could not be read."));
  reader.readAsDataURL(blob);
});

for (const [id, drawing, words] of [["looks", "palette", "Look"], ["newtab", "tab", "New tab"], ["player", "music", "Halo"], ["copied", "clipboard", "Keepsake"], ["dates", "island/calendar", "Calendars"], ["saved", "folder", "Saved Spaces"], ["more", "sliders", "More"]]) {
  $("index").append(make("a", { href: `#${id}` }, icon(drawing), words));
}

const CHOICES = {
  mode: [{ auto: "As Chrome", light: "Light", dark: "Dark" }, state => state.mode, (state, value) => { state.mode = value; }],
  tabs: [{ glass: "Glass", tint: "Tinted glass", metal: "Brushed metal" }, state => state.tabs, (state, value) => { state.tabs = value; }],
  sky: [{ bright: "Bright", dimmed: "Dimmed", night: "Night" }, state => state.newtab.sky, (state, value) => { state.newtab.sky = value; }],
};
for (const [id, [all, , set]] of Object.entries(CHOICES)) {
  $(id).append(...Object.entries(all).map(([value, textContent]) => {
    const node = make("button", { type: "button", value, textContent });
    node.addEventListener("click", () => edit(state => set(state, value)));
    return node;
  }));
}

const helper = chrome.runtime.connect({ name: "luno:helper" });
const says = there => { $("helper").textContent = there ? "Halo shows what plays in every tab and in every other app: luno's program is connected." : "Halo shows what plays in every tab. For other apps too, install luno, in a version after 1.0.2, and run luno --chrome on in a terminal."; };
says(false);
helper.onMessage.addListener(message => says(message.helper));

function files(field, press, use) {
  $(press).addEventListener("click", () => $(field).click());
  $(field).addEventListener("change", async () => {
    const [file] = $(field).files;
    $(field).value = "";
    try {
      if (file.size > LARGEST) {
        throw new Error("The file is over 25 MB.");
      }
      await use(file);
    } catch (e) {
      tell(e);
    }
  });
}

async function wear(name, data) {
  await new FontFace("Trial", `url("${data}")`).load().catch(() => { throw new Error("That is not a font that Chrome can use."); });
  await chrome.storage.local.set({ fontFile: data });
  await edit(state => { state.font = name; });
}
files("fontfile", "font", async file => wear(file.name.replace(/\.\w+$/, ""), await dataOf(file)));
$("nofont").addEventListener("click", () => edit(state => { state.font = ""; }));
$("google").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const name = $("family").value.trim();
    const answer = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name)}:wght@400..700`, { credentials: "omit" }).then(one => (one.ok ? one : fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name)}`, { credentials: "omit" })));
    const parts = answer.ok ? [...(await answer.text()).matchAll(/\/\* ([\w-]+) \*\/[^}]*url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)] : [];
    const address = (parts.find(([, set]) => set == "latin") ?? parts[0])?.[2];
    if (!address) {
      throw new Error("Google Fonts has no font of that name.");
    }
    await wear(name, await dataOf(await (await fetch(address, { credentials: "omit" })).blob()));
    $("google").reset();
  } catch (e) {
    tell(e instanceof TypeError ? new Error("Google Fonts could not be reached.") : e);
  }
});

$("tiles").addEventListener("change", () => edit(state => { state.newtab.tiles = $("tiles").checked; }));
$("blur").addEventListener("change", () => {
  localStorage.setItem("luno.newtab.blur", $("blur").value); // Lull has the same sky
  edit(state => { state.newtab.blur = Number($("blur").value); });
});
files("picturefile", "picture", async file => {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("That is not a picture that Chrome can show."); });
  const part = Math.min(1, 3000 / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(picture.width * part, picture.height * part); // drawn anew, so nothing else that the file says is kept
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  await chrome.storage.local.set({ picture: await dataOf(await canvas.convertToBlob({ type: "image/webp", quality: 0.88 })) });
});
$("nopicture").addEventListener("click", () => chrome.storage.local.remove("picture"));
$("keepsake").addEventListener("change", () => turn($("keepsake").checked).catch(tell));

$("addcalendar").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const address = $("calendar").value.trim().replace(/^webcals?:/i, "https:");
    if (!/^https:\/\//i.test(address) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(address)) {
      throw new Error("Paste the calendar's https address.");
    }
    await calendar(address);
    await edit(state => { state.calendars = [...new Set([...state.calendars, address])]; });
    $("addcalendar").reset();
  } catch (e) {
    tell(e);
  }
});

for (const node of document.querySelectorAll("[data-go]")) {
  node.addEventListener("click", () => chrome.tabs.create({ windowId, url: node.dataset.go }));
}

const press = (textContent, action) => {
  const node = make("button", { type: "button", textContent });
  node.addEventListener("click", () => action().catch(tell));
  return node;
};

async function show() {
  const state = await load();
  for (const [id, [, get]] of Object.entries(CHOICES)) {
    for (const node of $(id).children) {
      node.setAttribute("aria-pressed", node.value == get(state));
    }
  }
  $("fontname").textContent = state.font;
  $("nofont").hidden = !state.font;
  $("tiles").checked = state.newtab.tiles;
  $("blur").value = state.newtab.blur;
  $("nopicture").hidden = !(await chrome.storage.local.get("picture")).picture;
  $("keepsake").checked = state.keepsake;
  // Such an address is as good as a password: only where it is from is shown.
  $("calendars").replaceChildren(...state.calendars.map(address => make("li", {}, make("span", { textContent: new URL(address).hostname }), press("Remove", () => edit(now => { now.calendars = now.calendars.filter(one => one != address); })))));
  $("nosaved").hidden = !!state.saved.length;
  $("savedlist").replaceChildren(...state.saved.map(({ id, name, at, archived, tabs }) => make("li", {},
    make("span", { textContent: name, title: tabs.map(tab => tab.title || tab.url).join("\n") }, make("small", { textContent: `${tabs.length} ${tabs.length == 1 ? "tab" : "tabs"}, ${archived ? "put away" : "saved"} ${new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` })),
    press("Open", () => reopen(windowId, id)), press("Delete", () => forget(id)))));
}
changed(show);
chrome.storage.local.onChanged.addListener(({ picture }) => picture && show());
await show();
document.body.dataset.ready = "true";
if (location.hash == "#saved") {
  $("saved").scrollIntoView();
}
