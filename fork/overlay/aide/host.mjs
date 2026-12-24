/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Aide's place in luno. The Chrome extension has a host.mjs of its own. */

const { CHANGED, LunoAide } = ChromeUtils.importESModule("resource:///modules/LunoAide.sys.mjs");
const top = window.browsingContext.topChromeWindow;

export const host = () => LunoAide.host(top);

export function changed(heard) {
  Services.obs.addObserver(heard, CHANGED);
  window.addEventListener("unload", () => Services.obs.removeObserver(heard, CHANGED), { once: true });
}
