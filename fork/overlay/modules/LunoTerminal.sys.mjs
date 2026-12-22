/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import { Subprocess } from "resource://gre/modules/Subprocess.sys.mjs";
import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";

/**
 * One shell in a real terminal device. The device is made by the `luno` launcher in --pty mode:
 * its output is the shell's output, and its input is frames of [type][length u32 LE][bytes],
 * where type 0 is keystrokes and type 1 is a new size (columns u16 LE, rows u16 LE).
 */
export class LunoTerminal {
  #process;
  #closed = false;

  static async open({ columns, rows, onData, onExit }) {
    const terminal = new LunoTerminal();
    const helper = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent;
    helper.append(AppConstants.platform == "win" ? "luno.exe" : "luno");
    terminal.#process = await Subprocess.call({
      command: helper.path,
      arguments: ["--pty", String(columns), String(rows)],
      workdir: Services.dirsvc.get("Home", Ci.nsIFile).path,
      stderr: "ignore",
    });
    terminal.#pump(onData, onExit);
    return terminal;
  }

  async #pump(onData, onExit) {
    try {
      let chunk;
      while ((chunk = await this.#process.stdout.read()).byteLength) {
        onData(new Uint8Array(chunk));
      }
    } catch (e) {
      if (!this.#closed) {
        console.error(e);
      }
    }
    const { exitCode } = await this.#process.wait();
    if (!this.#closed) {
      this.#closed = true;
      onExit(exitCode);
    }
  }

  #frame(type, body) {
    if (this.#closed) {
      return;
    }
    const frame = new Uint8Array(5 + body.length);
    frame[0] = type;
    new DataView(frame.buffer).setUint32(1, body.length, true);
    frame.set(body, 5);
    this.#process.stdin.write(frame.buffer).catch(() => {}); // the shell has just ended
  }

  write(text) {
    this.#frame(0, new TextEncoder().encode(text));
  }

  resize(columns, rows) {
    const body = new Uint8Array(4);
    const view = new DataView(body.buffer);
    view.setUint16(0, columns, true);
    view.setUint16(2, rows, true);
    this.#frame(1, body);
  }

  close() {
    if (!this.#closed) {
      this.#closed = true;
      this.#process.kill();
    }
  }
}
