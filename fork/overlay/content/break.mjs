/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * luno://lull: a few minutes of quiet, with a slow breath to follow. Every sound is made here as it
 * plays, so there are no recordings to download and no loop to notice.
 */

const $ = id => document.getElementById(id);
const SOUNDS = { music: "Music", rain: "Rain", waves: "Waves", wind: "Wind", none: "Silence" };
const MINUTES = [1, 3, 5, 10, 20];
// Seconds of breathing in, holding and breathing out.
const BREATH = [["Breathe in", 4.5, 1], ["Hold", 1.5, 1], ["Breathe out", 6, 0.72]];

const between = (a, b) => a + Math.random() * (b - a);
const pick = list => list[Math.floor(Math.random() * list.length)];

class Sound {
  constructor() {
    this.context = new AudioContext();
    this.out = this.context.createGain();
    this.out.gain.value = 0;
    this.out.connect(this.context.destination);
    this.room = this.context.createConvolver();
    this.room.buffer = this.hall();
    this.room.connect(this.out);
    this.stops = [];
  }

  /** The echo of a large, soft room. */
  hall() {
    const { sampleRate } = this.context, length = 5 * sampleRate;
    const buffer = this.context.createBuffer(2, length, sampleRate);
    for (let side = 0; side < 2; side++) {
      const data = buffer.getChannelData(side);
      let last = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        last += ((Math.random() * 2 - 1) - last) * (0.55 - 0.45 * t); // the treble goes first
        data[i] = last * (1 - t) ** 3.2 * Math.min(1, i / 900);
      }
    }
    return buffer;
  }

  /** Endless noise; a higher `smooth` is deeper. */
  noise(smooth, seconds = 11) {
    const { sampleRate } = this.context, length = Math.floor(seconds * sampleRate), blend = sampleRate;
    const buffer = this.context.createBuffer(2, length, sampleRate);
    for (let side = 0; side < 2; side++) {
      const raw = new Float32Array(length + blend);
      let last = 0;
      for (let i = 0; i < raw.length; i++) {
        last += ((Math.random() * 2 - 1) - last) * (1 - smooth);
        raw[i] = last;
      }
      const scale = 0.3 / Math.sqrt(raw.reduce((sum, v) => sum + v * v, 0) / raw.length);
      const data = buffer.getChannelData(side);
      for (let i = 0; i < length; i++) {
        const k = i < blend ? i / blend : 1; // the end runs into the beginning
        data[i] = (raw[i] * Math.sqrt(k) + (k < 1 ? raw[length + i] * Math.sqrt(1 - k) : 0)) * scale;
      }
    }
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start();
    this.stops.push(() => source.stop());
    return source;
  }

  filter(type, frequency, Q = 0.5) {
    return new BiquadFilterNode(this.context, { type, frequency, Q });
  }

  gain(value) {
    return new GainNode(this.context, { gain: value });
  }

  /** Calls `next` again and again; it returns the seconds until its next call. */
  every(next) {
    let timer;
    const run = () => { timer = setTimeout(run, next(this.context.currentTime + 0.15) * 1000); };
    run();
    this.stops.push(() => clearTimeout(timer));
  }

  rain() {
    const body = this.gain(0.5);
    this.noise(0.35).connect(this.filter("highpass", 700)).connect(this.filter("lowpass", 6500)).connect(body).connect(this.out);
    this.noise(0.97).connect(this.gain(0.35)).connect(this.out);
    this.every(at => { // single drops, near and far
      const drop = this.context.createOscillator(), level = this.gain(0), side = new StereoPannerNode(this.context, { pan: between(-0.9, 0.9) });
      const pitch = between(900, 3200);
      drop.frequency.setValueAtTime(pitch, at);
      drop.frequency.exponentialRampToValueAtTime(pitch * between(1.1, 1.5), at + 0.05);
      level.gain.setValueAtTime(between(0.004, 0.028), at);
      level.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
      drop.connect(level).connect(side).connect(this.out);
      side.connect(this.room);
      drop.start(at);
      drop.stop(at + 0.1);
      return between(0.03, 0.22);
    });
  }

  waves() {
    this.noise(0.985).connect(this.gain(0.35)).connect(this.out);
    for (const pan of [-0.45, 0.45]) {
      const colour = this.filter("lowpass", 350), level = this.gain(0.04), side = new StereoPannerNode(this.context, { pan });
      this.noise(0.75).connect(colour).connect(level).connect(side).connect(this.out);
      this.every(at => {
        const rise = between(3, 4.5), fall = between(5, 8), high = between(0.45, 0.85);
        level.gain.setTargetAtTime(high, at, rise / 3);
        colour.frequency.setTargetAtTime(between(1500, 2800), at, rise / 2.4);
        level.gain.setTargetAtTime(0.05, at + rise, fall / 3);
        colour.frequency.setTargetAtTime(320, at + rise, fall / 3.4);
        return rise + fall;
      });
    }
  }

  wind() {
    for (const [pan, low] of [[-0.5, 260], [0.5, 380]]) {
      const colour = this.filter("bandpass", low, 0.9), level = this.gain(0.25), side = new StereoPannerNode(this.context, { pan });
      this.noise(0.9).connect(colour).connect(level).connect(side).connect(this.out);
      this.every(at => {
        const seconds = between(3, 7);
        colour.frequency.setTargetAtTime(low * between(0.7, 2.1), at, seconds / 2.5);
        level.gain.setTargetAtTime(between(0.2, 1), at, seconds / 2.5);
        return seconds;
      });
    }
  }

  /** luno's theme, slowed until it is only air: its chords, and notes from its scale now and then. */
  music() {
    const hz = note => 440 * 2 ** ((note - 69) / 12);
    const chords = [[38, 57, 62, 64, 66], [43, 55, 59, 62, 66], [47, 54, 61, 62, 66], [45, 57, 61, 64, 69], [40, 55, 59, 62, 66], [43, 55, 62, 64, 69]];
    let turn = 0;
    this.every(at => {
      const seconds = 13;
      for (const [i, note] of chords[turn++ % chords.length].entries()) {
        const colour = this.filter("lowpass", 300, 0.3), level = this.gain(0), side = new StereoPannerNode(this.context, { pan: i ? (i - 2.5) * 0.35 : 0 });
        for (const detune of i ? [-6, 5] : [0]) {
          const voice = new OscillatorNode(this.context, { type: i ? "sawtooth" : "sine", frequency: hz(note), detune });
          voice.connect(colour);
          voice.start(at);
          voice.stop(at + seconds + 9);
        }
        colour.frequency.setTargetAtTime(i ? 850 : 300, at, 3);
        colour.frequency.setTargetAtTime(260, at + seconds * 0.6, 4);
        level.gain.setTargetAtTime(i ? 0.062 : 0.05, at, 2.4);
        level.gain.setTargetAtTime(0, at + seconds - 1, 2.2);
        colour.connect(level).connect(side).connect(this.out);
        side.connect(this.room);
      }
      return seconds;
    });
    this.every(at => {
      const note = pick([62, 64, 66, 69, 71, 74, 76, 78, 81]), loud = between(0.07, 0.15), side = new StereoPannerNode(this.context, { pan: between(-0.5, 0.5) });
      for (const [times, part, fade] of [[1, 1, 1.3], [2, 0.28, 0.7], [3, 0.08, 0.4]]) {
        const voice = new OscillatorNode(this.context, { frequency: hz(note) * times }), level = this.gain(0);
        level.gain.setTargetAtTime(loud * part, at, 0.006);
        level.gain.setTargetAtTime(0, at + 0.03, fade);
        voice.connect(level).connect(side);
        voice.start(at);
        voice.stop(at + 8);
      }
      side.connect(this.gain(0.6)).connect(this.out);
      side.connect(this.room);
      return pick([1.5, 2.25, 3, 3, 4.5, 6]);
    });
    this.noise(0.97).connect(this.gain(0.045)).connect(this.out);
  }

  /** One soft bell, at the end. */
  bell() {
    const at = this.context.currentTime + 0.05;
    for (const [frequency, part, fade] of [[587.33, 1, 1.4], [880, 0.4, 1], [1174.7, 0.22, 0.6]]) {
      const voice = new OscillatorNode(this.context, { frequency }), level = this.gain(0);
      level.gain.setTargetAtTime(0.12 * part, at, 0.004);
      level.gain.setTargetAtTime(0, at + 0.03, fade);
      voice.connect(level).connect(this.out);
      level.connect(this.room);
      voice.start(at);
      voice.stop(at + 8);
    }
  }

  volume(value, seconds = 0.2) {
    this.out.gain.setTargetAtTime(value ** 2, this.context.currentTime, seconds);
  }

  async end(seconds = 1) {
    this.volume(0, seconds / 3);
    await new Promise(resolve => setTimeout(resolve, seconds * 1000));
    this.stops.forEach(stop => stop());
    await this.context.close();
  }
}

