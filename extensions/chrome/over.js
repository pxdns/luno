// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

// Lays all Spaces over a website, or takes them off again. The background puts this in only when somebody asks for it.
// The page can see that something lies over it, but not what is in it: that is a page of luno's own.
(() => {
  if (globalThis.lunoOver) {
    globalThis.lunoOver();
    return;
  }
  const host = document.createElement("div"), had = document.activeElement;
  host.style.cssText = "all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; margin: 0 !important; padding: 0 !important; border: none !important; background: none !important; z-index: 2147483647 !important; backdrop-filter: blur(22px) saturate(1.3) !important;";
  const frame = document.createElement("iframe");
  frame.src = chrome.runtime.getURL("all.html");
  frame.title = "All Spaces";
  frame.style.cssText = "width: 100%; height: 100%; border: none; background: transparent;";
  const heard = message => {
    if (message.what == "luno:shut") {
      globalThis.lunoOver?.();
    } else if (message.what == "luno:scheme") {
      frame.style.colorScheme = message.scheme; // else Chrome puts a white sheet under it
    }
  };
  chrome.runtime.onMessage.addListener(heard);
  globalThis.lunoOver = () => {
    globalThis.lunoOver = null;
    chrome.runtime.onMessage.removeListener(heard);
    host.remove();
    had?.focus?.();
  };
  host.attachShadow({ mode: "closed" }).append(frame);
  document.documentElement.append(host);
  host.popover = "manual"; // above whatever the page has put on top
  host.showPopover();
  frame.focus();
})();
