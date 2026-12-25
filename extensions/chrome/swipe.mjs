/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The swipe from one Space to the next: what is on the screen follows the fingers, and goes on or back when they let go. */

/** The way from one hue to another, the short way round. */
const between = (a, b, t) => a + (((b - a + 540) % 360) - 180) * t;
const hues = ({ h, n }) => [h, n > 1 ? h + 55 : h, n > 2 ? h + 305 : h];

/** Paints the colour between two Spaces. */
export function blend(spaces, pos, root = document.documentElement) {
  const at = Math.min(spaces.length - 1, Math.max(0, pos));
  const a = spaces[Math.floor(at)].colour, b = spaces[Math.ceil(at)].colour, t = at % 1;
  const [from, to] = [hues(a), hues(b)];
  ["--h", "--h2", "--h3"].forEach((name, i) => root.style.setProperty(name, (between(from[i], to[i], t) + 360) % 360));
  root.style.setProperty("--s", a.s + (b.s - a.s) * t);
}

const FULL = 420, ENOUGH = 0.26, QUIET = 140; // how far the fingers go for a whole Space, the part of it that is enough, and when they have let go

/** `many()` Spaces side by side. `move(pos)` draws a place, also between two of them; `land(i)` hears where it ended and may take a while. */
export function swiping({ many, move, land }) {
  let home = 0, pos = 0, by = 0, phase = "rest", quiet = 0, frame = 0, end = 0, landing = 0;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const place = next => {
    pos = next;
    move(pos);
  };
  const spent = () => { // the rest of the same move still arrives, and is not another one
    phase = "spent";
    clearTimeout(quiet);
    quiet = setTimeout(() => { phase = "rest"; }, QUIET);
  };
  const to = i => {
    phase = "runs";
    by = 0;
    cancelAnimationFrame(frame);
    const from = pos, since = performance.now(), takes = calm.matches || document.hidden ? 0 : 300;
    const step = now => {
      const t = takes ? Math.min(1, Math.max(0, now - since) / takes) : 1;
      place(from + (i - from) * (1 - (1 - t) ** 3));
      if (t < 1) {
        frame = requestAnimationFrame(step);
        return;
      }
      clearTimeout(end);
      cancelAnimationFrame(frame);
      spent();
      if (i != home) {
        home = i;
        landing++;
        Promise.resolve(land(i)).finally(() => landing--);
      }
    };
    if (takes) {
      frame = requestAnimationFrame(step);
      end = setTimeout(() => step(Infinity), takes + 150); // where Chrome draws nothing, it still ends
    } else {
      step(since);
    }
  };
  const pull = part => {
    phase = "held";
    by += part;
    const edge = home + by < 0 || home + by > many() - 1;
    place(home + (edge ? Math.sign(by) * 0.12 * (1 - 1 / (1 + Math.abs(by) * 3)) : Math.max(-1, Math.min(1, by))));
    if (!edge && Math.abs(by) >= ENOUGH) {
      to(home + Math.sign(by));
    }
  };
  document.addEventListener("visibilitychange", spent);
  return {
    get at() { return home; },
    to: i => i >= 0 && i < many() && phase != "runs" && to(i),
    /** Shows a Space at once, unless a move is going on or Chrome is not there yet. */
    set(i) {
      if (!landing && (phase == "rest" || phase == "spent")) {
        home = i;
        by = 0;
        place(i);
      }
    },
    wheel(event) {
      const part = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      if (!part || event.ctrlKey || event.target.closest?.("input, textarea, select, .menu, .hue")) {
        return;
      }
      event.preventDefault(); // Chrome would go back a page
      if (phase == "runs") {
        return;
      }
      if (phase == "spent") {
        spent();
        return;
      }
      clearTimeout(quiet);
      quiet = setTimeout(() => phase == "held" && to(home), QUIET);
      pull((part * (event.deltaMode ? 30 : 1)) / FULL);
    },
    /** Fingers on a screen that can be touched. */
    touch(root, where = () => true) {
      let from = null;
      root.addEventListener("touchstart", event => { from = event.touches.length == 1 && where(event.touches[0].clientY) ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }, { passive: true });
      root.addEventListener("touchmove", event => {
        const now = event.touches[0], x = from && from.x - now.clientX;
        if (from && phase != "runs" && phase != "spent" && (phase == "held" || Math.abs(x) > Math.abs(from.y - now.clientY) + 8)) {
          event.preventDefault();
          pull(x / FULL);
          from = { x: now.clientX, y: now.clientY };
        }
      }, { passive: false });
      root.addEventListener("touchend", () => phase == "held" && to(home));
    },
  };
}
