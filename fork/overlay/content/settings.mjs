/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** luno's own cards in Settings: "Chrome on this computer", the new tab's picture, and fonts. */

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
  $("luno-chrome-passwords").hidden = busy || !Services.prefs.getStringPref("luno.chrome-sync.passwords-problem", "");
}

$("luno-chrome-link").addEventListener("click", () => LunoChromeSync.link(found[$("luno-chrome-profile").value]).catch(console.error));
$("luno-chrome-now").addEventListener("click", () => LunoChromeSync.sync({ again: true }).catch(console.error));
$("luno-chrome-passwords").addEventListener("click", () => Services.wm.getMostRecentWindow("navigator:browser").openTrustedLinkIn("about:logins", "tab"));
$("luno-chrome-unlink").addEventListener("click", () => LunoChromeSync.unlink());

Services.obs.addObserver(show, CHANGED);
window.addEventListener("unload", () => Services.obs.removeObserver(show, CHANGED), { once: true });

show();
LunoChromeSync.profiles().then(list => {
  found = list;
  $("luno-chrome-profile").replaceChildren(...found.map(({ name }, i) => Object.assign(document.createElementNS("http://www.w3.org/1999/xhtml", "option"), { value: i, textContent: name })));
  show();
});

// ---- Appearance: a picture of one's own ----

const { LunoLook, CHANGED: LOOK } = ChromeUtils.importESModule("resource:///modules/LunoLook.sys.mjs");
const html = (tag, props) => Object.assign(document.createElementNS("http://www.w3.org/1999/xhtml", tag), props);

function choose(title, filter, pattern) {
  const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  picker.init(window.browsingContext, title, Ci.nsIFilePicker.modeOpen);
  picker.appendFilter(filter, pattern);
  return new Promise(resolve => picker.open(result => resolve(result == Ci.nsIFilePicker.returnOK ? picker.file.path : null)));
}

/** Runs an action and says how it went. */
async function attempt(status, action) {
  try {
    status.textContent = (await action()) ?? status.textContent;
  } catch (e) {
    status.textContent = e.message;
  }
}

$("luno-picture-choose").addEventListener("click", () => attempt($("luno-picture-status"), async () => {
  const path = await choose("Choose a picture", "Pictures", "*.png; *.jpg; *.jpeg; *.webp; *.gif; *.avif");
  if (path) {
    await LunoLook.setPicture(path);
    return "Your picture is on the new tab.";
  }
  return null;
}));
$("luno-picture-remove").addEventListener("click", () => attempt($("luno-picture-status"), async () => {
  await LunoLook.removePicture();
  return "The sky is back.";
}));

// ---- Appearance: calendars ----

const { LunoCalendar, CHANGED: CALENDAR } = ChromeUtils.importESModule("resource:///modules/LunoCalendar.sys.mjs");

function showCalendars() {
  const { addresses } = LunoCalendar;
  $("luno-calendar-list").hidden = !addresses.length;
  $("luno-calendar-list").replaceChildren(...addresses.map(address => {
    // Such an address is as good as a password: only where it is from is shown.
    const url = new URL(address), name = url.protocol == "file:" ? decodeURIComponent(url.pathname.split("/").at(-1)) : url.hostname;
    const remove = html("button", { className: "zen-settings-button", textContent: `Remove ${name}` });
    remove.addEventListener("click", () => LunoCalendar.remove(address));
    return remove;
  }));
}

const addCalendar = address => attempt($("luno-calendar-status"), async () => {
  if (!address) {
    return null;
  }
  $("luno-calendar-status").textContent = "Reading the calendar…";
  await LunoCalendar.add(address);
  $("luno-calendar").value = "";
  return "Your calendar is in Halo.";
});
$("luno-calendar-add").addEventListener("click", () => addCalendar($("luno-calendar").value));
$("luno-calendar-file").addEventListener("click", async () => {
  const path = await choose("Choose a calendar", "Calendars", "*.ics");
  await addCalendar(path && PathUtils.toFileURI(path));
});
Services.obs.addObserver(showCalendars, CALENDAR);
window.addEventListener("unload", () => Services.obs.removeObserver(showCalendars, CALENDAR), { once: true });
showCalendars();

// ---- Appearance: fonts ----

const KNOWN = ["Atkinson Hyperlegible", "DM Sans", "Figtree", "Fira Code", "Fira Sans", "IBM Plex Mono", "IBM Plex Sans", "Inter", "JetBrains Mono", "Karla", "Lato", "Lexend", "Lora", "Manrope", "Merriweather", "Montserrat", "Noto Sans", "Nunito", "Open Sans", "Outfit", "Poppins", "Public Sans", "Quicksand", "Roboto", "Roboto Mono", "Rubik", "Source Code Pro", "Source Sans 3", "Space Grotesk", "Space Mono", "Work Sans"];
$("luno-font-names").append(...KNOWN.map(value => html("option", { value })));

function showLook() {
  $("luno-picture-remove").hidden = !LunoLook.picture;
  const { families } = LunoLook;
  for (const [id, chosen] of [["interface", LunoLook.interfaceFont], ["terminal", LunoLook.terminalFont]]) {
    const select = $("luno-font-" + id);
    select.replaceChildren(html("option", { value: "", textContent: "As it comes" }), ...families.map(({ family }) => html("option", { value: family, textContent: family })));
    select.value = chosen;
  }
  $("luno-font-list").hidden = !families.length;
  $("luno-font-list").replaceChildren(...families.map(({ family }) => {
    const remove = html("button", { className: "zen-settings-button", textContent: `Remove ${family}` });
    remove.addEventListener("click", () => LunoLook.removeFont(family));
    return remove;
  }));
}

for (const where of ["interface", "terminal"]) {
  $("luno-font-" + where).addEventListener("change", event => LunoLook.use(where, event.target.value));
}
$("luno-font-google").addEventListener("click", () => attempt($("luno-font-status"), async () => {
  $("luno-font-google").disabled = true;
  $("luno-font-status").textContent = "Fetching it from Google Fonts…";
  try {
    return `${await LunoLook.addGoogleFont($("luno-font-name").value)} is ready to choose.`;
  } finally {
    $("luno-font-google").disabled = false;
  }
}));
$("luno-font-file").addEventListener("click", () => attempt($("luno-font-status"), async () => {
  const path = await choose("Choose a font", "Fonts", "*.woff2; *.woff; *.ttf; *.otf");
  return path ? `${await LunoLook.addFont(path)} is ready to choose.` : null;
}));

Services.obs.addObserver(showLook, LOOK);
window.addEventListener("unload", () => Services.obs.removeObserver(showLook, LOOK), { once: true });
await LunoLook.start();
showLook();
