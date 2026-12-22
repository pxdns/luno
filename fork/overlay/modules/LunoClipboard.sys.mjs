/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * What was copied lately, on this computer only. Off until the person turns it on. What a password
 * manager marks as secret, and what is copied while a private window is in front, is never kept.
 */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AppConstants: "resource://gre/modules/AppConstants.sys.mjs",
  NetUtil: "resource://gre/modules/NetUtil.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  clearInterval: "resource://gre/modules/Timer.sys.mjs",
  setInterval: "resource://gre/modules/Timer.sys.mjs",
});

const ENABLED = "luno.clipboard.enabled";
const EVERY = 700;
const MOST = 200;
const MOST_PICTURES = 30;
const LONGEST = 100_000;
const WIDTH = 440, HEIGHT = 580;
const LARGEST_PICTURE = 6 * 1024 * 1024;
export const CHANGED = "luno-clipboard-changed";

// How password managers say "do not remember this" on Linux, macOS and Windows.
const SECRET = [
  "x-kde-passwordManagerHint",
  "org.nspasteboard.ConcealedType",
  "org.nspasteboard.TransientType",
  "ExcludeClipboardContentFromMonitorProcessing",
];
const GLOBAL = Ci.nsIClipboard.kGlobalClipboard;

export function kindOf(text) {
  const t = text.trim();
  if (/^(#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(rgb|hsl|oklch|oklab|lab|lch)a?\([^()]{3,60}\))$/i.test(t)) {
    return "colour";
  }
  if (/^https?:\/\/\S+$/i.test(t) && URL.canParse(t)) {
    return "link";
  }
  if (/[{};]\s*$|^\s*(const|let|var|function|import|def|class|fn|pub|#include|SELECT|<\w+)\b.*|=>|\)\s*\{/m.test(t) && /[(){}<>;=]/.test(t)) {
    return "code";
  }
  return "text";
}

/** Ways to tidy a text before it is copied again. */
export const CHANGES = {
  UPPERCASE: t => t.toLocaleUpperCase(),
  lowercase: t => t.toLocaleLowerCase(),
  "Title Case": t => t.toLocaleLowerCase().replace(/(^|[\s([{"“‘-])(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase()),
  "One line": t => t.replace(/\s+/g, " ").trim(),
  "Clean link": t => {
    const url = URL.parse(t.trim());
    if (!url) {
      return t;
    }
    for (const name of [...url.searchParams.keys()]) {
      if (/^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid|yclid|_hsenc|_hsmi)$/i.test(name)) {
        url.searchParams.delete(name);
      }
    }
    return url.href;
  },
};

function read(flavour) {
  const transfer = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
  transfer.init(null);
  transfer.addDataFlavor(flavour);
  Services.clipboard.getData(transfer, GLOBAL);
  const data = {};
  try {
    transfer.getTransferData(flavour, data);
  } catch {
    return null; // nothing of this kind
  }
  return data.value;
}

const file = () => PathUtils.join(PathUtils.profileDir, "luno-clipboard.json");
let items = [];
let timer = null;
let last = null;
let loaded = null;
let saving = Promise.resolve();

function changed() {
  Services.obs.notifyObservers(null, CHANGED);
  const data = { items };
  const fresh = file() + ".tmp";
  saving = saving.then(async () => {
    await IOUtils.write(fresh, new Uint8Array()); // no one else may read it, not even while it is written
    await IOUtils.setPermissions(fresh, 0o600);
    await IOUtils.writeJSON(fresh, data);
    await IOUtils.move(fresh, file());
  }).catch(console.error);
}

export const LunoClipboard = {
  get enabled() {
    return Services.prefs.getBoolPref(ENABLED, false);
  },

  get items() {
    return [...items].sort((a, b) => b.pinned - a.pinned || b.at - a.at);
  },

  /** Runs at every start. */
  async start() {
    if (this.enabled && !timer) {
      last = this.look()?.key ?? null; // what was there before is not ours to keep
    }
    await this.load();
    if (this.enabled && !timer) {
      timer = lazy.setInterval(() => this.check(), EVERY);
    }
  },

  /** What was kept before. */
  load() {
    loaded ??= IOUtils.readJSON(file()).then(data => { items = Array.isArray(data.items) ? data.items : []; }, () => {});
    return loaded;
  },

  async enable(on) {
    Services.prefs.setBoolPref(ENABLED, on);
    if (on) {
      await this.start();
    } else {
      lazy.clearInterval(timer);
      timer = null;
    }
    Services.obs.notifyObservers(null, CHANGED);
  },

  /** What the clipboard holds now, or null for nothing that may be kept. */
  look() {
    const { clipboard, focus } = Services;
    if (clipboard.hasDataMatchingFlavors(SECRET, GLOBAL)) {
      return null;
    }
    if (focus.activeWindow && lazy.PrivateBrowsingUtils.isWindowPrivate(focus.activeWindow)) {
      return null;
    }
    if (clipboard.hasDataMatchingFlavors(["text/plain"], GLOBAL)) {
      const text = read("text/plain")?.QueryInterface(Ci.nsISupportsString).data;
      return text?.trim() && text.length <= LONGEST ? { key: "t" + text, kind: kindOf(text), text } : null;
    }
    if (clipboard.hasDataMatchingFlavors(["image/png"], GLOBAL)) {
      const stream = read("image/png");
      if (stream instanceof Ci.nsIInputStream) {
        const size = stream.available();
        if (size && size <= LARGEST_PICTURE) {
          const picture = "data:image/png;base64," + btoa(lazy.NetUtil.readInputStreamToString(stream, size));
          return { key: "p" + picture, kind: "picture", picture };
        }
      }
    }
    return null;
  },

  check() {
    const now = this.look();
    if (!now || now.key == last) {
      return;
    }
    last = now.key;
    const { key, ...fresh } = now;
    const same = items.find(item => (item.picture ?? item.text) == (fresh.picture ?? fresh.text));
    if (same) {
      same.at = Date.now();
      same.copies++;
    } else {
      items.push({ id: Services.uuid.generateUUID().toString().slice(1, -1), ...fresh, at: Date.now(), copies: 1, pinned: false });
    }
    const old = items.filter(item => !item.pinned).sort((a, b) => b.at - a.at);
    const drop = new Set([...old.slice(MOST), ...old.filter(item => item.picture).slice(MOST_PICTURES)]);
    items = items.filter(item => !drop.has(item));
    changed();
  },

  copy(id, change) {
    const item = items.find(i => i.id == id);
    if (!item) {
      return;
    }
    if (item.picture) {
      const data = Uint8Array.from(atob(item.picture.split(",")[1]), c => c.charCodeAt(0)).buffer;
      const image = Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools).decodeImageFromArrayBuffer(data, "image/png");
      const transfer = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
      transfer.init(null);
      transfer.addDataFlavor("application/x-moz-nativeimage");
      transfer.setTransferData("application/x-moz-nativeimage", image);
      Services.clipboard.setData(transfer, null, GLOBAL);
      last = this.look()?.key; // the engine writes the same picture in its own way
    } else {
      const text = change ? CHANGES[change](item.text) : item.text;
      Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
      if (!change) {
        last = "t" + text;
      }
    }
    if (!change) {
      item.at = Date.now();
      changed();
    }
  },

  pin(id) {
    const item = items.find(i => i.id == id);
    item.pinned = !item.pinned;
    changed();
  },

  remove(id) {
    items = items.filter(i => i.id != id);
    changed();
  },

  /** Everything but the pins. */
  clear() {
    items = items.filter(i => i.pinned);
    changed();
  },

  /** A small window of its own, on top of whatever is open: in the middle, or beside the icon that was pressed. */
  open(icon) {
    const open = Services.wm.getMostRecentWindow("luno:clipboard");
    if (open) {
      open.focus();
      return open;
    }
    // On Linux the engine keeps the keyboard away from windows that are always on top.
    let place = (lazy.AppConstants.platform == "linux" ? "" : "alwaysontop,") + "dialog=no,resizable,centerscreen";
    if (icon) {
      const { availLeft, availTop, availWidth, availHeight, scale } = icon;
      const within = (value, from, room, size) => Math.round(Math.max(from + 8, Math.min(value, from + room - size - 8)));
      place = `dialog=yes,titlebar=no,left=${within(icon.x / scale - WIDTH / 2, availLeft, availWidth, WIDTH)},top=${within(icon.y / scale - HEIGHT / 2, availTop, availHeight, HEIGHT)}`;
    }
    const window = Services.ww.openWindow(null, "chrome://browser/content/luno/clipboard.html", "_blank", `chrome,${place},width=${WIDTH},height=${HEIGHT}`, null);
    if (icon) { // goes away like a menu
      window.addEventListener("activate", () => window.addEventListener("deactivate", () => window.close(), { once: true }), { once: true });
    }
    return window;
  },

  /** The icon was pressed at this point of the screen, in its real pixels. Gives the window, if one opened. */
  toggle({ x, y }) {
    const open = Services.wm.getMostRecentWindow("luno:clipboard");
    if (open) {
      open.close();
      return null;
    }
    const { screen, devicePixelRatio: scale } = Services.wm.getMostRecentWindow("navigator:browser") ?? Services.appShell.hiddenDOMWindow;
    return this.open({ x, y, scale, availLeft: screen.availLeft, availTop: screen.availTop, availWidth: screen.availWidth, availHeight: screen.availHeight });
  },
};
