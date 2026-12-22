/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The part of AI control that runs beside a page. Passwords and files are never read or filled in. */

const ROLES = { A: "link", BUTTON: "button", SUMMARY: "button", TEXTAREA: "textbox", IMG: "image", NAV: "navigation", MAIN: "main", FORM: "form", TABLE: "table", LI: "listitem", DIALOG: "dialog", H1: "heading 1", H2: "heading 2", H3: "heading 3", H4: "heading 4", H5: "heading 5", H6: "heading 6" };
const INPUTS = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", search: "searchbox", number: "spinbutton", file: "file", password: "password" };
const PARTS = new Set(["navigation", "main", "form", "dialog", "table", "listitem", "region", "list", "menu", "tablist"]);
const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "IFRAME", "OBJECT", "OPTION", "OPTGROUP"]);
const MOST = 60_000;
const squeeze = text => (text ?? "").replace(/\s+/g, " ").trim();

export class LunoAgentChild extends JSWindowActorChild {
  handles = new WeakMap();
  elements = new Map();
  last = 0;

  receiveMessage({ name, data }) {
    const { document } = this;
    switch (name) {
      case "text":
        return document.body?.innerText.slice(0, MOST) ?? "";
      case "tree":
        return this.tree(data.prefix);
      case "find":
        return this.find(data);
      case "scroll": {
        const window = this.contentWindow;
        window.scrollBy({ top: data.screens * window.innerHeight, behavior: "instant" });
        const root = document.scrollingElement ?? document.documentElement;
        return `Now at ${Math.round(window.scrollY)} of ${Math.max(0, root.scrollHeight - window.innerHeight)} pixels.`;
      }
      default: {
        const element = this.elements.get(data.n)?.deref();
        if (!element?.isConnected) {
          return "That element is gone. Look at the page again.";
        }
        return this[name](element, data);
      }
    }
  }

  handle(element) {
    let n = this.handles.get(element);
    if (!n) {
      n = `n${++this.last}`;
      this.handles.set(element, n);
      this.elements.set(n, new WeakRef(element));
    }
    return n;
  }

  role(element) {
    const own = element.getAttribute("role");
    if (own) {
      return own.trim().split(/\s+/)[0];
    }
    if (element.localName == "input") {
      return element.type == "hidden" ? null : INPUTS[element.type] ?? "textbox";
    }
    if (element.localName == "select") {
      return element.multiple ? "listbox" : "combobox";
    }
    if (element.localName == "a" && !element.hasAttribute("href")) {
      return null;
    }
    return ROLES[element.tagName.toUpperCase()] ?? (element.isContentEditable && !element.parentElement?.isContentEditable ? "textbox" : null);
  }

  /** A label's own words, without those of the field inside it. */
  wordsOf(label) {
    const copy = label.cloneNode(true);
    copy.querySelectorAll("select, textarea, script, style").forEach(field => field.remove());
    return copy.textContent;
  }

  /** What the person would call it. */
  label(element, role) {
    const by = element.getAttribute("aria-labelledby")?.split(/\s+/).map(id => element.getRootNode().getElementById?.(id)?.textContent).join(" ");
    const field = element.labels?.length ? [...element.labels].map(l => this.wordsOf(l)).join(" ") : "";
    const button = role == "button" && element.localName == "input" ? element.value : "";
    const inside = /^(link|button|heading|tab|menuitem|option|switch|checkbox|radio|treeitem)/.test(role) ? element.textContent || element.querySelector("img[alt]")?.alt : "";
    return squeeze(squeeze(by) || element.getAttribute("aria-label") || squeeze(field) || element.getAttribute("alt") || button || squeeze(inside) || element.getAttribute("title") || element.getAttribute("placeholder")).slice(0, 160);
  }

  canUse(element, role) {
    return /^(link|button|textbox|searchbox|combobox|listbox|checkbox|radio|slider|spinbutton|switch|tab|menuitem|option|treeitem)/.test(role ?? "") || element.localName == "summary";
  }

  state(element, role) {
    const say = [];
    if (role == "password") {
      say.push("the person types this one");
    } else if (/^(textbox|searchbox|spinbutton|slider|combobox)$/.test(role) && element.value !== undefined) {
      const value = element.localName == "select" ? element.selectedOptions[0]?.label : element.value;
      say.push(`value ${JSON.stringify(squeeze(value).slice(0, 160))}`);
    }
    if (element.localName == "select") {
      say.push(`options ${[...element.options].slice(0, 30).map(o => JSON.stringify(squeeze(o.label).slice(0, 60))).join(", ")}`);
    }
    if (element.checked || element.getAttribute("aria-checked") == "true") {
      say.push("checked");
    }
    if (element.disabled || element.getAttribute("aria-disabled") == "true") {
      say.push("disabled");
    }
    if (element.hasAttribute("aria-expanded")) {
      say.push(element.getAttribute("aria-expanded") == "true" ? "open" : "closed");
    }
    return say.length ? ` (${say.join("; ")})` : "";
  }

  visible(element) {
    return element.localName == "option" || element.checkVisibility({ visibilityProperty: true });
  }

  line(element, role, prefix) {
    const name = this.label(element, role);
    return `${role}${name ? ` ${JSON.stringify(name)}` : ""}${this.canUse(element, role) ? ` [${prefix}${this.handle(element)}]` : ""}${this.state(element, role)}`;
  }

