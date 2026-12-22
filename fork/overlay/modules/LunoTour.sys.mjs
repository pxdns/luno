/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** A one-minute tour of a window, after the first start and from the command bar. */

const HTML = "http://www.w3.org/1999/xhtml";
export const DONE = "luno.tour.done";

function steps(document) {
  const mac = Services.appinfo.OS == "Darwin";
  const key = keys => (mac ? keys.replace("Ctrl+Alt+", "⌥⌘").replace("Ctrl+Shift+", "⇧⌘").replace("Ctrl+", "⌘") : keys);
  return [
    { title: "Welcome to luno", text: "Here is where everything is. It takes about a minute." },
    { at: "#urlbar", title: "One field for everything", text: `Type an address, search the web, or find an open tab. ${key("Ctrl+L")} brings you here, and ${key("Ctrl+T")} opens it in the middle.` },
    { at: ".zen-current-workspace-indicator", title: "Spaces", text: "Each Space has its own tabs and its own colour. Make another with the + button at the bottom, then switch by swiping across the tabs with two fingers. Right-click a Space to lock, save or archive it." },
    { at: "#tabbrowser-tabs", title: "Tabs on the side", text: `They stack here, so their names stay readable. Drag one up to pin it, or onto another to make a folder. ${key("Ctrl+W")} closes one.` },
    { at: "#zen-create-new-button", title: "More to open", text: "A new Space, a folder, a terminal, a break, or what you copied earlier." },
    { at: "#PanelUI-menu-button", title: "Make it yours", text: "Settings has your own picture for the new tab, your own fonts, and Chrome, if you want luno to follow it." },
    { title: "That is all", text: `Take the tour again whenever you like: ${key("Ctrl+T")}, then type "tour".` },
  ].filter(step => !step.at || find(document, step.at));
}

/** Every Space has its own indicator, and only the current one is within the window. */
function find(document, selector) {
  return [...document.querySelectorAll(selector)].find(element => {
    const { width, height, left } = element.getBoundingClientRect();
    return width > 0 && height > 0 && left >= 0 && left < document.defaultView.innerWidth;
  });
}

export const LunoTour = {
  /** After the welcome screens of a new profile, once. */
  offer(window) {
    if (Services.prefs.getBoolPref(DONE, false) || Services.prefs.getBoolPref("zen.welcome-screen.seen", false)) {
      return;
    }
    const root = window.document.documentElement;
    const watch = new window.MutationObserver(() => {
      if (!root.hasAttribute("zen-welcome-stage")) {
        watch.disconnect();
        window.setTimeout(() => this.start(window), 1200);
      }
    });
    watch.observe(root, { attributes: true, attributeFilter: ["zen-welcome-stage"] });
  },

  start(window) {
    const { document } = window;
    if (document.getElementById("luno-tour")) {
      return;
    }
    const make = (tag, props = {}, ...children) => {
      const node = Object.assign(document.createElementNS(HTML, tag), props);
      node.append(...children);
      return node;
    };
    window.gURLBar.view.close();
    window.gURLBar.blur(); // the open address field would cover the tour
    const all = steps(document);
    const before = document.activeElement;
    let now = 0;
    const light = make("div", { className: "luno-tour-light" });
    const count = make("small");
    const title = make("h2", { id: "luno-tour-title" });
    const text = make("p", { id: "luno-tour-text" });
    const back = make("button", { type: "button", textContent: "Back" });
    const next = make("button", { type: "button", className: "luno-tour-next" });
    const skip = make("button", { type: "button", textContent: "Skip" });
    const card = make("div", { className: "luno-tour-card" }, count, title, text, make("div", { className: "luno-tour-buttons" }, skip, back, next));
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", title.id);
    card.setAttribute("aria-describedby", text.id);
    const tour = make("div", { id: "luno-tour" }, light, card);

    const place = () => {
      const target = all[now].at && find(document, all[now].at);
      const { width, height } = card.getBoundingClientRect();
      const { innerWidth, innerHeight } = window;
      let x = (innerWidth - width) / 2, y = (innerHeight - height) / 2;
      light.classList.toggle("nowhere", !target);
      if (target) {
        const box = target.getBoundingClientRect();
        Object.assign(light.style, { left: `${box.left - 5}px`, top: `${box.top - 5}px`, width: `${box.width + 10}px`, height: `${box.height + 10}px` });
        x = box.right + 18 + width < innerWidth ? box.right + 18 : box.left - 18 - width;
        y = box.top + (box.height - height) / 2;
      }
      card.style.left = `${Math.max(12, Math.min(x, innerWidth - width - 12))}px`;
      card.style.top = `${Math.max(12, Math.min(y, innerHeight - height - 12))}px`;
    };
    const show = () => {
      count.textContent = `${now + 1} of ${all.length}`;
      title.textContent = all[now].title;
      text.textContent = all[now].text;
      back.hidden = !now;
      skip.hidden = now == all.length - 1;
      next.textContent = now == 0 ? "Show me" : now == all.length - 1 ? "Done" : "Next";
      place();
      next.focus();
    };
    const end = () => {
      Services.prefs.setBoolPref(DONE, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("keydown", keys, true);
      tour.remove();
      before?.focus?.();
    };
    const step = by => {
      if (now + by >= all.length) {
        end();
      } else {
        now = Math.max(0, now + by);
        show();
      }
    };
    const keys = event => {
      if (event.key == "Escape") {
        end();
      } else if (event.key == "ArrowRight" || event.key == "ArrowLeft") {
        step(event.key == "ArrowRight" ? 1 : -1);
      } else if (event.key == "Tab") {
        const buttons = [skip, back, next].filter(b => !b.hidden);
        const at = buttons.indexOf(document.activeElement);
        buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    skip.addEventListener("click", end);
    back.addEventListener("click", () => step(-1));
    next.addEventListener("click", () => step(1));
    window.addEventListener("resize", place);
    window.addEventListener("keydown", keys, true);
    document.getElementById("browser").append(tour);
    show();
  },
};
