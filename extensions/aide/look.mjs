/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** How the panel looks: what can be chosen, and putting it on. The colours themselves are in panel.css. */

export const MODES = { auto: "Auto", light: "Light", dark: "Dark", black: "Black" };
export const THEMES = { sky: "Sky", graphite: "Graphite", forest: "Forest", lavender: "Lavender", rose: "Rose", sand: "Sand" };
export const FONTS = { own: "Usual", serif: "Serif", mono: "Mono" };
export const SPACES = { roomy: "Roomy", close: "Close" };
export const USUAL = { mode: "auto", theme: "sky", font: "own", space: "roomy", size: 14 };

const ALLOWED = { mode: MODES, theme: THEMES, font: FONTS, space: SPACES };

/** What was chosen, with the usual for the rest. */
export function lookOf({ look } = {}) {
  const is = { ...USUAL };
  for (const [key, all] of Object.entries(ALLOWED)) {
    if (Object.hasOwn(all, look?.[key] ?? "")) {
      is[key] = look[key];
    }
  }
  is.size = Math.min(19, Math.max(12, Math.round(Number(look?.size)) || USUAL.size));
  return is;
}

export function putOn(settings, root = document.documentElement) {
  const { size, ...rest } = lookOf(settings);
  Object.assign(root.dataset, rest);
  root.style.setProperty("--size", `${size}px`);
}
