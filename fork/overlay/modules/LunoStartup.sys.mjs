/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  LunoChromeExtensions: "resource:///modules/LunoChromeExtensions.sys.mjs",
  LunoChromeSync: "resource:///modules/LunoChromeSync.sys.mjs",
  LunoIsland: "resource:///modules/LunoIsland.sys.mjs",
  LunoClipboard: "resource:///modules/LunoClipboard.sys.mjs",
  LunoUpdate: "resource:///modules/LunoUpdate.sys.mjs",
});

/** luno's own pages: luno://terminal and so on. */
const PAGES = {
  terminal: { file: "terminal.xhtml", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a01}" },
  break: { file: "break.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a02}" },
  galaxy: { file: "galaxy.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a04}" },
  clipboard: { file: "clipboard.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a05}" },
};

/** Without URI_SAFE_FOR_UNTRUSTED_CONTENT, websites cannot open or link to these. */
class Page {
  constructor(file) {
    this.address = "chrome://browser/content/luno/" + file;
  }

  QueryInterface = ChromeUtils.generateQI(["nsIAboutModule"]);
  newChannel(_uri, loadInfo) {
    return Services.io.newChannelFromURIWithLoadInfo(Services.io.newURI(this.address), loadInfo);
  }
  getURIFlags() {
    return Ci.nsIAboutModule.ALLOW_SCRIPT | Ci.nsIAboutModule.IS_SECURE_CHROME_UI;
  }
  getChromeURI() {
    return Services.io.newURI(this.address);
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
    const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
    for (const [name, { file, id }] of Object.entries(PAGES)) {
      registrar.registerFactory(Components.ID(id), `luno ${name}`, `@mozilla.org/network/protocol/about;1?what=${name}`, {
        createInstance: iid => new Page(file).QueryInterface(iid),
      });
    }
  },

  /** Runs for every browser window once it is usable. */
  windowReady(window) {
    if (!window.toolbar.visible) {
      return;
    }
    this.decorate(window);
    lazy.LunoChromeExtensions.watch(window);
    lazy.LunoUpdate.checkInBackground(window);
    if (Services.prefs.getBoolPref("luno.clipboard.enabled", false)) {
      lazy.LunoClipboard.start().catch(console.error);
    }
    lazy.LunoIsland.start().catch(console.error);
    if (lazy.LunoChromeSync.linked) {
      lazy.LunoChromeSync.start();
      window.setTimeout(() => lazy.LunoChromeSync.sync().catch(console.error), 8000); // after the tabs
    }
  },

  /** Clouds behind the window's colour, and the quiet page an empty Space shows. */
  decorate(window) {
    const { document } = window;
    const make = (tag, props = {}) => Object.assign(document.createElementNS("http://www.w3.org/1999/xhtml", tag), props);
    document.getElementById("zen-browser-background").append(make("div", { className: "luno-clouds" }));
    const home = make("div", { id: "luno-home" });
    const clock = make("time");
    const day = make("p");
    const rest = make("button", { className: "luno-rest", textContent: "Take a break" });
    rest.addEventListener("click", () => this.openBreak(window));
    const blur = () => home.style.setProperty("--luno-blur", `${Services.prefs.getIntPref("luno.newtab.blur", 6)}px`);
    Services.prefs.addObserver("luno.newtab.blur", blur);
    window.addEventListener("unload", () => Services.prefs.removeObserver("luno.newtab.blur", blur), { once: true });
    blur();
    home.append(make("div", { className: "luno-mark" }), clock, day, rest, this.darkChoice(window, home, make));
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

  openBreak(window) {
    this.openPage(window, "break");
  },

  /** One of each is enough, so an open one is shown again. */
  openPage(window, name) {
    window.switchToTabHavingURI("about:" + name, true, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  },

  openTerminal(window) {
    const tab = window.gBrowser.addTrustedTab("about:terminal", { inBackground: false });
    window.gBrowser.selectedTab = tab;
    return tab;
  },
};
