/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * What the person brings to luno's look: a picture for the new tab, and fonts for luno itself and
 * for the terminal. Files are copied into the profile, so the originals may go away.
 */

const lazy = {};
ChromeUtils.defineLazyGetter(lazy, "sheets", () => Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService));

const PICTURE = "luno.newtab.picture";
const INTERFACE = "luno.font.interface";
const TERMINAL = "luno.font.terminal";
const GOOGLE = "luno.font.google"; // where Google Fonts is
export const CHANGED = "luno-look-changed";

const PICTURES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif" };
const FONTS = { woff2: "woff2", woff: "woff", ttf: "truetype", otf: "opentype" };
const FAMILY = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u;
const LARGEST = { picture: 25 * 1024 * 1024, font: 8 * 1024 * 1024 };

const folder = () => PathUtils.join(PathUtils.profileDir, "luno-look");
const list = () => PathUtils.join(folder(), "fonts.json");
const address = name => PathUtils.toFileURI(PathUtils.join(folder(), name));
/** The setting is text that anything could have written, so only a name that luno gives counts. */
const pictureName = () => /^[\da-f]{16}\.\w{3,4}$/.exec(Services.prefs.getStringPref(PICTURE, ""))?.[0] ?? null;
const changed = () => Services.obs.notifyObservers(null, CHANGED);

/** What the file really is, by its first bytes. */
function kindOf(bytes) {
  const text = String.fromCharCode(...bytes.subarray(0, 12));
  const kinds = [["wOF2", "woff2"], ["wOFF", "woff"], ["OTTO", "otf"], ["\x00\x01\x00\x00", "ttf"], ["true", "ttf"], ["\x89PNG", "png"], ["\xff\xd8\xff", "jpg"], ["GIF8", "gif"]];
  return kinds.find(([start]) => text.startsWith(start))?.[1]
    ?? (text.startsWith("RIFF") && text.slice(8) == "WEBP" ? "webp" : text.slice(4) == "ftypavif" ? "avif" : null);
}

async function keep(bytes, kinds, largest) {
  const kind = kindOf(bytes);
  if (!kind || !(kind in kinds)) {
    throw new Error("That kind of file cannot be used here.");
  }
  if (bytes.length > largest) {
    throw new Error(`The file is over ${largest / 1024 / 1024} MB.`);
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex().slice(0, 16);
  await IOUtils.makeDirectory(folder(), { permissions: 0o700 });
  const name = `${digest}.${kind}`;
  await IOUtils.write(PathUtils.join(folder(), name), bytes);
  return name;
}

let fonts = [];
let sheet = null;

/** Tells the browser's own pages about the fonts, and dresses luno in the chosen one. */
function dress() {
  if (sheet && lazy.sheets.sheetRegistered(sheet, lazy.sheets.USER_SHEET)) {
    lazy.sheets.unregisterSheet(sheet, lazy.sheets.USER_SHEET);
  }
  const chosen = LunoLook.interfaceFont;
  const faces = fonts.map(f => `@font-face { font-family: "${f.family}"; src: url("${address(f.file)}") format("${FONTS[f.file.split(".").pop()]}"); font-weight: ${f.weight}; }`);
  if (chosen) {
    // Only luno's own surfaces: a website keeps its fonts.
    faces.push(`@-moz-document url-prefix("chrome://"), url-prefix("about:") {
      :root, body, #urlbar, #luno-home *, menupopup, panel, tooltip, input, button, select { font-family: "${chosen}", system-ui, sans-serif !important; }
    }`);
  }
  sheet = null;
  if (faces.length) {
    sheet = Services.io.newURI("data:text/css;charset=utf-8," + encodeURIComponent(faces.join("\n")));
    lazy.sheets.loadAndRegisterSheet(sheet, lazy.sheets.USER_SHEET);
  }
  changed();
}

async function saveFonts() {
  await IOUtils.makeDirectory(folder(), { permissions: 0o700 });
  await IOUtils.writeJSON(list(), fonts, { tmpPath: list() + ".tmp" });
  dress();
}

async function get(url) {
  const answer = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!answer.ok) {
    throw new Error(answer.status == 400 || answer.status == 404 ? "Google Fonts has no font of that name." : `Google Fonts answered with ${answer.status}.`);
  }
  return answer;
}

