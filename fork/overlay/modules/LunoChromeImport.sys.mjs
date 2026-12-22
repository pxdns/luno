/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * What the import wizard brings from Chrome, and from browsers made from it, beyond the engine's
 * own bookmarks, history, passwords and cards: settings, site permissions, zoom levels, the search
 * engine, and the extensions themselves, from the Chrome Web Store.
 */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
  LunoChromeExtensions: "resource:///modules/LunoChromeExtensions.sys.mjs",
  MigrationUtils: "moz-src:///browser/components/migration/MigrationUtils.sys.mjs",
  MigrationWizardConstants: "chrome://browser/content/migration/migration-wizard-constants.mjs",
  SearchService: "moz-src:///toolkit/components/search/SearchService.sys.mjs",
});

// uBlock Origin and its Lite version: luno has it built in.
const BUILT_IN = ["cjpalhdlnbpafiamejdnhcphjbkeiagm", "ddkjiahejlhfcafbddmgiahcphecmpfh"];
const PERMISSIONS = {
  geolocation: "geo",
  notifications: "desktop-notification",
  media_stream_camera: "camera",
  media_stream_mic: "microphone",
  popups: "popup",
};
const AT_A_TIME = 3;

async function readJSON(path) {
  try {
    return await IOUtils.readJSON(path);
  } catch {
    return {};
  }
}

const isObject = value => value && typeof value == "object" && !Array.isArray(value);

function merge(base, extra) {
  for (const [key, value] of Object.entries(extra)) {
    base[key] = isObject(value) && isObject(base[key]) ? merge(base[key], value) : value;
  }
  return base;
}

/** Chrome keeps the settings that malware likes to change in a second file. */
export async function readChromePreferences(profileFolder) {
  const [open, secure] = await Promise.all(
    ["Preferences", "Secure Preferences"].map(name => readJSON(PathUtils.join(profileFolder, name)))
  );
  return merge(isObject(open) ? open : {}, isObject(secure) ? secure : {});
}

const isWeb = url => typeof url == "string" && /^https?:\/\//i.test(url) && URL.canParse(url);
const number = (value, low, high) => (Number.isFinite(value) && value >= low && value <= high ? Math.round(value) : null);
// Chrome counts zoom in steps of 20%.
const zoomFactor = level => (Number.isFinite(level) ? Math.min(5, Math.max(0.3, 1.2 ** level)) : null);

/** Chrome's settings as luno's preferences: [name, value] for each one the person had changed. */
export function translate(chrome) {
  const out = [];
  const set = (name, value) => value !== null && value !== undefined && out.push([name, value]);
  const flag = (value, name, translated = value) => typeof value == "boolean" && set(name, translated);

  const { session = {}, webkit = {}, download = {}, intl = {}, profile = {}, browser = {}, autofill = {} } = chrome;
  const pages = (session.startup_urls ?? []).filter(isWeb);
  if (session.restore_on_startup == 1) {
    set("browser.startup.page", 3);
  } else if (session.restore_on_startup == 4 && pages.length) {
    set("browser.startup.page", 1);
    set("browser.startup.homepage", pages.join("|"));
  }
  if (chrome.homepage_is_newtabpage === false && isWeb(chrome.homepage) && session.restore_on_startup != 4) {
    set("browser.startup.homepage", chrome.homepage);
  }
  const { webprefs = {} } = webkit;
  set("font.size.variable.x-western", number(webprefs.default_font_size, 9, 72));
  set("font.size.monospace.x-western", number(webprefs.default_fixed_font_size, 9, 72));
  set("font.minimum-size.x-western", number(webprefs.minimum_font_size, 1, 24));
  const languages = intl.selected_languages ?? intl.accept_languages;
  if (typeof languages == "string" && /^[a-z0-9-]+(,[a-z0-9-]+)*$/i.test(languages)) {
    set("intl.accept_languages", languages);
  }
  flag(download.prompt_for_download, "browser.download.useDownloadDir", !download.prompt_for_download);
  flag(chrome.bookmark_bar?.show_on_all_tabs, "browser.toolbars.bookmarks.visibility", chrome.bookmark_bar?.show_on_all_tabs ? "always" : "never");
  flag(browser.enable_spellchecking, "layout.spellcheckDefault", browser.enable_spellchecking ? 1 : 0);
  flag(chrome.credentials_enable_service, "signon.rememberSignons");
  flag(autofill.profile_enabled, "extensions.formautofill.addresses.enabled");
  flag(autofill.credit_card_enabled, "extensions.formautofill.creditCards.enabled");
  flag(profile.block_third_party_cookies, "network.cookie.cookieBehavior", profile.block_third_party_cookies ? 1 : 5);
  const scheme = browser.theme?.color_scheme2 ?? browser.theme?.color_scheme; // 1 light, 2 dark
  set("zen.view.window.scheme", { 1: 1, 2: 0 }[scheme]);
  return out;
}

function setPref(name, value) {
  if (name == "browser.toolbars.bookmarks.visibility") { // the preference alone would show in new windows only
    const { CustomizableUI } = ChromeUtils.importESModule("moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs");
    CustomizableUI.setToolbarVisibility("PersonalToolbar", value);
  }
  const set = { boolean: "setBoolPref", number: "setIntPref", string: "setStringPref" }[typeof value];
  Services.prefs[set](name, value);
}

/** "https://meet.example:443,*" -> its principal. Patterns for many sites at once have none. */
function principalFor(pattern) {
  const site = String(pattern).split(",")[0];
  if (!isWeb(site) || site.includes("*")) {
    return null;
  }
  return Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(new URL(site).origin), {});
}

