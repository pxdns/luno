/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * The island: a small black shape at the top edge of the screen, over every app. It shows what is
 * playing on this computer, a timer, the next thing in the calendar, downloads, changes of the volume,
 * the brightness and the battery, and whether the camera or the microphone is on. `luno --media` says
 * what the computer does. On a Mac with
 * a camera in the screen it wraps around that: `luno --notch` says where it is.
 */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Downloads: "resource://gre/modules/Downloads.sys.mjs",
  LunoCalendar: "resource:///modules/LunoCalendar.sys.mjs",
  Subprocess: "resource://gre/modules/Subprocess.sys.mjs",
  clearInterval: "resource://gre/modules/Timer.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setInterval: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
  webrtcUI: "resource:///modules/webrtcUI.sys.mjs",
});

const ENABLED = "luno.island.enabled";
const PART = "luno.island.show."; // + volume, battery, privacy
const SOON = 10 * 60_000; // how long before it starts an event is shown
const RINGS_FOR = 60_000;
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
let pretended = false; // there is no such camera: then it is drawn, to see what it would hide
let ticking = null;
let computer = null; // volume, muted, brightness, camera, microphone: see fork/launcher/src/computer.rs
let stats = null;
let battery = null;
let notice = null; // something that is shown for a moment: a new volume, or the charger
let noticeEnds = null;
let timer = null; // { ends, minutes }, and `rang` once it has ended
let timerEnds = null;
let sharing = false; // a tab of luno shows the screen to others
let summoned = false; // the person opened it
const putAway = new Set(); // events whose reminder was hidden
let leaving = null;
const downloads = new Set();

let lastActivity;
function camera(place) {
  if (JSON.stringify(place) != JSON.stringify(notch)) {
    notch = place;
    Services.obs.notifyObservers(null, CHANGED);
  }
}

