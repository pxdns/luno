/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Installs extensions from the Chrome Web Store. The package comes from Google's own download
 * address, its signature is checked against the extension's ID, and its manifest is adapted to
 * what this engine understands. Extensions that need APIs only Chromium has (offscreen documents,
 * tab capture, native side panel calls and a few more) install but those parts will not work.
 */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",
  ExtensionData: "resource://gre/modules/Extension.sys.mjs",
  FileUtils: "resource://gre/modules/FileUtils.sys.mjs",
});

const ZipReader = Components.Constructor("@mozilla.org/libjar/zip-reader;1", "nsIZipReader", "open");
const ZipWriter = Components.Constructor("@mozilla.org/zipwriter;1", "nsIZipWriter", "open");
const BinaryInput = Components.Constructor("@mozilla.org/binaryinputstream;1", "nsIBinaryInputStream", "setInputStream");

const SUFFIX = "@chrome-web-store.luno";
const PRELUDE = "luno-background-prelude.js";
const MAX_SIZE = 200 * 1024 * 1024;
const DAY = 24 * 60 * 60;
// Google only answers with packages that suit the Chrome version named here.
const CHROME_VERSION = "143.0.0.0";

const STORE = /^https:\/\/(?:chromewebstore\.google\.com\/detail|chrome\.google\.com\/webstore\/detail)\/(?:[^/?#]+\/)?([a-p]{32})(?:[/?#]|$)/;

const packageURL = id =>
  `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${CHROME_VERSION}` +
  `&acceptformat=crx3&x=${encodeURIComponent(`id=${id}&uc`)}`;

/** The [field, bytes] pairs of a protocol buffer that holds only length-delimited fields. */
function* fields(bytes) {
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = bytes[at++];
      if (byte === undefined) {
        break;
      }
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) {
        return value;
      }
    }
    throw new Error("damaged extension header");
  };
  while (at < bytes.length) {
    const key = varint();
    const length = varint();
    if (key % 8 != 2 || at + length > bytes.length) {
      throw new Error("damaged extension header");
    }
    yield [Math.floor(key / 8), bytes.subarray(at, (at += length))];
  }
}

const same = (a, b) => a.length == b.length && a.every((byte, i) => byte == b[i]);

/**
 * Checks a CRX3 package and returns the ZIP inside it. The extension's ID is the start of the hash
 * of its developer's public key, so a valid signature by a key with that hash proves the origin.
 */
export async function openPackage(bytes, id) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || view.getUint32(0) != 0x43723234 /* Cr24 */ || view.getUint32(4, true) != 3) {
    throw new Error("not a Chrome extension package");
  }
  const headerLength = view.getUint32(8, true);
  if (12 + headerLength > bytes.length) {
    throw new Error("damaged extension header");
  }
  const zip = bytes.subarray(12 + headerLength);
  const proofs = [];
  let signedData;
  for (const [field, body] of fields(bytes.subarray(12, 12 + headerLength))) {
    if (field == 2 || field == 3) {
      const proof = Object.fromEntries(fields(body));
      proofs.push({ rsa: field == 2, key: proof[1], signature: proof[2] });
    } else if (field == 10000) {
      signedData = body;
    }
  }
  const crypto = globalThis.crypto.subtle;
  const wanted = Uint8Array.from({ length: 16 }, (_, i) => (id.charCodeAt(2 * i) - 97) * 16 + id.charCodeAt(2 * i + 1) - 97);
  const claimed = signedData && Object.fromEntries(fields(signedData))[1];
  if (!claimed || !same(claimed, wanted)) {
    throw new Error("the package belongs to a different extension");
  }
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, signedData.length, true);
  const signed = new Uint8Array(await new Blob([new TextEncoder().encode("CRX3 SignedData\0"), length, signedData, zip]).arrayBuffer());
  for (const { rsa, key, signature } of proofs) {
    const hash = new Uint8Array(await crypto.digest("SHA-256", key));
    if (!same(hash.subarray(0, 16), wanted)) {
      continue;
    }
    const algorithm = rsa
      ? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
      : { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
    const imported = await crypto.importKey("spki", key, algorithm, false, ["verify"]);
    if (await crypto.verify(algorithm, imported, rsa ? signature : rawSignature(signature), signed)) {
      return zip;
    }
  }
  throw new Error("the package's signature is not valid");
}

/** ECDSA signatures come as DER; Web Crypto wants the two numbers side by side. */
function rawSignature(der) {
  const raw = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    const length = der[at + 1];
    const number = der.subarray(at + 2, at + 2 + length);
    const digits = number.subarray(Math.max(0, number.length - 32));
    raw.set(digits, end - digits.length);
    at += 2 + length;
  }
  return raw;
}

/**
 * Workers built with webpack fetch their parts with importScripts() when they need them. A page
 * cannot do that, so its parts are loaded beforehand and the prelude below hands them over.
 */
