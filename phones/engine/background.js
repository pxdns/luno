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
  const names = {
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
  }
}
