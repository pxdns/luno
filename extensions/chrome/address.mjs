/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The address that the words are, or null when they are to be searched for. */
export function address(words) {
  const text = words.trim();
  if (/^https?:\/\/\S+$/i.test(text)) {
    return URL.parse(text)?.href ?? null;
  }
  if (/^(localhost|[\w-]+(\.[\w-]+)*\.[a-z]{2,}|\d{1,3}(\.\d{1,3}){3}|\[[\da-f:]+\])(:\d+)?([/?#]\S*)?$/i.test(text)) {
    return URL.parse(`${/^(localhost|\d|\[)/.test(text) ? "http" : "https"}://${text}`)?.href ?? null;
  }
  return null;
}
