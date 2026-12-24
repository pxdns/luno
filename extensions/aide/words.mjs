/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Draws the model's Markdown. It only ever makes elements and text, so nothing in an answer can become code. */

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const INLINE = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|\*([^\s*][^*]*?)\*|(?<!\w)_([^\s_][^_]*?)_(?!\w)|\[([^\]]+)\]\((\S+?)\)|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"])/;

function link(address, words) {
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol)) {
    return [words];
  }
  return [make("a", { href: url.href, title: url.href, target: "_blank", rel: "noopener noreferrer" }, words)];
}

function inline(text) {
  const out = [];
  let match;
  while ((match = INLINE.exec(text))) {
    const [all, , code, bold, bold2, soft, soft2, words, address, bare] = match;
    if (match.index) {
      out.push(text.slice(0, match.index));
    }
    if (code !== undefined) {
      out.push(make("code", {}, code));
    } else if (bold ?? bold2) {
      out.push(make("strong", {}, ...inline(bold ?? bold2)));
    } else if (soft ?? soft2) {
      out.push(make("em", {}, ...inline(soft ?? soft2)));
    } else if (words) {
      out.push(...link(address, words));
    } else {
      out.push(...link(bare, bare));
    }
    text = text.slice(match.index + all.length);
  }
  if (text) {
    out.push(text);
  }
  return out;
}

const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const cells = line => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());

/** The elements for a piece of Markdown. */
export function draw(text) {
  const out = [];
  const lines = text.replaceAll("\r", "").split("\n");
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) {
        code.push(lines[i]);
      }
      i++;
      out.push(make("pre", { tabIndex: 0 }, make("code", {}, code.join("\n"))));
    } else if (!line.trim()) {
      i++;
    } else if (/^#{1,6}\s/.test(line)) {
      out.push(make("h3", {}, ...inline(line.replace(/^#+\s+/, ""))));
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(make("hr"));
      i++;
    } else if (/^\s*>/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) {
        quote.push(lines[i].replace(/^\s*>\s?/, ""));
      }
      out.push(make("blockquote", {}, ...draw(quote.join("\n"))));
    } else if (line.includes("|") && /^[\s|:-]*-[\s|:-]*$/.test(lines[i + 1] ?? "") && lines[i + 1].includes("|")) {
      const head = make("tr", {}, ...cells(line).map(cell => make("th", {}, ...inline(cell))));
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) {
        rows.push(make("tr", {}, ...cells(lines[i]).map(cell => make("td", {}, ...inline(cell)))));
      }
      out.push(make("div", { className: "table" }, make("table", {}, make("thead", {}, head), make("tbody", {}, ...rows))));
    } else if (ITEM.test(line)) {
      const root = make(/\d/.test(ITEM.exec(line)[2]) ? "ol" : "ul");
      const levels = [{ at: ITEM.exec(line)[1].length, list: root }];
      if (root.localName == "ol") {
        root.start = parseInt(ITEM.exec(line)[2], 10);
      }
      for (; i < lines.length; i++) {
        const item = ITEM.exec(lines[i]);
        if (item) {
          const at = item[1].length;
          while (levels.length > 1 && at < levels.at(-1).at) {
            levels.pop();
          }
          if (at > levels.at(-1).at + 1 && levels.at(-1).list.lastChild) {
            const list = make(/\d/.test(item[2]) ? "ol" : "ul");
            levels.at(-1).list.lastChild.append(list);
            levels.push({ at, list });
          }
          levels.at(-1).list.append(make("li", {}, ...inline(item[3])));
        } else if (lines[i].trim() && /^\s/.test(lines[i])) {
          levels.at(-1).list.lastChild.append(" ", ...inline(lines[i].trim()));
        } else if (!lines[i].trim() && ITEM.test(lines[i + 1] ?? "")) {
          continue;
        } else {
          break;
        }
      }
      out.push(root);
    } else {
      const words = [];
      for (; i < lines.length && lines[i].trim() && !/^\s*(```|~~~|#{1,6}\s|>)/.test(lines[i]) && !(words.length && ITEM.test(lines[i])); i++) {
        words.push(lines[i].trim());
      }
      if (!words.length) { // a line that looked like the start of something else
        words.push(lines[i++]);
      }
      const p = make("p");
      words.forEach((part, n) => p.append(...(n ? [make("br")] : []), ...inline(part)));
      out.push(p);
    }
  }
  return out;
}
