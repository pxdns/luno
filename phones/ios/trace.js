/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

// Only in the test build: writes down what an extension asks of the engine and which answers never come.
{
  const panel = !!document.querySelector("script[src='/luno-names.js'], script[src='/luno-trace.js'][data-panel]");
  const key = panel ? "lunoPanel" : "lunoSeen";
  const start = Date.now(), lines = [], open = new Map(), kept = [];
  const api = globalThis.browser ?? globalThis.chrome;
  const store = api.storage.local, set = store.set;
  const short = value => {
    try {
      return (typeof value == "function" ? "f" : value instanceof Error ? String(value) : JSON.stringify(value) ?? "undefined").slice(0, 110);
    } catch {
      return "?";
    }
  };
  let dirty = false;
  const note = text => {
    if (lines.length > 90) lines.splice(30, 1);
    lines.push(`${Date.now() - start} ${text}`);
    dirty = true;
  };
  const save = () => {
    if (!dirty) return;
    dirty = false;
    set.call(store, { [key]: { at: new Date().toISOString().slice(11, 19), lines, open: [...open.values()].slice(0, 30) } });
  };
  setInterval(save, 700);
  const whole = e => `${e?.name ?? ""} ${e?.message ?? e} ${e?.stack ?? ""}`.slice(0, 500);
  addEventListener("error", e => note(`ERROR ${e.message} ${e.filename}:${e.lineno}`));
  addEventListener("unhandledrejection", e => note(`REJECTED ${whole(e.reason)}`));
  addEventListener("pagehide", () => { note("the page ends"); save(); });
  let count = 0;
  const watch = (owner, name, path) => {
    const real = owner[name];
    const wrapped = function (...given) {
      const id = ++count, label = `${path}(${given.map(short).join(", ").slice(0, 160)})`;
      const end = text => { open.delete(id); note(`${label} -> ${text}`); };
      open.set(id, `${Date.now() - start} ${label}`);
      dirty = true;
      const last = given.at(-1);
      if (typeof last == "function") {
        given[given.length - 1] = function (...answer) {
          end(answer.map(short).join(", "));
          return last.apply(this, answer);
        };
      }
      let result;
      try {
        result = real.apply(owner, given);
      } catch (e) {
        end(`THROWS ${e}`);
        throw e;
      }
      if (typeof result?.then == "function") result.then(value => end(short(value)), e => end(`FAILS ${e}`));
      else if (typeof last != "function") end(short(result));
      return result;
    };
    owner[name] = wrapped;
    if (owner[name] !== wrapped) note(`${path} cannot be watched`);
  };
  const walk = (owner, path, depth) => {
    kept.push(owner);
    const names = new Set();
    for (let at = owner; at && at !== Object.prototype; at = Object.getPrototypeOf(at)) Object.getOwnPropertyNames(at).forEach(name => names.add(name));
    for (const name of names) {
      if (["constructor", "getURL", "getMessage", "getManifest", "test", "extension", "lastError"].includes(name)) continue;
      let value;
      try {
        value = owner[name];
      } catch {
        continue;
      }
      if (typeof value == "function") watch(owner, name, path + name);
      else if (value && typeof value == "object" && typeof value.addListener != "function" && depth) walk(value, `${path}${name}.`, depth - 1);
    }
  };
  walk(api, "", 2);
  const heard = api.runtime.onMessage, add = heard.addListener;
  kept.push(heard);
  heard.addListener = listener => add.call(heard, (message, sender, answer) => {
    const id = ++count, label = `HEARD ${short(message)}`;
    open.set(id, `${Date.now() - start} ${label}`);
    const end = text => { open.delete(id); note(`${label} -> ${text}`); };
    const back = listener(message, sender, value => { end(`answers ${short(value)}`); return answer(value); });
    if (back !== true) end(`returns ${short(back)}`);
    return back;
  });
  note(`started, ${Object.getOwnPropertyNames(api).length} names, readyState ${document.readyState}`);
  save();
}