function webpackChunks(source, folder, names) {
  const suffix = /importScripts\(\w+\.p\s*\+\s*\w+\.u\(/.test(source) && /\.u\s*=\s*\(?(\w+)\)?\s*=>\s*(?:""\s*\+\s*)?\1\s*\+\s*"([^"]+\.js)"/.exec(source)?.[2];
  return suffix ? names.filter(name => name.startsWith(folder) && name.endsWith(suffix) && /^\w+$/.test(name.slice(folder.length, -suffix.length))) : [];
}

/** Turns a Chrome manifest into one this engine accepts. `read` returns a packaged file's text. */
export function adaptManifest(manifest, id, read = () => "", names = []) {
  const out = structuredClone(manifest);
  delete out.key;
  delete out.update_url;
  delete out.minimum_chrome_version;
  delete out.browser_specific_settings;
  delete out.applications;
  out.browser_specific_settings = { gecko: { id: id + SUFFIX } };

  const worker = out.background?.service_worker?.replace(/^\/+/, "");
  if (worker) {
    // Background service workers run as background pages here. Scripts that a worker pulls in with
    // importScripts() become ordinary scripts in front of it; module workers import for themselves.
    const isModule = out.background.type == "module";
    const folder = worker.includes("/") ? worker.slice(0, worker.lastIndexOf("/") + 1) : "";
    const imports = [];
    if (!isModule) {
      for (const [, list] of read(worker).matchAll(/\bimportScripts\s*\(([^)]*)\)/g)) {
        for (const [, , path] of list.matchAll(/(["'`])([^"'`$]+)\1/g)) {
          imports.push(new URL(path, `https://x.invalid/${folder}`).pathname.slice(1));
        }
      }
      imports.push(...webpackChunks(read(worker), folder, names));
    }
    out.background = { scripts: [PRELUDE, ...new Set(imports), worker] };
    if (isModule) {
      out.background.type = "module";
    }
  }
  if (out.side_panel?.default_path) {
    out.sidebar_action = { default_panel: out.side_panel.default_path, default_title: out.name, open_at_install: false };
  }
  delete out.side_panel;
  if (out.incognito == "split") {
    out.incognito = "spanning";
  }
  for (const resource of out.web_accessible_resources ?? []) {
    delete resource.use_dynamic_url;
  }
  if (out.permissions?.includes("userScripts")) {
    // Here this one can only be granted later, from the extension's own page or its settings.
    out.permissions = out.permissions.filter(p => p != "userScripts");
    out.optional_permissions = [...(out.optional_permissions ?? []), "userScripts"];
  }
  if (out.options_page && !out.options_ui) {
    out.options_ui = { page: out.options_page, open_in_tab: true };
  }
  return out;
}

const PRELUDE_SOURCE = `// Added by luno: a few names that exist in service workers but not in background pages.
globalThis.importScripts ??= () => {
  // The files are loaded already. webpack only notices parts that arrive after it asks for them.
  for (const name of Object.keys(globalThis).filter(key => key.startsWith("webpackChunk"))) {
    const parts = globalThis[name];
    if (Array.isArray(parts) && Object.hasOwn(parts, "push")) {
      for (const part of parts.splice(0)) {
        parts.push(part);
      }
    }
  }
};
globalThis.skipWaiting ??= () => Promise.resolve();
globalThis.clients ??= { claim: async () => {}, matchAll: async () => [], openWindow: url => chrome.tabs.create({ url }) };
globalThis.registration ??= { scope: chrome.runtime.getURL("") };
`;

// The engine for phones leaves out what a phone has no place for: right-click menus, keyboard
// shortcuts, windows, a side panel. Many extensions set these up when they start and would stop
// there, so on a phone the names exist: there is one window, and the rest does nothing.
const PHONE_SOURCE = `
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
`;

function readEntry(zip, name) {
  const stream = new BinaryInput(zip.getInputStream(name));
  try {
    return new TextDecoder().decode(new Uint8Array(stream.readByteArray(stream.available())));
  } finally {
    stream.close();
  }
}

function streamOf(text) {
  const stream = Cc["@mozilla.org/io/string-input-stream;1"].createInstance(Ci.nsIStringInputStream);
  stream.setUTF8Data(text);
  return stream;
}

/** Copies the package with its manifest replaced. Returns the new file. */
async function convert(zipBytes, id) {
  const source = await IOUtils.createUniqueFile(PathUtils.tempDir, `luno-${id}.zip`, 0o600);
  const target = await IOUtils.createUniqueFile(PathUtils.tempDir, `luno-${id}.xpi`, 0o600);
  await IOUtils.write(source, zipBytes);
  const zip = new ZipReader(new lazy.FileUtils.File(source));
  const PR_RDWR_CREATE_TRUNCATE = 0x04 | 0x08 | 0x20;
  const writer = new ZipWriter(new lazy.FileUtils.File(target), PR_RDWR_CREATE_TRUNCATE);
  try {
    const manifest = JSON.parse(
      readEntry(zip, "manifest.json").replace(/^\uFEFF/, "")
    );
    const adapted = adaptManifest(manifest, id, name => (zip.hasEntry(name) ? readEntry(zip, name) : ""), [...zip.findEntries("*.js")]);
    const best = Ci.nsIZipWriter.COMPRESSION_DEFAULT;
    const add = (name, text) => writer.addEntryStream(name, Date.now() * 1000, best, streamOf(text), false);
    add("manifest.json", JSON.stringify(adapted, null, 2));
    add(PRELUDE, AppConstants.platform == "android" ? PRELUDE_SOURCE + PHONE_SOURCE : PRELUDE_SOURCE);
    for (const name of zip.findEntries("*")) {
      // _metadata holds Chrome's own file hashes, which mean nothing once the manifest changes.
      if (name.endsWith("/") || name == "manifest.json" || name.startsWith("_metadata/")) {
        continue;
      }
      const stream = zip.getInputStream(name);
      writer.addEntryStream(name, Date.now() * 1000, best, stream, false);
      stream.close();
    }
  } finally {
    writer.close();
    zip.close();
    await IOUtils.remove(source, { ignoreAbsent: true });
  }
  return target;
}

async function download(id) {
  const response = await fetch(packageURL(id), { credentials: "omit", cache: "no-store" });
  if (response.status != 200) {
    throw new Error(`the Chrome Web Store answered ${response.status}`);
  }
  if (Number(response.headers.get("content-length")) > MAX_SIZE) {
    throw new Error("the extension is too large");
  }
  return new Uint8Array(await response.arrayBuffer());
}

export const LunoChromeExtensions = {
  idFromURL: url => STORE.exec(url)?.[1] ?? null,

  /** Converted packages carry no Mozilla signature; luno checked Google's instead. */
  isConverted: addonId => typeof addonId == "string" && addonId.endsWith(SUFFIX),

  /** Makes an install object from a downloaded package. */
  async prepare(bytes, id) {
    const file = await convert(await openPackage(bytes, id), id);
    const install = await lazy.AddonManager.getInstallForFile(new lazy.FileUtils.File(file), "application/x-xpinstall", { source: "chrome-web-store" });
    const tidy = () => IOUtils.remove(file, { ignoreAbsent: true }).catch(() => {}); // Windows may still hold it
    install.addListener({ onInstallEnded: tidy, onInstallFailed: tidy, onInstallCancelled: tidy });
    return install;
  },

  /** An install object for an extension from the store. */
  fetch: async id => LunoChromeExtensions.prepare(await download(id), id),

  installed: async id => !!(await lazy.AddonManager.getAddonByID(id + SUFFIX)),

  /** Downloads an extension and asks, with the browser's usual permission prompt, to add it. */
  async install(browser, id) {
    const install = await this.fetch(id);
    if (install.error) {
      throw new Error("this extension is not compatible");
    }
    lazy.AddonManager.installAddonFromAOM(browser, browser.documentURI, install);
    return install;
  },

  /** Offers the button on Chrome Web Store pages. */
  watch(window) {
    const show = browser => {
      const box = window.gBrowser.getNotificationBox(browser);
      const open = box.getNotificationWithValue("luno-chrome-extension");
      const id = this.idFromURL(browser.currentURI.spec);
      if (open?.dataset.extension == id) {
        return;
      }
      open?.close();
      if (!id) {
        return;
      }
      box.appendNotification(
          "luno-chrome-extension",
          { label: "Add this Chrome extension to luno? Most work, but some need features only Chrome has.", priority: box.PRIORITY_INFO_HIGH },
          [{
            label: "Add to luno",
            accessKey: "A",
            callback: () => {
              this.install(browser, id).catch(e => {
                console.error(e);
                Services.prompt.alert(window, "luno", `The extension could not be added: ${e.message}.`);
              });
            },
          }]
        )
        .then(notification => { notification.dataset.extension = id; });
    };
    const listener = {
      onLocationChange(browser, progress) {
        if (progress.isTopLevel) {
          show(browser);
        }
      },
    };
    window.gBrowser.addTabsProgressListener(listener);
    window.addEventListener("unload", () => window.gBrowser?.removeTabsProgressListener(listener), { once: true });
    this.updateInBackground();
  },

  /** Once a day, fetches newer versions. One that asks for more permissions is left for the user to add again. */
  async updateInBackground() {
    const now = Math.floor(Date.now() / 1000);
    if (now - Services.prefs.getIntPref("luno.chrome-extensions.last-check", 0) < DAY) {
      return;
    }
    Services.prefs.setIntPref("luno.chrome-extensions.last-check", now);
    const addons = await lazy.AddonManager.getAddonsByTypes(["extension"]);
    for (const addon of addons.filter(a => this.isConverted(a.id))) {
      try {
        const install = await this.prepare(await download(addon.id.slice(0, -SUFFIX.length)), addon.id.slice(0, -SUFFIX.length));
        const extra = lazy.ExtensionData.comparePermissions(addon.userPermissions, install.addon.userPermissions);
        if (Services.vc.compare(install.version, addon.version) > 0 && !extra.permissions.length && !extra.origins.length) {
          await install.install();
        } else {
          install.cancel();
        }
      } catch (e) {
        console.warn(`luno: could not update ${addon.name}`, e);
      }
    }
  },
};
