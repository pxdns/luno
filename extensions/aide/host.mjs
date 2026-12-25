/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Aide's place in Chrome: its tabs, and one folder that the person picks. An extension cannot run
 * commands. luno has a host.mjs of its own (fork/overlay/aide/host.mjs).
 */

import { MOST } from "./chats.mjs";

const wait = ms => new Promise(done => setTimeout(done, ms));
const str = description => ({ type: "string", description });
const TAB = { tab: { type: "integer", description: "The tab's number from browser_list_tabs." } };
const ELEMENT = { element: str("An element's handle from browser_get_accessibility_tree, such as n12.") };
const MOST_TEXT = 60_000;

// The same names and meanings as in luno (fork/overlay/modules/LunoAgent.sys.mjs).
const TOOLS = {
  browser_list_tabs: { about: "List the open web pages: number, title and address.", run: async () => JSON.stringify((await pages()).map(describe), null, 1) },
  browser_get_accessibility_tree: { about: "Outline a page: headings, links, buttons, fields and text, with handles for the elements that can be used. Prefer this to a screenshot.", in: TAB, need: ["tab"], run: a => read(a.tab, "tree") },
  browser_get_text: { about: "Get the visible text of a page.", in: TAB, need: ["tab"], run: a => read(a.tab, "text") },
  browser_find_element: { about: "Find elements by role (button, link, textbox…) and by words in their name.", in: { ...TAB, role: str("The role, if known."), name: str("Words in the name, if known.") }, need: ["tab"], run: a => read(a.tab, "find", { role: a.role, name: a.name }) },
  browser_screenshot: { about: "Take a picture of the visible part of the tab in front.", in: TAB, need: ["tab"], run: a => picture(a.tab) },
  browser_open_tab: { act: true, about: "Open an address in a new tab.", in: { url: str("An http or https address.") }, need: ["url"], run: async a => after((await chrome.tabs.create({ url: address(a.url), active: false })).id) },
  browser_navigate: { act: true, about: "Go to an address in a tab.", in: { ...TAB, url: str("An http or https address.") }, need: ["tab", "url"], run: async a => (await page(a.tab), await chrome.tabs.update(a.tab, { url: address(a.url) }), after(a.tab)) },
  browser_go_back: { act: true, about: "Go back one page.", in: TAB, need: ["tab"], run: async a => (await page(a.tab), await chrome.tabs.goBack(a.tab), after(a.tab)) },
  browser_go_forward: { act: true, about: "Go forward one page.", in: TAB, need: ["tab"], run: async a => (await page(a.tab), await chrome.tabs.goForward(a.tab), after(a.tab)) },
  browser_reload: { act: true, about: "Load a page again.", in: TAB, need: ["tab"], run: async a => (await page(a.tab), await chrome.tabs.reload(a.tab), after(a.tab)) },
  browser_focus_tab: { act: true, about: "Show a tab to the person.", in: TAB, need: ["tab"], run: async a => {
    const { windowId } = await page(a.tab);
    await chrome.tabs.update(a.tab, { active: true });
    await chrome.windows.update(windowId, { focused: true });
    return "Shown.";
  } },
  browser_close_tab: { act: true, about: "Close a tab.", in: TAB, need: ["tab"], run: async a => (await page(a.tab), await chrome.tabs.remove(a.tab), "Closed.") },
  browser_click: { act: true, about: "Click an element.", in: { ...TAB, ...ELEMENT }, need: ["tab", "element"], run: a => act(a.tab, a.element, "click") },
  browser_type: { act: true, about: "Fill in a text field, replacing what is in it.", in: { ...TAB, ...ELEMENT, text: str("What to write."), submit: { type: "boolean", description: "Then press Enter." } }, need: ["tab", "element", "text"], run: a => act(a.tab, a.element, "type", { text: String(a.text), submit: !!a.submit }) },
  browser_select: { act: true, about: "Choose an option of a list by its value or label.", in: { ...TAB, ...ELEMENT, value: str("The option.") }, need: ["tab", "element", "value"], run: a => act(a.tab, a.element, "select", { value: String(a.value) }) },
  browser_scroll: { act: true, about: "Scroll a page by a number of screens; negative goes up.", in: { ...TAB, screens: { type: "number", description: "1 is one screen down." } }, need: ["tab"], run: async a => {
    await page(a.tab);
    const [, [part]] = await inside(a.tab, "scroll", { screens: Math.max(-50, Math.min(50, Number(a.screens ?? 1) || 0)) }, [0]);
    return part.text;
  } },
};

// ---- tabs ----

