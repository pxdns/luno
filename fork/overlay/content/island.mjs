/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The island's window: small until the mouse is over it or a button in it has the focus. */

const { CHANGED, LEVELS, LunoIsland } = ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs");
const { LunoCalendar } = ChromeUtils.importESModule("resource:///modules/LunoCalendar.sys.mjs");
const { LunoClipboard, CHANGED: COPIED } = ChromeUtils.importESModule("resource:///modules/LunoClipboard.sys.mjs");

const $ = id => document.getElementById(id);
const WIDTH = { small: 262, tiny: 96, open: 420 }; // with the curves at its sides
const ICONS = "chrome://browser/skin/zen-icons/";
const EAR = 6; // see island.css
const WING = 84; // what stands out on each side of a Mac's camera
const BELOW = 10; // the space kept free under the camera while it is open
const make = tag => document.createElementNS("http://www.w3.org/1999/xhtml", tag);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const dark = matchMedia("(-moz-system-dark-theme)"); // the menu bar is
let bars = null; // made when first drawn: it takes a tenth of a second, which every start would wait for
let around = null; // the camera it is placed around
let open = false, wide = false, dragging = false, closing = 0, placed = "";
let view = "music"; // which part is seen while it is open
let summoned = false; // by its key or its menu, and not yet left
let chosen = false; // by the person, until it closes

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** What stands to the left and to the right while it is small. */
function face() {
  const { activity, computer, battery, timer, soon, downloads, track, privacy } = LunoIsland;
  switch (activity?.kind) {
    case "volume": {
      const off = computer.muted || !computer.volume;
      return { icon: off ? "media-mute" : "volume", title: off ? "Muted" : "Volume", meter: off ? 0 : computer.volume / 100 };
    }
    case "brightness":
      return { icon: "brightness", title: "Brightness", meter: computer.brightness / 100 };
    case "battery":
      return {
        icon: battery.charging ? "battery-charging" : "battery", title: battery.charging ? "Charging" : activity.low ? "Battery is low" : "On battery",
        value: `${Math.round(battery.level * 100)}%`, alert: activity.low && !battery.charging,
      };
    case "ring":
      return { icon: "timer", title: "Time is up", value: "0:00", alert: true };
    case "timer":
      return { icon: "timer", title: `${timer.minutes} minutes`, value: clock(Math.ceil((timer.ends - Date.now()) / 1000)) };
    case "event": {
      const minutes = Math.ceil((soon.start - Date.now()) / 60_000);
      return { icon: "calendar", title: soon.title, value: minutes > 0 ? `${minutes} min` : "Now" };
    }
    case "download":
      return { icon: "downloads", title: "Downloading", sub: downloads[0].name, ring: (downloads[0].progress ?? 0) / 100 };
    case "privacy": {
      const what = { camera: "Camera", microphone: "Microphone", screen: "Screen" };
      return { icon: { camera: "video", microphone: "microphone", screen: "screen-shared" }[privacy[0]], title: `${what[privacy[0]]} in use`, tiny: true };
    }
    case "music":
      return { art: track.art, title: track.title, sub: [track.artist, track.source].filter(Boolean).join(", "), bars: true };
  }
  return { title: "", idle: true };
}

/** While it is open, the top of the music. */
function musicFace() {
  const { track } = LunoIsland;
  return track ? { art: track.art, title: track.title, sub: [track.artist, track.source].filter(Boolean).join(", "), bars: true } : { title: "Nothing is playing", sub: "Music and video from any app" };
}

const small = () => {
  const { notch } = LunoIsland, { idle, tiny } = face();
  return notch
    ? { width: notch.width + 2 * (idle ? EAR : WING), height: notch.height + (idle ? 0 : 4) }
    : { width: tiny ? WIDTH.tiny : WIDTH.small, height: 34 };
};
const openWidth = () => Math.max(WIDTH.open, (LunoIsland.notch?.width ?? 0) + 260);
const inside = () => ({
  music: LunoIsland.track ? 122 : 66,
  timer: 62,
  calendar: 16 + Math.max(1, $("events").children.length) * 38,
  clipboard: 16 + Math.max(1, $("copied").children.length) * 32,
  system: 16 + Math.ceil(Math.max(2, $("meters").children.length) / 2) * 36,
})[view];
const clear = () => (LunoIsland.notch ? LunoIsland.notch.height + BELOW : 0);
const height = () => clear() + inside() + LunoIsland.downloads.length * 40 + 42;

