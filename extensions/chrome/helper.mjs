/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * What other apps play. An extension cannot see that by itself: luno's own small program can, once the person
 * has luno and has run `luno --chrome on` (fork/launcher/src/chrome.rs). It runs only while Halo is looked at.
 */

const watching = new Set();
let program = null, last = null, art = "", stopping = null;

const tell = message => watching.forEach(port => port.postMessage(message));

export function watch(port) {
  clearTimeout(stopping);
  watching.add(port);
  port.onDisconnect.addListener(() => {
    watching.delete(port);
    if (!watching.size) {
      stopping = setTimeout(() => { program?.disconnect(); program = null; last = null; }, 4000);
    }
  });
  if (program) {
    port.postMessage(last ?? { helper: true });
    return;
  }
  const mine = program = chrome.runtime.connectNative("com.thebrowserluno.halo");
  mine.onMessage.addListener(message => {
    if ("track" in message) {
      if (message.track?.art == "same") { // a cover comes only once
        message.track.art = art;
      }
      art = message.track?.art ?? "";
      last = { helper: true, track: message.track };
      tell(last);
    }
  });
  mine.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // it is not there, which most people's is not
    if (program == mine) {
      program = last = null;
      tell({ helper: false });
    }
  });
}

export function ask(command) {
  if (/^(play-pause|next|previous|seek \d+(\.\d+)?)$/.test(command)) {
    program?.postMessage({ command });
  }
}
