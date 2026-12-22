/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Reads the passwords and cards that Chrome keeps on Linux, for the person whose Chrome it is. The
 * engine can do so on macOS and Windows only. Chrome's key is in the person's keyring, which may
 * ask them first; without a keyring Chrome uses a fixed one.
 */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Subprocess: "resource://gre/modules/Subprocess.sys.mjs",
});

const FIXED = "peanuts"; // Chrome's own, from its source: components/os_crypt
const bytes = text => new TextEncoder().encode(text);

async function keyOf(secret) {
  const from = await crypto.subtle.importKey("raw", bytes(secret), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-1", salt: bytes("saltysalt"), iterations: 1 }, from, { name: "AES-CBC", length: 128 }, false, ["decrypt"]);
}

async function keyring(service) {
  // Vivaldi and Opera use the name of the browser they are made from.
  const names = new Set([service, service.replace(" Browser", ""), ...(/^(Vivaldi|Opera)/.test(service) ? ["Chrome Safe Storage", "Chromium Safe Storage"] : [])]);
  const command = PathUtils.join(Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.path, "luno");
  const { stdout } = await lazy.Subprocess.call({ command, arguments: ["--keyring", ...names], stderr: "ignore" });
  let text = "", part;
  while ((part = await stdout.readString())) {
    text += part;
  }
  return JSON.parse(text || "[]");
}

/** Used like the engine's ChromeMacOSLoginCrypto. */
export class LunoChromeCrypto {
  /** How many passwords could not be read, on any system. LunoChromeSync sets it back. */
  static unreadable = 0;

  /** A password by way of the engine's reader for this system, which would pass over one it cannot read without a word. */
  static async password(reader, data) {
    try {
      return await reader.decryptData(data, null);
    } catch (e) {
      if (String.fromCharCode(...Array.from(data).slice(0, 3)) != "v20") { // LunoChromeSync counts these itself
        LunoChromeCrypto.unreadable++;
      }
      throw e;
    }
  }

  constructor(service = "Chrome Safe Storage") {
    this.service = service;
  }

  async decryptData(data) {
    const all = Uint8Array.from(data), version = String.fromCharCode(...all.subarray(0, 3));
    if (!all.length) {
      return "";
    }
    this.fixed ??= Promise.all([keyOf(FIXED)]);
    if (version == "v11") {
      this.own ??= keyring(this.service).catch(() => []).then(secrets => Promise.all(secrets.map(keyOf)));
    }
    for (const key of (await { v10: this.fixed, v11: this.own }[version]) ?? []) {
      try {
        const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: new Uint8Array(16).fill(32) }, key, all.subarray(3));
        return new TextDecoder("utf-8", { fatal: true }).decode(plain);
      } catch {} // not this key
    }
    throw new Error("no key opens this");
  }
}