const saved = name => Services.prefs.getStringPref(`luno.break.${name}`, "");
const save = (name, value) => Services.prefs.setStringPref(`luno.break.${name}`, String(value));

document.body.style.setProperty("--luno-blur", `${Services.prefs.getIntPref("luno.newtab.blur", 6)}px`);

let sound = null;
let running = null;
let kind = saved("sound") in SOUNDS ? saved("sound") : "music";
let minutes = MINUTES.includes(+saved("minutes")) ? +saved("minutes") : 3;
$("volume").value = saved("volume") || 70;

function choices(group, options, chosen, choose) {
  for (const [value, text] of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.dataset.value = value;
    button.setAttribute("aria-pressed", String(value) == String(chosen));
    button.addEventListener("click", () => {
      for (const other of group.children) {
        other.setAttribute("aria-pressed", other == button);
      }
      choose(value);
    });
    group.append(button);
  }
}

function play() {
  sound?.end();
  sound = null;
  if (kind != "none") {
    sound = new Sound();
    sound[kind]();
    sound.volume($("volume").value / 100, 1.2);
  }
}

choices($("sounds"), Object.entries(SOUNDS), kind, value => {
  kind = value;
  save("sound", value);
  if (running) {
    play();
  }
});
choices($("minutes"), MINUTES.map(n => [n, `${n} min`]), minutes, value => {
  minutes = value;
  save("minutes", value);
  if (running) {
    running.end = running.start + minutes * 60000;
  }
});
$("volume").addEventListener("input", () => {
  sound?.volume($("volume").value / 100);
  save("volume", $("volume").value);
});

