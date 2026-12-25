/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import { $ } from "./parts.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
$("open").addEventListener("click", () => chrome.sidePanel.open({ windowId }));
$("left").addEventListener("click", () => chrome.tabs.create({ windowId, url: "chrome://settings/appearance" }));