  tree(prefix) {
    const out = [];
    let length = 0;
    const add = (depth, line) => {
      length += line.length + depth;
      out.push("  ".repeat(Math.min(depth, 12)) + line);
    };
    const walk = (node, depth) => {
      if (length > MOST) {
        return;
      }
      if (node.nodeType == 3) {
        const words = squeeze(node.data);
        if (words) {
          add(depth, words);
        }
        return;
      }
      if (node.nodeType != 1 || SKIP.has(node.tagName.toUpperCase()) || node.getAttribute("aria-hidden") == "true") {
        return;
      }
      const contents = node.localName == "slot" && node.assignedNodes().length ? node.assignedNodes() : (node.openOrClosedShadowRoot ?? node).childNodes;
      if (this.contentWindow.getComputedStyle(node).display == "contents") {
        contents.forEach(child => walk(child, depth));
        return;
      }
      if (!node.checkVisibility()) {
        return;
      }
      if (node.localName == "label" && node.control) {
        node.querySelectorAll("a[href], button, input, select, textarea").forEach(field => walk(field, depth)); // its words are the field's name
        return;
      }
      const role = this.visible(node) ? this.role(node) : null;
      if (role && role != "presentation" && role != "none") {
        const whole = !PARTS.has(role) && !/^(textbox|region|group)$/.test(role);
        if (whole || role == "textbox") {
          add(depth, this.line(node, role, prefix));
          return;
        }
        const at = out.length;
        add(depth, this.line(node, role, prefix));
        contents.forEach(child => walk(child, depth + 1));
        if (out.length == at + 1 && role == "listitem") {
          out.pop(); // nothing in it
        }
        return;
      }
      contents.forEach(child => walk(child, depth));
    };
    if (this.document.body) {
      walk(this.document.body, 0);
    }
    return out.join("\n");
  }

  find({ role, name, prefix }) {
    const words = squeeze(name).toLowerCase();
    const found = [];
    const look = root => {
      for (const element of root.querySelectorAll("*")) {
        const is = this.role(element);
        if (is && (!role || is.startsWith(role)) && this.visible(element) && this.label(element, is).toLowerCase().includes(words)) {
          found.push(this.line(element, is, prefix));
        }
        if (element.openOrClosedShadowRoot) {
          look(element.openOrClosedShadowRoot);
        }
        if (found.length >= 40) {
          return;
        }
      }
    };
    look(this.document);
    return found.join("\n") || (prefix ? "" : "Nothing found.");
  }

  // ---- acting ----

  /** A real click, so that pages see everything that a person's click does. */
  click(element) {
    if (element.type == "file") {
      return "The person has to choose files.";
    }
    if (element.disabled) {
      return "It is disabled.";
    }
    element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const box = [...element.getClientRects()].find(r => r.width && r.height);
    if (!box) {
      return "It is not visible.";
    }
    const window = this.contentWindow;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    let there = this.document.elementFromPoint(x, y);
    while (there?.openOrClosedShadowRoot?.elementFromPoint(x, y) && there != element) {
      const inner = there.openOrClosedShadowRoot.elementFromPoint(x, y);
      if (inner == there) {
        break;
      }
      there = inner;
    }
    const related = there && (element.contains(there) || there.contains(element) || [...(element.labels ?? [])].some(l => l.contains(there)));
    if (!related) {
      return `Something covers it${there ? `: ${this.line(there, this.role(there) ?? there.localName, "")}` : ""}.`;
    }
    for (const [type, buttons] of [["mousemove", 0], ["mousedown", 1], ["mouseup", 0]]) {
      window.synthesizeMouseEvent(type, x, y, { button: 0, buttons, clickCount: type == "mousemove" ? 0 : 1 }, { isDOMEventSynthesized: false });
    }
    return null;
  }

  type(element, { text, submit }) {
    if (element.type == "password" || element.type == "file") {
      return "The person has to do this one.";
    }
    if (element.disabled || element.readOnly) {
      return "It cannot be written in.";
    }
    element.scrollIntoView({ block: "center", behavior: "instant" });
    element.focus();
    if (element.setUserInput) {
      element.setUserInput(text);
    } else if (element.isContentEditable) {
      this.contentWindow.getSelection().selectAllChildren(element);
      this.document.execCommand("insertText", false, text);
    } else {
      return "It is not a text field.";
    }
    if (submit) {
      this.contentWindow.setTimeout(() => this.press(element), 0);
    }
    return null;
  }

  /** Works in a tab that is not in front too, which key events from the window's side do not. */
  press(element) {
    const { KeyboardEvent } = this.contentWindow;
    const key = { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true, composed: true };
    const go = element.dispatchEvent(new KeyboardEvent("keydown", key));
    element.dispatchEvent(new KeyboardEvent("keyup", key));
    if (go && element.localName == "input" && element.form) {
      const button = [...element.form.elements].find(e => e.type == "submit" || e.type == "image");
      if (!button) {
        element.form.requestSubmit();
      } else if (!button.disabled) {
        button.click();
      }
    }
  }

  select(element, { value }) {
    if (element.localName != "select") {
      return "It is not a list of options. Click it instead.";
    }
    const option = [...element.options].find(o => o.value == value) ?? [...element.options].find(o => squeeze(o.label).toLowerCase() == squeeze(value).toLowerCase());
    if (!option || option.disabled || element.disabled) {
      return "It has no such option.";
    }
    element.focus();
    option.selected = true;
    const window = this.contentWindow;
    element.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));
    element.dispatchEvent(new window.Event("change", { bubbles: true }));
    return null;
  }
}
