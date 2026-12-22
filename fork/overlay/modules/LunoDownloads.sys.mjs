/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * What luno knows about each download: the page and Space it came from, when, and its SHA-256, so
 * that it can be checked against the one its maker publishes, and against earlier downloads.
 * Optionally every Space has a folder of its own. Shown at luno://downloads.
 */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Downloads: "resource://gre/modules/Downloads.sys.mjs",
  DownloadPaths: "resource://gre/modules/DownloadPaths.sys.mjs",
});

const BY_SPACE = "luno.downloads.by-space";
const MOST = 500;
const LARGEST = 8 * 1024 ** 3; // reading more than this would keep the disk busy for too long
export const CHANGED = "luno-downloads-changed";

const file = () => PathUtils.join(PathUtils.profileDir, "luno-downloads.json");
let items = [];
let saving = Promise.resolve();
let started = null;
let usualFolder = null;
const seen = new WeakSet();

function changed() {
  Services.obs.notifyObservers(null, CHANGED);
  const data = { items };
  saving = saving.then(() => IOUtils.writeJSON(file(), data, { tmpPath: file() + ".tmp" })).catch(console.error);
}

function currentSpace() {
  const window = Services.wm.getMostRecentWindow("navigator:browser");
  const space = window?.gZenWorkspaces?.workspaceEnabled ? window.gZenWorkspaces.getActiveWorkspace() : null;
  return space ? { id: space.uuid, name: space.name } : null;
}

/** A folder name that every system accepts. */
export function folderName(name) {
  // eslint-disable-next-line no-control-regex
  const safe = name.replace(/[\x00-\x1f/\\:*?"<>|]/g, "_").trim().replace(/^\.+|[. ]+$/g, "").slice(0, 40);
  return safe && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(safe) ? safe : "Space";
}

function pageOf(download) {
  const from = download.source.referrerInfo;
  const page = from?.originalReferrer?.spec ?? from?.computedReferrerSpec ?? "";
  return /^https?:/.test(page) ? page : "";
}

async function finished(download, space) {
  const { path } = download.target;
  const { size } = await IOUtils.stat(path);
  const sha256 = size <= LARGEST ? await IOUtils.computeHexDigest(path, "sha256") : null;
  items = items.filter(item => item.path != path); // the file it named was replaced
  items.push({
    id: Services.uuid.generateUUID().toString().slice(1, -1),
    name: PathUtils.filename(path), path, url: download.source.url.startsWith("data:") ? "" : download.source.url,
    page: pageOf(download), space, at: Date.now(), size, sha256, verified: null,
  });
  items = items.slice(-MOST);
  changed();
}

export const LunoDownloads = {
  /** Runs at every start. */
  start() {
    started ??= (async () => {
      items = await IOUtils.readJSON(file()).then(data => (Array.isArray(data.items) ? data.items : []), () => []);
      const look = download => {
        if (!seen.has(download) && !download.source.isPrivate) {
          download.lunoSpace ??= currentSpace();
          if (download.succeeded) {
            seen.add(download);
            finished(download, download.lunoSpace).catch(console.error);
          }
        }
      };
      const list = await lazy.Downloads.getList(lazy.Downloads.PUBLIC);
      for (const download of await list.getAll()) {
        if (download.succeeded) {
          seen.add(download); // from an earlier run
        }
      }
      let ready = false;
      await list.addView({
        onDownloadAdded: download => ready && look(download),
        onDownloadChanged: look,
        onDownloadRemoved: download => this.forget(item => item.path == download.target.path),
      });
      ready = true;
      Services.obs.addObserver(() => this.forget(() => true), "browser:purge-session-history");
    })();
    return started;
  },

  forget(which) {
    const left = items.filter(item => !which(item));
    if (left.length != items.length) {
      items = left;
      changed();
    }
  },

  /** Newest first, without what came from a Space that is locked now. */
  list(window) {
    return items.filter(item => !item.space || !window.gZenWorkspaces.isSpaceLocked(item.space.id)).reverse().map(item => {
      const earlier = items.filter(other => other != item && other.at < item.at);
      return {
        ...item,
        same: item.sha256 ? earlier.findLast(other => other.sha256 == item.sha256)?.name ?? null : null,
        differs: earlier.findLast(other => other.name == item.name && other.sha256 && other.sha256 != item.sha256)?.at ?? null,
      };
    });
  },

  /** Compares the file as it is now with a SHA-256 that the person pasted, alone or in a line of text. */
  async verify(id, pasted) {
    const item = items.find(i => i.id == id);
    const wanted = /(?<![\da-f])[\da-f]{64}(?![\da-f])/i.exec(pasted)?.[0].toLowerCase();
    if (!wanted) {
      throw new Error("That has no SHA-256 in it: 64 digits and letters from a to f.");
    }
    if (!(await IOUtils.exists(item.path))) {
      throw new Error("The file is no longer where it was saved.");
    }
    item.sha256 = await IOUtils.computeHexDigest(item.path, "sha256");
    item.verified = item.sha256 == wanted;
    changed();
    return item.verified;
  },

  show(id) {
    new lazy.LocalFile(items.find(i => i.id == id).path).reveal();
  },

  /** The folder new downloads go to: the usual one, or the current Space's own within it. */
  async folder(usual) {
    usualFolder = usual;
    const space = Services.prefs.getBoolPref(BY_SPACE, false) && currentSpace();
    if (!space) {
      return usual;
    }
    const own = PathUtils.join(usual, "luno", folderName(space.name));
    try {
      await IOUtils.makeDirectory(own);
      return own;
    } catch (e) {
      console.error(e);
      return usual;
    }
  },

  /** Moves a finished file into another Space's folder. */
  async move(id, space) {
    const item = items.find(i => i.id == id);
    await lazy.Downloads.getPreferredDownloadsDirectory(); // tells folder() which one is the usual one
    const own = PathUtils.join(usualFolder, "luno", folderName(space.name));
    await IOUtils.makeDirectory(own);
    const target = lazy.DownloadPaths.createNiceUniqueFile(new lazy.LocalFile(PathUtils.join(own, item.name))).path;
    const from = item.path;
    await IOUtils.move(from, target);
    Object.assign(item, { path: target, name: PathUtils.filename(target), space });
    changed();
    // The browser's own list of downloads must find the file too.
    const list = await lazy.Downloads.getList(lazy.Downloads.PUBLIC);
    for (const download of await list.getAll()) {
      if (download.target.path == from) {
        download.target.path = target;
        await download.refresh();
      }
    }
  },
};

ChromeUtils.defineLazyGetter(lazy, "LocalFile", () => Components.Constructor("@mozilla.org/file/local;1", "nsIFile", "initWithPath"));
