/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Aide: luno's own agent, in a panel beside the page or in the terminal. The agent itself is
 * extensions/aide, the same as in the Chrome extension; this gives it luno's tabs, the files and
 * commands of this computer, and a place for its settings.
 */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import { Subprocess } from "resource://gre/modules/Subprocess.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  LunoAgent: "resource:///modules/LunoAgent.sys.mjs",
});

const windows = AppConstants.platform == "win";
const SLASH = windows ? "\\" : "/";
const PAGE = "chrome://browser/content/luno/aide/panel.html";
export const CHANGED = "luno-aide-changed";
const CHATS = 200;
const chatsAt = (...parts) => PathUtils.join(PathUtils.profileDir, "luno-aide-chats", ...parts);
const file = () => PathUtils.join(PathUtils.profileDir, "luno-aide.json");
// Keys are locked with the profile's own key, as saved passwords are.
const locker = () => Cc["@mozilla.org/login-manager/crypto/SDR;1"].getService(Ci.nsILoginManagerCrypto);

const home = () => Services.dirsvc.get("Home", Ci.nsIFile).path;

/** One spelling for each place: whole, without "..", and with links followed. */
export function place(root, path) {
  path = String(path);
  if (path == "~" || path.startsWith("~/") || (windows && path.startsWith("~\\"))) {
    path = home() + path.slice(1);
  }
  if (windows) {
    path = path.replaceAll("/", "\\");
    if (/^\\\\[?.]\\/.test(path)) {
      throw new Error("Paths of that kind cannot be used.");
    }
  }
  if (path.includes("\0")) {
    throw new Error("That is not a path.");
  }
  const whole = PathUtils.isAbsolute(path) ? path : `${root}${SLASH}${path}`;
  const [, start, rest] = windows ? /^(\\\\[^\\]+\\[^\\]+|[a-z]:)(.*)$/i.exec(whole) ?? [null, whole, ""] : [null, "", whole];
  const parts = [];
  for (const part of rest.split(SLASH)) {
    if (part == "..") {
      parts.pop();
    } else if (part && part != ".") {
      parts.push(windows ? part.replace(/[. ]+$/, "") : part);
    }
  }
  // Links are followed as far as the place exists.
  for (let n = parts.length; n >= 0; n--) {
    const at = start + SLASH + parts.slice(0, n).join(SLASH);
    try {
      const is = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      is.initWithPath(at);
      if (is.exists()) {
        is.normalize();
        return parts.slice(n).reduce((folder, part) => join(folder, part), is.path);
      }
      if (is.isSymlink()) {
        throw new Error("It is a link to something that is not there.");
      }
    } catch (e) {
      if (!e.result) {
        throw e;
      }
    }
  }
  return start + SLASH + parts.join(SLASH);
}

const join = (first, ...parts) => parts.reduce((path, part) => (path.endsWith(SLASH) ? path : path + SLASH) + part, first);
const same = path => (windows || AppConstants.platform == "macosx" ? path.toLowerCase() : path);
const within = (folder, path) => same(path) == same(folder) || same(path).startsWith(same(folder.endsWith(SLASH) ? folder : folder + SLASH));

const diskAt = root => ({
  root,
  home: home(),
  join,
  within,
  relative: (folder, path) => (within(folder, path) ? path.slice(folder.length).replace(/^[\\/]/, "") : path),
  absolute: path => place(root, path),
  read: path => IOUtils.read(path),
  async write(path, text) {
    await IOUtils.makeDirectory(PathUtils.parent(path), { createAncestors: true, ignoreExisting: true });
    await IOUtils.writeUTF8(path, text);
  },
  async stat(path) {
    try {
      const { type, size, lastModified } = await IOUtils.stat(path);
      return { kind: type == "directory" ? "folder" : type == "regular" ? "file" : "other", size, time: lastModified };
    } catch (e) {
      return null;
    }
  },
  list: async path => (await Promise.all((await IOUtils.getChildren(path)).map(async child => {
    try {
      return { name: PathUtils.filename(child), kind: (await IOUtils.stat(child)).type == "directory" ? "folder" : "file" };
    } catch (e) {
      return null; // a link to nothing
    }
  }))).filter(Boolean),
});

const helper = () => {
  const file = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent;
  file.append(windows ? "luno.exe" : "luno");
  return file.path;
};

/**
 * Starts a program that is talked with: { program, args } (an MCP server) or { shell } (a hook, which
 * gets the first line written). Gives { write, ended }. What it says goes to heard and erred.
 */
