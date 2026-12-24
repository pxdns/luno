/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * What runs beside a page in Chrome, in a world of its own that the page cannot reach. luno has its own
 * version with real clicks (fork/overlay/modules/LunoAgentChild.sys.mjs); both answer in the same words.
 * Passwords and files are never read or filled in.
 */
globalThis.lunoAide ??= (() => {
  const ROLES = { A: "link", BUTTON: "button", SUMMARY: "button", TEXTAREA: "textbox", IMG: "image", NAV: "navigation", MAIN: "main", FORM: "form", TABLE: "table", LI: "listitem", DIALOG: "dialog", H1: "heading 1", H2: "heading 2", H3: "heading 3", H4: "heading 4", H5: "heading 5", H6: "heading 6" };
  const INPUTS = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", search: "searchbox", number: "spinbutton", file: "file", password: "password" };
  const PARTS = new Set(["navigation", "main", "form", "dialog", "table", "listitem", "region", "list", "menu", "tablist"]);
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "IFRAME", "OBJECT", "OPTION", "OPTGROUP"]);
  const MOST = 60_000;
  const squeeze = text => (text ?? "").replace(/\s+/g, " ").trim();
  const shadow = element => (element instanceof HTMLElement ? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot : null);
  const handles = new WeakMap();
  const elements = new Map();
  let last = 0;

  const handle = element => {
    let n = handles.get(element);
    if (!n) {
      n = `n${++last}`;
      handles.set(element, n);
      elements.set(n, new WeakRef(element));
    }
    return n;
  };

  const roleOf = element => {
    const own = element.getAttribute("role");
    if (own && element.type != "password") {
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
  };

  const wordsOf = label => {
    const copy = label.cloneNode(true);
    copy.querySelectorAll("select, textarea, script, style").forEach(field => field.remove());
    return copy.textContent;
  };

  const labelOf = (element, role) => {
    const by = element.getAttribute("aria-labelledby")?.split(/\s+/).map(id => element.getRootNode().getElementById?.(id)?.textContent).join(" ");
    const field = element.labels?.length ? [...element.labels].map(wordsOf).join(" ") : "";
    const button = role == "button" && element.localName == "input" ? element.value : "";
    const inside = /^(link|button|heading|tab|menuitem|option|switch|checkbox|radio|treeitem)/.test(role) ? element.textContent || element.querySelector("img[alt]")?.alt : "";
    return squeeze(squeeze(by) || element.getAttribute("aria-label") || squeeze(field) || element.getAttribute("alt") || button || squeeze(inside) || element.getAttribute("title") || element.getAttribute("placeholder")).slice(0, 160);
  };

  const canUse = (element, role) => /^(link|button|textbox|searchbox|combobox|listbox|checkbox|radio|slider|spinbutton|switch|tab|menuitem|option|treeitem)/.test(role ?? "") || element.localName == "summary";
  const visible = element => element.localName == "option" || element.checkVisibility({ visibilityProperty: true });

  const stateOf = (element, role) => {
    const say = [];
    if (role == "password") {
      say.push("the person types this one");
    } else if (/^(textbox|searchbox|spinbutton|slider|combobox)$/.test(role) && element.value !== undefined && element.type != "password") {
      say.push(`value ${JSON.stringify(squeeze(element.localName == "select" ? element.selectedOptions[0]?.label : element.value).slice(0, 160))}`);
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
  };

  const line = (element, role, prefix) => {
    const name = labelOf(element, role);
    return `${role}${name ? ` ${JSON.stringify(name)}` : ""}${canUse(element, role) ? ` [${prefix}${handle(element)}]` : ""}${stateOf(element, role)}`;
  };

  const can = {
    text: () => document.body?.innerText.slice(0, MOST) ?? "",

    tree({ prefix }) {
      const out = [];
      let length = 0;
      const add = (depth, words) => {
        length += words.length + depth;
        out.push("  ".repeat(Math.min(depth, 12)) + words);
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
        const contents = node.localName == "slot" && node.assignedNodes().length ? node.assignedNodes() : (shadow(node) ?? node).childNodes;
        if (getComputedStyle(node).display == "contents") {
          contents.forEach(child => walk(child, depth));
          return;
        }
        if (!node.checkVisibility()) {
          return;
        }
        if (node.localName == "label" && node.control) {
          node.querySelectorAll("a[href], button, input, select, textarea").forEach(field => walk(field, depth));
          return;
        }
        const role = visible(node) ? roleOf(node) : null;
        if (role && role != "presentation" && role != "none") {
          if (role == "textbox" || (!PARTS.has(role) && !/^(region|group)$/.test(role))) {
            add(depth, line(node, role, prefix));
            return;
          }
          const at = out.length;
          add(depth, line(node, role, prefix));
          contents.forEach(child => walk(child, depth + 1));
          if (out.length == at + 1 && role == "listitem") {
            out.pop();
          }
          return;
        }
        contents.forEach(child => walk(child, depth));
      };
      if (document.body) {
        walk(document.body, 0);
      }
      return out.join("\n");
    },

    find({ role, name, prefix }) {
      const words = squeeze(name).toLowerCase();
      const found = [];
      const look = root => {
        for (const element of root.querySelectorAll("*")) {
          const is = roleOf(element);
          if (is && (!role || is.startsWith(role)) && visible(element) && labelOf(element, is).toLowerCase().includes(words)) {
            found.push(line(element, is, prefix));
          }
          const inner = shadow(element);
          if (inner) {
            look(inner);
          }
          if (found.length >= 40) {
            return;
          }
        }
      };
      look(document);
      return found.join("\n") || (prefix ? "" : "Nothing found.");
    },

    scroll({ screens }) {
      scrollBy({ top: screens * innerHeight, behavior: "instant" });
      const root = document.scrollingElement ?? document.documentElement;
      return `Now at ${Math.round(scrollY)} of ${Math.max(0, root.scrollHeight - innerHeight)} pixels.`;
    },
  };

  /** These give what is wrong, or null. */
  const act = {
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
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      let there = document.elementFromPoint(x, y);
      for (let inner; there && there != element && (inner = shadow(there)?.elementFromPoint(x, y)) && inner != there;) {
        there = inner;
      }
      if (!there || !(element.contains(there) || there.contains(element) || [...(element.labels ?? [])].some(l => l.contains(there)))) {
        return `Something covers it${there ? `: ${line(there, roleOf(there) ?? there.localName, "")}` : ""}.`;
      }
      const target = element.contains(there) ? there : element;
      const more = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, pointerId: 1, isPrimary: true, pointerType: "mouse" };
      target.dispatchEvent(new PointerEvent("pointerover", more));
      target.dispatchEvent(new MouseEvent("mouseover", more));
      target.dispatchEvent(new PointerEvent("pointerdown", { ...more, buttons: 1 }));
      if (target.dispatchEvent(new MouseEvent("mousedown", { ...more, buttons: 1, detail: 1 }))) {
        element.focus?.({ preventScroll: true });
      }
      target.dispatchEvent(new PointerEvent("pointerup", more));
      target.dispatchEvent(new MouseEvent("mouseup", { ...more, detail: 1 }));
      setTimeout(() => (target.click ? target : element).click(), 0); // the page may go away, so answer first
      return null;
    },

    type(element, { text, submit }) {
      if (element.type == "password" || element.type == "file") {
        return "The person has to do this one.";
      }
      if (element.disabled || element.readOnly) {
        return "It cannot be written in.";
      }
      element.scrollIntoView({ block: "center", behavior: "instant" });
      element.focus();
      if (/^(input|textarea)$/.test(element.localName)) {
        const kind = element.localName == "input" ? HTMLInputElement : HTMLTextAreaElement;
        Object.getOwnPropertyDescriptor(kind.prototype, "value").set.call(element, text); // past what a page's framework put in the way
        element.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText", data: text }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (element.isContentEditable) {
        getSelection().selectAllChildren(element);
        document.execCommand("insertText", false, text);
      } else {
        return "It is not a text field.";
      }
      if (submit) {
        setTimeout(() => {
          const key = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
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
        }, 0);
      }
      return null;
    },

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
      element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return null;
    },
  };

  return (what, data) => {
    if (can[what]) {
      return { text: can[what](data) };
    }
    const element = elements.get(data.n)?.deref();
    return { problem: element?.isConnected ? act[what](element, data) : "That element is gone. Look at the page again." };
  };
})();
