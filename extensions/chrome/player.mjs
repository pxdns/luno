/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The player that the button at the top of Chrome opens. */

import { halo, timers } from "./halo.mjs";
import { $, button, make, tell } from "./parts.mjs";

const { id: windowId } = await chrome.windows.getCurrent();
const side = name => () => {
  chrome.sidePanel.open({ windowId }) // at once: Chrome allows it only right after the press
    .then(() => name && chrome.storage.session.set({ view: { name, at: Date.now() } }))
    .then(() => close(), tell);
};
const word = textContent => make("span", { textContent });
halo($("player"));
$("more").append(
  button("sidebar", "Open the sidebar", side(), word("Sidebar")),
  button("tracking-protection", "Open the blocker", side("shield"), word("Blocker")),
  button("island/timer", "Set a timer", timers, word("Timer")),
);