async function start({ shell, program, args }, { folder, env = {}, signal, heard, erred = () => {} }) {
  signal.throwIfAborted();
  const child = await Subprocess.call({ command: helper(), arguments: shell === undefined ? ["--serve", program, ...args] : ["--hook", shell], workdir: folder ?? home(), environment: env, environmentAppend: true, stderr: "pipe" });
  let stopped = false;
  const stop = () => {
    stopped = true;
    child.stdin.close(true).catch(() => {}); // the helper then ends all that was started
  };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) {
    stop();
  }
  const listen = async (pipe, to) => {
    const decoder = new TextDecoder();
    let chunk;
    while ((chunk = await pipe.read()).byteLength) {
      to(decoder.decode(chunk, { stream: true }));
    }
  };
  const ended = Promise.all([listen(child.stdout, heard), listen(child.stderr, erred)]).then(async () => {
    const { exitCode } = await child.wait();
    signal.removeEventListener("abort", stop);
    child.stdin.close(true).catch(() => {});
    return stopped ? null : exitCode;
  });
  return { write: text => child.stdin.write(text), ended };
}

/** Old chats, each in a file of its own, and a list of them. */
const chats = {
  last: Promise.resolve(),
  /** One change at a time, whichever window it comes from. */
  turn(job) {
    const mine = this.last.then(job);
    this.last = mine.catch(() => {});
    return mine;
  },
  async all() {
    try {
      return await IOUtils.readJSON(chatsAt("list.json"));
    } catch (e) {
      return [];
    }
  },
  list() {
    return this.turn(() => this.all());
  },
  place(id) {
    if (!/^[\da-f-]{36}$/.test(id)) {
      throw new Error("There is no such chat.");
    }
    return chatsAt(`${id}.json`);
  },
  read(id) {
    return this.turn(() => IOUtils.readJSON(this.place(id)));
  },
  put: async (path, is) => {
    await IOUtils.writeJSON(path, is, { tmpPath: `${path}.new` });
    await IOUtils.setPermissions(path, 0o600).catch(() => {});
  },
  write(about, chat) {
    return this.turn(async () => {
      await IOUtils.makeDirectory(chatsAt(), { ignoreExisting: true, permissions: 0o700 });
      await this.put(this.place(about.id), chat);
      const all = [about, ...(await this.all()).filter(one => one.id != about.id)];
      for (const old of all.splice(CHATS)) {
        await IOUtils.remove(this.place(old.id), { ignoreAbsent: true });
      }
      await this.put(chatsAt("list.json"), all);
    });
  },
  remove(id) {
    return this.turn(async () => {
      await IOUtils.remove(this.place(id), { ignoreAbsent: true });
      await this.put(chatsAt("list.json"), (await this.all()).filter(one => one.id != id));
    });
  },
};

const shellAt = root => ({
  name: windows ? "PowerShell" : "the shell",
  system: { macosx: "a Mac", win: "Windows", linux: "Linux" }[AppConstants.platform],
  /** Gives the code it ended with, or null when it was stopped. */
  async run(command, { signal, heard }) {
    signal.throwIfAborted();
    const child = await Subprocess.call({ command: helper(), arguments: ["--run", command], workdir: root, stderr: "stdout" });
    let stopped = false;
    const stop = () => {
      stopped = true;
      child.stdin.close(true).catch(() => {}); // the helper then ends all that the command started
    };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) {
      stop();
    }
    const decoder = new TextDecoder();
    let chunk;
    while ((chunk = await child.stdout.read()).byteLength) {
      heard(decoder.decode(chunk, { stream: true }));
    }
    const { exitCode } = await child.wait();
    signal.removeEventListener("abort", stop);
    child.stdin.close(true).catch(() => {});
    return stopped ? null : exitCode;
  },
});

let loading = null;