const isPage = tab => /^https?:/.test(tab?.url ?? "") && !tab.incognito;
const pages = async () => (await chrome.tabs.query({ windowType: "normal" })).filter(isPage);
const describe = ({ id, title, url, active }) => ({ tab: id, title, url, ...(active && { selected: true }) });

function address(url) {
  const { protocol, href } = URL.parse(url) ?? {};
  if (protocol != "http:" && protocol != "https:") {
    throw new Error("Only http and https addresses can be opened.");
  }
  return href;
}

/** The tab of that number, awake and loaded. */
async function page(id) {
  const tab = Number.isInteger(id) ? await chrome.tabs.get(id).catch(() => null) : null;
  if (!isPage(tab)) {
    throw new Error("There is no such tab, or it may not be used.");
  }
  if (tab.discarded) {
    await chrome.tabs.reload(id);
    await wait(300);
  }
  return settled(id);
}

async function settled(id) {
  let tab;
  for (let i = 0; i < 150; i++) {
    tab = await chrome.tabs.get(id);
    if (tab.status != "loading") {
      break;
    }
    await wait(100);
  }
  return tab;
}

/** What to tell after something that may have loaded another page. */
async function after(id) {
  await wait(300);
  const tab = await settled(id).catch(() => null);
  if (!tab) {
    return "The tab has closed.";
  }
  return isPage(tab) ? JSON.stringify({ ...describe(tab), ...(tab.status == "loading" && { note: "It is still loading." }) }) : "Done. The tab now shows something that may not be used.";
}

// ---- pages ----

/** Asks page.js in the frames, or in those given. Gives their numbers and what each said. */
async function inside(tabId, what, data, frameIds) {
  let ready;
  try {
    ready = await chrome.scripting.executeScript({ target: { tabId, ...(frameIds ? { frameIds } : { allFrames: true }) }, files: [new URL("page.js", import.meta.url).pathname.slice(1)] });
  } catch (e) {
    throw new Error("Chrome does not let extensions use this page.");
  }
  const frames = ready.map(one => one.frameId).sort((a, b) => a - b);
  const said = await Promise.all(frames.map(frameId => Promise.race([
    chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: (w, d) => ({ ...globalThis.lunoAide(w, d), at: location.href }), args: [what, { ...data, prefix: frameId ? `f${frameId}` : "" }] }).then(([one]) => one.result, () => null),
    wait(15_000).then(() => (frameId ? null : { problem: "The page does not answer." })),
  ])));
  return [frames, said];
}

async function read(id, what, data = {}) {
  const { title, url } = await page(id);
  const clean = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
  const [frames, said] = await inside(id, what, clean);
  const parts = [`${title}\n${url}`];
  frames.forEach((frameId, i) => {
    if (said[i]?.problem && !frameId) {
      throw new Error(said[i].problem);
    }
    if (said[i]?.text) {
      parts.push(frameId ? `[frame ${said[i].at.slice(0, 200)}]\n${said[i].text}` : said[i].text);
    }
  });
  const all = parts.join("\n\n");
  return all.length > MOST_TEXT ? `${all.slice(0, MOST_TEXT)}\n[cut short: the page is longer]` : all;
}

async function act(id, element, what, data = {}) {
  await page(id);
  const [, frame, n] = /^(?:f(\d+))?(n\d+)$/.exec(element) ?? [];
  if (!n) {
    throw new Error("There is no such element. Look at the page again.");
  }
  const [, [said]] = await inside(id, what, { ...data, n }, [Number(frame ?? 0)]);
  if (said?.problem) {
    throw new Error(said.problem);
  }
  return after(id);
}

async function picture(id) {
  const { active, windowId } = await page(id);
  if (!active) {
    throw new Error("Chrome can only take a picture of the tab in front. Show it with browser_focus_tab first.");
  }
  const data = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 85 });
  return [{ type: "image", mimeType: "image/jpeg", data: data.slice(data.indexOf(",") + 1) }];
}

// ---- the folder ----

const keep = (mode, use, name = "folders") => new Promise((done, stop) => {
  const open = indexedDB.open("aide", 2);
  open.onupgradeneeded = () => {
    for (const store of ["folders", "chats", "lists"]) { // lists holds what the list of chats shows
      open.result.objectStoreNames.contains(store) || open.result.createObjectStore(store);
    }
  };
  open.onerror = () => stop(open.error);
  open.onsuccess = () => {
    const asked = use(open.result.transaction(name, mode).objectStore(name));
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => stop(asked.error);
  };
});

const chats = {
  list: async () => (await keep("readonly", store => store.getAll(), "lists")).sort((a, b) => b.time - a.time),
  read: id => keep("readonly", store => store.get(id), "chats"),
  async write(about, chat) {
    await keep("readwrite", store => store.put(chat, about.id), "chats");
    await keep("readwrite", store => store.put(about, about.id), "lists");
    for (const { id } of (await chats.list()).slice(MOST)) {
      await chats.remove(id);
    }
  },
  async remove(id) {
    await keep("readwrite", store => store.delete(id), "chats");
    await keep("readwrite", store => store.delete(id), "lists");
  },
};

