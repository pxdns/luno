/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Aide in a terminal: the same agent as in the panel, drawn with text. What is finished scrolls up like
 * any other output; what can still change (the answer so far, a menu, the box to write in) is drawn
 * again below it. `out` writes to the terminal and `size()` gives { columns, rows }.
 */

import { account, asked, chosen, look, PROVIDERS, provider, sections } from "./accounts.mjs";
import { Agent, MODES } from "./agent.mjs";
import { shown, when } from "./chats.mjs";
import { effortName, effortsOf, think, known, typed } from "./commands.mjs";

const E = "\x1b[";
const style = (on, off) => text => `${E}${on}m${text}${E}${off}m`;
const bold = style(1, 22);
const dim = style(90, 39);
const blue = style(34, 39);
const green = style(32, 39);
const red = style(31, 39);
const yellow = style(33, 39);
const italic = style(3, 23);
const LOGO = [" ▄▀▀▀▄ ", "█ ▄▀▄ █", "█ ▀▄▄▄▀", " ▀▄▄▄▄ "]; // a curled-up animal, as in luno's logo

/** Nothing that a page, file or command says may steer the terminal. */
// eslint-disable-next-line no-control-regex
export const plain = text => String(text).replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|[\]PX^_][\s\S]*?(?:\x07|\x1b\\|$)|[@-Z\\-_])/g, "").replace(/\t/g, "  ").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");

const WIDE = /^[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f900}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const NONE = /^[\p{Mn}\p{Me}\u200b-\u200f\ufe00-\ufe0f]/u;
const across = char => (NONE.test(char) ? 0 : WIDE.test(char) ? 2 : 1);
// eslint-disable-next-line no-control-regex
const COLOURS = /\x1b\[[\d;]*m/y;

/** Breaks styled text into lines of at most `most` columns, between words where it can. */
export function wrap(text, most, after = "") {
  const out = [];
  for (const line of text.split("\n")) {
    let now = "";
    let width = 0;
    let space = -1; // where the last space is in now
    let spaceWidth = 0;
    for (let i = 0; i < line.length;) {
      COLOURS.lastIndex = i;
      const colour = COLOURS.exec(line)?.[0];
      if (colour) {
        now += colour;
        i += colour.length;
        continue;
      }
      const char = String.fromCodePoint(line.codePointAt(i));
      i += char.length;
      const w = across(char);
      if (width + w > most) {
        if (char == " ") {
          out.push(now);
          now = after;
          width = after.length;
          space = -1;
          continue;
        }
        const rest = space > 0 ? now.slice(space + 1) : "";
        out.push(space > 0 ? now.slice(0, space) : now);
        width = after.length + (space > 0 ? width - spaceWidth : 0);
        now = after + rest;
        space = -1;
      }
      if (char == " ") {
        space = now.length;
        spaceWidth = width + 1;
      }
      now += char;
      width += w;
    }
    out.push(now);
  }
  return out;
}

const inline = text => text
  .replace(/`([^`\n]+)`/g, (_, code) => blue(code))
  .replace(/\*\*([^*\n]+)\*\*/g, (_, words) => bold(words))
  .replace(/(?<![\w*])\*([^\s*][^*\n]*)\*(?![\w*])/g, (_, words) => italic(words))
  .replace(/\[([^\]\n]+)\]\((https?:[^\s)]+)\)/g, (_, words, url) => (words == url ? blue(url) : `${words} ${dim(`(${url})`)}`));

/** Markdown as lines for the terminal. */
export function markdown(text, most) {
  const out = [];
  let code = false;
  for (const line of plain(text).split("\n")) {
    if (/^\s*```/.test(line)) {
      code = !code;
      continue;
    }
    if (code) {
      out.push(...wrap(line, most - 4).map(part => `  ${dim("│")} ${part}`));
      continue;
    }
    const head = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    if (head) {
      out.push(...wrap(bold(head[1].replaceAll("**", "")), most));
    } else if (item) {
      const mark = /\d/.test(item[2]) ? item[2] : "•";
      const start = `${item[1]}${mark} `;
      const room = " ".repeat(start.length);
      out.push(...wrap(start + inline(item[3]), most, room));
    } else if (quote) {
      out.push(...wrap(quote[1], most - 2).map(part => `${dim("│")} ${dim(part)}`));
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(dim("─".repeat(Math.min(most, 40))));
    } else {
      out.push(...wrap(inline(line), most));
    }
  }
  return out;
}

