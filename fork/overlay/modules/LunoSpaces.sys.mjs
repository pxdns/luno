/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Keeping Spaces for later. A saved Space is a copy of its tabs as they are now; archiving saves a
 * Space and puts it away. They wait on this computer, at luno://spaces.
 *
 * Also luno's own lock for Spaces on Linux, where there is no fingerprint or sign-in prompt to ask.
 */

const file = () => PathUtils.join(PathUtils.profileDir, "luno-saved-spaces.json");
const PASSWORD = "luno.spaces.password";
const ROUNDS = 600_000;
export const CHANGED = "luno-saved-spaces-changed";

let saved = null;

async function load() {
  saved ??= await IOUtils.readJSON(file()).then(data => (Array.isArray(data) ? data : []), () => []);
  return saved;
}

async function store() {
  await IOUtils.writeJSON(file(), saved, { tmpPath: file() + ".tmp" });
  Services.obs.notifyObservers(null, CHANGED);
}

function tabsOf(window, id) {
  return window.gZenWorkspaces.allStoredTabs.filter(tab =>
    tab.getAttribute("zen-workspace-id") == id && !tab.closing &&
    !tab.hasAttribute("zen-essential") && !tab.hasAttribute("zen-empty-tab") && !tab.hasAttribute("zen-glance-tab"));
}

async function digest(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, key, 256);
  return new Uint8Array(bits).toHex();
}

/** null when the person changes their mind. */
function ask(window, text) {
  const answer = { value: "" };
  return Services.prompt.promptPassword(window, "Locked Spaces", text, answer, null, {}) ? answer.value : null;
}

export const LunoSpaces = {
  async list() {
    return [...(await load())].reverse();
  },

  async save(window, id = window.gZenWorkspaces.activeWorkspace, archived = false) {
    const { gZenWorkspaces, gBrowser } = window;
    const space = gZenWorkspaces.getWorkspaceFromId(id);
    if (!space || gZenWorkspaces.isSpaceLocked(id)) {
      throw new Error("A locked Space cannot be saved. Unlock it first.");
    }
    const tabs = [];
    for (const tab of tabsOf(window, id)) {
      // A tab that has not loaded yet has its address in its saved state only.
      const state = tab.linkedPanel ? {} : JSON.parse(window.SessionStore.getTabState(tab));
      const page = state.entries?.[(state.index || state.entries.length) - 1];
      const address = page?.url ?? gBrowser.getBrowserForTab(tab).currentURI.spec;
      if (/^(https?|file|about|chrome|moz-extension):/.test(address) && address != "about:blank") {
        tabs.push({ url: address, title: page?.title || tab.label, icon: gBrowser.getIcon(tab) || "", pinned: tab.pinned, container: tab.userContextId || 0, folder: tab.group?.isZenFolder ? tab.group.label : "" });
      }
    }
    await load();
    const entry = {
      id: Services.uuid.generateUUID().toString().slice(1, -1), at: Date.now(), archived,
      name: space.name, icon: space.icon ?? "", theme: space.theme, container: space.containerTabId ?? 0, tabs,
    };
    saved.push(entry);
    await store();
    return entry;
  },

  /** Saves the Space and puts it away, as long as another one is left. */
  async archive(window, id = window.gZenWorkspaces.activeWorkspace) {
    const { gZenWorkspaces } = window;
    const others = gZenWorkspaces.getWorkspaces().filter(space => space.uuid != id);
    if (!others.length) {
      throw new Error("This is the only Space, so it has to stay.");
    }
    const entry = await this.save(window, id, true);
    if (gZenWorkspaces.activeWorkspace == id) {
      await gZenWorkspaces.changeWorkspaceWithID(others[0].uuid);
    }
    await gZenWorkspaces.removeWorkspace(id);
    return entry;
  },

  /** Opens a saved Space as a new one. An archived one leaves the archive; a copy stays. */
  async open(window, id) {
    const { gZenWorkspaces, gBrowser } = window;
    const entry = (await load()).find(s => s.id == id);
    const space = await gZenWorkspaces.createAndSaveWorkspace(entry.name, entry.icon || undefined, false, entry.container);
    space.theme = entry.theme;
    gZenWorkspaces.saveWorkspace(space);
    const folders = new Map();
    for (const { url, title, icon, pinned, container, folder } of entry.tabs) {
      const tab = gBrowser.addTrustedTab(url, { createLazyBrowser: true, inBackground: true, skipAnimation: true, lazyTabTitle: title, userContextId: container, pinned: pinned && !folder });
      gBrowser._setTabLabel(tab, title, { isContentTitle: true, _zenChangeLabelFlag: true });
      if (icon.startsWith("data:")) {
        gBrowser.setIcon(tab, icon);
      }
      tab.setAttribute("zen-workspace-id", space.uuid);
      // New tabs may open at the top or beside the current one; these keep the order they had.
      const strip = gZenWorkspaces.workspaceElement(space.uuid);
      const place = pinned ? strip.pinnedTabsContainer : strip.tabsContainer;
      gBrowser.zenHandleTabMove(tab, () => place.insertBefore(tab, place.lastChild));
      if (folder) {
        folders.set(folder, [...(folders.get(folder) ?? []), tab]);
      }
    }
    gBrowser.tabContainer._invalidateCachedTabs();
    for (const [label, tabs] of folders) {
      window.gZenFolders.createFolder(tabs, { label, workspaceId: space.uuid, renameFolder: false });
    }
    if (entry.archived) {
      await this.remove(id);
    }
    return space;
  },

  async remove(id) {
    await load();
    saved = saved.filter(s => s.id != id);
    await store();
  },

  // ---- the lock on Linux ----

  get hasPassword() {
    return !!Services.prefs.getStringPref(PASSWORD, "");
  },

  /** Before the first Space is locked, the person chooses a password for all of them. */
  async readyToLock(window) {
    if (this.hasPassword) {
      return true;
    }
    const first = ask(window, "Choose a password for your locked Spaces. It cannot be recovered. It hides the tabs from someone at your computer; it does not encrypt them.");
    if (!first) {
      return false;
    }
    if (ask(window, "Type it once more.") !== first) {
      Services.prompt.alert(window, "Locked Spaces", "The two were not the same, so nothing was locked.");
      return false;
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    Services.prefs.setStringPref(PASSWORD, `${salt.toHex()}:${await digest(first, salt)}`);
    return true;
  },

  async unlock(window) {
    const [salt, wanted] = Services.prefs.getStringPref(PASSWORD, "").split(":");
    if (!wanted) {
      return true; // locked by a profile from another system
    }
    let text = "Type the password for your locked Spaces.";
    for (;;) {
      const answer = ask(window, text);
      if (answer === null) {
        return false;
      }
      if ((await digest(answer, Uint8Array.fromHex(salt))) == wanted) {
        return true;
      }
      text = "That was not it. Try again.";
    }
  },
};