/** Centred on the top edge of the screen. The window grows before the island does, and shrinks after it. */
function place(grow) {
  wide = grow;
  const { notch } = LunoIsland;
  const size = grow ? { width: openWidth(), height: height() } : small();
  const middle = notch ? notch.left + notch.width / 2 : screen.width / 2;
  const x = Math.round(screen.left + middle - size.width / 2);
  const now = [x, screen.top, size.width, size.height].join();
  const panel = $("panel");
  if (panel.state == "open" && now == placed) {
    return;
  }
  placed = now;
  panel.sizeTo(size.width, size.height);
  if (panel.state == "open") {
    panel.moveTo(x, screen.top);
  } else {
    panel.openPopupAtScreen(x, screen.top, false);
  }
}

function measure() {
  const { notch } = LunoIsland, { style } = $("panel"), size = small();
  style.setProperty("--height", `${height()}px`);
  style.setProperty("--wide", `${openWidth()}px`);
  style.setProperty("--small-width", `${size.width}px`);
  style.setProperty("--small-height", `${size.height}px`);
  $("camera").hidden = !LunoIsland.pretended;
  $("camera").style.width = `${notch?.width ?? 0}px`;
  $("camera").style.height = `${notch?.height ?? 0}px`;
  style.setProperty("--clear", `${clear()}px`);
  $("island").dataset.notch = !!notch;
  $("island").dataset.open = open;
  $("island").dataset.view = view;
}

/** Shows one part of the open island. */
function look(at) {
  view = at;
  for (const tab of $("tabs").querySelectorAll("[data-view]")) {
    tab.ariaPressed = tab.dataset.view == at;
  }
  show();
}

const OF = { ring: "timer", timer: "timer", event: "calendar", volume: "system", brightness: "system", battery: "system", privacy: "system" };

function setOpen(on) {
  if (on == open) {
    return;
  }
  open = on;
  clearTimeout(closing);
  $("more").inert = $("views").inert = $("tabs").inert = !on;
  if (on && !chosen) {
    const { activity } = LunoIsland;
    look(OF[activity?.kind] ?? (activity ? "music" : view));
  }
  chosen &&= on;
  show();
  if (on) {
    place(true);
  } else {
    closing = setTimeout(() => LunoIsland.shown && place(false), calm.matches ? 0 : 260);
  }
}

const position = track => Math.min(track.length || Infinity, track.position + (track.playing ? (Date.now() - track.at) / 1000 : 0));

function time() {
  const { track } = LunoIsland;
  if (!track || dragging) {
    return;
  }
  const now = position(track);
  $("time").hidden = !track.length;
  $("seek").max = Math.floor(track.length);
  $("seek").value = now;
  $("gone").textContent = clock(now);
  $("length").textContent = clock(track.length);
}

/**
 * The sound itself where it can be heard (Linux). macOS and Windows do not let luno hear other apps, so
 * there the bars only say that something is playing: they move by themselves, and rest when it is paused.
 * A download has a ring that fills, the volume and the brightness a bar.
 */
