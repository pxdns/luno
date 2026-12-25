/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The page in the window that keeps the tabs of the other Spaces: whose they are, and how many. */

import { $, make, mark, paint, tell } from "./parts.mjs";
import { changed, load } from "./store.mjs";

async function draw() {
  const { spaces, waiting } = await load();
  $("spaces").replaceChildren(...spaces.flatMap(space => {
    const many = waiting.tabs.filter(tab => tab.space == space.id).length;
    if (!many) {
      return [];
    }
    const hole = make("div", { className: "hole" }, mark(space.icon));
    paint(space.colour, hole);
    return [make("li", {}, hole, make("span", {}, make("strong", { textContent: space.name }), make("small", { textContent: many == 1 ? "1 tab" : `${many} tabs` })))];
  }));
}
changed(() => draw().catch(tell));
await draw();