export const LunoLook = {
  /** Runs once at every start. */
  async start() {
    this.started ??= (async () => {
      const saved = await IOUtils.readJSON(list()).catch(() => []);
      fonts = saved.filter(f => FAMILY.test(f.family) && /^[\da-f]{16}\.(woff2?|ttf|otf)$/.test(f.file) && Number.isInteger(f.weight));
      if (fonts.length) {
        dress();
      }
    })();
    return this.started;
  },

  // ---- the new tab's picture ----

  get picture() {
    return pictureName() ? address(pictureName()) : null;
  },

  async setPicture(path) {
    const name = await keep(await IOUtils.read(path), PICTURES, LARGEST.picture);
    const old = pictureName();
    Services.prefs.setStringPref(PICTURE, name);
    if (old && old != name) {
      await IOUtils.remove(PathUtils.join(folder(), old), { ignoreAbsent: true });
    }
    changed();
  },

  async removePicture() {
    const old = pictureName();
    Services.prefs.clearUserPref(PICTURE);
    if (old) {
      await IOUtils.remove(PathUtils.join(folder(), old), { ignoreAbsent: true });
    }
    changed();
  },

  // ---- fonts ----

  /** [{ family, weights, google }] */
  get families() {
    const found = new Map();
    for (const { family, weight, google } of fonts) {
      const entry = found.get(family) ?? { family, weights: [], google: !!google };
      entry.weights.push(weight);
      found.set(family, entry);
    }
    return [...found.values()];
  },

  get interfaceFont() {
    const family = Services.prefs.getStringPref(INTERFACE, "");
    return fonts.some(f => f.family == family) ? family : "";
  },

  get terminalFont() {
    const family = Services.prefs.getStringPref(TERMINAL, "");
    return fonts.some(f => f.family == family) ? family : "";
  },

  use(where, family) {
    Services.prefs.setStringPref(where == "terminal" ? TERMINAL : INTERFACE, family);
    dress();
  },

  /** A name for a font file, such as "Inter" and 700 for Inter-Bold.ttf. */
  guess(path) {
    const name = PathUtils.filename(path).replace(/\.\w+$/, "");
    const weights = { thin: 100, extralight: 200, light: 300, medium: 500, semibold: 600, extrabold: 800, bold: 700, black: 900 };
    const word = Object.keys(weights).find(w => name.toLowerCase().includes(w));
    const family = name.replace(/[-_ ]?(regular|bold|italic|light|thin|black|medium|semibold|extrabold|extralight|variable|vf)\b.*$/i, "").replace(/[^\p{L}\p{N} ._-]/gu, " ").replace(/_/g, " ").trim().slice(0, 60);
    return { family: FAMILY.test(family) ? family : "My font", weight: weights[word] ?? 400 };
  },

  async addFont(path) {
    const { family, weight } = this.guess(path);
    const file = await keep(await IOUtils.read(path), FONTS, LARGEST.font);
    fonts = fonts.filter(f => f.family != family || f.weight != weight);
    fonts.push({ family, weight, file });
    await saveFonts();
    return family;
  },

  /** Fetches a family from Google Fonts, once. This is the only time Google is asked. */
  async addGoogleFont(name) {
    const family = name.trim().replace(/\s+/g, " ");
    if (!FAMILY.test(family)) {
      throw new Error("Type the name of a font, such as Lora.");
    }
    const base = Services.prefs.getStringPref(GOOGLE, "https://fonts.googleapis.com");
    const query = `${base}/css2?family=${encodeURIComponent(family)}`;
    const css = await (await get(query + ":wght@400;700&display=swap").catch(() => get(query + "&display=swap"))).text();
    const faces = [...css.matchAll(/(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g)].map(([, subset, rules]) => ({
      subset,
      weight: Number(/font-weight:\s*(\d+)/.exec(rules)?.[1] ?? 400),
      normal: !/font-style:\s*italic/.test(rules),
      url: /url\(["']?(https?:\/\/[^)\s"']+)/.exec(rules)?.[1],
    })).filter(face => face.normal && face.url);
    const latin = faces.filter(face => face.subset == "latin");
    const wanted = latin.length ? latin : faces;
    if (!wanted.length) {
      throw new Error("Google Fonts sent no font that can be used.");
    }
    const fresh = [];
    for (const { weight, url } of wanted) {
      if (!fresh.some(f => f.weight == weight)) {
        const bytes = new Uint8Array(await (await get(url)).arrayBuffer());
        fresh.push({ family, weight, google: true, file: await keep(bytes, FONTS, LARGEST.font) });
      }
    }
    fonts = [...fonts.filter(f => f.family != family), ...fresh];
    await saveFonts();
    return family;
  },

  async removeFont(family) {
    const gone = fonts.filter(f => f.family == family).map(f => f.file);
    fonts = fonts.filter(f => f.family != family);
    await saveFonts();
    for (const file of gone.filter(name => !fonts.some(f => f.file == name))) {
      await IOUtils.remove(PathUtils.join(folder(), file), { ignoreAbsent: true });
    }
  },
};
