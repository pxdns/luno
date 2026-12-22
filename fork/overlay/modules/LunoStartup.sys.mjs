/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  LunoAgent: "resource:///modules/LunoAgent.sys.mjs",
  LunoChromeExtensions: "resource:///modules/LunoChromeExtensions.sys.mjs",
  LunoChromeSync: "resource:///modules/LunoChromeSync.sys.mjs",
  LunoIsland: "resource:///modules/LunoIsland.sys.mjs",
  LunoClipboard: "resource:///modules/LunoClipboard.sys.mjs",
  LunoTray: "resource:///modules/LunoTray.sys.mjs",
  LunoDownloads: "resource:///modules/LunoDownloads.sys.mjs",
  LunoLook: "resource:///modules/LunoLook.sys.mjs",
  LunoTour: "resource:///modules/LunoTour.sys.mjs",
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  LunoUpdate: "resource:///modules/LunoUpdate.sys.mjs",
});

/** luno's own pages: luno://terminal and so on. */
const PAGES = {
  terminal: { file: "terminal.xhtml", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a01}" },
  break: { file: "break.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a02}" },
  galaxy: { file: "galaxy.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a04}" },
  clipboard: { file: "clipboard.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a05}" },
  spaces: { file: "spaces.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a06}" },
  downloads: { file: "downloads.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a07}" },
  ai: { file: "ai.html", id: "{5b1f7f0e-3d0c-4f0e-9a55-6a1f1c7d1a08}" },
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
    this.tint(window);
    lazy.LunoLook.start().catch(console.error);
    lazy.LunoDownloads.start().catch(console.error);
    lazy.LunoAgent.start().catch(console.error);
    lazy.LunoTour.offer(window);
    lazy.LunoChromeExtensions.watch(window);
    lazy.LunoUpdate.checkInBackground(window);
    if (Services.prefs.getBoolPref("luno.clipboard.enabled", false)) {
      lazy.LunoClipboard.start().catch(console.error);
    }
    lazy.LunoIsland.start().catch(console.error);
    lazy.LunoTray.start().catch(console.error);
    if (lazy.LunoChromeSync.linked) {
      lazy.LunoChromeSync.start();
      window.setTimeout(() => lazy.LunoChromeSync.sync().catch(console.error), 8000); // after the tabs
    }
  },

  /** Colours whatever it is used on: its own light and shade, in the colour of the Space. */
  tint({ document }) {
    const make = (tag, attributes, ...inside) => {
      const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.entries(attributes).forEach(pair => e.setAttribute(...pair));
      e.append(...inside);
      return e;
    };
    document.body.append(make("svg", { width: 0, height: 0, "aria-hidden": true, style: "position: absolute" },
      make("filter", { id: "luno-tint", "color-interpolation-filters": "sRGB", x: 0, y: 0, width: 1, height: 1 },
        make("feFlood", { style: "flood-color: var(--zen-primary-color)", result: "colour" }),
        make("feBlend", { in: "colour", in2: "SourceGraphic", mode: "color" }),
        make("feComposite", { in2: "SourceAlpha", operator: "in" }))));
    const box = document.querySelector("#luno-emoji-tint input"), PREF = "luno.emoji.tint";
    document.getElementById("PanelUI-zen-emojis-picker").addEventListener("popupshowing", () => {
      box.checked = Services.prefs.getBoolPref(PREF);
    });
    box.addEventListener("change", () => Services.prefs.setBoolPref(PREF, box.checked));
  },

  /** Clouds behind the window's colour, and the quiet page an empty Space shows. */
  decorate(window) {
    const { document } = window;
    const make = (tag, props = {}) => Object.assign(document.createElementNS("http://www.w3.org/1999/xhtml", tag), props);
    document.getElementById("zen-browser-background").append(make("div", { className: "luno-clouds" }));
    const home = make("div", { id: "luno-home" });
    const clock = make("time");
    const day = make("p");
    const rest = make("button", { className: "luno-rest", textContent: "Lull", title: "A few quiet minutes, with soft sound and a slow breath" });
    rest.addEventListener("click", () => this.openBreak(window));
    const blur = () => home.style.setProperty("--luno-blur", `${Services.prefs.getIntPref("luno.newtab.blur", 6)}px`);
    Services.prefs.addObserver("luno.newtab.blur", blur);
    window.addEventListener("unload", () => Services.prefs.removeObserver("luno.newtab.blur", blur), { once: true });
    blur();
    home.append(make("div", { className: "luno-mark" }), clock, day, rest, this.bookmarks(window, make), this.darkChoice(window, home, make));
    document.getElementById("tabbrowser-tabbox").append(home);
    const picture = () => {
      const url = lazy.LunoLook.picture;
      home.toggleAttribute("own-picture", !!url);
      home.style.setProperty("--luno-picture", url ? `url("${url}")` : "none");
    };
    Services.obs.addObserver(picture, "luno-look-changed");
    window.addEventListener("unload", () => Services.obs.removeObserver(picture, "luno-look-changed"), { once: true });
    picture();
    const tick = () => {
      const now = new Date();
      clock.textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      day.textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
      window.setTimeout(tick, 60000 - (Date.now() % 60000) + 20); // on the minute, not every second
    };
    tick();
  },

  /** The first bookmarks of the toolbar, on the new tab, once the person asks for them. */
  bookmarks(window, make) {
    const PREF = "luno.newtab.bookmarks";
    const { PlacesUtils } = lazy;
    const row = make("nav", { className: "luno-bookmarks" });
    row.setAttribute("aria-label", "Bookmarks");
    const fill = async () => {
      row.hidden = !Services.prefs.getBoolPref(PREF, false);
      if (row.hidden) {
        return;
      }
      const found = [];
      const guid = PlacesUtils.bookmarks.toolbarGuid;
      await PlacesUtils.bookmarks.fetch({ parentGuid: guid }, b => found.push(b));
      const pages = found.filter(b => b.type == PlacesUtils.bookmarks.TYPE_BOOKMARK).sort((a, b) => a.index - b.index).slice(0, 12);
      row.replaceChildren(...pages.map(({ title, url }) => {
        const link = make("button", { title: url.href });
        link.append(make("img", { src: "page-icon:" + url.href, alt: "" }), make("span", { textContent: title || url.host }));
        link.addEventListener("click", event => window.openTrustedLinkIn(url.href, window.whereToOpenLink(event) == "current" ? "tab" : window.whereToOpenLink(event)));
        return link;
      }));
    };
    const later = () => {
      window.clearTimeout(row.wait);
      row.wait = window.setTimeout(() => fill().catch(console.error), 200);
    };
    const events = ["bookmark-added", "bookmark-removed", "bookmark-moved", "bookmark-title-changed", "bookmark-url-changed"];
    PlacesUtils.observers.addListener(events, later);
    Services.prefs.addObserver(PREF, later);
    window.addEventListener("unload", () => {
      PlacesUtils.observers.removeListener(events, later);
      Services.prefs.removeObserver(PREF, later);
    }, { once: true });
    later();
    return row;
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