/** The cover of a song that a tab of luno plays: macOS keeps the covers of what it plays to itself. */
function coverOf(title) {
  for (const { gBrowser } of Services.wm.getEnumerator("navigator:browser")) {
    for (const tab of gBrowser?.tabs ?? []) {
      const media = tab.soundPlaying && tab.linkedBrowser.browsingContext?.mediaController;
      if (media) {
        try {
          const about = media.getMetadata(); // throws when the page says nothing
          if (about.title == title && about.artwork.length) {
            return about.artwork.at(-1).src;
          }
        } catch {}
      }
    }
  }
  return "";
}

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
    pretended = !!place; // only tests and pictures do this
    camera(place);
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
      if (!pretended) {
        camera(JSON.parse(text).notch);
      }
    } catch (e) {
      console.error(e);
    }
  },

  /** What the island is about just now, the most pressing first; null for nothing. */
  get activity() {
    if (timer?.rang) {
      return { kind: "ring" };
    }
    if (notice) {
      return notice;
    }
    if (track && songOf(track) != hidden && (track.playing || (shown && leaving))) {
      return { kind: "music" };
    }
    if (timer) {
      return { kind: "timer" };
    }
    if (this.soon) {
      return { kind: "event" };
    }
    if (downloads.size) {
      return { kind: "download" };
    }
    if (this.privacy.length) {
      return { kind: "privacy" };
    }
    return null;
  },

  get pretended() {
    return pretended;
  },

  get computer() {
    return computer;
  },

  get stats() {
    return stats;
  },

  get battery() {
    return battery;
  },

  get timer() {
    return timer;
  },

  get summoned() {
    return summoned;
  },

  set summoned(on) {
    summoned = on;
    this.changed();
  },

  /** What is on: any of "camera", "microphone" and "screen". */
  get privacy() {
    if (!Services.prefs.getBoolPref(PART + "privacy", true)) {
      return [];
    }
    return [computer?.camera && "camera", computer?.microphone && "microphone", sharing && "screen"].filter(Boolean);
  },

  /** The event that starts in the next minutes, or has just begun. */
  get soon() {
    const now = Date.now();
    return lazy.LunoCalendar.events.find(e => !e.day && e.start - now < SOON && now - e.start < 60_000 && !putAway.has(e.title + e.start)) ?? null;
  },

  /** Shows something for a moment. */
  tell(what, time = 1600) {
    if (!this.enabled) {
      return;
    }
    notice = what;
    lazy.clearTimeout(noticeEnds);
    noticeEnds = lazy.setTimeout(() => {
      notice = null;
      this.changed();
    }, time);
    this.changed();
  },

  /** What the battery does; its first word only says how things are. `null` where there is none. */
  power(now) {
    const before = battery;
    battery = now;
    if (before && now && Services.prefs.getBoolPref(PART + "battery", true)) {
      const low = [0.2, 0.1, 0.05].some(level => before.level > level && now.level <= level);
      if (before.charging != now.charging || (low && !now.charging)) {
        this.tell({ kind: "battery", low }, 4000);
        return;
      }
    }
    this.changed();
  },

  startTimer(minutes) {
    this.stopTimer();
    timer = { minutes, ends: Date.now() + minutes * 60_000 };
    timerEnds = lazy.setTimeout(() => {
      timer = { ...timer, rang: true };
      timerEnds = lazy.setTimeout(() => this.stopTimer(), RINGS_FOR);
      this.changed();
    }, minutes * 60_000);
    this.changed();
  },

  stopTimer() {
    lazy.clearTimeout(timerEnds);
    timer = null;
    this.changed();
  },

  /** Opened by its key or its menu, when nothing is going on. */
  toggle() {
    if (!this.possible) {
      return;
    }
    if (!this.enabled) {
      Services.prefs.setBoolPref(ENABLED, true);
    }
    this.summoned = !summoned;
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
      lazy.LunoCalendar.start();
      Services.obs.addObserver(() => this.changed(), "luno-calendar-changed");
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
      ticking ??= lazy.setInterval(() => this.tick(), 2000);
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

  /** What no one tells: that an event comes near, and that a tab shows the screen. */
  tick() {
    const now = !!lazy.webrtcUI.showScreenSharingIndicator;
    const is = this.activity?.kind;
    if (now != sharing || is != lastActivity) {
      sharing = now;
      this.changed();
    }
  },

  hear(news) {
    if (news.computer) {
      const before = computer;
      ({ computer } = news);
      if (before && Services.prefs.getBoolPref(PART + "volume", true)) {
        // Screens that follow the light in the room change a little at a time: that is no news.
        const moved = (a, b, least) => a !== null && b !== null && Math.abs(a - b) >= least;
        if (before.volume !== null && (moved(before.volume, computer.volume, 1) || before.muted != computer.muted)) {
          this.tell({ kind: "volume" });
          return;
        }
        if (moved(before.brightness, computer.brightness, 4)) {
          this.tell({ kind: "brightness" });
          return;
        }
      }
      this.changed();
      return;
    }
    if (news.stats) {
      ({ stats } = news);
      Services.obs.notifyObservers(null, LEVELS);
      return;
    }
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
      track.art ||= coverOf(track.title);
    }
    if (!track?.playing) {
      levels = null;
    }
    this.changed();
  },

  /** `play-pause`, `next`, `previous`, `seek SECONDS`, `levels on|off` or `stats on|off`. */
  async send(command) {
    await (await helper)?.stdin.write(command + "\n").catch(() => {});
  },

  /** Puts away what is shown now: a song until another one starts, a reminder for good. */
  hide() {
    const { activity, soon } = this;
    if (activity?.kind == "ring") {
      this.stopTimer();
    } else if (activity?.kind == "event") {
      putAway.add(soon.title + soon.start);
    } else {
      hidden = songOf(track);
    }
    this.summoned = false;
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
    const before = shown;
    const { activity } = this;
    lastActivity = activity?.kind;
    shown = !!activity || summoned || !!notch; // with nothing to show, exactly the camera's black: a place to point at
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
      const mine = holder;
      mine.addEventListener("load", () => {
        before?.focus();
        if (AppConstants.platform == "win") { // or it would be one more window of luno in the taskbar
          mine.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).visibility = false;
        }
      }, { once: true });
    }
  },

  stop() {
    lazy.clearTimeout(leaving);
    lazy.clearInterval(ticking);
    ticking = null;
    holder?.close();
    holder = null;
    shown = false;
    const old = helper;
    helper = null;
    track = null;
    computer = null;
    summoned = false;
    old?.then(process => process.stdin.close()).catch(() => {}); // it ends by itself then
  },
};
