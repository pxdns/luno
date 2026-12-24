/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

// Runs in Chrome only. The panel does all the work itself.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
// Keys are for the panel, not for what runs beside pages.
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
