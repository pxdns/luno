/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The island: a small black shape at the top edge of the screen, over every app, that shows what is
 * playing on this computer and how far downloads are. `luno --media` says what is playing. On a Mac with
 * a camera in the screen it wraps around that: `luno --notch` says where it is.
 */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Downloads: "resource://gre/modules/Downloads.sys.mjs",
  Subprocess: "resource://gre/modules/Subprocess.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});

const ENABLED = "luno.island.enabled";
const PAUSED_FOR = 60_000; // a paused song goes away after a minute
export const CHANGED = "luno-island-changed";
export const LEVELS = "luno-island-levels";

let helper = null;
let started = false;
let track = null;
let levels = null;
let holder = null; // the window that holds the panel; opened once, so that a new song never takes the focus
let shown = false;
let hidden = null; // the song that was put away
let notch = null;
let leaving = null;
const downloads = new Set();

const songOf = t => t && `${t.source}\n${t.title}\n${t.artist}`;

/** The small program next to the browser's own. */
function command() {
  const file = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent;
  file.append(AppConstants.platform == "win" ? "luno.exe" : "luno");
  return file.path;
}

export const LunoIsland = {
  get enabled() {
    return Services.prefs.getBoolPref(ENABLED, true);
  },

  /** Wayland lets no app choose where its windows go, so there is no island there. */
  get possible() {
    return AppConstants.platform != "linux" || Cc["@mozilla.org/gfx/info;1"].getService(Ci.nsIGfxInfo).windowProtocol.startsWith("x11");
  },

  get track() {
    return track;
  },

  /** Whether there is something to show now. */
  get shown() {
    return shown;
  },

  /** Where the camera is on a Mac that has it in the screen: `{ left, width, height }`, or null. */
  get notch() {
    return notch;
  },

  set notch(place) {
    if (JSON.stringify(place) != JSON.stringify(notch)) {
      notch = place;
      Services.obs.notifyObservers(null, CHANGED);
    }
  },

  /** Asked each time the island appears: another screen may be the main one by then. */
  async measure() {
    if (AppConstants.platform != "macosx") {
      return;
    }
    try {
      const { stdout } = await lazy.Subprocess.call({ command: command(), arguments: ["--notch"], stderr: "ignore" });
      let text = "", part;
      while ((part = await stdout.readString())) {
        text += part;
      }
      this.notch = JSON.parse(text).notch;
    } catch (e) {
      console.error(e);
    }
  },

  get levels() {
    return levels;
  },

  get downloads() {
    return [...downloads].map(d => ({
      name: PathUtils.filename(d.target.path),
      progress: d.hasProgress ? d.progress : null,
    }));
  },

  /** Runs at every start, and again when the setting changes. */
  async start() {
    if (!started) {
      started = true;
      if (AppConstants.platform == "macosx") {
        // Without this the engine keeps every panel below the menu bar, and the camera is in it.
        Services.prefs.getDefaultBranch("").setIntPref("ui.menusCanOverlapOSBar", 1);
      }
      Services.prefs.addObserver(ENABLED, () => (this.enabled ? this.start() : this.stop()));
      Services.obs.addObserver(() => this.stop(), "quit-application");
      Services.ww.registerNotification((_window, topic) => {
        // Without this, luno would keep running for the island alone.
        if (topic == "domwindowclosed" && AppConstants.platform != "macosx" && !Services.wm.getMostRecentWindow("navigator:browser")) {
          this.stop();
        }
      });
      const list = await lazy.Downloads.getList(lazy.Downloads.PUBLIC);
      const look = d => {
        const before = downloads.size;
        if (d.stopped) {
          downloads.delete(d);
        } else {
          downloads.add(d);
        }
        if (before || downloads.size) {
          this.changed();
        }
      };
      await list.addView({
        onDownloadAdded: look,
        onDownloadChanged: look,
        onDownloadRemoved: d => {
          downloads.delete(d);
          this.changed();
        },
      });
    }
    if (this.enabled && this.possible && !helper) {
      this.measure();
      this.open();
      await this.listen();
    }
  },

  async listen() {
    const mine = lazy.Subprocess.call({ command: command(), arguments: ["--media"], stderr: "ignore" });
    helper = mine;
    let rest = "";
    try {
      const { stdout } = await mine;
      let text;
      while ((text = await stdout.readString())) {
        const lines = (rest + text).split("\n");
        rest = lines.pop();
        for (const line of lines) {
          this.hear(JSON.parse(line));
        }
      }
    } catch (e) {
      console.error(e);
    }
    if (helper == mine) { // no media service here; downloads still show
      track = null;
      this.changed();
    }
  },

  hear(news) {
    if (news.levels) {
      ({ levels } = news);
      Services.obs.notifyObservers(null, LEVELS);
      return;
    }
    ({ track } = news);
    if (track) {
      if (track.source.startsWith("luno")) {
        track.source = "luno"; // the engine puts the maker's name before the browser's
      }
      track.at = Date.now();
    }
    if (!track?.playing) {
      levels = null;
    }
    this.changed();
  },

  /** `play-pause`, `next`, `previous`, `seek SECONDS`, `levels on` or `levels off`. */
  async send(command) {
    await (await helper)?.stdin.write(command + "\n").catch(() => {});
  },

  /** Puts the island away until another song starts. */
  hide() {
    hidden = songOf(track);
    this.changed();
  },

  changed() {
    lazy.clearTimeout(leaving);
    if (track?.playing && songOf(track) != hidden) {
      hidden = null;
    }
    const paused = track && !track.playing;
    if (paused) {
      const left = track.at + PAUSED_FOR - Date.now();
      leaving = left > 0 ? lazy.setTimeout(() => this.changed(), left + 20) : null;
    }
    const song = track && songOf(track) != hidden && (track.playing || (shown && leaving));
    const before = shown;
    shown = !!(song || downloads.size);
    if (shown && !before) {
      this.measure();
    }
    Services.obs.notifyObservers(null, CHANGED);
  },

  open() {
    if (!holder || holder.closed) {
      const before = Services.focus.activeWindow;
      const features = "chrome,dialog=yes,popup=yes,titlebar=no,suppressanimation,width=1,height=1,left=-100,top=-100";
      holder = Services.ww.openWindow(null, "chrome://browser/content/luno/island.xhtml", "_blank", features, null);
      holder.addEventListener("load", () => before?.focus(), { once: true });
    }
  },

  stop() {
    lazy.clearTimeout(leaving);
    holder?.close();
    holder = null;
    shown = false;
    const old = helper;
    helper = null;
    track = null;
    old?.then(process => process.stdin.close()).catch(() => {}); // it ends by itself then
  },
};
