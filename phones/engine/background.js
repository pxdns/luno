/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

// The engine for phones leaves out what a phone has no place for: right-click menus, keyboard
// shortcuts, windows, a side panel. Many extensions set these up when they start and would stop
// there, so on a phone the names exist: there is one window, and the rest does nothing.
{
  const event = () => ({ addListener() {}, removeListener() {}, hasListener: () => false, hasListeners: () => false });
  const does = value => (...given) => {
    const callback = given.at(-1);
    if (typeof callback == "function") {
      setTimeout(callback, 0, value);
      return undefined;
    }
    return Promise.resolve(value);
  };
  const menus = { create: given => given?.id ?? 1, update: does(), remove: does(), removeAll: does(), onClicked: event(), ContextType: {}, ACTION_MENU_TOP_LEVEL_LIMIT: 6 };
  const only = { id: 1, focused: true, type: "normal", state: "fullscreen", incognito: false, alwaysOnTop: false };
  // A hidden page for work that a service worker cannot do. The background is itself a page here and holds it.
  let hidden = null;
  const offscreen = {
    Reason: {},
    hasDocument: async () => !!hidden,
    createDocument: given => {
      if (hidden) return Promise.reject(new Error("Only a single offscreen document may be created."));
      hidden = document.createElement("iframe");
      return new Promise((done, failed) => {
        hidden.onload = () => done();
        hidden.onerror = () => failed(new Error("Page failed to load."));
        hidden.src = chrome.runtime.getURL(given.url);
        (document.body ?? document.documentElement).append(hidden);
      });
    },
    closeDocument: async () => {
      if (!hidden) throw new Error("No current offscreen document.");
      hidden.remove();
      hidden = null;
    },
  };
  const names = {
    offscreen,
    notifications: { create: does(""), update: does(false), clear: does(false), getAll: does({}), getPermissionLevel: does("denied"), onClicked: event(), onButtonClicked: event(), onClosed: event(), onPermissionLevelChanged: event(), onShowSettings: event() },
    idle: { queryState: does("active"), setDetectionInterval: does(), getAutoLockDelay: does(0), onStateChanged: event() },
    contextMenus: menus,
    menus,
    commands: { getAll: does([]), onCommand: event() },
    omnibox: { setDefaultSuggestion: does(), onInputStarted: event(), onInputChanged: event(), onInputEntered: event(), onInputCancelled: event() },
    sidePanel: { setOptions: does(), getOptions: does({}), setPanelBehavior: does(), getPanelBehavior: does({}), open: does() },
    windows: {
      WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2,
      get: does(only), getCurrent: does(only), getLastFocused: does(only), getAll: does([only]), update: does(only), remove: does(),
      create: async (given = {}, callback) => {
        for (const url of [given.url ?? []].flat()) {
          await browser.tabs.create({ url });
        }
        callback?.(only);
        return only;
      },
      onCreated: event(), onRemoved: event(), onFocusChanged: event(), onBoundsChanged: event(),
    },
  };
  for (const space of new Set([globalThis.chrome, globalThis.browser])) {
    for (const [name, value] of Object.entries(names)) {
      try {
        space[name] ??= value;
      } catch (e) {
        console.warn("luno: " + name + " could not be added", e);
      }
    }
    try {
      if (space.scripting) {
        space.scripting.ExecutionWorld ??= { ISOLATED: "ISOLATED", MAIN: "MAIN" };
      }
      // Asked about a permission it has never heard of, Chrome's answer is no. This engine throws.
      for (const name of ["contains", "request"]) {
        const real = space.permissions[name].bind(space.permissions);
        space.permissions[name] = (asked, callback) => {
          const answer = (async () => real(asked))().catch(e => {
            if (asked?.permissions?.length) {
              return false;
            }
            throw e;
          });
          if (typeof callback == "function") {
            answer.then(callback, () => callback(false));
            return undefined;
          }
          return answer;
        };
      }
    } catch (e) {
      console.warn("luno: answers about permissions stay as they are", e);
    }
  }
}