/** A line of writing, with a cursor. */
class Line {
  text = "";
  at = 0;

  set(text) {
    this.text = text;
    this.at = text.length;
  }

  put(text) {
    this.text = this.text.slice(0, this.at) + text + this.text.slice(this.at);
    this.at += text.length;
  }

  cut(from, to) {
    this.text = this.text.slice(0, from) + this.text.slice(to);
    this.at = from;
  }

  get before() {
    return this.at - ([...this.text.slice(0, this.at)].at(-1)?.length ?? 0);
  }

  get after() {
    return this.at + ([...this.text.slice(this.at)][0]?.length ?? 0);
  }

  get word() {
    return this.text.slice(0, this.at).replace(/\S+\s*$/, "").length;
  }

  key(key) {
    const start = this.text.lastIndexOf("\n", this.at - 1) + 1;
    const end = (this.text.indexOf("\n", this.at) + 1 || this.text.length + 1) - 1;
    switch (key) {
      case "left": this.at = this.before; break;
      case "right": this.at = this.after; break;
      case "home": this.at = start; break;
      case "end": this.at = end; break;
      case "wordleft": this.at = this.word; break;
      case "wordright": this.at += /^\s*\S*/.exec(this.text.slice(this.at))[0].length; break;
      case "back": this.cut(this.before, this.at); break;
      case "delete": this.cut(this.at, this.after); break;
      case "word": this.cut(this.word, this.at); break;
      case "all": this.cut(start, this.at); break;
      case "rest": this.cut(this.at, end); break;
      default: return false;
    }
    return true;
  }
}

const KEYS = {
  "\r": "enter", "\n": "line", "\x1b\r": "line", "\x7f": "back", "\b": "back", "\t": "tab", "\x1b": "escape", "\x03": "stop", "\x04": "close", "\x0c": "clear",
  "\x01": "home", "\x05": "end", "\x15": "all", "\x0b": "rest", "\x17": "word", "\x1b\x7f": "word", "\x1bb": "wordleft", "\x1bf": "wordright",
  "\x1b[A": "up", "\x1b[B": "down", "\x1b[C": "right", "\x1b[D": "left", "\x1bOA": "up", "\x1bOB": "down", "\x1bOC": "right", "\x1bOD": "left",
  "\x1b[H": "home", "\x1b[F": "end", "\x1b[3~": "delete", "\x1b[Z": "backtab", "\x1b[1;5D": "wordleft", "\x1b[1;5C": "wordright", "\x1b[1;3D": "wordleft", "\x1b[1;3C": "wordright",
};

const WORKING = ["◜", "◠", "◝", "◞", "◡", "◟"];

export class Tui {
  #live = 0; // lines drawn that can still change, above the cursor's own
  #below = 0; // and below it
  line = new Line();
  said = []; // what was sent before, for the up key
  past = 0;
  answer = "";
  tools = new Map();
  menu = null;
  status = "";
  frame = 0;
  pasting = null;

  constructor({ out, size, host, end }) {
    Object.assign(this, { out, size, host, end });
    this.agent = new Agent({ host, say: event => this.say(event), ask: (question, signal) => this.ask(question, signal) });
  }

  get width() {
    return Math.max(20, this.size().columns - 1);
  }

  async start(folder) {
    const { settings } = this.host;
    this.print([""]);
    if (folder) {
      await this.folder(folder);
    }
    const now = chosen(settings);
    const words = [bold("Aide"), now ? dim(`${now.model.name}, ${now.account.name}`) : dim("No account yet: type /accounts"), dim(this.host.disk?.root ?? "No folder: type /folder"), dim("/help shows what you can type")];
    this.print([...LOGO.map((line, i) => ` ${blue(line)}   ${words[i]}`), ""]);
    for (const one of settings.accounts ?? []) {
      look(one).then(() => this.draw(), () => {});
    }
    this.agent.setup().catch(console.error);
    this.draw();
  }