function draw() {
  bars ??= $("bars").getContext("2d");
  const { width, height } = $("bars");
  const { levels, track } = LunoIsland;
  const { ring, meter } = open ? {} : face();
  bars.clearRect(0, 0, width, height);
  const blue = getComputedStyle($("value")).getPropertyValue("--blue"), faint = dark.matches ? "rgb(255 255 255 / 0.22)" : "rgb(0 0 0 / 0.16)";
  if (ring !== undefined) {
    const x = width - height / 2, radius = height / 2 - 6;
    bars.lineWidth = 5;
    for (const [colour, part] of [[faint, 1], [blue, ring]]) {
      bars.strokeStyle = colour;
      bars.beginPath();
      bars.arc(x, height / 2, radius, -Math.PI / 2, (part * 2 - 0.5) * Math.PI);
      bars.stroke();
    }
    return;
  }
  if (meter !== undefined) {
    for (const [colour, part] of [[faint, 1], [blue, meter]]) {
      bars.fillStyle = colour;
      bars.beginPath();
      bars.roundRect(2, height / 2 - 5, (width - 4) * part, 10, 5);
      bars.fill();
    }
    return;
  }
  if (!track) {
    return;
  }
  bars.fillStyle = blue;
  const count = 8, step = width / count;
  for (let i = 0; i < count; i++) {
    let level = 0;
    if (levels) {
      level = Math.max(levels[i * 2] ?? 0, levels[i * 2 + 1] ?? 0) / 100;
    } else if (track.playing) {
      const now = calm.matches ? 0 : performance.now() / 1000;
      level = 0.5 + 0.24 * Math.sin(now * 5.1 + i * 1.7) + 0.2 * Math.sin(now * 8.3 + i * 2.9);
    }
    const size = Math.max(5, level * height);
    bars.beginPath();
    bars.roundRect(i * step + 2, (height - size) / 2, step - 5, size, 3);
    bars.fill();
  }
}

let listening = null;
function show() {
  const { track, downloads } = LunoIsland;
  const now = open ? musicFace() : face();
  $("title").textContent = now.title;
  $("artist").textContent = now.sub ?? "";
  const picture = now.icon ? `${ICONS}${now.icon}.svg` : now.art || "chrome://browser/content/luno/luno-night.svg";
  if ($("art").getAttribute("src") != picture) {
    $("art").src = picture;
  }
  $("value").textContent = now.value ?? "";
  $("island").dataset.idle = !open && !!now.idle;
  $("island").dataset.tiny = !open && !!now.tiny;
  $("island").dataset.alert = !!now.alert;
  $("bars").hidden = !now.bars && now.ring === undefined && now.meter === undefined;
  dots();
  $("more").hidden = !track;
  $("play").dataset.playing = !!track?.playing;
  $("play").ariaLabel = track?.playing ? "Pause" : "Play";
  $("downloads").replaceChildren(...downloads.map(({ name, progress }) => {
    const item = make("li");
    const label = Object.assign(make("span"), { textContent: name });
    const bar = Object.assign(make("progress"), { max: 100 });
    if (progress !== null) {
      bar.value = progress;
    }
    bar.ariaLabel = name;
    item.append(label, bar);
    return item;
  }));
  if (open) {
    ({ timer: showTimer, calendar: showCalendar, clipboard: showClipboard, system: showSystem })[view]?.();
  }
  const kind = LunoIsland.activity?.kind;
  $("hide").hidden = !["music", "ring", "event"].includes(kind) || view != (OF[kind] ?? "music");
  ask("levels", LunoIsland.shown && !!track?.playing && !calm.matches);
  ask("stats", open && view == "system");
  time();
  draw();
  measure();
  chime(LunoIsland.activity?.kind == "ring");
  if (!LunoIsland.shown) {
    summoned = false;
    setOpen(false);
    clearTimeout(closing);
    wide = false;
    $("panel").hidePopup();
  } else {
    if (LunoIsland.summoned != summoned) {
      ({ summoned } = LunoIsland);
      setOpen(summoned);
    }
    // While it is getting smaller, the window waits for the island.
    place(open || (wide && $("panel").state == "open"));
  }
}

const asked = {};
function ask(what, on) {
  if (asked[what] != on) {
    asked[what] = on;
    LunoIsland.send(`${what} ${on ? "on" : "off"}`);
  }
}

/** Small lights for what is on, in the colours that macOS uses. */
function dots() {
  const names = { camera: "The camera is in use", microphone: "The microphone is in use", screen: "The screen is being shared" };
  $("dots").replaceChildren(...LunoIsland.privacy.map(what => {
    const dot = Object.assign(make("i"), { title: names[what] });
    dot.role = "img";
    dot.ariaLabel = names[what];
    dot.dataset.what = what;
    return dot;
  }));
}

