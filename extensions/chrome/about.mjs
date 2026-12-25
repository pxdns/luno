/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The menu of a Space: on the new tab, under luno's button and over any page. */

import { menu } from "./parts.mjs";
import { addressOf, go, isPage, keep, moveTab, remove, reopen, save, unkeep } from "./spaces.mjs";

export function aboutSpace(event, space, now, windowId, edit) {
  const { state, active } = now, here = space.id == now.space.id, first = space == state.spaces[0];
  const kept = here && now.kept.find(one => one.tab?.id == active?.id);
  const place = { type: "again", currentTarget: event.currentTarget, preventDefault() {}, stopPropagation() {} };
  menu(event, [
    ...(here ? [
      kept ? ["Stop keeping this page", () => unkeep(kept.id)] : isPage(addressOf(active ?? {})) ? ["Keep this page here", () => keep(active.id)] : undefined,
      ...state.spaces.filter(one => one != space).map(one => [`Move this tab to ${one.name}`, () => moveTab(active.id, one.id)]),
    ] : [[`Go to ${space.name}`, () => go(windowId, space.id)], ["Move this tab here", () => moveTab(active.id, space.id)]]),
    null,
    ["Edit", edit],
    ["Save a copy", () => save(space.id)],
    first ? undefined : ["Put away", () => save(space.id, true)],
    first ? undefined : ["Delete, and close its tabs", () => menu(place, [[`Yes, delete ${space.name}`, () => remove(space.id)], ["No, keep it", () => {}]])],
    ...(state.saved.length ? [null, ...state.saved.slice(0, 5).map(one => [`Open ${one.name}${one.archived ? "" : " (copy)"}`, () => reopen(windowId, one.id)])] : []),
  ]);
}