  close() {
    this.closed = true;
    clearInterval(this.clock);
    this.agent.end();
    this.erase();
    this.out(`${E}?25h${E}0m`);
    this.end();
  }

  // ---- drawing ----

  erase() {
    this.out(`${this.#below ? `${E}${this.#below}B` : ""}\r${this.#live + this.#below ? `${E}${this.#live + this.#below}A` : ""}${E}J`);
    this.#live = this.#below = 0;
  }

  /** Lines that stay. */
  print(lines) {
    this.out(`${E}?2026h`);
    this.erase();
    this.out(lines.map(line => `${line}${E}0m\r\n`).join(""));
    this.paint();
    this.out(`${E}?2026l`);
  }

  draw() {
    if (this.closed || this.waits) {
      return;
    }
    this.waits = true;
    queueMicrotask(() => {
      this.waits = false;
      if (!this.closed) {
        this.out(`${E}?2026h`); // the terminal shows it all at once
        this.erase();
        this.paint();
        this.out(`${E}?2026l`);
      }
    });
  }

  paint() {
    if (!this.agent) {
      return;
    }
    const { width } = this;
    const { rows } = this.size();
    let lines = [];
    if (this.answer) {
      lines.push(...markdown(this.answer, width - 2).map(line => `  ${line}`), "");
    }
    for (const tool of this.tools.values()) {
      lines.push(...this.step(tool));
    }
    const { list } = this.agent;
    if (this.agent.running && list.length && list.some(item => item.state != "completed")) {
      lines.push(...list.flatMap(({ text, state }) => wrap(`  ${state == "completed" ? green("●") : state == "in_progress" ? blue("◐") : dim("○")} ${state == "in_progress" ? bold(plain(text)) : dim(plain(text))}`, width, "    ")), "");
    }
    if (this.agent.running && !this.menu) {
      lines.push(`${blue(WORKING[this.frame % WORKING.length])} ${dim(`${this.status || "Working"}, ${Math.round((Date.now() - this.since) / 1000)} s. Esc stops it.`)}`, "");
    }
    let cursor = null;
    if (this.menu) {
      const drawn = this.menuLines(width);
      cursor = drawn.cursor && { row: lines.length + drawn.cursor.row, column: drawn.cursor.column };
      lines.push(...drawn.lines);
    } else {
      const drawn = this.box(width);
      cursor = { row: lines.length + drawn.row, column: drawn.column };
      lines.push(...drawn.lines);
    }
    // Only what fits on the screen can be drawn again.
    const over = Math.max(0, lines.length - (rows - 1));
    lines = lines.slice(over);
    this.out(`${E}?25l${lines.map(line => `${line}${E}0m`).join("\r\n")}`);
    if (cursor && cursor.row >= over) {
      const up = lines.length - 1 - (cursor.row - over);
      this.out(`${up ? `${E}${up}A` : ""}\r${cursor.column ? `${E}${cursor.column}C` : ""}${E}?25h`);
      this.#live = lines.length - 1 - up;
      this.#below = up;
    } else {
      this.#live = lines.length - 1;
      this.#below = 0;
    }
  }

  box(width) {
    const mode = { ask: dim, edits: green, plan: yellow }[this.agent.mode];
    const inner = width - 4;
    const hint = this.line.text ? "" : dim(this.agent.running ? "Add something; it is heard at the next step" : "Ask, or type / for commands");
    const all = this.line.text ? wrap(plain(this.line.text), inner) : [hint];
    const { row, column } = place(this.line.text, this.line.at, all);
    const lines = [dim(`╭${"─".repeat(width - 2)}╮`), ...all.map(line => `${dim("│")} ${line}${" ".repeat(Math.max(0, inner - long(line)))} ${dim("│")}`), dim(`╰${"─".repeat(width - 2)}╯`)];
    const found = this.suggestions;
    if (found.length) {
      const from = Math.max(0, Math.min(this.picked - 3, found.length - 7));
      lines.push(...found.slice(from, from + 7).map(([name, about], i) => clip(`  ${from + i == this.picked ? blue(`/${name}`) : `/${name}`}  ${dim(plain(about))}`, width)));
    } else {
      const now = chosen(this.host.settings);
      const full = now && this.agent.used ? `, ${Math.round((this.agent.used / now.model.reads) * 100)}% full` : "";
      lines.push(clip(`  ${mode(MODES[this.agent.mode].name)} ${dim(`(Shift+Tab)   ${now ? `${now.model.name}, ${now.account.name}${now.model.think ? `, effort ${effortName(now.model).toLowerCase()}` : ""}${full}` : "No account"}`)}`, width));
    }
    return { lines, row: row + 1, column: column + 2 };
  }

  get suggestions() {
    const start = /^\/([\w:.-]*)$/.exec(this.line.text)?.[1];
    const found = start === undefined ? [] : known(this.agent).filter(([name]) => name.toLowerCase().startsWith(start.toLowerCase()));
    this.picked = Math.min(this.picked ?? 0, Math.max(0, found.length - 1));
    return found;
  }

  step({ title, state, text, args }) {
    const { width } = this;
    const mark = state == "busy" ? blue("●") : state == "yes" ? green("●") : red("●");
    const lines = wrap(`${mark} ${plain(title)}${state != "busy" && args.command ? dim(`  ${plain(args.command).replaceAll("\n", " ").slice(0, 100)}`) : ""}`, width, "  ");
    const body = plain(text ?? "").trimEnd().split("\n").filter(Boolean);
    const shown = state == "busy" ? body.slice(-3) : state == "no" ? body.slice(0, 6) : body.slice(0, 3);
    return [...lines, ...shown.map(line => clip(`  ${dim(`│ ${line}`)}`, width)), ...(state != "busy" && body.length > shown.length ? [dim(`  │ ${body.length - shown.length} more lines`)] : []), ""];
  }

  // ---- what the agent does ----

  /** The answer so far moves up for good. */
  settle() {
    const text = this.answer.trim();
    this.answer = "";
    if (text) {
      this.print([...markdown(text, this.width - 2).map(line => `  ${line}`), ""]);
    }
  }

  say(event) {
    switch (event.type) {
      case "busy":
        clearInterval(this.clock);
        if (event.busy) {
          this.since = Date.now();
          this.clock = setInterval(() => { this.frame++; this.draw(); }, 150);
        } else {
          this.settle();
          this.tools.clear();
          this.status = "";
        }
        break;
      case "answer":
        this.settle();
        this.status = "Thinking";
        break;
      case "heard":
        this.answer += event.text ?? "";
        this.status = event.thought ? "Thinking" : "Writing";
        break;
      case "tool":
        this.settle();
        this.status = "Working";
        this.tools.set(event.id, { title: event.title, args: event.args, name: event.name, state: "busy" });
        break;
      case "progress":
        Object.assign(this.tools.get(event.id) ?? {}, { text: event.text });
        break;
      case "done": {
        const tool = this.tools.get(event.id);
        if (tool) {
          this.tools.delete(event.id);
          this.print(this.step({ ...tool, state: event.ok ? "yes" : "no", text: event.name == "TodoWrite" ? "" : event.text }));
        }
        break;
      }
      case "status":
        this.status = event.text;
        break;
      case "note":
        this.settle();
        this.print([...wrap(dim(plain(event.text)), this.width), ""]);
        break;
      case "error":
        this.settle();
        this.print([...wrap(red(plain(event.text)), this.width), ""]);
    }
    this.draw();
  }

  // ---- menus ----

  /** items: [{ label, about, value, head }]. Gives the value picked, or what was written instead. */
  choose({ head = [], items, write = null, find = false, hidden = false, start = 0, signal }) {
    const mine = (this.menus ?? Promise.resolve()).then(() => new Promise((done, stop) => {
      signal?.throwIfAborted();
      const end = value => {
        signal?.removeEventListener("abort", stopped);
        this.menu = null;
        this.draw();
        done(value);
      };
      const stopped = () => {
        this.menu = null;
        this.draw();
        stop(signal.reason);
      };
      signal?.addEventListener("abort", stopped, { once: true });
      this.menu = { head, items, write, find, hidden, at: start, line: new Line(), end };
      this.draw();
    }));
    this.menus = mine.catch(() => {});
    return mine;
  }

  /** What a menu shows now: all, or those that hold what was written. */
  get found() {
    const { items, find, line } = this.menu;
    const wanted = find ? line.text.trim().toLowerCase() : "";
    return items.filter(item => !item.head && (!wanted || `${item.label} ${item.about ?? ""} ${item.also ?? ""}`.toLowerCase().includes(wanted)));
  }

  menuLines(width) {
    const { head, items, write, find, hidden, line } = this.menu;
    const lines = [dim("─".repeat(width)), ...head.flatMap(text => (Array.isArray(text) ? text : wrap(text, width)))];
    const { found } = this;
    const room = Math.max(4, this.size().rows - lines.length - 6);
    this.menu.at = Math.max(0, Math.min(this.menu.at, found.length - (write === null || find ? 1 : 0)));
    const { at } = this.menu;
    const from = Math.max(0, Math.min(at - Math.floor(room / 2), found.length - room));
    let cursor = null;
    if (find) {
      lines.push(`${dim("Search:")} ${line.text}`, "");
      cursor = { row: lines.length - 2, column: 8 + long(line.text) };
    }
    let group = null;
    found.slice(from, from + room).forEach((item, i) => {
      if (item.group && item.group != group) {
        group = item.group;
        lines.push(bold(group));
      }
      const on = from + i == at;
      lines.push(clip(`${on ? blue("›") : " "} ${find ? "" : `${from + i + 1}. `}${on ? blue(item.label) : item.label}${item.about ? dim(`  ${item.about}`) : ""}`, width));
    });
    if (find && !found.length) {
      lines.push(dim("Nothing of that name."));
    }
    if (write !== null && !find) {
      const on = at == found.length;
      const shown = hidden ? "•".repeat(line.text.length) : line.text.replaceAll("\n", " ");
      const start = `${on ? blue("›") : " "} ${items.length ? `${found.length + 1}. ` : ""}`;
      const kept = shown.length > width - 8 ? `…${shown.slice(-(width - 9))}` : shown;
      lines.push(start + (kept || dim(write)));
      if (on) {
        cursor = { row: lines.length - 1, column: long(start) + long(kept) };
      }
    }
    lines.push("", dim(items.length ? "Up and down, Enter to choose, Esc to leave" : "Enter to go on, Esc to leave"));
    return { lines, cursor };
  }

  menuKey(key, text) {
    const { menu } = this;
    const { found } = this;
    const last = found.length - (menu.write === null || menu.find ? 1 : 0);
    const writing = menu.find || (menu.write !== null && menu.at == found.length);
    if (key == "escape" || key == "stop") {
      menu.end(null);
    } else if (key == "up" || key == "backtab") {
      menu.at = menu.at ? menu.at - 1 : last;
    } else if (key == "down" || key == "tab") {
      menu.at = menu.at < last ? menu.at + 1 : 0;
    } else if (key == "enter") {
      if (menu.at < found.length) {
        menu.end(found[menu.at].value);
      } else if (writing && !menu.find && (menu.line.text.trim() || menu.empty)) {
        menu.end({ written: menu.line.text.trim() });
      }
    } else if (writing) {
      if (key) {
        menu.line.key(key);
      } else {
        menu.line.put(text);
      }
      if (menu.find) {
        menu.at = 0;
      }
    } else if (/^[1-9]$/.test(text) && Number(text) <= last + 1) {
      menu.at = Number(text) - 1;
      if (menu.at < found.length) {
        menu.end(found[menu.at].value);
      }
    }
    this.draw();
  }

  async ask(question, signal) {
    this.settle();
    const { width } = this;
    const change = line => (line.startsWith("- ") ? red(line) : line.startsWith("+ ") ? green(line) : dim(line));
    if (question.kind == "permission") {
      const { title, detail, site, heavy, always } = question;
      const all = plain(detail).split("\n");
      const where = `${site == "your files" ? "In" : "On"} ${plain(site)}`;
      const most = Math.max(5, this.size().rows - 16);
      const said = await this.choose({
        signal, write: "No, and say what to do instead",
        head: [bold(plain(title)), ...(detail ? [["", ...all.slice(0, most).flatMap(line => wrap(`  ${change(line)}`, width, "  ")), ...(all.length > most ? [dim(`  ${all.length - most} more lines`)] : []), ""]] : []), heavy ? yellow(`${where}. This one is asked about every time.`) : dim(where)],
        items: [{ label: "Yes", value: "yes" }, ...(always ? [{ label: plain(always), value: "always" }] : []), { label: "No", value: "no" }],
      });
      return said === null ? "no" : said.written ?? said;
    }
    const said = await this.choose({
      signal, write: question.only ? null : "Something else",
      head: [...(question.plan ? [markdown(question.plan, width), ""] : []), bold(plain(question.question))],
      items: (question.choices ?? []).map(choice => ({ label: plain(choice), value: choice })),
    });
    return said === null ? "no answer" : said.written ?? said;
  }

  /** One line of writing. null when the person left. */
  async write(head, hint = "", hidden = false) {
    const said = await this.choose({ head: [bold(head)], items: [], write: hint, hidden });
    return said?.written ?? null;
  }

  // ---- what the person does ----

  async models() {
    const { settings } = this.host;
    if (!settings.accounts?.length) {
      await this.accounts();
      return;
    }
    const now = chosen(settings);
    const items = sections(settings.accounts).flatMap(({ account: one, models }) => models.map(model => ({ group: one.name, also: `${one.name} ${model.id}`, label: model.name, about: [model.gone && "may be gone", model.free && "free", model.sees && "sees pictures"].filter(Boolean).join(", "), value: { account: one.at, model: model.id } })));
    const picked = await this.choose({ head: [bold("Choose a model")], items, find: true, start: Math.max(0, items.findIndex(item => item.value.account == now?.account.at && item.value.model == now?.model.id)) });
    if (picked) {
      settings.choice = picked;
      await this.host.save();
      this.print([dim(`Now with ${chosen(settings).model.name}, ${chosen(settings).account.name}.`), ""]);
    }
  }

  async chats() {
    const { chats, settings } = this.host;
    const all = (await chats.list()).filter(one => one.id != this.agent.id);
    if (!all.length) {
      this.print([dim(settings.forget ? "Chats are not kept. You can change that in the panel's Settings, under Privacy." : "There are no old chats yet."), ""]);
      return;
    }
    const id = await this.choose({ head: [bold("Go on with which chat?")], find: true, items: all.map(one => ({ label: plain(one.title), about: [when(one.time), one.folder && plain(one.folder)].filter(Boolean).join(", "), value: one.id })) });
    if (!id) {
      return;
    }
    const old = await chats.read(id);
    if (old.folder && settings.trusted?.includes(old.folder) && old.folder != this.host.disk?.root) {
      await this.host.work(old.folder).catch(() => this.print([dim(`The folder of that chat, ${plain(old.folder)}, cannot be opened now.`), ""]));
    }
    this.agent.open(old);
    await this.agent.refresh();
    this.print(shown(this.agent).flatMap(is => {
      if (is.note) {
        return [dim(is.note), ""];
      }
      if (is.title) {
        return this.step({ title: is.title, state: is.ok ? "yes" : "no", text: "", args: {} });
      }
      return is.who == "you" ? this.mine(is.text) : [...markdown(is.text, this.width - 2).map(line => `  ${line}`), ""];
    }));
  }

  mine(text) {
    return [...wrap(plain(text), this.width - 2).map((line, i) => `${i ? "  " : blue("› ")}${bold(line)}`), ""];
  }

  async efforts() {
    const { model } = chosen(this.host.settings);
    const all = effortsOf(model);
    const picked = await this.choose({ head: [bold(`How hard ${model.name} thinks`), dim("More thinking can give better answers. It takes longer and can cost more.")], items: all.map(({ level, name, about }) => ({ label: name, about, value: { level } })), start: all.findIndex(one => one.now) });
    if (picked) {
      await think(this.host, picked.level);
      this.print([dim(`Effort: ${effortName(chosen(this.host.settings).model)}.`), ""]);
    }
  }

  async accounts() {
    const { settings } = this.host;
    settings.accounts ??= [];
    if (settings.accounts.length) {
      const what = await this.choose({ head: [bold("Accounts")], items: [{ label: "Add an account", value: "add" }, ...settings.accounts.map(one => ({ label: `Remove ${one.name}`, value: one }))] });
      if (!what) {
        return;
      }
      if (what != "add") {
        settings.accounts.splice(settings.accounts.indexOf(what), 1);
        await this.host.save();
        this.print([dim(`Removed ${what.name}.`), ""]);
        return;
      }
    }
    const id = await this.choose({ head: [bold("Which provider?")], find: true, items: [...PROVIDERS.map(({ id: value, name }) => ({ label: name, also: value, value })), { label: "My own server", value: "own" }] });
    if (!id) {
      return;
    }
    const { name, page, sign } = provider(id) ?? { name: "your server" };
    const asks = {};
    for (const { id: ask, label } of provider(id) ? asked(id) : [{ id: "base", label: "Address, such as http://127.0.0.1:11434/v1" }]) {
      asks[ask] = await this.write(label);
      if (asks[ask] === null) {
        return;
      }
    }
    const taken = settings.accounts.some(one => one.provider == id);
    const own = taken ? await this.write(`You have ${name} already. What should this one be called?`, "such as school") : "";
    if (own === null) {
      return;
    }
    const whole = /^(google|sap)$/.test(sign ?? "");
    const local = /^http:/.test(asks.base ?? provider(id)?.base ?? "");
    const key = local ? "" : await this.write(`${whole ? "Paste the whole key file for" : "Paste your key for"} ${name}`, page ?? "", true);
    if (key === null) {
      return;
    }
    try {
      const one = account({ id, own, key, base: asks.base, asks }, settings.accounts);
      await look(one);
      settings.accounts.push(one);
      await this.host.save();
      this.print([green(`Added ${one.name}. ${this.host.kept}`), ""]);
      settings.choice = { account: one.at, model: sections([one])[0].models[0]?.id };
      await this.models();
    } catch (e) {
      this.print([red(`Not added. ${plain(e.message)}`), ""]);
    }
  }

  async folder(path) {
    const { host } = this;
    try {
      const wanted = path || (await host.pick());
      if (!wanted) {
        return;
      }
      const at = await host.work(wanted);
      if (!host.settings.trusted?.includes(at)) {
        const yes = await this.choose({ head: [bold(plain(at)), "Do you trust what is in this folder? Aide reads the files here, and follows instructions and skills it holds."], items: [{ label: "Yes, work here", value: true }, { label: "No", value: false }] });
        if (!yes) {
          host.rest();
          await this.agent.refresh();
          return;
        }
        host.settings.trusted = [...(host.settings.trusted ?? []), at].slice(-100);
        await host.save();
      }
      await this.agent.refresh();
      if (!path) {
        this.print([dim(`Working in ${plain(at)}.`), ""]);
      }
    } catch (e) {
      host.rest();
      this.print([red(plain(e.message)), ""]);
    }
  }

  async send(text) {
    this.said.push(text);
    this.past = this.said.length;
    this.print(this.mine(text));
    if (/^\/?(exit|quit)$/.test(text.trim())) {
      this.close();
      return;
    }
    if (this.agent.running && /^\/(folder|new|clear|resume|chats|continue)\b/.test(text)) {
      this.print([dim("It is working. Press Esc to stop it first."), ""]);
      return;
    }
    try {
      const more = await typed(text, this.agent, {
        show: words => this.print([...markdown(words, this.width - 2).map(line => `  ${line}`), ""]),
        models: () => this.models(),
        efforts: () => this.efforts(),
        accounts: () => this.accounts(),
        folder: path => this.folder(path),
        chats: () => this.chats(),
        mode: () => this.draw(),
        fresh: () => {
          this.out(`${E}2J${E}3J${E}H`);
          this.#live = this.#below = 0;
          this.print([dim("A new chat."), ""]);
        },
      });
      if (more) {
        await this.agent.send(more, [], text);
      }
    } catch (e) {
      this.print([red(plain(e.message)), ""]);
    }
    this.draw();
  }

  /** What the terminal sends for keys and pastes. */
  key(data) {
    if (this.closed) {
      return;
    }
    if (this.pasting !== null || data.startsWith("\x1b[200~")) {
      this.pasting = (this.pasting ?? "") + data;
      const end = this.pasting.indexOf("\x1b[201~");
      if (end >= 0) {
        const text = this.pasting.slice(6, end).replace(/\r\n?/g, "\n");
        this.pasting = null;
        this.menu ? this.menuKey(null, plain(text)) : this.line.put(text);
        this.draw();
      }
      return;
    }
    const key = KEYS[data];
    // Several keys at once, from fast fingers or another program. Text that was pasted comes whole.
    // eslint-disable-next-line no-control-regex
    const several = !key && !data.startsWith("\x1b[200~") && /[\x00-\x1f\x7f]/.test(data) && data.match(/\x1b\[[\d;]*[A-Za-z~]|\x1bO[A-Z]|\x1b?[\x00-\x1a\x1c-\x1f\x7f]|\x1b|[^\x00-\x1f\x7f]+/g);
    if (several?.length > 1) {
      several.forEach(one => this.key(one));
      return;
    }
    // eslint-disable-next-line no-control-regex
    if (!key && /^[\x00-\x1f]/.test(data)) {
      return; // a key without a meaning here
    }
    if (this.menu) {
      this.menuKey(key, data);
      return;
    }
    const found = this.suggestions;
    if (key != "stop") {
      this.sure = false;
    }
    switch (key) {
      case "enter":
        if (found.length && this.line.text != `/${found[this.picked][0]}`) {
          this.line.set(`/${found[this.picked][0]}`);
        }
        if (this.line.text.endsWith("\\")) {
          this.line.cut(this.line.text.length - 1, this.line.text.length);
          this.line.put("\n");
        } else if (this.line.text.trim()) {
          const { text } = this.line;
          this.line.set("");
          this.picked = 0;
          this.send(text);
        }
        break;
      case "line":
        this.line.put("\n");
        break;
      case "tab":
        if (found.length) {
          this.line.set(`/${found[this.picked][0]} `);
        }
        break;
      case "backtab":
        typed("/mode", this.agent, { mode: () => this.draw() });
        break;
      case "escape":
        if (this.agent.running) {
          this.agent.stop();
        } else {
          this.line.set("");
        }
        break;
      case "stop":
        if (this.agent.running) {
          this.agent.stop();
        } else if (this.line.text) {
          this.line.set("");
        } else if (this.sure) {
          this.close();
        } else {
          this.sure = true;
          this.print([dim("Press Ctrl+C again to leave Aide."), ""]);
        }
        break;
      case "close":
        if (!this.line.text && !this.agent.running) {
          this.close();
        }
        break;
      case "clear":
        this.out(`${E}2J${E}H`);
        this.#live = this.#below = 0;
        break;
      case "up":
      case "down": {
        const step = key == "up" ? -1 : 1;
        if (found.length) {
          this.picked = (this.picked + step + found.length) % found.length;
        } else if (this.said.length && this.past + step >= 0 && this.past + step <= this.said.length) {
          this.past += step;
          this.line.set(this.said[this.past] ?? "");
        }
        break;
      }
      default:
        if (!key) {
          this.line.put(data);
          this.picked = 0;
        } else {
          this.line.key(key);
        }
    }
    this.draw();
  }
}

// eslint-disable-next-line no-control-regex
export const long = text => [...text.replace(/\x1b\[[\d;]*m/g, "")].reduce((sum, char) => sum + across(char), 0);

function clip(text, most) {
  const [first, ...rest] = wrap(text, most - 1);
  return rest.length ? `${first}${E}0m…` : first;
}

/** Row and column of a place in the text, once it is broken into lines. */
function place(text, at, all) {
  let left = plain(text.slice(0, at)).length;
  let from = 0;
  const whole = plain(text);
  for (let row = 0; row < all.length; row++) {
    const { length } = all[row];
    if (!text || left <= length) {
      return { row, column: text ? long(all[row].slice(0, left)) : 0 };
    }
    from += length;
    left -= length;
    if (/[ \n]/.test(whole[from] ?? "")) { // the space or line end that the break took
      from++;
      left--;
    }
  }
  return { row: all.length - 1, column: long(all.at(-1)) };
}
