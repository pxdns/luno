/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Keepsake's icon in the Mac's menu bar, or beside the clock on Windows and Linux, for as long as luno
 * runs. On a Mac and on Windows the engine shows a real menu there. On Linux `luno --tray` holds the
 * icon and says when it is pressed, and Keepsake's small window opens beside it.
 */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AppConstants: "resource://gre/modules/AppConstants.sys.mjs",
  LunoClipboard: "resource:///modules/LunoClipboard.sys.mjs",
  Subprocess: "resource://gre/modules/Subprocess.sys.mjs",
});

const ENABLED = "luno.tray.enabled";
const MOST = 12;
const WIDEST = 48;

let started = false;
let holder = null; // the window that the menu belongs to
let menu = null;
let helper = null;

const bar = () => Cc["@mozilla.org/widget/systemstatusbar;1"]?.getService(Ci.nsISystemStatusBar);

/** One line of a menu for what was copied. */
export function lineFor({ text }) {
  const line = text.slice(0, 1000).replace(/\s+/g, " ").trim();
  return line.length > WIDEST ? line.slice(0, WIDEST - 1).trimEnd() + "…" : line;
}

export const LunoTray = {
  get enabled() {
    return Services.prefs.getBoolPref(ENABLED, true);
  },

  set enabled(on) {
    Services.prefs.setBoolPref(ENABLED, on);
  },

  /** Where the icon is, in the words of this system. */
  get place() {
    return lazy.AppConstants.platform == "macosx" ? "menu bar" : "tray";
  },

  /** Runs for every browser window. */
  async start() {
    if (!started) {
      started = true;
      Services.prefs.addObserver(ENABLED, () => (this.enabled ? this.show() : this.stop()));
      Services.obs.addObserver(() => this.stop(), "quit-application");
      Services.obs.addObserver(() => this.fill(), "luno-clipboard-changed");
      Services.ww.registerNotification((_window, topic) => {
        // Without this, luno would keep running for the icon alone.
        if (topic == "domwindowclosed" && lazy.AppConstants.platform != "macosx" && !Services.wm.getMostRecentWindow("navigator:browser")) {
          this.stop();
        }
      });
    }
    await this.show();
  },

  async show() {
    if (!this.enabled) {
      return;
    }
    if (lazy.AppConstants.platform == "linux") {
      await this.listen();
    } else if (!holder || holder.closed) {
      this.hold();
    }
  },

  stop() {
    if (menu) {
      try {
        bar()?.removeItem(menu);
      } catch (e) {
        console.error(e);
      }
    }
    menu = null;
    holder?.close();
    holder = null;
    helper?.then(process => process.kill(), () => {});
    helper = null;
  },

  /** The menu needs a window to live in; this one is never seen. */
  hold() {
    const before = Services.focus.activeWindow;
    const mine = Services.ww.openWindow(null, "chrome://browser/content/luno/tray.xhtml", "_blank", "chrome,dialog=yes,popup=yes,titlebar=no,suppressanimation,width=1,height=1,left=-100,top=-100", null);
    holder = mine;
    mine.addEventListener("load", async () => {
      before?.focus();
      // Or it would be one more window of luno in the taskbar.
      mine.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).visibility = false;
      await lazy.LunoClipboard.load();
      if (holder != mine) {
        return; // switched off meanwhile
      }
      menu = mine.document.getElementById("luno-tray");
      menu.setAttribute("system", lazy.AppConstants.platform);
      menu.addEventListener("popupshowing", () => this.fill());
      this.fill();
      bar()?.addItem(menu);
    }, { once: true });
  },

  fill() {
    if (!menu) {
      return;
    }
    const { document } = holder;
    const { enabled, items } = lazy.LunoClipboard;
    const item = (label, action) => {
      const node = document.createXULElement("menuitem");
      node.setAttribute("label", label);
      if (action) {
        node.addEventListener("command", action);
      } else {
        node.setAttribute("disabled", "true");
      }
      return node;
    };
    const line = () => document.createXULElement("menuseparator");
    const latest = items.slice(0, MOST).map(copied => {
      const node = item(copied.picture ? "Picture" : lineFor(copied), () => lazy.LunoClipboard.copy(copied.id));
      if (copied.picture) {
        node.className = "menuitem-iconic";
        node.setAttribute("image", copied.picture);
      }
      return node;
    });
    const hide = item("Hide This Icon", () => { this.enabled = false; });
    menu.querySelector("menupopup").replaceChildren(...(enabled
      ? [...(latest.length ? latest : [item("Copy something and it shows up here")]), line(),
        item("Open Keepsake", () => lazy.LunoClipboard.open()), item("Clear", () => lazy.LunoClipboard.clear()), line(),
        item("Turn Off Keepsake", () => lazy.LunoClipboard.enable(false)), hide]
      : [item("Keepsake remembers what you copy, on this computer only"), item("Turn On Keepsake", () => lazy.LunoClipboard.enable(true)), line(), hide]));
  },

  /** Linux. Without a tray, as in plain GNOME, the helper waits for one and nothing shows. */
  async listen() {
    if (helper) {
      return;
    }
    const command = PathUtils.join(Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path, "luno");
    const mine = lazy.Subprocess.call({ command, arguments: ["--tray"], stderr: "ignore" });
    helper = mine;
    let rest = "";
    try {
      const { stdout } = await mine;
      let text;
      while ((text = await stdout.readString())) {
        const lines = (rest + text).split("\n");
        rest = lines.pop();
        for (const pressed of lines) {
          const [x, y] = pressed.split(" ").map(Number);
          lazy.LunoClipboard.toggle({ x, y })?.addEventListener("MozAfterPaint", async () => {
            (await mine).stdin.write("front\n").catch(console.error);
          }, { once: true });
        }
      }
    } catch (e) {
      console.error(e);
    }
    if (helper == mine) {
      helper = null;
    }
  },
};
