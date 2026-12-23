// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
//
// luno's launch film, flat and drawn with canvas. One light rises on a dark screen, becomes luno, and
// luno becomes the logo of a new tab; from there the camera stays with the real browser (the pictures
// of capture.py). Everything is counted in beats of the music, three to a bar: see cut.py.
"use strict";

const Trailer = (() => {
  const BEAT = 60 / 71.96, DURATION = 48;
  const clamp = v => Math.min(1, Math.max(0, v));
  const mix = (a, b, x) => a + (b - a) * x;
  const at = (a, b, t) => clamp((t - a) / (b - a));
  /** Slow, quick, slow. */
  const io = (a, b, t) => { const x = at(a, b, t); return x < .5 ? 16 * x ** 5 : 1 - (2 - 2 * x) ** 5 / 2; };
  /** Arrives fast and settles. */
  const out = (a, b, t) => 1 - (1 - at(a, b, t)) ** 5;
  const smooth = (a, b, t) => { const x = at(a, b, t); return x * x * (3 - 2 * x); };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join()},${a})`;
  const blend = (a, b, x) => "#" + [1, 3, 5].map(i => Math.round(mix(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), x)).toString(16).padStart(2, "0")).join("");

  const INK = "#05070d", BLUE = "#4aa3ff";
  const LUNO = { x: 1666 / 2880, y: 550 / 1800, r: 220 / 2880 }; // the logo in the picture of a new tab
  const SPACES = [["Home.", "space-home", "#2f86e6"], ["Travel.", "space-travel", "#e0703f"], ["Study.", "space-study", "#1f9c86"], ["Weekend.", "space-weekend", "#7a62dc"]];
  const COLOURS = [["colours", "#5fb0ff"], ["colours-1", "#f08fb8"], ["colours-3", "#f25e6b"], ["colours-4", "#ff8558"], ["colours-5", "#f8d558"], ["colours-6", "#34e895"], ["colours-7", "#5fc3d8"]];
  const NOTCH = 185 / 1920; // how much of the width of the Mac's screen its notch is
  const WORDMARK = "M4 2V34 M16 14V24A10 10 0 0 0 36 24V14 M48 34V24A10 10 0 0 1 68 24V34 M80 24A10 10 0 1 0 100 24A10 10 0 1 0 80 24";

  function create(c, logo, pictures, drawings) {
    const icons = Object.fromEntries(Object.entries(drawings).map(([name, d]) => [name, new Path2D(d)]));
    const shape = new Path2D(logo), word = new Path2D(WORDMARK);
    let u, w, h, t;

    const fill = colour => { c.fillStyle = colour; c.fillRect(0, 0, w, h); };
    const glow = (x, y, r, colour, a) => {
      if (a <= 0) return;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, rgba(colour, a * (1 - smooth(0, 1, i / 8))));
      fill(g);
    };

    function luno(x, y, r, { night = 0, alpha = 1, turn = 0 } = {}) {
      if (alpha <= 0) return;
      c.save();
      c.globalAlpha = alpha;
      c.translate(x, y);
      c.rotate(turn);
      c.scale(r / 44, r / 44);
      c.translate(-50, -50);
      c.fillStyle = blend("#ffffff", "#16245c", night);
      c.beginPath();
      c.arc(50, 50, 43.4, 0, 7);
      c.fill();
      const blue = c.createLinearGradient(22, 12, 76, 92);
      blue.addColorStop(0, blend("#4aa3ff", "#a9d8ff", night));
      blue.addColorStop(1, blend("#1b2f86", "#4a86ee", night));
      c.fillStyle = blue;
      c.fill(shape, "evenodd");
      c.restore();
    }

    function wordmark(x, y, size, alpha, colour = "#ffffff") {
      if (alpha <= 0) return;
      c.save();
      c.globalAlpha = alpha;
      c.translate(x - 52 * size, y - 18 * size);
      c.scale(size, size);
      c.strokeStyle = colour;
      c.lineWidth = 7;
      c.lineCap = c.lineJoin = "round";
      c.stroke(word);
      c.restore();
    }

    /** Words rise into place one after another, and leave together. */
    function say(words, x, y, size, from, to, { align = "center", colour = "#ffffff", weight = 650, step = .16 } = {}) {
      if (t < from || t > to) return;
      const leave = smooth(to - .45, to, t);
      c.save();
      c.font = `${weight} ${size * u}px luno`;
      c.letterSpacing = `${-.032 * size * u}px`;
      c.textAlign = "left";
      const parts = words.split(" "), space = c.measureText(" ").width, wide = parts.map(p => c.measureText(p).width);
      const all = wide.reduce((a, b) => a + b) + space * (parts.length - 1);
      let left = x * u - (align == "center" ? all / 2 : align == "right" ? all : 0);
      parts.forEach((part, i) => {
        const p = out(from + i * step, from + i * step + 1.1, t);
        c.globalAlpha = clamp(p * 1.4) * (1 - leave);
        c.fillStyle = colour;
        c.fillText(part, left, y * u + (1 - p) * size * .55 * u - leave * 14 * u);
        left += wide[i] + space;
      });
      c.restore();
    }

    /** A picture of the browser: the point (fx, fy) of it stands at (x, y), and it is `wide` across. */
    function screen(name, { x = 960, y = 540, wide = 1300, fx = .5, fy = .5, alpha = 1, lit = "#4aa3ff", shine = 0, frame = true, over = false } = {}) {
      if (alpha <= 0) return;
      const picture = pictures(name), W = wide * u, H = W * (picture ? picture.height / picture.width : .625), l = x * u - fx * W, top = y * u - fy * H;
      if (l > w || l + W < 0 || top > h || top + H < 0) return;
      c.save();
      c.globalAlpha = alpha;
      c.beginPath();
      c.roundRect(l, top, W, H, frame ? 18 * u * W / (1300 * u) : 0);
      if (frame && !over) {
        c.shadowColor = rgba(lit, .38 * alpha);
        c.shadowBlur = 130 * u;
        c.fillStyle = "#10141f";
        c.fill();
        c.shadowColor = "transparent";
      }
      c.save();
      c.clip();
      c.imageSmoothingQuality = "high";
      if (picture) c.drawImage(picture, l, top, W, H);
      if (shine > 0 && shine < 1) { // light passes over the glass
        const s = l + mix(-.4, 1.4, shine) * W, g = c.createLinearGradient(s - .16 * W, top, s + .16 * W, top + .12 * W);
        g.addColorStop(0, "rgba(255,255,255,0)");
        g.addColorStop(.5, "rgba(255,255,255,.34)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(l, top, W, H);
      }
      c.restore();
      if (frame) {
        c.lineWidth = 1.5 * u;
        c.strokeStyle = "rgba(255,255,255,.22)";
        c.stroke();
      }
      c.restore();
    }

    /** The edge of a dark sun. `sweep` is how far round the light has come from below. */
    function eclipse(x, y, r, sweep, a) {
      if (a <= 0) return;
      glow(x * u, (y + r * .55 * (1 - sweep)) * u, r * 2.5 * u, "#2f7fe8", .5 * a * mix(.55, 1, sweep));
      c.save();
      c.fillStyle = INK;
      c.beginPath();
      c.arc(x * u, y * u, r * u, 0, 7);
      c.fill();
      const reach = mix(.35, Math.PI, sweep);
      for (const [width, alpha] of [[34, .05], [18, .10], [8, .28], [2.6, 1]]) {
        for (let i = 0; i < 90; i++) { // brightest below, gone at the ends
          const one = i / 90, bright = Math.pow(Math.cos(one * Math.PI / 2), mix(1.2, .15, sweep));
          c.strokeStyle = `rgba(${mix(120, 235, bright)},${mix(180, 245, bright)},255,${a * alpha * bright})`;
          c.lineWidth = width * u;
          for (const side of [-1, 1]) {
            c.beginPath();
            const from = Math.PI / 2 + side * one * reach, to = Math.PI / 2 + side * (one + 1 / 90) * reach;
            c.arc(x * u, y * u, r * u, Math.min(from, to), Math.max(from, to) + .002);
            c.stroke();
          }
        }
      }
      c.restore();
    }

    /** The lower part goes dark, for words to stand on. */
    const stage = () => {
      const g = c.createLinearGradient(0, h * .48, 0, h * .75);
      for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, rgba(INK, smooth(0, 1, i / 8)));
      fill(g);
    };
    const dark = (colour, a = .30, y = 1.02) => { fill(INK); glow(w / 2, y * h, 1250 * u, colour, a); };

    // ---- 0: the promise ----
    function promise() {
      fill(INK);
      const flare = io(5.5, 6.4, t);
      eclipse(960, 540, mix(400, 380, at(0, 6, t)), mix(.02, .22, smooth(.2, 5.6, t)) + .78 * flare, smooth(.1, 2.2, t));
      say("The internet is loud.", 960, 562, 82, .7, 3.2);
      say("Your browser", 960, 516, 82, 3.4, 5.9);
      say("doesn’t have to be.", 960, 612, 82, 3.6, 5.9);
    }

    // ---- 6: luno, and into the new tab ----
    function reveal() {
      const grow = out(6, 7.3, t), toTab = io(8.6, 9.7, t), back = io(9.6, 12, t);
      const r = mix(205, 230, at(6, 9.6, t)), wide = mix(r / LUNO.r, 1240, back);
      if (back < 1 || t < 14) dark("#2f86e6", .42 * back);
      const drift = 1 + .018 * at(12, 14.4, t);
      if (toTab > 0) screen("newtab-day", { x: 960, y: mix(500, 634, back), wide: wide * drift, fx: mix(LUNO.x, .5, back), fy: mix(LUNO.y, .5, back),
        frame: back > 0, shine: at(11, 13, t) });
      if (toTab < 1) { // daylight, until the real sky has taken its place
        c.save();
        c.globalAlpha = 1 - toTab;
        const sky = c.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, "#3f92ef");
        sky.addColorStop(1, "#bfe0fd");
        c.fillStyle = sky;
        c.beginPath();
        c.arc(w / 2, h / 2, mix(380, 1180, grow) * u, 0, 7);
        c.fill();
        c.restore();
      }
      if (back <= 0) luno(960 * u, 500 * u, r * u * mix(1.9, 1, grow), { alpha: smooth(6, 6.3, t) });
      wordmark(960 * u, (822 + 30 * (1 - out(6.7, 7.7, t))) * u, 2.5 * u, smooth(6.7, 7.3, t) * (1 - smooth(8.3, 8.9, t)));
      say("Every new tab opens on the sky.", 960, 150, 78, 11.2, 14.1);
    }

    // ---- 14: type, and be there ----
    function typing() {
      const n = t < 14.75 ? "search-2" : t < 15.25 ? "search-4" : "search-5";
      const arrive = io(16.1, 16.9, t), push = at(14, 16.2, t);
      fill(INK);
      screen(n, { wide: mix(3050, 3180, push), x: 620, y: 420, fx: .245, fy: .362, frame: false });
      if (arrive > 0) screen("arrived", { wide: mix(2900, 1980, arrive), x: 960, y: 540, fx: mix(.55, .5, arrive), fy: mix(.3, .5, arrive), frame: false, alpha: smooth(16.05, 16.4, t) });
      stage();
      say("Just type.", 120, 960, 132, 14.1, 16.3, { align: "left" });
      say("You’re there.", 120, 960, 132, 16.3, 18.3, { align: "left" });
    }

    // ---- 18: a rest, before the music opens ----
    function rest() {
      fill(INK);
      glow(w / 2, h * 1.15, 1000 * u, "#2f86e6", .3 * smooth(18, 20.5, t));
      say("A place for everything.", 960, 572, 104, 18.3, 21.1, { step: .3 });
    }

    // ---- 21: Spaces ----
    function spaces() {
      const i = Math.min(3, Math.floor((t - 21) / 2)), from = 21 + i * 2, [name, picture, colour] = SPACES[i];
      const p = out(from, from + 1.1, t), wall = io(28.7, 29.9, t);
      const paint = k => {
        const g = c.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, blend(k, "#000000", .18));
        g.addColorStop(1, blend(k, "#000000", .55));
        fill(g);
      };
      if (wall < 1) {
        paint(i ? SPACES[i - 1][2] : INK);
        if (i) screen(SPACES[i - 1][1], { wide: 1500, x: 674 - 500 * p, y: 200, fx: 0, fy: 0, lit: "#000000" });
        c.save(); // the next colour comes across with its window
        c.beginPath();
        c.rect(mix(w, 0, p), 0, w, h);
        c.clip();
        paint(colour);
        c.restore();
        screen(picture, { wide: 1500, x: 700 + (1 - p) * 1400 - 26 * at(from, from + 2, t), y: 200, fx: 0, fy: 0, lit: "#000000" });
        say(name, 80, 592, 112, from + .12, i == 3 ? 28.95 : from + 2.02, { align: "left", weight: 700 });
      }
      if (wall > 0) {
        c.save();
        c.globalAlpha = wall;
        dark("#4b6fe0", .45);
        c.restore();
        SPACES.forEach(([, name, lit], k) => {
          const q = out(28.8 + k * .14, 30.3 + k * .14, t);
          screen(name, { wide: 780, x: 960 + (k - 1.5) * 590 - 34 * at(29, 33, t) + 17, y: 640 + (1 - q) * 700 + (k % 2 ? 36 : -14), lit });
        });
        say("Spaces.", 960, 178, 128, 29.6, 33.05);
        say("One for every part of your life.", 960, 262, 52, 30.1, 33.05, { weight: 500, colour: "#c5d3ee", step: .08 });
      }
    }

    // ---- 33: ads ----
    function ads() {
      fill(INK);
      glow(w / 2, h / 2, 900 * u, "#2f86e6", .22);
      const roll = io(33.5, 34.7, t), x = mix(-320, 2240, roll), r = 230;
      const big = (words, from, colour) => {
        const p = out(from, from + 1, t);
        c.font = `750 ${430 * u}px luno`;
        c.letterSpacing = `${-20 * u}px`;
        c.textAlign = "center";
        c.fillStyle = colour;
        c.globalAlpha = clamp(p * 1.5) * (1 - smooth(35.7, 36.05, t));
        c.fillText(words, w / 2, (660 + 70 * (1 - p)) * u);
        c.globalAlpha = 1;
      };
      c.save(); // luno rolls through the word and leaves another behind it
      c.beginPath();
      c.rect(x * u, 0, w * 2, h);
      c.clip();
      big("Ads.", 33, "#ffffff");
      c.restore();
      c.save();
      c.beginPath();
      c.rect(-w, 0, w + x * u, h);
      c.clip();
      big("Gone.", 32, BLUE);
      c.restore();
      if (roll > 0 && roll < 1) luno(x * u, 540 * u, r * u, { turn: (x - 960) / r });
      say("uBlock Origin, built in from the start.", 960, 862, 54, 34.4, 36.05, { weight: 500, colour: "#c5d3ee", step: .07 });
    }

    // ---- 36: colour ----
    function colour() {
      const x = Math.max(0, (t - 36.5) / .36), i = Math.min(COLOURS.length - 1, Math.floor(x)), k = i ? out(0, 1, x - i) : 1;
      const lit = blend(COLOURS[Math.max(0, i - 1)][1], COLOURS[i][1], k), come = out(36, 37.2, t), wide = mix(1560, 1660, at(36, 39, t));
      fill(INK);
      glow(w * .62, h * .6, 1300 * u, lit, .62);
      const place = { wide, x: 610 + 260 * (1 - come), y: 150, fx: 0, fy: 0, lit };
      screen(COLOURS[Math.max(0, i - 1)][0], place);
      if (i) screen(COLOURS[i][0], { ...place, alpha: k, over: true });
      ["Make", "it", "yours."].forEach((words, n) => {
        say(words, 100, 480 + n * 150, 150, 36.1 + n * .2, 39.4, { align: "left", weight: 700, colour: n == 2 ? blend(lit, "#ffffff", .25) : "#ffffff" });
      });
    }

    // ---- 39: the island, at the top of the screen ----
    // The screens are photographs of real desktops (desktop.py). The laptop and its notch are drawn.
    const LID = 14 / 1600, TALL = 9 / 16;
    function laptop(x, y, wide, open, under = "mac-music", over = "mac-open") {
      const W = wide * u, H = W * TALL, l = x * u - W / 2, top = y * u - H / 2, b = W * LID;
      c.save();
      c.shadowColor = "rgba(74,163,255,.30)";
      c.shadowBlur = 130 * u;
      c.fillStyle = "#0a0b0e";
      c.beginPath();
      c.roundRect(l - b, top - b, W + 2 * b, H + 2.2 * b, [b * 1.9, b * 1.9, 0, 0]);
      c.fill();
      c.shadowColor = "transparent";
      c.lineWidth = W * .0016;
      c.strokeStyle = "#8d949f";
      c.stroke();
      c.restore();
      screen(under, { x, y, wide, frame: false });
      screen(over, { x, y, wide, frame: false, alpha: open });
      // the notch: glass-black, with the lens of the camera in it
      const nw = W * NOTCH, nh = nw * .173, r = nw * .054;
      c.save();
      c.fillStyle = "#000";
      c.beginPath();
      c.roundRect(x * u - nw / 2, top - b * .5, nw, nh + b * .5, [0, 0, r, r]);
      c.fill();
      const lens = nh * .16, ly = top + nh * .46;
      for (const [size, colour] of [[1, "#0d1017"], [.72, "#141c33"], [.4, "#070a12"]]) {
        c.fillStyle = colour;
        c.beginPath();
        c.arc(x * u, ly, lens * size, 0, 7);
        c.fill();
      }
      c.fillStyle = "rgba(150,185,255,.55)";
      c.beginPath();
      c.arc(x * u - lens * .3, ly - lens * .3, lens * .16, 0, 7);
      c.fill();
      // the lower half of the laptop, seen from the front
      const dw = W * 1.17, dh = W * .017, dy = top + H + b * 1.2, metal = c.createLinearGradient(0, dy, 0, dy + dh);
      for (const [at, colour] of [[0, "#f0f2f5"], [.22, "#c3c8d0"], [.55, "#a3a9b3"], [1, "#6d737e"]]) metal.addColorStop(at, colour);
      c.fillStyle = metal;
      c.beginPath();
      c.roundRect(x * u - dw / 2, dy, dw, dh, [dh * .15, dh * .15, dh * .8, dh * .8]);
      c.fill();
      c.fillStyle = "rgba(60,66,78,.5)";
      c.beginPath();
      c.roundRect(x * u - W * .07, dy, W * .14, dh * .42, [0, 0, dh * .4, dh * .4]);
      c.fill();
      c.restore();
    }

    function island() {
      const near = mix(1840, 1900, at(39, 42, t));
      dark("#2f86e6", .3, .5);
      laptop(960, 44 + near * TALL / 2, near, smooth(40.3, 40.7, t));
      stage();
      say("Halo.", 120, 890, 132, 39.3, 42.1, { align: "left", weight: 700, step: .1 });
      say("What is playing, in the notch.", 124, 972, 50, 39.8, 42.1, { align: "left", weight: 500, colour: "#c5d3ee", step: .06 });
    }

    // ---- 42: on every computer ----
    function computers() {
      const back = out(41.9, 43.6, t), aside = n => out(42.3 + n * .25, 43.9 + n * .25, t), drift = 1 + .015 * at(43, 45, t);
      dark("#2f86e6", .42, .45);
      screen("windows-open", { x: mix(-420, 400, aside(0)), y: 440, wide: 760 * drift, alpha: aside(0) });
      screen("linux-open", { x: mix(2340, 1520, aside(1)), y: 440, wide: 760 * drift, alpha: aside(1) });
      const wide = mix(1900, 900, back) * drift;
      laptop(960, mix(44 + 1900 * TALL / 2, 480, back), wide, 1);
      say("On Mac, Windows and Linux.", 960, 930, 96, 42.6, 45.3, { weight: 700, step: .12 });
    }

    // ---- 45: everything at once ----
    const TILES = [
      // column, row, columns, rows of 12 by 6; words; smaller words; picture and where to look at it, or a colour
      [0, 0, 5, 3, "Spaces", "", { picture: "space-travel", wide: 1.12, fx: 0, fy: 0 }],
      [5, 0, 4, 2, "uBlock Origin", "Built in", { from: "#24407c", to: "#101a35", icon: "tracking-protection" }],
      [9, 0, 3, 2, "Chrome extensions", "From the Web Store", { from: "#1f9c86", to: "#0c4a40", icon: "extension" }],
      [5, 2, 3, 2, "", "", { from: "#3f92ef", to: "#a9d5fc", luno: true }],
      [8, 2, 4, 2, "Terminal", "", { picture: "terminal-19", wide: 2.5, fx: .165, fy: .012, ink: "#0b1a38" }],
      [0, 3, 3, 3, "Lull", "A few quiet minutes", { picture: "break", wide: 3.0, fx: .413, fy: .41 }],
      [3, 3, 2, 3, "Aide", "AI that asks first", { from: "#5b46c8", to: "#2a2170", icon: "sparkles" }],
      [5, 4, 4, 2, "Keepsake", "What you copied", { picture: "clipboard", wide: 3.273, fx: .3473, fy: .288, deep: true }],
      [9, 4, 3, 2, "Your fonts", "", { from: "#e0703f", to: "#8f3a1c", letters: true }],
    ];
    function everything() {
      fill(INK);
      glow(w / 2, h * .5, 1200 * u, "#2f6fe0", .24);
      const leave = io(49.6, 51, t), zoom = mix(1.04, 1, out(45, 48, t)) - .012 * at(47, 51, t) + leave * .1;
      c.save();
      c.translate(w / 2, h / 2);
      c.scale(zoom, zoom);
      c.translate(-w / 2, -h / 2);
      TILES.forEach(([col, row, cols, rows, words, more, look], i) => {
        const p = out(45 + i * .13, 46.4 + i * .13, t), g = 18 * u, cell = 142 * u;
        if (p <= 0) return;
        const x = 108 * u + col * cell, y = 114 * u + row * cell + (1 - p) * 90 * u, W = cols * cell - g, H = rows * cell - g;
        c.save();
        c.globalAlpha = p * (1 - smooth(0, .7, leave));
        c.beginPath();
        c.roundRect(x, y, W, H, 26 * u);
        c.save();
        c.clip();
        if (look.picture) {
          const picture = pictures(look.picture), pw = W * look.wide, ph = pw * .625;
          c.imageSmoothingQuality = "high";
          if (picture) c.drawImage(picture, x - look.fx * pw, y - look.fy * ph, pw, ph);
          if (!look.ink) {
            const shade = c.createLinearGradient(0, y + H * (look.deep ? .2 : .45), 0, y + H * (look.deep ? .72 : 1));
            shade.addColorStop(0, "rgba(5,10,26,0)");
            shade.addColorStop(1, `rgba(5,10,26,${look.deep ? .97 : .78})`);
            c.fillStyle = shade;
            c.fillRect(x, y, W, H);
          }
        } else {
          const paint = c.createLinearGradient(x, y, x + W * .4, y + H);
          paint.addColorStop(0, look.from);
          paint.addColorStop(1, look.to);
          c.fillStyle = paint;
          c.fillRect(x, y, W, H);
        }
        c.restore();
        c.lineWidth = 1.5 * u;
        c.strokeStyle = "rgba(255,255,255,.12)";
        c.stroke();
        if (look.icon) {
          c.save();
          c.translate(x + 28 * u, y + 28 * u);
          c.scale(76 * u / 256, 76 * u / 256);
          c.fillStyle = "rgba(255,255,255,.95)";
          c.fill(icons[look.icon]);
          c.restore();
        }
        if (look.luno && !leave) luno(x + W / 2, y + H / 2, 88 * u, { alpha: c.globalAlpha });
        c.textAlign = "left";
        c.letterSpacing = `${-1 * u}px`;
        if (look.letters) {
          c.font = `700 ${128 * u}px luno`;
          c.fillStyle = "rgba(255,255,255,.95)";
          c.fillText("Aa", x + 24 * u, y + 134 * u);
        }
        c.font = `650 ${36 * u}px luno`;
        c.fillStyle = look.ink ?? "#ffffff";
        c.fillText(words, x + 28 * u, y + H - (more ? 62 : 30) * u);
        c.font = `500 ${24 * u}px luno`;
        c.fillStyle = "rgba(255,255,255,.72)";
        c.fillText(more, x + 28 * u, y + H - 28 * u);
        c.restore();
      });
      c.restore();
      if (leave) { // luno leaves its tile and becomes the moon
        glow(w / 2, 420 * u, 900 * u, "#2f7fe8", .5 * leave);
        luno(mix(960 + 62 * zoom, 960, leave) * u, mix(540 - 9 * zoom, 420, leave) * u, mix(88 * zoom, 196, leave) * u, { night: leave });
      }
    }

    // ---- 51: the name ----
    function name() {
      fill(INK);
      glow(w / 2, 420 * u, 900 * u, "#2f7fe8", .5);
      luno(960 * u, 420 * u, mix(196, 205, at(51, 57, t)) * u, { night: 1 });
      wordmark(960 * u, (742 + 24 * (1 - out(51.2, 52.4, t))) * u, 2.6 * u, smooth(51.2, 52, t));
      say("The calm browser.", 960, 872, 50, 52, 99, { weight: 550, step: .12 });
      say("Free and open source   ·   thebrowserluno.vercel.app", 960, 946, 28, 53, 99, { weight: 450, colour: "#9fb2d6", step: .04 });
    }

    const SCENES = [[0, promise], [6, reveal], [14, typing], [18, rest], [21, spaces], [33, ads], [36, colour], [39, island], [42, computers], [45, everything], [51, name]];
    /** Sets the moment and the size that everything below draws for. */
    const begin = (moment, width, height) => { [t, w, h, u] = [moment, width, height, height / 1080]; };
    const film = (seconds, width, height) => {
      begin(seconds / BEAT, width, height);
      c.globalAlpha = 1;
      SCENES.findLast(([from]) => t >= from)[1]();
      const black = Math.max(1 - smooth(0, .8, t), smooth(56.4, 57.4, t));
      if (black > 0) fill(`rgba(0,0,0,${black})`);
    };
    film.tools = { begin, fill, glow, luno, wordmark, say, screen, laptop, icons, pictures }; // for ad.js
    return film;
  }
  return { create, DURATION, BEAT, maths: { clamp, mix, at, io, out, smooth, rgba, blend } };
})();
