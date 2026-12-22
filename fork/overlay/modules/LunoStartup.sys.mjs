/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  LunoChromeExtensions: "resource:///modules/LunoChromeExtensions.sys.mjs",
  LunoUpdate: "resource:///modules/LunoUpdate.sys.mjs",
});

const TERMINAL_PAGE = "chrome://browser/content/luno/terminal.xhtml";

/** luno://terminal. Without URI_SAFE_FOR_UNTRUSTED_CONTENT, websites cannot open or link to it. */
class TerminalPage {
  QueryInterface = ChromeUtils.generateQI(["nsIAboutModule"]);
  newChannel(_uri, loadInfo) {
    return Services.io.newChannelFromURIWithLoadInfo(Services.io.newURI(TERMINAL_PAGE), loadInfo);
  }
  getURIFlags() {
    return Ci.nsIAboutModule.ALLOW_SCRIPT | Ci.nsIAboutModule.IS_SECURE_CHROME_UI;
  }
  getChromeURI() {
    return Services.io.newURI(TERMINAL_PAGE);
  }
}

let registered = false;

export const LunoStartup = {
  /** Runs once, before the first window restores its tabs. */
  register() {
    if (registered) {
      return;
    }
    registered = true;
    Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(
      Components.ID("{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a01}"),
      "luno terminal",
      "@mozilla.org/network/protocol/about;1?what=terminal",
      { createInstance: iid => new TerminalPage().QueryInterface(iid) }
    );
  },

  /** Runs for every browser window once it is usable. */
  windowReady(window) {
    if (!window.toolbar.visible) {
      return;
    }
    this.decorate(window);
    lazy.LunoChromeExtensions.watch(window);
    lazy.LunoUpdate.checkInBackground(window);
  },

  /** Clouds behind the window's colour, and the quiet page an empty Space shows. */
  decorate(window) {
    const { document } = window;
    const make = (tag, props = {}) => Object.assign(document.createElementNS("http://www.w3.org/1999/xhtml", tag), props);
    document.getElementById("zen-browser-background").append(make("div", { className: "luno-clouds" }));
    const home = make("div", { id: "luno-home" });
    const clock = make("time");
    const day = make("p");
    home.append(
      make("img", { className: "luno-seal day", src: "chrome://browser/content/luno/seal-day.webp", alt: "" }),
      make("img", { className: "luno-seal night", src: "chrome://browser/content/luno/seal.webp", alt: "" }),
      clock, day, this.darkChoice(window, home, make)
    );
    document.getElementById("tabbrowser-tabbox").append(home);
    const tick = () => {
      const now = new Date();
      clock.textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      day.textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
      window.setTimeout(tick, 60000 - (Date.now() % 60000) + 20); // on the minute, not every second
    };
    tick();
  },

  /** In dark mode the new tab's sky can stay bright, be dimmed, or turn to night. */
  darkChoice(window, home, make) {
    const PREF = "luno.newtab.dark-sky";
    const group = make("div", { className: "luno-dark-choice" });
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "New tab in dark mode");
    const skies = { bright: "Bright", dimmed: "Dimmed", night: "Night" };
    for (const [sky, textContent] of Object.entries(skies)) {
      const button = make("button", { textContent });
      button.dataset.sky = sky;
      button.addEventListener("click", () => Services.prefs.setStringPref(PREF, sky));
      group.append(button);
    }
    const update = () => {
      const chosen = Services.prefs.getStringPref(PREF, "night");
      home.setAttribute("sky", chosen in skies ? chosen : "night");
      for (const button of group.children) {
        button.setAttribute("aria-pressed", button.dataset.sky == home.getAttribute("sky"));
      }
    };
    Services.prefs.addObserver(PREF, update);
    window.addEventListener("unload", () => Services.prefs.removeObserver(PREF, update), { once: true });
    update();
    return group;
  },

  openTerminal(window) {
    const tab = window.gBrowser.addTrustedTab("about:terminal", { inBackground: false });
    window.gBrowser.selectedTab = tab;
    return tab;
  },
};
