/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The wheel on which a Space gets its colour: around it is the hue, towards the middle it is paler, and there may be up to three colours. */

import { make } from "./parts.mjs";

/** Makes `node` the wheel and `many` the choice of how many colours. `turned` hears each change; what comes back shows another colour. */
export function wheel(node, many, turned) {
  let colour = { h: 0, s: 0, n: 1 };
  node.append(make("b"), make("b"), make("b"));
  const draw = () => {
    const { h, s, n } = colour;
    node.setAttribute("aria-valuenow", Math.round(h));
    [h, h + 55, h + 305].forEach((hue, i) => {
      const dot = node.children[i], turn = (hue * Math.PI) / 180;
      dot.hidden = i >= n;
      dot.style.left = `${50 + Math.cos(turn) * s * 46}%`;
      dot.style.top = `${50 + Math.sin(turn) * s * 46}%`;
      dot.style.background = `oklch(0.75 ${0.15 * s} ${hue})`;
    });
    for (const one of many.children) {
      one.setAttribute("aria-pressed", one.value == n);
    }
  };
  const set = change => {
    colour = { ...colour, ...change };
    draw();
    turned(colour);
  };
  const at = event => {
    const { left, top, width } = node.getBoundingClientRect();
    const x = (event.clientX - left) / width - 0.5, y = (event.clientY - top) / width - 0.5;
    set({ h: Math.round((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, s: Math.round(Math.min(1, Math.hypot(x, y) / 0.46) * 100) / 100 });
  };
  node.addEventListener("pointerdown", event => {
    node.setPointerCapture(event.pointerId);
    at(event);
  });
  node.addEventListener("pointermove", event => event.buttons && at(event));
  node.addEventListener("keydown", event => {
    const [by, deep] = { ArrowRight: [6, 0], ArrowLeft: [-6, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[event.key] ?? [];
    if (by !== undefined) {
      event.preventDefault();
      set({ h: (colour.h + by + 360) % 360, s: Math.min(1, Math.max(0, Math.round((colour.s + deep) * 10) / 10)) });
    }
  });
  many.append(...["1 colour", "2 colours", "3 colours"].map((textContent, i) => {
    const one = make("button", { type: "button", textContent, value: i + 1 });
    one.addEventListener("click", () => set({ n: i + 1 }));
    return one;
  }));
  return next => {
    colour = { ...next };
    draw();
  };
}
