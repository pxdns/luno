/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** The island's window: small until the mouse is over it or a button in it has the focus. */

const { CHANGED, LEVELS, LunoIsland } = ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs");

const $ = id => document.getElementById(id);
const WIDTH = { small: 262, open: 392 }; // with the curves at its sides
const WING = 64; // what stands out on each side of a Mac's camera
const make = tag => document.createElementNS("http://www.w3.org/1999/xhtml", tag);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let bars = null; // made when first drawn: it takes a tenth of a second, which every start would wait for
let around = null; // the camera it is placed around
let open = false, wide = false, dragging = false, closing = 0;

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Centred on the top edge of the screen. The window grows before the island does, and shrinks after it. */
function place(grow) {
  wide = grow;
  const { notch } = LunoIsland;
  const width = grow ? openWidth() : notch ? notch.width + 2 * WING : WIDTH.small;
  const middle = notch ? notch.left + notch.width / 2 : screen.width / 2;
  const x = Math.round(screen.left + middle - width / 2);
  $("panel").sizeTo(width, grow ? height() : notch?.height ?? 34);
  if ($("panel").state == "open") {
    $("panel").moveTo(x, screen.top);
  } else {
    $("panel").openPopupAtScreen(x, screen.top, false);
  }
}

const openWidth = () => Math.max(WIDTH.open, (LunoIsland.notch?.width ?? 0) + 3 * WING);
const height = () => (LunoIsland.notch?.height ?? 0) + (LunoIsland.track ? 128 : 66) + LunoIsland.downloads.length * 40;

function measure() {
  const { notch } = LunoIsland, { style } = $("panel");
  style.setProperty("--height", `${height()}px`);
  style.setProperty("--wide", `${openWidth()}px`);
  if (notch) {
    style.setProperty("--notch-width", `${notch.width + 2 * WING}px`);
    style.setProperty("--notch-height", `${notch.height}px`);
  }
  $("island").dataset.notch = !!notch;
  $("island").dataset.open = open;
}

function setOpen(on) {
  if (on == open) {
    return;
  }
  open = on;
  clearTimeout(closing);
  $("more").inert = !on;
  measure();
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

/** How far the download is, from 0 to 1. */
function done() {
  return (LunoIsland.downloads[0]?.progress ?? 0) / 100;
}

/**
 * The sound itself where it can be heard (Linux). macOS and Windows do not let luno hear other apps, so
 * there the bars only say that something is playing: they move by themselves, and rest when it is paused.
 * A download has a ring that fills.
 */
function draw() {
  bars ??= $("bars").getContext("2d");
  const { width, height } = $("bars");
  const { levels, track } = LunoIsland;
  bars.clearRect(0, 0, width, height);
  if (!track) {
    const x = width - height / 2, radius = height / 2 - 6;
    bars.lineWidth = 5;
    for (const [colour, part] of [["rgb(255 255 255 / 0.22)", 1], ["#8fc3ff", done()]]) {
      bars.strokeStyle = colour;
      bars.beginPath();
      bars.arc(x, height / 2, radius, -Math.PI / 2, (part * 2 - 0.5) * Math.PI);
      bars.stroke();
    }
    return;
  }
  bars.fillStyle = "#8fc3ff";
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
  const main = downloads[0];
  $("title").textContent = track?.title ?? (main ? "Downloading" : "");
  $("artist").textContent = track ? [track.artist, track.source].filter(Boolean).join(", ") : main?.name ?? "";
  $("art").src = track?.art || (track ? "chrome://browser/content/luno/luno-night.svg" : "chrome://browser/skin/zen-icons/downloads.svg");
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
  const wanted = LunoIsland.shown && !!track?.playing && !calm.matches;
  if (wanted != listening) {
    listening = wanted;
    LunoIsland.send(`levels ${wanted ? "on" : "off"}`);
  }
  time();
  draw();
  measure();
  if (!LunoIsland.shown) {
    setOpen(false);
    $("panel").hidePopup();
  } else if (wide || $("panel").state == "closed" || LunoIsland.notch != around) {
    around = LunoIsland.notch;
    place(wide);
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
$("panel").addEventListener("mouseleave", () => setOpen(false));
document.addEventListener("focusin", () => setOpen(true));
document.addEventListener("keydown", event => event.key == "Escape" && setOpen(false));
screen.addEventListener?.("change", () => place(wide));

Services.obs.addObserver(show, CHANGED);
Services.obs.addObserver(draw, LEVELS);
window.addEventListener("unload", () => {
  Services.obs.removeObserver(show, CHANGED);
  Services.obs.removeObserver(draw, LEVELS);
  LunoIsland.send("levels off");
}, { once: true });
setInterval(() => open && time(), 500);
setInterval(() => LunoIsland.shown && LunoIsland.track?.playing && !LunoIsland.levels && !calm.matches && draw(), 50);
if (document.readyState != "complete") {
  await new Promise(done => window.addEventListener("load", done, { once: true }));
}
show();
