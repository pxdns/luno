/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Old chats: what is kept of one, and how it looks when it is opened again. */

export const MOST = 200; // the oldest go first

/** What the person saw: [{ who: "you" | "aide", text } or { title, ok } or { note }]. */
export function shown({ past = [], messages }) {
  const out = [...past];
  for (const m of messages) {
    if (m.role == "user" && m.said) {
      out.push({ who: "you", text: m.said });
    } else if (m.role == "assistant") {
      if (m.text) {
        out.push({ who: "aide", text: m.text });
      }
      out.push(...m.calls.map(call => ({ title: call.title ?? call.name, ok: call.ok ?? false })));
    }
  }
  return out;
}

/** { about, chat } for keeping, or null when nothing has been said yet. Pictures are left out. */
export function kept(agent) {
  const { id, messages, past, list, used, host } = agent;
  const first = shown(agent).find(part => part.who == "you");
  if (!first) {
    return null;
  }
  const about = { id, title: first.text.replace(/\s+/g, " ").trim().slice(0, 120), time: Date.now(), folder: host.disk?.root ?? null };
  return { about, chat: { ...about, messages: messages.map(({ pictures, ...m }) => (pictures?.length ? { ...m, text: `${m.text}\n[A picture was here.]` } : m)), past, list, used } };
}

/** "2 minutes ago", "yesterday", and so on. */
export function when(time, now = Date.now()) {
  const words = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const s = (time - now) / 1000;
  for (const [unit, length] of [["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (-s >= length) {
      return -s > 30 * 86400 ? new Date(time).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" }) : words.format(Math.ceil(s / length), unit);
    }
  }
  return "just now";
}