function importPermissions(exceptions = {}) {
  for (const [theirs, ours] of Object.entries(PERMISSIONS)) {
    for (const [pattern, entry] of Object.entries(exceptions[theirs] ?? {})) {
      const action = { 1: Services.perms.ALLOW_ACTION, 2: Services.perms.DENY_ACTION }[entry?.setting];
      const principal = action && principalFor(pattern);
      if (principal) {
        Services.perms.addFromPrincipal(principal, ours, action);
      }
    }
  }
}

function importZoom(partition = {}) {
  const store = Cc["@mozilla.org/content-pref/service;1"].getService(Ci.nsIContentPrefService2);
  const NAME = "browser.content.full-zoom";
  const wait = start => new Promise(resolve => start({ handleCompletion: resolve }));
  const all = [];
  const usual = zoomFactor(isObject(partition.default_zoom_level) ? partition.default_zoom_level.x : partition.default_zoom_level);
  if (usual) {
    all.push(wait(done => store.setGlobal(NAME, usual, null, done)));
  }
  for (const [host, entry] of Object.entries(partition.per_host_zoom_levels?.x ?? {})) {
    const factor = zoomFactor(isObject(entry) ? entry.zoom_level : entry);
    if (factor && /^[a-z0-9.-]+$/i.test(host)) {
      all.push(wait(done => store.set(host, NAME, factor, null, done)));
    }
  }
  return Promise.all(all);
}

async function importSearchEngine(data) {
  const { short_name: name, url, keyword } = data ?? {};
  if (typeof name != "string" || typeof url != "string") {
    return;
  }
  await lazy.SearchService.init();
  const known = lazy.SearchService.getEngineByName(name) ?? (await lazy.SearchService.getEngines()).find(e => name.startsWith(e.name) || e.name.startsWith(name));
  let engine = known;
  if (!engine) {
    if (!isWeb(url) || url.match(/\{/g)?.length != 1 || !url.includes("{searchTerms}")) {
      return; // Google's own template has parts only Chrome fills in; luno knows Google already
    }
    engine = await lazy.SearchService.addUserEngine({ name, url, alias: keyword && !keyword.includes(".") ? keyword : undefined });
  }
  await lazy.SearchService.setDefault(engine, lazy.SearchService.CHANGE_REASON?.USER ?? 0);
}

export async function settingsResource(profileFolder) {
  const chrome = await readChromePreferences(profileFolder);
  if (!Object.keys(chrome).length) {
    return null;
  }
  return {
    type: lazy.MigrationUtils.resourceTypes.LUNO_SETTINGS,
    async migrate(callback) {
      let success = true;
      const attempt = async step => {
        try {
          await step();
        } catch (e) {
          console.error("luno: part of the settings could not be imported", e);
          success = false;
        }
      };
      for (const [name, value] of translate(chrome)) {
        await attempt(() => setPref(name, value));
      }
      await attempt(async () => {
        const folder = chrome.download?.default_directory;
        if (typeof folder == "string" && (await IOUtils.exists(folder).catch(() => false))) {
          Services.prefs.setStringPref("browser.download.dir", folder);
          Services.prefs.setIntPref("browser.download.folderList", 2);
        }
      });
      await attempt(() => importPermissions(chrome.profile?.content_settings?.exceptions));
      await attempt(() => importZoom(chrome.partition));
      await attempt(() => importSearchEngine(chrome.default_search_provider_data?.template_url_data));
      callback(success);
    },
  };
}

/** The extensions the person added from the Web Store and had not turned off. */
export function chosenExtensions(chrome) {
  return Object.entries(chrome.extensions?.settings ?? {})
    .filter(([id, entry]) => {
      const manifest = entry?.manifest;
      return /^[a-p]{32}$/.test(id) && entry?.from_webstore && !entry.was_installed_by_default && !entry.was_installed_by_oem &&
        entry.state !== 0 && !(Array.isArray(entry.disable_reasons) ? entry.disable_reasons.length : entry.disable_reasons) &&
        !manifest?.theme && !manifest?.app;
    })
    .map(([id, entry]) => ({ id, name: entry.manifest?.name ?? id }));
}

async function install(id) {
  if (BUILT_IN.includes(id) || (await lazy.LunoChromeExtensions.installed(id))) {
    return;
  }
  const install = await lazy.LunoChromeExtensions.fetch(id);
  if (install.error) {
    throw new Error("this extension is not compatible");
  }
  await install.install();
}

export async function extensionsResource(profileFolder) {
  const extensions = chosenExtensions(await readChromePreferences(profileFolder));
  if (!extensions.length) {
    return null;
  }
  return {
    type: lazy.MigrationUtils.resourceTypes.EXTENSIONS,
    available: extensions.length,
    async migrate(callback) {
      const { SUCCESS, INFO } = lazy.MigrationWizardConstants.PROGRESS_VALUE;
      const importedExtensions = [];
      const waiting = [...extensions];
      const work = async () => {
        for (let next; (next = waiting.shift()); ) {
          try {
            await install(next.id);
            importedExtensions.push(next.id);
          } catch (e) {
            console.error(`luno: ${next.name} could not be brought from Chrome`, e);
          }
        }
      };
      await Promise.all(Array.from({ length: AT_A_TIME }, work));
      const progressValue = importedExtensions.length == extensions.length ? SUCCESS : INFO;
      callback(!!importedExtensions.length, { progressValue, totalExtensions: extensions, importedExtensions });
    },
  };
}
