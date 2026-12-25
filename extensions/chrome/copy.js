/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

// Runs on pages only while Keepsake is on: tells luno what was copied there, but never from a password field.
if (!globalThis.lunoCopy) {
  globalThis.lunoCopy = true;
  const heard = event => {
    if (!event.isTrusted || !chrome.runtime?.id) {
      return;
    }
    const field = event.composedPath()[0];
    let text;
    if (event.defaultPrevented) {
      text = event.clipboardData?.getData("text/plain");
    } else if (field?.localName == "textarea" || (field?.localName == "input" && field.type != "password")) {
      text = field.selectionStart === null ? "" : field.value.slice(field.selectionStart, field.selectionEnd);
    } else if (field?.localName != "input") {
      text = String(getSelection());
    }
    if (text?.trim()) {
      chrome.runtime.sendMessage({ what: "luno:copied", text }).catch(() => {}); // turned off or updated since
    }
  };
  addEventListener("copy", heard);
  addEventListener("cut", heard);
}
