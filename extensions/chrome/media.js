/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

// Runs in the page itself, before its own scripts: what a page gives to Chrome's media controls is kept for Halo too,
// also for sound that is nowhere in the page. Halo asks for it through globalThis[Symbol.for("luno.halo")].
(() => {
  const name = Symbol.for("luno.halo");
  if (globalThis[name]) {
    return;
  }
  const heard = new Set(), actions = new Map();
  let place = null;
  const { play } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = { play(...all) {
    for (const old of heard) {
      if (!old.deref()) {
        heard.delete(old);
      }
    }
    if (![...heard].some(one => one.deref() == this)) {
      heard.add(new WeakRef(this));
    }
    return Reflect.apply(play, this, all);
  } }.play;
  const session = globalThis.MediaSession?.prototype;
  if (session) {
    const { setActionHandler, setPositionState } = session;
    session.setActionHandler = { setActionHandler(action, handler) {
      const answer = Reflect.apply(setActionHandler, this, [action, handler]); // throws for what is not one
      if (typeof handler == "function") {
        actions.set(String(action), handler);
      } else {
        actions.delete(String(action));
      }
      return answer;
    } }.setActionHandler;
    session.setPositionState = { setPositionState(state) {
      Reflect.apply(setPositionState, this, state === undefined ? [] : [state]);
      place = state?.duration ? { ...state, at: Date.now() } : null;
    } }.setPositionState;
  }
  Object.defineProperty(globalThis, name, { value: { elements: () => [...heard].map(one => one.deref()).filter(Boolean), actions, place: () => place } });
})();