function showTimer() {
  const { timer } = LunoIsland;
  $("left").hidden = $("stop").hidden = !timer;
  $("minutes").hidden = !!timer;
  if (timer) {
    $("left").textContent = timer.rang ? "Time is up" : clock(Math.ceil((timer.ends - Date.now()) / 1000));
    $("stop").textContent = timer.rang ? "Done" : "Stop";
  }
}

$("minutes").append(...[5, 10, 25, 45, 60].map(minutes => {
  const button = Object.assign(make("button"), { type: "button", textContent: `${minutes} min` });
  button.dataset.minutes = minutes;
  button.addEventListener("click", () => LunoIsland.startTimer(minutes));
  return button;
}));

function when({ start, end, day }) {
  const now = new Date(), date = new Date(start);
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  const name = days <= 0 ? "Today" : days == 1 ? "Tomorrow" : date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  if (day) {
    return name;
  }
  if (start <= now && end > now) {
    return `Now, until ${new Date(end).toLocaleTimeString([], { timeStyle: "short" })}`;
  }
  return `${name}, ${date.toLocaleTimeString([], { timeStyle: "short" })}`;
}

function showCalendar() {
  const events = LunoCalendar.events.slice(0, 3);
  $("events").replaceChildren(...events.map(event => {
    const item = make("li");
    item.append(Object.assign(make("span"), { textContent: event.title }), Object.assign(make("time"), { textContent: when(event) }));
    return item;
  }));
  const none = !LunoCalendar.addresses.length;
  $("no-events").hidden = !!events.length;
  $("no-events").textContent = none ? "See what comes next" : LunoCalendar.problem || "Nothing in the next two weeks";
  $("add-calendar").hidden = !none;
}

function showClipboard() {
  const items = LunoClipboard.enabled ? LunoClipboard.items.slice(0, 4) : [];
  $("copied").replaceChildren(...items.map(item => {
    const line = make("li"), button = Object.assign(make("button"), { type: "button" });
    if (item.picture) {
      button.append(Object.assign(make("img"), { src: item.picture, alt: "" }), "Picture");
    } else {
      button.textContent = item.text.trim().slice(0, 200);
    }
    button.addEventListener("click", () => {
      LunoClipboard.copy(item.id);
      $("copied").querySelector("button").dataset.copied = true; // it is the first one now
    });
    line.append(button);
    return line;
  }));
  $("no-copies").hidden = !!items.length;
  $("no-copies").textContent = LunoClipboard.enabled ? "What you copy shows up here" : "Keep what you copy, only on here";
  $("keep-copies").hidden = LunoClipboard.enabled;
}

function showSystem() {
  const { computer, stats, battery } = LunoIsland;
  const rows = [
    ["Processor", stats && stats.cpu / 100, stats && `${stats.cpu}%`],
    ["Memory", stats && stats.used / stats.total, stats && `${stats.used.toFixed(1)} of ${Math.round(stats.total)} GB`],
  ];
  if (battery && !battery.unsure) {
    rows.push(["Battery", battery.level, `${Math.round(battery.level * 100)}%${battery.charging ? ", charging" : ""}`]);
  }
  if (computer && computer.volume !== null) {
    rows.push(["Volume", computer.muted ? 0 : computer.volume / 100, computer.muted ? "Muted" : `${computer.volume}%`]);
  }
  if (computer && computer.brightness !== null) {
    rows.push(["Brightness", computer.brightness / 100, `${computer.brightness}%`]);
  }
  $("meters").replaceChildren(...rows.slice(0, 4).map(([name, part, text]) => {
    const row = make("div");
    const meter = Object.assign(make("meter"), { value: part ?? 0 });
    meter.ariaLabel = name;
    row.append(Object.assign(make("dt"), { textContent: name }), Object.assign(make("dd"), { textContent: text ?? "…" }), meter);
    return row;
  }));
}

