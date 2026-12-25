/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import { $, icon, paint } from "./parts.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
for (const hole of document.querySelectorAll("[data-icon]")) {
  hole.append(icon(hole.dataset.icon));
  paint({ h: Number(hole.dataset.hue), s: 0.7, n: 1 }, hole);
}
$("open").addEventListener("click", () => chrome.action.openPopup({ windowId }));