/** The folder looks as if it were at /its-name. Nothing outside it can be reached. */
function diskOf(root, handle) {
  const parts = path => path.slice(root.length).split("/").filter(Boolean);
  const walk = async (names, create = false) => {
    let at = handle;
    for (const name of names) {
      at = await at.getDirectoryHandle(name, { create });
    }
    return at;
  };
  const file = async (path, create = false) => {
    const names = parts(path);
    return (await walk(names.slice(0, -1), create)).getFileHandle(names.at(-1), { create });
  };
  const within = (folder, path) => path == folder || path.startsWith(`${folder}/`);
  return {
    root,
    home: null,
    join: (...names) => names.join("/"),
    within,
    relative: (folder, path) => (within(folder, path) ? path.slice(folder.length + 1) : path),
    absolute(path) {
      const out = [];
      for (const part of (path.startsWith("/") ? path : `${root}/${path}`).split("/")) {
        part == ".." ? out.pop() : part && part != "." && out.push(part);
      }
      const whole = `/${out.join("/")}`;
      if (!within(root, whole)) {
        throw new Error("In Chrome only the chosen folder can be reached.");
      }
      return whole;
    },
    read: async path => new Uint8Array(await (await (await file(path)).getFile()).arrayBuffer()),
    async write(path, text) {
      const out = await (await file(path, true)).createWritable();
      await out.write(text);
      await out.close();
    },
    async stat(path) {
      try {
        const { size, lastModified } = await (await file(path)).getFile();
        return { kind: "file", size, time: lastModified };
      } catch (e) {
        return walk(parts(path)).then(() => ({ kind: "folder", size: 0, time: 0 }), () => null);
      }
    },
    async list(path) {
      const out = [];
      for await (const [name, { kind }] of (await walk(parts(path))).entries()) {
        out.push({ name, kind: kind == "directory" ? "folder" : "file" });
      }
      return out;
    },
  };
}

// ---- all of it ----

const settings = { accounts: [] };
const heard = new Set();
const take = kept => {
  Object.keys(settings).forEach(key => delete settings[key]);
  Object.assign(settings, { accounts: [] }, kept);
};
export const changed = listener => heard.add(listener);

export async function host() {
  take((await chrome.storage.local.get("settings")).settings);
  chrome.storage.onChanged.addListener(({ settings: is }) => {
    if (is && JSON.stringify(is.newValue) != JSON.stringify(settings)) { // from the panel of another window
      take(is.newValue);
      heard.forEach(listener => listener());
    }
  });
  const picked = new Map();
  const host = {
    settings,
    save: () => chrome.storage.local.set({ settings }),
    browser: {
      tools: TOOLS,
      async run(name, args) {
        const said = await TOOLS[name].run(args);
        return typeof said == "string" ? [{ type: "text", text: said }] : said;
      },
      async now() {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        return isPage(tab) ? describe(tab) : null;
      },
      async site(name, { url, tab }) {
        return URL.parse(url ?? (await chrome.tabs.get(tab).catch(() => null))?.url)?.hostname || "a tab";
      },
    },
    disk: null,
    shell: null,
    chats,
    async pick() {
      let handle;
      try {
        handle = await showDirectoryPicker({ mode: "readwrite" });
      } catch (e) {
        if (e.name == "AbortError") {
          return null;
        }
        throw e;
      }
      const path = `/${handle.name}`;
      const old = await keep("readonly", store => store.get(path));
      if (!old || !(await handle.isSameEntry(old))) {
        settings.trusted = settings.trusted?.filter(one => one != path); // another folder of the same name
      }
      picked.set(path, handle);
      await keep("readwrite", store => store.put(handle, path));
      return path;
    },
    async work(path) {
      const handle = picked.get(path) ?? (await keep("readonly", store => store.get(path)));
      if (!handle) {
        throw new Error("Press the folder button to choose a folder.");
      }
      if ((await handle.queryPermission({ mode: "readwrite" })) != "granted") {
        throw new Error("Chrome wants you to choose the folder again.");
      }
      host.disk = diskOf(path, handle);
      return path;
    },
    rest() {
      host.disk = null;
    },
    open: url => /^https?:/.test(url) && chrome.tabs.create({ url }),
    logo: "icons/128.png",
    kept: "Keys stay in this Chrome profile, on this computer. Chrome does not lock them, so anyone who can use this profile could find them.",
  };
  return host;
}
