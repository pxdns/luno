/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * luno does not use Zen's update server and has no silent updater of its own. Once a day it asks
 * GitHub which release is newest and, if this copy is older, offers the download page.
 * Turn it off with luno.updates.check. The request carries no identifier.
 */
const API = "https://api.github.com/repos/pxdns/luno/releases/latest";
const DAY = 24 * 60 * 60;

export const LunoUpdate = {
  downloadPage: "https://github.com/pxdns/luno/releases/latest",

  /** @returns {Promise<{version: string, newer: boolean}|null>} null when nothing is published. */
  async check() {
    const response = await fetch(API, { credentials: "omit", cache: "no-store" });
    if (response.status == 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status}`);
    }
    const { tag_name } = await response.json();
    const version = String(tag_name).replace(/^v/, "");
    return { version, newer: Services.vc.compare(version, Services.appinfo.version) > 0 };
  },

  async checkInBackground(window) {
    const now = Math.floor(Date.now() / 1000);
    if (
      !Services.prefs.getBoolPref("luno.updates.check", true) ||
      now - Services.prefs.getIntPref("luno.updates.last-check", 0) < DAY
    ) {
      return;
    }
    Services.prefs.setIntPref("luno.updates.last-check", now);
    try {
      const found = await this.check();
      if (found?.newer && !window.closed) {
        await window.gNotificationBox.appendNotification(
          "luno-update",
          {
            label: `luno ${found.version} is available.`,
            priority: window.gNotificationBox.PRIORITY_INFO_MEDIUM,
          },
          [{ label: "Download", accessKey: "D", callback: () => { window.openTrustedLinkIn(this.downloadPage, "tab"); } }]
        );
      }
    } catch (e) {
      console.warn("luno: could not check for a new version", e);
    }
  },
};
