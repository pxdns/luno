/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Halo in Chrome: everything that plays, in any tab and with luno's program in any app, a timer, and the next things in the person's calendars. */

import { eventsOf } from "./calendar.mjs";
import { button, favicon, icon, make, menu, tell } from "./parts.mjs";
import { changed, edit, load, loadNow } from "./store.mjs";

const DAY = 86_400_000;
const clock = seconds => {
  const s = Math.max(0, Math.floor(seconds)), hours = Math.floor(s / 3600);
  return `${hours ? `${hours}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}` : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Runs in the page. What it says is only ever shown as words, as any page can say anything. */
async function inPage(what, value) {
  const own = globalThis[Symbol.for("luno.halo")];
  const all = [...new Set([...document.querySelectorAll("video, audio"), ...(own?.elements() ?? [])])].filter(one => one.currentSrc || one.srcObject);
  const media = all.filter(one => !one.paused && !one.ended).sort((a, b) => (b.duration || 0) - (a.duration || 0)).find(one => !one.muted) ?? all.find(one => one.currentTime > 0 && !one.muted) ?? null;
  const { metadata, playbackState } = navigator.mediaSession ?? {};
  if (!media && !metadata) {
    return null;
  }
  const use = (action, details = {}) => {
    const handler = own?.actions.get(action);
    handler?.({ action, ...details });
    return !!handler;
  };
  if (what == "play") {
    use("play") || (await media?.play().catch(() => {}));
  } else if (what == "pause") {
    use("pause") || media?.pause();
  } else if (what == "seek") {
    if (media) {
      media.currentTime = value;
    } else {
      use("seekto", { seekTime: value });
    }
  } else if (what == "nexttrack" || what == "previoustrack") {
    use(what);
  } else if (what == "small") {
    await (document.pictureInPictureElement ? document.exitPictureInPicture() : media?.requestPictureInPicture?.())?.catch(() => {});
  }
  if (what != "look") {
    await new Promise(done => setTimeout(done, 150));
  }
  const place = own?.place(), playing = media ? !media.paused : playbackState == "playing";
  const text = (of, most) => String(of ?? "").slice(0, most);
  return {
    title: text(metadata?.title, 200), artist: text(metadata?.artist, 200), art: text([...(metadata?.artwork ?? [])].at(-1)?.src, 2000), playing,
    position: media ? media.currentTime : place ? (place.position ?? 0) + (playing ? ((Date.now() - place.at) / 1000) * (place.playbackRate ?? 1) : 0) : 0,
    length: media ? (Number.isFinite(media.duration) ? media.duration : 0) : place?.duration ?? 0,
    next: !!own?.actions.has("nexttrack"), previous: !!own?.actions.has("previoustrack"), video: media?.localName == "video" && media.videoWidth > 0,
  };
}

async function ask(tab, what, value) {
  const said = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, world: "MAIN", func: inPage, args: [what, value ?? 0] }).catch(() => []);
  const all = said.map(one => one.result).filter(one => typeof one?.position == "number");
  const found = all.find(one => one.playing) ?? all[0];
  return found && { ...found, key: `tab${tab.id}`, tab, source: new URL(tab.url).hostname.replace(/^www\./, ""), title: found.title || tab.title };
}

async function inTabs() {
  const { heard } = await loadNow();
  const known = await Promise.all(heard.map(id => chrome.tabs.get(id).catch(() => null)));
  const tabs = [...new Map([...known, ...(await chrome.tabs.query({ audible: true }))].filter(tab => tab && !tab.discarded && /^https?:/.test(tab.url)).map(tab => [tab.id, tab])).values()];
  return (await Promise.all(tabs.map(tab => ask(tab, "look")))).filter(Boolean);
}

// ---- calendars ----

async function coming() {
  const { calendars } = await load();
  if (!calendars.length) {
    return [];
  }
  let { days } = await chrome.storage.local.get("days");
  if (!days || days.at < Date.now() - 15 * 60_000 || days.of != calendars.join()) {
    days = await read(calendars, days);
    await chrome.storage.local.set({ days });
  }
  return days.events.filter(event => event.end > Date.now()).slice(0, 3);
}

/** The text of a calendar at its address. */
export async function calendar(address) {
  const answer = await fetch(address, { credentials: "omit", cache: "no-cache" }).catch(() => { throw new Error("That address could not be reached."); });
  const text = answer.ok ? await answer.text() : "";
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) {
    throw new Error("There is no calendar at that address. Look for one that ends in .ics.");
  }
  return text;
}

async function read(calendars, before) {
  const now = Date.now();
  const all = await Promise.allSettled(calendars.map(async address => eventsOf(await calendar(address), now - DAY, now + 14 * DAY)));
  const events = all.flatMap(one => one.value ?? []).sort((a, b) => a.start - b.start).slice(0, 100);
  return { at: now, of: calendars.join(), events: all.some(one => one.value) ? events : before?.events ?? [] };
}

function when({ start, end, day }) {
  const date = new Date(start), days = Math.round((new Date(start).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY);
  const name = days <= 0 ? "Today" : days == 1 ? "Tomorrow" : date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  const hour = time => new Date(time).toLocaleTimeString([], { timeStyle: "short" });
  return day ? name : start <= Date.now() && end > Date.now() ? `Now, until ${hour(end)}` : `${name}, ${hour(start)}`;
}

// ---- the player ----

/** Draws Halo in `box` and keeps it up to date while the page is looked at. */
export function halo(box) {
  let tabs = [], app = null, picked = null, track = null, events = [], timer = null, dragging = false, helped = false;
  const back = make("div", { className: "back" });
  const art = make("img", { alt: "" });
  art.addEventListener("error", () => { art.hidden = true; });
  const cover = make("div", { className: "art" }, icon("music"), art);
  const title = make("strong"), artist = make("span");
  const words = make("button", { type: "button", className: "words", title: "Show the tab" }, title, artist);
  const bars = make("span", { className: "bars", ariaHidden: "true" }, ...[1, 2, 3, 4].map(() => make("i")));
  const seek = make("input", { type: "range", min: 0, step: 1, ariaLabel: "Place in the track" });
  const gone = make("small"), length = make("small");
  const line = make("div", { className: "line" }, gone, seek, length);
  const run = (what, value) => async () => {
    picked = track.key;
    if (track.app) {
      chrome.runtime.sendMessage({ what: "luno:helper", command: { play: "play-pause", pause: "play-pause", nexttrack: "next", previoustrack: "previous", seek: `seek ${value}` }[what] });
      return;
    }
    const now = await ask(track.tab, what, value);
    if (now) {
      tabs = tabs.map(one => (one.key == now.key ? now : one));
      draw();
    }
  };
  const before = button("media-previous", "Previous", () => run("previoustrack")());
  const play = button("media-play", "Play", () => run(track.playing ? "pause" : "play")());
  play.className = "play";
  const after = button("media-next", "Next", () => run("nexttrack")());
  const mute = button("volume-high", "Mute", () => chrome.tabs.update(track.tab.id, { muted: !track.tab.mutedInfo.muted }).then(tick));
  const small = button("popup", "Picture in picture", () => run("small")());
  const keys = make("div", { className: "keys" }, mute, before, play, after, small);
  const music = make("div", { className: "music" }, back, make("div", { className: "top" }, cover, words, bars), line, keys);
  const others = make("ul", { className: "others" });
  const left = make("strong", { className: "left" });
  const clockRow = make("div", { className: "clock" }, icon("island/timer"), left, make("span"), button("close", "Stop the timer", () => time(0)));
  const list = make("ul", { className: "events" });
  box.append(music, others, clockRow, list);

  words.addEventListener("click", () => track.tab && showTab(track.tab));
  seek.addEventListener("input", () => { dragging = true; gone.textContent = clock(seek.value); });
  seek.addEventListener("change", async () => { await run("seek", Number(seek.value))(); dragging = false; });

  async function showTab(tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }

  function all() {
    // Chrome tells the computer what its tabs play, so that comes back from there: once is enough.
    const own = app && tabs.some(one => one.title == app.title);
    return [...tabs, ...(app && !own ? [{ ...app, key: "app", app: true, position: app.position + (app.playing ? (Date.now() - app.at) / 1000 : 0), next: true, previous: true }] : [])];
  }

  function draw() {
    const found = all();
    // The one that the person picked or paused, else the one that is there already, as long as it plays.
    track = found.find(one => one.key == picked) ?? found.find(one => one.key == track?.key && one.playing) ?? found.find(one => one.playing) ?? found[0] ?? null;
    music.hidden = !track;
    if (track) {
      title.textContent = track.title;
      artist.textContent = track.artist ? `${track.artist} · ${track.source}` : track.source;
      const picture = /^(https:\/\/|data:image\/)/.test(track.art) ? track.art : "";
      if (art.dataset.of != picture + track.key) {
        art.dataset.of = picture + track.key;
        art.hidden = !picture;
        art.src = picture || "data:,";
        back.style.backgroundImage = picture ? `url("${CSS.escape(picture)}")` : "";
      }
      words.disabled = !track.tab;
      bars.toggleAttribute("data-on", track.playing);
      play.title = play.ariaLabel = track.playing ? "Pause" : "Play";
      play.replaceChildren(icon(track.playing ? "media-pause" : "media-play"));
      before.disabled = !track.previous;
      after.disabled = !track.next;
      mute.hidden = !track.tab;
      small.hidden = !track.video;
      const muted = !!track.tab?.mutedInfo.muted;
      mute.title = mute.ariaLabel = muted ? "Unmute" : "Mute";
      mute.replaceChildren(icon(muted ? "media-mute" : "volume-high"));
      line.hidden = !track.length;
      if (!dragging) {
        seek.max = Math.floor(track.length);
        seek.value = track.position;
        gone.textContent = clock(track.position);
        length.textContent = clock(track.length);
      }
      seek.style.setProperty("--done", `${track.length ? (seek.value / track.length) * 100 : 0}%`);
    }
    const rest = JSON.stringify(found.map(one => one != track && [one.key, one.title, one.playing]));
    if (others.dataset.of != rest) { // so that one that is about to be pressed stays the same one
      others.dataset.of = rest;
      others.replaceChildren(...found.filter(one => one != track).map(one => {
        const node = make("button", { type: "button", title: "Show it here" }, one.tab ? favicon(one.tab.url) : icon("music"), make("span", { textContent: one.title }), make("small", { textContent: one.playing ? "Playing" : "Paused" }));
        node.addEventListener("click", () => { picked = one.key; draw(); });
        return make("li", {}, node);
      }));
    }
    others.hidden = found.length < 2;
    clockRow.hidden = !timer;
    if (timer) {
      left.textContent = clock(Math.ceil((timer - Date.now()) / 1000));
    }
    list.replaceChildren(...events.map(event => make("li", {}, icon("island/calendar"), make("span", { textContent: event.title, title: event.place }), make("small", { textContent: when(event) }))));
    list.hidden = !events.length;
    box.dataset.empty = !track && !timer && !events.length;
  }

  let busy = false;
  async function tick() {
    if (document.hidden || busy) {
      return;
    }
    busy = true;
    try {
      ({ timer } = await load());
      [tabs, events] = await Promise.all([inTabs(), coming()]);
      draw();
    } finally {
      busy = false;
    }
  }

  /** luno's program says what other apps play, if it is there. */
  let port = null;
  function listen() {
    if (document.hidden) {
      port?.disconnect();
      port = null;
    } else if (!port) {
      port = chrome.runtime.connect({ name: "luno:helper" });
      port.onMessage.addListener(message => {
        helped = !!message.helper;
        app = message.track ? { ...message.track, at: Date.now() } : null;
        box.dataset.helped = helped;
        draw();
      });
      port.onDisconnect.addListener(() => { port = null; }); // Chrome let the background rest
    }
  }

  changed(tick);
  document.addEventListener("visibilitychange", () => { listen(); tick(); });
  setInterval(tick, 1000);
  listen();
  tick();
}

async function time(minutes) {
  await chrome.alarms.clear("timer");
  const ends = minutes ? Date.now() + minutes * 60_000 : null;
  if (ends) {
    await chrome.alarms.create("timer", { when: ends });
  }
  await edit(state => { state.timer = ends; });
}

export const timers = event => menu(event, [5, 10, 25, 45, 60].map(minutes => [`${minutes} minutes`, () => time(minutes).catch(tell)]));
