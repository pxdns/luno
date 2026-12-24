/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/* global Terminal, FitAddon */
const { LunoLook, CHANGED } = ChromeUtils.importESModule("resource:///modules/LunoLook.sys.mjs");
const { LunoTerminal } = ChromeUtils.importESModule("resource:///modules/LunoTerminal.sys.mjs");
const clipboard = Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper);
const mac = navigator.platform.startsWith("Mac");

const DARK = {
  background: "#131926", foreground: "#e6e3db", cursor: "#7db8ff", cursorAccent: "#131926", selectionBackground: "#3a4465",
  black: "#262a35", red: "#ef7d74", green: "#8fce8b", yellow: "#efc56f", blue: "#84aef5", magenta: "#c79bf2", cyan: "#73cdd0", white: "#d8d5cc",
  brightBlack: "#747b8d", brightRed: "#ff9e96", brightGreen: "#aee3aa", brightYellow: "#ffdb93", brightBlue: "#a9c7ff", brightMagenta: "#ddbcff", brightCyan: "#9be5e7", brightWhite: "#fffdf7",
};
const LIGHT = {
  background: "#f3f8fe", foreground: "#23262f", cursor: "#1c6fd6", cursorAccent: "#f3f8fe", selectionBackground: "#d5dcf0",
  black: "#23262f", red: "#b3302a", green: "#2c7a34", yellow: "#8a6100", blue: "#2558b8", magenta: "#8238a8", cyan: "#0f7377", white: "#6b7080",
  brightBlack: "#6b7080", brightRed: "#c9433c", brightGreen: "#2f8439", brightYellow: "#946900", brightBlue: "#2f66cf", brightMagenta: "#9447bd", brightCyan: "#147d81", brightWhite: "#23262f",
};

const scheme = matchMedia("(prefers-color-scheme: dark)");
const fontFamily = () => (LunoLook.terminalFont ? `"${LunoLook.terminalFont}", ` : "") + 'ui-monospace, "SF Mono", "Cascadia Mono", "JetBrains Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace';
await LunoLook.start();
if (LunoLook.terminalFont) {
  await document.fonts.load(`14px "${LunoLook.terminalFont}"`).catch(console.error); // it is measured as soon as it is used
}
const term = new Terminal({
  fontFamily: fontFamily(),
  fontSize: 14,
  lineHeight: 1.15,
  cursorBlink: true,
  scrollback: 10000,
  macOptionIsMeta: true,
  theme: scheme.matches ? DARK : LIGHT,
});
scheme.addEventListener("change", () => { term.options.theme = scheme.matches ? DARK : LIGHT; });
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
term.open(document.getElementById("terminal"));
fit.fit();
async function newFont() {
  await document.fonts.load(`14px ${fontFamily()}`).catch(console.error);
  term.options.fontFamily = fontFamily();
  fit.fit();
}
Services.obs.addObserver(newFont, CHANGED);
window.addEventListener("unload", () => Services.obs.removeObserver(newFont, CHANGED), { once: true });

window.term = term; // for the tests
let shell = null;
let aide = null; // Aide, while it is open here

/** Opens Aide on this screen. The shell, if there is one, waits behind it. */
async function openAide(folder, left) {
  const [{ Tui }, { host }] = await Promise.all([import("chrome://browser/content/luno/aide/tui.mjs"), import("chrome://browser/content/luno/aide/host.mjs")]);
  const mine = await host();
  aide = new Tui({
    host: mine,
    out: text => term.write(text),
    size: () => ({ columns: term.cols, rows: term.rows }),
    end() {
      aide = null;
      mine.end();
      left();
    },
  });
  window.addEventListener("unload", () => aide?.close());
  document.title = "Aide";
  window.aide = aide; // for the tests
  await aide.start(folder);
}

// What `luno aide` says, typed in this terminal: the folder it was typed in.
term.parser.registerOscHandler(7717, hex => {
  if (shell && !aide && /^([0-9a-f]{2})+$/.test(hex)) {
    // Not waited for: the terminal shows nothing new until this has returned.
    openAide(new TextDecoder().decode(Uint8Array.fromHex(hex)), () => {
      document.title = "Terminal";
      shell?.write("\r"); // it waits for that
    }).catch(console.error);
  }
  return true;
});

async function start() {
  try {
    shell = await LunoTerminal.open({
      columns: term.cols,
      rows: term.rows,
      onData: bytes => term.write(bytes),
      onExit: code => ended(`The shell ended${code ? ` with code ${code}` : ""}.`),
    });
  } catch (e) {
    console.error(e);
    ended("The shell could not be started.");
  }
}

function ended(message) {
  shell = null;
  term.write(`\r\n\x1b[2m${message} Press Enter for a new one.\x1b[0m\r\n`);
}

term.onData(text => {
  if (aide) {
    aide.key(text);
  } else if (shell) {
    shell.write(text);
  } else if (text == "\r") {
    term.reset();
    start();
  }
});
term.onResize(({ cols, rows }) => {
  shell?.resize(cols, rows);
  aide?.draw();
});
term.onTitleChange(title => {
  if (!aide) {
    document.title = title || "Terminal";
  }
});

// Ctrl+C has to reach the shell, so copy and paste use Shift as other terminals do. The Mac's Command keys are free.
term.attachCustomKeyEventHandler(event => {
  if (event.type != "keydown") {
    return true;
  }
  const chord = mac ? event.metaKey && !event.shiftKey : event.ctrlKey && event.shiftKey;
  const key = event.key.toLowerCase();
  if (chord && key == "c") {
    if (term.hasSelection()) {
      clipboard.copyString(term.getSelection());
    }
    event.preventDefault();
    return false;
  }
  if (chord && key == "v") {
    event.preventDefault();
    navigator.clipboard.readText().then(text => term.paste(text), console.error);
    return false;
  }
  return !(mac && event.metaKey);
});

new ResizeObserver(() => fit.fit()).observe(document.getElementById("terminal"));
window.addEventListener("focus", () => term.focus());
window.addEventListener("unload", () => shell?.close());
term.focus();
if (location.hash == "#aide") {
  openAide(null, start).catch(console.error);
} else {
  start();
}
