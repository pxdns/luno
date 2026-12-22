/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Keeps luno in step with a Chrome profile on this computer. Google lets only Chrome sign in to
 * Chrome's sync, so Chrome itself keeps talking to Google and luno follows what Chrome stores here:
 * a change made on the person's phone reaches Chrome, and then luno. It goes one way; nothing in
 * Chrome is ever changed. Unlinking keeps everything that was brought over.
 */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  ChromeMigrationUtils: "moz-src:///browser/components/migration/ChromeMigrationUtils.sys.mjs",
  MigrationUtils: "moz-src:///browser/components/migration/MigrationUtils.sys.mjs",
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  clearInterval: "resource://gre/modules/Timer.sys.mjs",
  setInterval: "resource://gre/modules/Timer.sys.mjs",
});
ChromeUtils.defineLazyGetter(lazy, "chromeImport", () => ChromeUtils.importESModule("resource:///modules/LunoChromeImport.sys.mjs"));

const PREF = "luno.chrome-sync.";
const EVERY = 5 * 60 * 1000;
const HISTORY_DAYS = 180;
const HISTORY_AT_ONCE = 5000;
export const CHANGED = "luno-chrome-sync-changed";

// Browsers made from Chrome that keep their data in the same way.
const BROWSERS = ["chrome", "brave", "chromium-edge", "vivaldi", "opera", "chromium"];

const get = name => Services.prefs.getStringPref(PREF + name, "");
const set = (name, value) => Services.prefs.setStringPref(PREF + name, String(value));

/** Chrome's bookmark tree as one for Places. Its own pages (chrome://…) have no place here. */
export function convertBookmarks(nodes = []) {
  const { TYPE_BOOKMARK, TYPE_FOLDER } = lazy.PlacesUtils.bookmarks;
  const out = [];
  for (const node of nodes) {
    if (node.type == "folder") {
      out.push({ type: TYPE_FOLDER, title: node.name ?? "", children: convertBookmarks(node.children) });
    } else if (node.type == "url" && URL.canParse(node.url) && !/^(chrome|edge|brave|vivaldi|opera|about|javascript|data):/i.test(node.url)) {
      out.push({ type: TYPE_BOOKMARK, title: node.name ?? "", url: node.url });
    }
  }
  return out;
}

async function modified(path) {
  return (await IOUtils.stat(path).catch(() => null))?.lastModified ?? 0;
}

let timer = null;
let running = null;