const ring = document.querySelector(".ring");
const still = matchMedia("(prefers-reduced-motion: reduce)");

function breathe(step) {
  if (!running) {
    return;
  }
  const [text, seconds, size] = BREATH[step];
  $("say").textContent = text;
  if (!still.matches) {
    ring.animate({ transform: `scale(${size})` }, { duration: seconds * 1000, easing: "cubic-bezier(.45,.05,.4,1)", fill: "forwards" });
  }
  running.breath = setTimeout(breathe, seconds * 1000, (step + 1) % BREATH.length);
}

function tick() {
  const left = Math.ceil((running.end - Date.now()) / 1000);
  if (left <= 0) {
    stop(true);
    return;
  }
  $("left").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

function start() {
  const now = Date.now();
  running = { start: now, end: now + minutes * 60000, clock: setInterval(tick, 250) };
  document.body.classList.add("running");
  $("start").textContent = "Stop";
  play();
  tick();
  breathe(0);
}

function stop(finished) {
  clearInterval(running.clock);
  clearTimeout(running.breath);
  running = null;
  document.body.classList.remove("running");
  ring.animate({ transform: "scale(.72)" }, { duration: 1500, easing: "ease-out", fill: "forwards" });
  $("start").textContent = "Start";
  $("say").textContent = finished ? "Welcome back" : "Lull";
  $("left").textContent = "";
  if (finished) {
    sound?.bell();
  }
  sound?.end(finished ? 6 : 1.5);
  sound = null;
}

$("start").addEventListener("click", () => (running ? stop(false) : start()));
document.addEventListener("keydown", event => {
  if (event.key == "Escape" && running) {
    stop(false);
  }
});