/** Three soft notes when a timer ends, every few seconds until someone looks. */
let ringing = 0;
function chime(on) {
  if (!on) {
    clearInterval(ringing);
    ringing = 0;
  } else if (!ringing) {
    const play = () => {
      const sound = new AudioContext();
      [659, 784, 988].forEach((pitch, i) => {
        const at = sound.currentTime + 0.05 + i * 0.22, note = sound.createOscillator(), loud = sound.createGain();
        note.frequency.value = pitch;
        loud.gain.setValueAtTime(0, at);
        loud.gain.linearRampToValueAtTime(0.16, at + 0.02);
        loud.gain.exponentialRampToValueAtTime(0.001, at + 0.9);
        note.connect(loud).connect(sound.destination);
        note.start(at);
        note.stop(at + 1);
      });
      setTimeout(() => sound.close(), 2200);
    };
    play();
    ringing = setInterval(play, 6000);
  }
}

/** Tells the island about the battery. What the engine says of a computer without one looks like a full one. */
async function watchBattery() {
  const battery = await navigator.getBattery();
  let unsure = battery.level == 1 && battery.charging && !battery.chargingTime;
  const say = () => {
    LunoIsland.power({ level: battery.level, charging: battery.charging, unsure });
    unsure = false;
  };
  battery.addEventListener("levelchange", say);
  battery.addEventListener("chargingchange", say);
  say();
}

/** Closed by the mouse going away, by Escape, or by its key. */
function leave() {
  setOpen(false);
  if (LunoIsland.summoned) {
    setTimeout(() => open || (LunoIsland.summoned = false), calm.matches ? 0 : 260);
  }
}

$("art").addEventListener("error", () => ($("art").src = "chrome://browser/content/luno/luno-night.svg"));
$("play").addEventListener("click", () => LunoIsland.send("play-pause"));
$("next").addEventListener("click", () => LunoIsland.send("next"));
$("previous").addEventListener("click", () => LunoIsland.send("previous"));
$("hide").addEventListener("click", () => LunoIsland.hide());
$("seek").addEventListener("input", () => {
  dragging = true;
  $("gone").textContent = clock($("seek").value);
});
$("seek").addEventListener("change", () => {
  dragging = false;
  LunoIsland.send(`seek ${$("seek").value}`);
});
$("panel").addEventListener("mouseenter", () => setOpen(true));
$("panel").addEventListener("mouseleave", leave);
for (const tab of $("tabs").querySelectorAll("[data-view]")) {
  tab.addEventListener("click", () => {
    chosen = true;
    look(tab.dataset.view);
  });
}
$("stop").addEventListener("click", () => LunoIsland.stopTimer());
$("keep-copies").addEventListener("click", () => LunoClipboard.enable(true).then(show));
$("add-calendar").addEventListener("click", () => {
  ChromeUtils.importESModule("resource:///modules/zen/settings/ZenSettings.sys.mjs").ZenSettings.open("appearance");
  leave();
});
document.addEventListener("focusin", () => setOpen(true));
document.addEventListener("keydown", event => event.key == "Escape" && leave());
dark.addEventListener("change", () => draw());
screen.addEventListener?.("change", () => place(wide));

const heard = () => (open && view == "system" ? showSystem() : draw());
Services.obs.addObserver(show, CHANGED);
Services.obs.addObserver(heard, LEVELS);
Services.obs.addObserver(show, COPIED);
window.addEventListener("unload", () => {
  Services.obs.removeObserver(show, CHANGED);
  Services.obs.removeObserver(heard, LEVELS);
  Services.obs.removeObserver(show, COPIED);
  LunoIsland.send("levels off");
  LunoIsland.send("stats off");
}, { once: true });
setInterval(() => {
  const { activity } = LunoIsland;
  if (activity?.kind == "timer" || activity?.kind == "event" || (open && view == "timer")) {
    const { value } = open ? {} : face();
    $("value").textContent = value ?? "";
    showTimer();
  }
  if (open) {
    time();
  }
}, 500);
setInterval(() => LunoIsland.shown && LunoIsland.track?.playing && !LunoIsland.levels && !calm.matches && draw(), 50);
if (document.readyState != "complete") {
  await new Promise(done => window.addEventListener("load", done, { once: true }));
}
show();
watchBattery().catch(console.error);