export const LunoChromeSync = {
  get linked() {
    return get("browser") ? { browser: get("browser"), profile: get("profile"), name: get("name") } : null;
  },

  get lastTime() {
    return Number(get("last-time")) || 0;
  },

  get busy() {
    return !!running;
  },

  /** The profiles that can be followed: [{ browser, profile, name }]. */
  async profiles() {
    const found = [];
    for (const browser of BROWSERS) {
      try {
        const migrator = await lazy.MigrationUtils.getMigrator(browser);
        const label = migrator && (await lazy.MigrationUtils.getBrowserName?.(browser));
        for (const { id, name } of (migrator && (await migrator.getSourceProfiles())) || []) {
          if (!id.startsWith("zen-")) { // "All profiles" is an entry of the import window only
            found.push({ browser, profile: id, name: `${label || migrator.constructor.key.replace("chromium-", "").replace(/^./, c => c.toUpperCase())}: ${name || id}` });
          }
        }
      } catch (e) {
        console.error(`luno: could not look for ${browser} profiles`, e);
      }
    }
    return found;
  },

  /** Brings everything over once, and follows the profile from then on. */
  async link({ browser, profile, name }) {
    this.forget();
    set("browser", browser);
    set("profile", profile);
    set("name", name);
    this.start();
    await this.sync({ first: true });
  },

  /** Stops following. Bookmarks, history and the rest stay. */
  unlink() {
    this.forget();
    this.stop();
    Services.obs.notifyObservers(null, CHANGED);
  },

  forget() {
    for (const name of ["browser", "profile", "name", "folder", "bookmarks", "history", "passwords", "last-time", "problem"]) {
      Services.prefs.clearUserPref(PREF + name);
    }
  },

  /** Runs at every start. */
  start() {
    if (this.linked && !timer) {
      timer = lazy.setInterval(() => this.sync(), EVERY);
    }
  },

  stop() {
    lazy.clearInterval(timer);
    timer = null;
  },

  sync(options = {}) {
    if (!this.linked) {
      return Promise.resolve();
    }
    running ??= this.run(options).finally(() => {
      running = null;
      Services.obs.notifyObservers(null, CHANGED);
    });
    Services.obs.notifyObservers(null, CHANGED);
    return running;
  },

  async run({ first = false }) {
    const { browser, profile } = this.linked;
    const problems = [];
    const step = async (what, work) => {
      try {
        await work();
      } catch (e) {
        console.error(`luno: ${what} could not be synced from Chrome`, e);
        problems.push(what);
      }
    };
    const migrator = await lazy.MigrationUtils.getMigrator(browser);
    const base = migrator && (await migrator._getChromeUserDataPathIfExists());
    const folder = base && PathUtils.join(base, profile);
    if (!folder || !(await IOUtils.exists(folder))) {
      set("problem", "The profile can no longer be found on this computer.");
      return;
    }
    await step("bookmarks", () => this.bookmarks(folder));
    await step("history", () => this.history(folder));

    const types = lazy.MigrationUtils.resourceTypes;
    const logins = String(Math.max(...(await Promise.all(["Login Data", "Login Data For Account"].map(name => modified(PathUtils.join(folder, name)))))));
    const wanted = new Map([[types.EXTENSIONS, "extensions"]]);
    if (first) {
      wanted.set(types.LUNO_SETTINGS, "settings").set(types.FORMDATA, "form history").set(types.PAYMENT_METHODS, "cards");
    }
    if (logins != "0" && logins != get("passwords")) {
      wanted.set(types.PASSWORDS, "passwords");
    }
    // Reading the passwords' key may make macOS ask, so the rest is only looked up when needed.
    const resources = first || wanted.has(types.PASSWORDS)
      ? await migrator.getResources({ id: profile })
      : [await lazy.chromeImport.extensionsResource(folder)];
    for (const resource of resources) {
      const what = resource && wanted.get(resource.type);
      if (what) {
        await step(what, async () => {
          if (!(await new Promise(resolve => resource.migrate(resolve)))) {
            throw new Error("not everything came over");
          }
          if (resource.type == types.PASSWORDS) {
            set("passwords", logins);
          }
        });
      }
    }
    set("problem", problems.length ? `Some of this did not come over: ${problems.join(", ")}.` : "");
    set("last-time", Date.now());
  },

  /** Chrome's bookmarks live in one folder, which is made anew when they have changed. */
  async bookmarks(folder) {
    const paths = ["Bookmarks", "AccountBookmarks"].map(name => PathUtils.join(folder, name));
    const stamp = (await Promise.all(paths.map(modified))).join(" ");
    if (stamp == get("bookmarks") || stamp == "0 0") {
      return;
    }
    const children = [];
    for (const path of paths) {
      if (await IOUtils.exists(path)) {
        const { roots = {} } = await IOUtils.readJSON(path);
        for (const [root, title] of [["bookmark_bar", null], ["other", "Other bookmarks"], ["synced", "Mobile bookmarks"]]) {
          const items = convertBookmarks(roots[root]?.children);
          if (items.length) {
            children.push(...(title ? [{ type: lazy.PlacesUtils.bookmarks.TYPE_FOLDER, title, children: items }] : items));
          }
        }
      }
    }
    const { bookmarks } = lazy.PlacesUtils;
    const old = get("folder") && (await bookmarks.fetch(get("folder")).catch(() => null));
    const made = await bookmarks.insert({
      type: bookmarks.TYPE_FOLDER, title: old?.title ?? "Chrome", parentGuid: old?.parentGuid ?? bookmarks.toolbarGuid,
      index: old?.index ?? bookmarks.DEFAULT_INDEX,
    });
    if (children.length) {
      await bookmarks.insertTree({ guid: made.guid, children });
    }
    set("folder", made.guid);
    if (old) {
      await bookmarks.remove(old.guid);
    }
    set("bookmarks", stamp);
  },

  /** Visits since the last time. */
  async history(folder) {
    const path = PathUtils.join(folder, "History");
    if (!(await IOUtils.exists(path))) {
      return;
    }
    const since = Number(get("history")) || lazy.ChromeMigrationUtils.dateToChromeTime(Date.now() - HISTORY_DAYS * 86400000);
    const rows = await lazy.MigrationUtils.getRowsFromDBWithoutLocks(path, "Chrome history",
      `SELECT u.url, u.title, v.visit_time FROM visits v JOIN urls u ON u.id = v.url
       WHERE u.hidden = 0 AND v.visit_time > ${Math.floor(since)} AND (v.transition & 0xFF) NOT IN (3, 4, 8)
       ORDER BY v.visit_time DESC LIMIT ${HISTORY_AT_ONCE}`);
    const pages = new Map();
    let latest = since;
    for (const row of rows) {
      const url = row.getResultByName("url"), time = row.getResultByName("visit_time");
      latest = Math.max(latest, time);
      if (!/^https?:/i.test(url) || !URL.canParse(url)) {
        continue;
      }
      const page = pages.get(url) ?? { url, title: row.getResultByName("title") || undefined, visits: [] };
      page.visits.push({ date: lazy.ChromeMigrationUtils.chromeTimeToDate(time, new Date()), transition: lazy.PlacesUtils.history.TRANSITIONS.LINK });
      pages.set(url, page);
    }
    if (pages.size) {
      await lazy.PlacesUtils.history.insertMany([...pages.values()]);
    }
    set("history", latest);
  },
};
