/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * luno's built-in pages are shown and typed as luno://name. Behind that they are the engine's
 * about: pages, because the engine only runs about: and chrome: pages with browser privileges.
 */

// Names people expect, where the page is called something else inside. Those still work.
const NAMES = { settings: "preferences", extensions: "addons", lull: "break", keepsake: "clipboard", aide: "ai" };
const REVERSE = Object.fromEntries(Object.entries(NAMES).map(([a, b]) => [b, a]));

// These are not pages: they stand for "no page" or for another page's address.
const HIDDEN = /^about:(blank|srcdoc|neterror|certerror|httpsonlyerror|reader|tabcrashed|blocked)\b/i;

/** "luno://settings#privacy" -> "about:preferences#privacy". Anything else comes back unchanged. */
export function toInternal(address) {
  const match = /^luno:(?:\/\/)?([a-z0-9-]+)\/?([?#].*)?$/i.exec(String(address).trim());
  if (!match) {
    return address;
  }
  const name = match[1].toLowerCase();
  return `about:${Object.hasOwn(NAMES, name) ? NAMES[name] : name}${match[2] ?? ""}`;
}

/** "about:preferences#privacy" -> "luno://settings#privacy". Anything else comes back unchanged. */
export function toDisplay(address) {
  const match = /^about:([a-z0-9-]+)([?#].*)?$/i.exec(address);
  if (!match || HIDDEN.test(address)) {
    return address;
  }
  const name = match[1].toLowerCase();
  return `luno://${Object.hasOwn(REVERSE, name) ? REVERSE[name] : name}${match[2] ?? ""}`;
}