export const LunoAide = {
  settings: null,

  /** { accounts, choice, effort, allowed, notes, trusted, folder, servers, approved, look, forget }, one for all panels and terminals. */
  load() {
    loading ??= (async () => {
      let kept = {};
      try {
        kept = JSON.parse(await IOUtils.readUTF8(file()));
      } catch (e) {
        if (!DOMException.isInstance(e) || e.name != "NotFoundError") {
          console.error(e);
        }
      }
      const accounts = [];
      for (const account of kept.accounts ?? []) {
        try {
          accounts.push({ ...account, key: account.key && locker().decrypt(account.key) });
        } catch (e) {
          console.error(e); // the profile's key has changed; the person has to paste theirs again
        }
      }
      const servers = (kept.servers ?? []).map(server => {
        try {
          return { ...server, key: server.key && locker().decrypt(server.key) };
        } catch (e) {
          return { ...server, key: "" };
        }
      });
      this.settings = { ...kept, accounts, servers };
    })();
    return loading;
  },

  async save() {
    const { settings } = this;
    const accounts = settings.accounts.map(account => ({ ...account, key: account.key && locker().encrypt(account.key) }));
    await IOUtils.writeJSON(file(), { ...settings, accounts, servers: settings.servers?.map(server => ({ ...server, key: server.key && locker().encrypt(server.key) })) }, { tmpPath: `${file()}.new` });
    await IOUtils.setPermissions(file(), 0o600).catch(() => {});
    Services.obs.notifyObservers(null, CHANGED);
  },

  /** What the agent can see and touch from a window. */
  async host(window) {
    await this.load();
    const hands = lazy.LunoAgent.hands(window);
    const settings = this.settings;
    const host = {
      settings,
      save: () => this.save(),
      browser: { tools: lazy.LunoAgent.tools, run: async (name, args) => {
        const { content, ok } = await hands.run(name, args);
        if (!ok) {
          throw new Error(content[0].text);
        }
        return content;
      }, now: async () => hands.now(), site: async (name, args) => hands.site(name, args) },
      disk: null,
      shell: null,
      start,
      chats,
      env: name => (Services.env.exists(name) ? Services.env.get(name) : undefined),
      /** Files and commands start here from now on. */
      async work(path) {
        path = place(home(), path);
        if ((await IOUtils.stat(path)).type != "directory") {
          throw new Error("That is not a folder.");
        }
        host.disk = diskAt(path);
        host.shell = shellAt(path);
        return path;
      },
      rest() {
        host.disk = host.shell = null;
      },
      async pick() {
        const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
        picker.init(window.browsingContext, "A folder for Aide to work in", Ci.nsIFilePicker.modeGetFolder);
        return (await new Promise(done => picker.open(done))) == Ci.nsIFilePicker.returnOK ? picker.file.path : null;
      },
      open: url => /^https?:/.test(url) && window.openTrustedLinkIn(url, "tab"),
      logo: "chrome://branding/content/icon128.png",
      kept: "Keys stay on this computer, locked with this profile's own key.",
      end: () => hands.end(),
    };
    return host;
  },

  // ---- the panel ----

  /** Opens or hides it. Hidden, it goes on with its work. */
  toggle(window, open) {
    if (PrivateBrowsingUtils.isWindowPrivate(window)) {
      window.alert("Aide does not work in private windows.");
      return;
    }
    const { document } = window;
    let box = document.getElementById("luno-aide");
    if (!box) {
      box = document.createXULElement("vbox");
      box.id = "luno-aide";
      const splitter = document.createXULElement("splitter");
      splitter.id = "luno-aide-splitter";
      splitter.setAttribute("resizebefore", "none");
      splitter.setAttribute("resizeafter", "sibling");
      splitter.setAttribute("orient", "horizontal");
      const browser = document.createXULElement("browser");
      for (const [name, value] of Object.entries({ flex: 1, src: PAGE, disablehistory: true, disableglobalhistory: true, tooltip: "aHTMLTooltip", messagemanagergroup: "luno-aide", autocompletepopup: "" })) {
        browser.setAttribute(name, value);
      }
      box.append(browser);
      box.style.width = `${Math.max(320, Services.prefs.getIntPref("luno.aide.width", 400))}px`;
      new window.ResizeObserver(() => {
        if (box.clientWidth) {
          Services.prefs.setIntPref("luno.aide.width", Math.round(box.getBoundingClientRect().width));
        }
      }).observe(box);
      document.getElementById("tabbrowser-tabbox").after(splitter, box);
      open = true;
    }
    open ??= box.hidden;
    box.hidden = document.getElementById("luno-aide-splitter").hidden = !open;
    if (open) {
      const { contentDocument } = box.firstChild;
      box.firstChild.focus();
      contentDocument?.getElementById("words")?.focus();
    } else {
      window.gBrowser.selectedBrowser.focus();
    }
  },

  openTerminal(window) {
    const tab = window.gBrowser.addTrustedTab("about:terminal#aide", { inBackground: false });
    window.gBrowser.selectedTab = tab;
  },
};
