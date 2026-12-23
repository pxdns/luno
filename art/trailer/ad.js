// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
//
// luno's advert, cut to a song with drops. ad_music.py finds the beat and writes what is needed here:
// the drops, the length of a bar, and how loud the bass and 32 bands are in every frame. Every cut
// falls on the first beat of a bar and every big word on its snare, half a bar later.
"use strict";

const Ad = (() => {
  const { clamp, mix, at, io, out, smooth, rgba, blend } = Trailer.maths;
  const INK = "#05070d", BLUE = "#4aa3ff", PALE = "#c5d3ee";
  const SPACES = [["Home", "space-home", "#2f86e6"], ["Travel", "space-travel", "#e0703f"], ["Study", "space-study", "#1f9c86"], ["Weekend", "space-weekend", "#7a62dc"]];
  const COLOURS = [["colours", "#4a9cf5"], ["colours-1", "#ec7fae"], ["colours-3", "#ea4d5d"], ["colours-4", "#fb7440"], ["colours-5", "#e9bd2f"], ["colours-6", "#1fc77c"], ["colours-7", "#3fa9c2"], ["colours", "#4a9cf5"]];
  const LOUD = ["#ff3b5c", "#ffb400", "#7b2ff7", "#00c46a", "#ff6a00", "#0aa5ff"];
  const TERMINAL = { x: 500 / 2880, y: 50 / 1800 }; // where its first letter stands in the picture
  // Things that get in the way: what they say, where, and how big.
  const NOISE = [["Accept all cookies?", 500, 330, 520], ["Allow notifications?", 1360, 260, 480], ["Subscribe now!", 960, 610, 560], ["Rate us!", 330, 770, 400], ["Your trial ends today", 1500, 720, 540],
    ["Watch this ad first", 760, 200, 500], ["Join our newsletter", 1180, 890, 560], ["Update required", 250, 500, 460], ["Enable location?", 1660, 480, 460], ["Don’t go!", 940, 420, 620], ["Sign in to continue", 560, 900, 520],
    ["One time offer", 1350, 520, 600], ["Turn off your ad blocker", 860, 740, 680]];
  const ADS = [[300, 250, 430, 300, "SALE"], [1520, 230, 520, 220, "BUY NOW"], [960, 520, 700, 420, "AD"], [380, 760, 520, 330, "-70%"], [1540, 700, 460, 460, "WIN"], [900, 930, 900, 170, "SPONSORED"], [1000, 140, 760, 170, "CLICK HERE"], [640, 480, 420, 360, "AD"], [1300, 420, 480, 280, "HOT"], [1180, 800, 420, 280, "NEW"]];

  function create(c, logo, pictures, drawings, music) {
    const base = Trailer.create(c, logo, pictures, drawings), { begin, fill, glow, luno, wordmark, say, screen, laptop } = base.tools;
    const icons = Object.entries(drawings).filter(([name]) => name.startsWith("spaces/")).map(([, d]) => new Path2D(d));
    const icon = Object.fromEntries(Object.entries(drawings).map(([name, d]) => [name, new Path2D(d)]));
    const P = music.bar, L = P * 8, D = music.drop, Q = P * 4;
    let t, w, h, u, b; // seconds, size, and bars since the scene began
    const frame = () => Math.min(music.bass.length - 1, Math.max(0, Math.floor(t * 60)));
    const bass = () => music.bass[frame()];
    /** 1 at the hit, then gone. */
    const hit = (from, fall = 9) => t < from ? 0 : Math.exp(-fall * (t - from));
    const beat = n => ((b % n) + n) % n * P; // seconds since the last of every n bars

    // ---- what the scenes are made of ----
    function font(size, weight = 800, family = "luno") {
      c.font = `${weight} ${size * u}px ${family}`;
      c.letterSpacing = `${-.04 * size * u}px`;
    }
    /** A word thrown at the screen: big, then in place, with a small kick on the bass. */
    function slam(words, x, y, size, from, to, { colour = "#ffffff", align = "center", big = 1.9, weight = 800 } = {}) {
      if (b < from || b > to) return;
      const p = out(0, .34, (b - from) * P), leave = smooth(to - .10, to, b);
      c.save();
      font(size, weight);
      c.textAlign = align;
      c.textBaseline = "middle";
      c.globalAlpha = clamp((b - from) * P / .05) * (1 - leave);
      c.fillStyle = colour;
      c.translate(x * u, y * u);
      const s = mix(big, 1, p) * (1 + .02 * at(from, to, b)) + leave * .12;
      c.scale(s, s);
      c.fillText(words, 0, 0);
      c.restore();
    }
    function small(words, x, y, size, from, to, { align = "center", colour = PALE } = {}) {
      if (b < from || b > to) return;
      const p = out(0, .4, (b - from) * P);
      c.save();
      font(size, 550);
      c.letterSpacing = `${-.02 * size * u}px`;
      c.textAlign = align;
      c.textBaseline = "middle";
      c.globalAlpha = p * (1 - smooth(to - .10, to, b));
      c.fillStyle = colour;
      c.fillText(words, x * u, (y + 26 * (1 - p)) * u);
      c.restore();
    }
    /** The whole picture jumps a little on a hit. */
    function camera(amount, draw, x = 960, y = 540, turn = 0) {
      c.save();
      c.translate(x * u, y * u);
      c.scale(1 + amount, 1 + amount);
      c.rotate(turn);
      c.translate(-x * u, -y * u);
      draw();
      c.restore();
    }
    const flash = (a, colour = "#ffffff") => { if (a > .004) { c.globalAlpha = 1; fill(rgba(colour, Math.min(1, a))); } };
    const paint = (k, deep = .5) => {
      const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, blend(k, "#000000", .06));
      g.addColorStop(1, blend(k, "#000000", deep));
      fill(g);
    };
    const shade = (side = "left", a = .92) => {
      const g = side == "left" ? c.createLinearGradient(0, 0, w * .62, 0) : c.createLinearGradient(0, h, 0, h * .42);
      for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, rgba(INK, a * (1 - smooth(0, 1, i / 8))));
      fill(g);
    };
    function ring(x, y, r, width, a, colour = "#ffffff") {
      if (a <= 0) return;
      c.save();
      c.globalAlpha = a;
      c.strokeStyle = colour;
      c.lineWidth = width * u;
      c.beginPath();
      c.arc(x * u, y * u, r * u, 0, 7);
      c.stroke();
      c.restore();
    }
    /** The song itself, as bars. */
    function bars(y, tall, a, colour = BLUE, from = 0, to = 1920) {
      const all = music.bands[frame()], n = all.length, step = (to - from) / n;
      c.save();
      c.globalAlpha = a;
      c.fillStyle = colour;
      all.forEach((v, i) => {
        const high = Math.max(8, v * v * tall);
        c.beginPath();
        c.roundRect((from + (i + .19) * step) * u, (y - high / 2) * u, step * .62 * u, high * u, step * .31 * u);
        c.fill();
      });
      c.restore();
    }
    function sky() {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#2f83ea");
      g.addColorStop(1, "#bfe0fd");
      fill(g);
    }
    function glyph(path, x, y, size, colour, a = 1, box = 256) {
      if (a <= 0) return;
      c.save();
      c.globalAlpha *= a;
      c.translate(x * u, y * u);
      c.scale(size * u / box, size * u / box);
      c.translate(-box / 2, -box / 2);
      c.fillStyle = colour;
      c.fill(path, "evenodd");
      c.restore();
    }
    function popup([words, x, y, wide], p, away = 0, i = 0) {
      if (p <= 0) return;
      const s = mix(.55, 1, p) * (1 - away), high = wide * .44, X = mix(x, 960, away), Y = mix(y, 540, away);
      if (s < .01) return;
      c.save();
      c.translate(X * u, Y * u);
      c.rotate(away * (i % 2 ? 2.4 : -2.4));
      c.scale(s * u, s * u);
      c.globalAlpha = clamp(p * 3);
      c.shadowColor = "rgba(0,0,0,.55)";
      c.shadowBlur = 44 * u;
      c.shadowOffsetY = 14 * u;
      c.fillStyle = "#eceef2";
      c.beginPath();
      c.roundRect(-wide / 2, -high / 2, wide, high, 22);
      c.fill();
      c.shadowColor = "transparent";
      c.fillStyle = "#c9cdd6";
      c.fillRect(-wide / 2 + 30, 8, wide * .62, 12);
      c.fillRect(-wide / 2 + 30, 32, wide * .46, 12);
      c.fillStyle = "#1c2230";
      c.font = `750 ${wide * .073}px luno`;
      c.letterSpacing = "-1px";
      c.textAlign = "left";
      c.fillText(words, -wide / 2 + 30, -high / 2 + 66);
      c.fillStyle = LOUD[i % LOUD.length];
      c.beginPath();
      c.roundRect(wide / 2 - 164, high / 2 - 74, 136, 50, 12);
      c.fill();
      c.fillStyle = "#ffffff";
      c.font = "750 25px luno";
      c.textAlign = "center";
      c.fillText("OK", wide / 2 - 96, high / 2 - 40);
      c.strokeStyle = "#8d94a3";
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(wide / 2 - 50, -high / 2 + 28); c.lineTo(wide / 2 - 30, -high / 2 + 48);
      c.moveTo(wide / 2 - 30, -high / 2 + 28); c.lineTo(wide / 2 - 50, -high / 2 + 48);
      c.stroke();
      c.restore();
    }
    function ad([x, y, wide, high, words], i, p, gone) {
      if (p <= 0) return;
      const dx = x - 960, dy = y - 540, far = Math.hypot(dx, dy) + 80, push = 1900 * gone;
      c.save();
      c.globalAlpha = clamp(p * 3) * (1 - smooth(.6, 1, gone));
      c.translate((x + dx / far * push) * u, (y + dy / far * push + 500 * gone * gone) * u);
      c.rotate(gone * (i % 2 ? 1.6 : -1.6));
      const s = mix(1.7, 1, out(0, 1, p)) * u;
      c.scale(s, s);
      c.shadowColor = "rgba(0,0,0,.45)";
      c.shadowBlur = 34 * u;
      c.fillStyle = LOUD[i % LOUD.length];
      c.beginPath();
      c.roundRect(-wide / 2, -high / 2, wide, high, 14);
      c.fill();
      c.shadowColor = "transparent";
      const size = Math.min(high * .56, wide / words.length * 1.45);
      c.font = `850 ${size}px luno`;
      c.letterSpacing = "-2px";
      c.fillStyle = "#ffffff";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(words, 0, size * .04);
      c.restore();
    }

    // ---- lead-in: the web as it is ----
    function noise() {
      fill(INK);
      const gone = io(D - .52, D - .10, t), shake = 5 * at(.6, 2.3, t) * (1 - gone);
      glow(w / 2, h / 2, 900 * u, "#ff3b5c", .20 * at(.2, 2.3, t) * (1 - gone));
      c.save();
      c.translate(Math.sin(t * 61) * shake * u, Math.cos(t * 53) * shake * u);
      NOISE.forEach((one, i) => popup(one, out(.12 + i * P / 8, .42 + i * P / 8, t), gone, i));
      c.restore();
      const point = smooth(D - .30, D - .12, t) * (1 - smooth(D - .06, D, t));
      glow(w / 2, h / 2, 260 * u, "#dff0ff", point);
      if (t > D - .05) fill("#000000");
    }

    // ---- first drop: luno ----
    function luno_() {
      if (b < 2) {
        sky();
        const p = out(0, .55, b * P);
        for (let i = 0; i < 4; i++) ring(960, 470, mix(150, 1500 + i * 240, out(0, 1.5, b * P - i * .07)), mix(70, 2, at(0, 1.1, b * P)), .75 * (1 - at(0, 1.2, b * P - i * .07)));
        const into = io(1.62, 2, b);
        camera(into * 1.6 + .03 * bass() * (1 - into), () => {
          luno(960 * u, 470 * u, 235 * mix(3.4, 1, p) * u, { turn: (1 - p) * -.5 });
          if (b >= .5) wordmark(960 * u, 846 * u, 3.1 * mix(1.7, 1, out(0, .34, (b - .5) * P)) * u, clamp((b - .5) * P / .05) * (1 - into));
        }, 960, 470);
        flash(hit(D, 7) + .22 * hit(D + P / 2, 12));
      } else if (b < 4) {
        fill(INK);
        const back = out(2, 2.8, b), drift = 1 + .03 * at(2, 4, b), away = io(3.78, 4, b);
        glow(w / 2, h * .6, 1200 * u, BLUE, .45);
        screen("newtab-day", { x: mix(1210, 1240, back), y: 560, wide: mix(3000, 1500, back) * drift, fx: mix(1666 / 2880, .5, back), fy: mix(550 / 1800, .5, back) });
        shade("left", .9 * back);
        slam("The calm", 90, 470, 170, 2.5, 4, { align: "left" });
        slam("browser.", 90, 630, 170, 3, 4, { align: "left" });
        flash(.18 * hit(D + 2 * P, 10));
        if (away) fill(rgba(INK, away));
      } else {
        const typed = Math.min(5, Math.floor((b - 4) / .25) + 1), there = b >= 6;
        fill(INK);
        if (!there) {
          camera(.012 * hit(D + (4 + Math.floor((b - 4) / .25) * .25) * P, 14), () => screen(`search-${typed}`, { wide: mix(2700, 3150, at(4, 6, b)), x: 1150, y: 430, fx: .36, fy: .362, frame: false }));
          shade("up", 1);
          slam("Type.", 90, 900, 250, 4.5, 6, { align: "left" });
        } else {
          const p = out(6, 6.7, b);
          screen("arrived", { wide: mix(4200, 2000, p) * (1 + .02 * at(6, 8, b)), x: 960, y: 540, fx: .54, fy: mix(.25, .42, p), frame: false });
          shade("up", 1);
          slam("Go.", 90, 900, 250, 6.5, 8, { align: "left" });
          flash(.35 * hit(D + 6 * P, 9));
        }
      }
    }

    // ---- Spaces ----
    function spaces() {
      const from = D + L;
      if (b < 4) {
        const i = Math.floor(b), one = b - i, p = out(0, .5, one * P), side = i % 2 ? -1 : 1;
        const [name, picture, colour] = SPACES[i], before = SPACES[i - 1];
        if (before) {
          paint(before[2]);
          screen(before[1], { wide: 1560, x: mix(1300, 1300 - side * 1900, p), y: 590, lit: "#000000" });
        } else fill(INK);
        c.save();
        c.beginPath();
        c.rect(side > 0 ? mix(w, 0, p) : 0, 0, side > 0 ? w : w * p, h);
        c.clip();
        paint(colour);
        screen(picture, { wide: 1560 * (1 + .025 * one), x: 1300 + side * 1900 * (1 - p), y: 590, lit: "#000000" });
        const g = c.createLinearGradient(0, 0, w * .55, 0);
        g.addColorStop(0, rgba(blend(colour, "#000000", .2), .95));
        g.addColorStop(1, rgba(blend(colour, "#000000", .2), 0));
        fill(g);
        c.restore();
        slam(name, 80, 540, name.length > 5 ? 230 : 290, i + .25, i + 1.02, { align: "left", big: 1.5 });
        flash(.10 * hit(from + i * P, 14));
      } else {
        fill(INK);
        glow(w / 2, h, 1400 * u, "#4b6fe0", .5 + .15 * bass());
        SPACES.forEach(([, name, lit], k) => {
          const p = out(0, .6, (b - 4 - k * .25) * P), lift = 26 * hit(from + (4 + Math.floor((b - 4) * 2) / 2) * P, 6) * (Math.floor((b - 4) * 2) % 4 == k ? 1 : 0);
          screen(name, { wide: 820, x: 960 + (k - 1.5) * 600 - 60 * at(4, 8, b) + 30, y: mix(1500, 690, p) + (k % 2 ? 40 : -20) - lift, lit });
        });
        slam("Spaces.", 960, 200, 260, 4.5, 8);
        small("Every group of tabs gets its own colour.", 960, 366, 54, 5.5, 8);
        flash(.16 * hit(from + 4 * P, 10));
      }
    }

    // ---- ads ----
    function ads() {
      const from = D + 2 * L, blow = from + 3.5 * P, gone = at(blow, blow + .75, t);
      if (b < 5) {
        const shake = b < 3.5 ? 7 * at(0, 3.4, b) : 26 * hit(blow, 8);
        c.save();
        c.translate(Math.sin(t * 57) * shake * u, Math.cos(t * 49) * shake * u);
        screen("space-weekend", { wide: 2040 - 40 * at(0, 5, b), x: 960, y: 540, fx: .5, fy: .5, frame: false });
        fill(rgba(INK, .25 * at(0, 3, b) * (1 - gone)));
        ADS.forEach((one, i) => ad(one, i, at(0, .22, (b - i * .3) * P), gone));
        c.restore();
        if (b >= 3.5) {
          ring(960, 540, mix(60, 1500, out(blow, blow + .9, t)), mix(120, 4, gone), .9 * (1 - gone), "#dff0ff");
          const p = out(blow, blow + .35, t);
          c.save();
          c.globalAlpha = p;
          glow(w / 2, h / 2, 620 * u, "#0a2a66", .75 * p);
          c.restore();
          glyph(icon["tracking-protection"], 960, 540, mix(1100, 460, p) * (1 + .05 * bass()), "#ffffff", p);
          if (b >= 4) {
            c.save();
            c.globalAlpha = at(4, 4.1, b);
            shade("up", 1);
            c.restore();
          }
          slam("Gone.", 960, 930, 230, 4, 5);
          flash(.8 * hit(blow, 10));
        }
      } else {
        fill(INK);
        const r = 330 + 26 * bass();
        glow(w / 2, h / 2, 900 * u, "#2f86e6", .42 + .2 * bass());
        for (let i = 0; i < 46; i++) { // ads fly in, and end at the edge
          const speed = .75 + (i * 37 % 10) / 16, x = ((b - 5) * speed + (i * .6180339) % 1) % 1, angle = i * 2.39996, far = mix(1250, r, x);
          const px = 960 + Math.cos(angle) * far, py = 540 + Math.sin(angle) * far * .86, end = smooth(.93, 1, x), size = 30 + i % 4 * 13;
          c.save();
          c.globalAlpha = smooth(0, .15, x) * (1 - end);
          c.translate(px * u, py * u);
          c.rotate(angle + x * 2);
          c.scale(1 + end * 1.4, 1 + end * 1.4);
          c.fillStyle = LOUD[i % LOUD.length];
          c.beginPath();
          c.roundRect(-size * 1.3 * u, -size * .7 * u, size * 2.6 * u, size * 1.4 * u, 8 * u);
          c.fill();
          c.restore();
        }
        ring(960, 540, r, 5, .9, "#a9d8ff");
        ring(960, 540, r + 16, 18, .22, BLUE);
        glyph(icon["tracking-protection"], 960, 420, 190, "#ffffff");
        slam("uBlock", 960, 576, 108, 5, 8, { big: 2.4 });
        slam("Origin", 960, 680, 108, 5.25, 8, { big: 2.4 });
        slam("Built", 330, 540, 230, 6.5, 8);
        slam("in.", 1610, 540, 230, 7, 8);
        flash(.2 * hit(from + 5 * P, 10));
      }
    }

    // ---- colours, icons, fonts ----
    function yours() {
      const from = D + 3 * L;
      if (b < 4) {
        const i = Math.min(7, Math.floor(b * 2)), k = COLOURS[i][1], p = out(0, .3, (b * 2 - i) * P / 2);
        fill(i ? blend(COLOURS[i - 1][1], "#000000", .1) : INK);
        c.save(); // each colour opens from the wheel in the window
        c.beginPath();
        c.arc(1130 * u, 420 * u, mix(0, 2100, p) * u, 0, 7);
        c.clip();
        paint(k, .35);
        c.restore();
        camera(.02 * hit(from + i * P / 2, 10), () => screen(COLOURS[i][0], { wide: 1620 + 40 * at(0, 4, b), x: 690, y: 140, fx: 0, fy: 0, lit: "#000000" }));
        slam("Any", 70, 400, 240, .5, 4, { align: "left" });
        slam("colour.", 70, 620, 190, 1, 4, { align: "left" });
      } else if (b < 6) {
        paint("#2f6fe0", .6);
        const n = 12, step = 160, tick = Math.floor((b - 4) * 8), fresh = out(0, .14, ((b - 4) * 8 - tick) * P / 8);
        for (let row = 0; row < 7; row++) for (let col = 0; col < n; col++) {
          const i = row * n + col, on = (i * 7 + tick * 5) % 11 == 0, come = out(0, .3, (b - 4) * P - (row + col) * .022);
          glyph(icons[(i + Math.floor((tick + i % 5) / 5) * 17) % icons.length], 80 + col * step, 60 + row * step, 84 * come * (on ? 1 + .35 * (1 - fresh) : 1), on ? "#ffffff" : "#bcd8ff", on ? 1 : .55);
        }
        glow(w / 2, h / 2, 900 * u, "#0a2a66", .95);
        slam("Any icon.", 960, 540, 270, 4.5, 6);
        flash(.16 * hit(from + 4 * P, 10));
      } else {
        const faces = [["luno", 850], ["DejaVu Serif", 700], ["JetBrains Mono", 700], ["Caladea", 700], ["Inter Display", 200], ["C059", 700], ["Courier 10 Pitch", 700], ["Inter Display", 900]];
        const i = Math.min(7, Math.floor((b - 6) * 4)), [face, weight] = faces[i];
        fill(i % 2 ? "#f4f6fb" : INK);
        c.save();
        c.globalAlpha = 1;
        font(560, weight, `"${face}"`);
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillStyle = i % 2 ? INK : "#ffffff";
        const s = 1 + .10 * hit(from + (6 + i / 4) * P, 12);
        c.translate(960 * u, 450 * u);
        c.scale(s, s);
        c.fillText("Aa", 0, 0);
        c.restore();
        slam("Any font.", 960, 890, 150, 6.5, 8, { colour: i % 2 ? INK : "#ffffff" });
      }
    }

    // ---- the first quiet part: Lull, as it is on the screen ----
    function lull() {
      const s = (b - 0) * P, n = String(Math.min(168, Math.max(1, 1 + Math.floor(s * 30)))).padStart(3, "0"), into = io(3.62, 4, b);
      fill("#4a9cf0");
      screen(`lull-${n}`, { wide: mix(2350, 2700, at(0, 4, b)) + 4200 * into, x: 960, y: mix(560, 540, into), fx: .578, fy: mix(.56, .71, into), frame: false });
      small("Lull.", 100, 130, 110, .25, 3.7, { align: "left", colour: "#ffffff" });
      small("Music, waves and a slow breath.", 104, 220, 46, .75, 3.7, { align: "left", colour: "#ffffff" });
      flash(1 - smooth(0, .5, s));
      if (s > Q - .08) fill("#000000");
    }

    // ---- second drop: Halo ----
    function halo() {
      const from = D + 4 * L + Q, i = Math.min(3, Math.floor(b / 2)), one = b - i * 2, start = from + i * 2 * P;
      const STATES = [["mac-idle", "mac-music", "Halo.", "Around the notch."], ["mac-music", "mac-open", "Music.", "Whatever is playing, in any app."], ["mac-open", "mac-timer", "Timers.", "One click."], ["mac-timer", "mac-system", "System.", "How your Mac is doing."]];
      const [under, over, words, more] = STATES[i];
      fill(INK);
      glow(w / 2, h * .4, 1250 * u, "#2f86e6", .4 + .25 * bass());
      bars(690, 620, .20, BLUE);
      const p = i ? 1 : out(0, .55, b * P), wide = 1980 + 30 * at(0, 8, b);
      camera(.018 * hit(start, 8), () => laptop(960, mix(-700, 60 + wide * 9 / 32, p), wide, i ? smooth(start, start + .16, t) : smooth(from + .75 * P, from + .9 * P, t), under, over), 960, 60);
      const g = c.createLinearGradient(0, h * .27, 0, h * .56);
      for (let k = 0; k <= 8; k++) g.addColorStop(k / 8, rgba(INK, smooth(0, 1, k / 8)));
      fill(g);
      bars(1010, 190, .5 * at(0, .5, b), BLUE);
      slam(words, 960, 710, 250, i * 2 + .5, i * 2 + 2);
      small(more, 960, 866, 54, i * 2 + 1, i * 2 + 2);
      flash((i ? .12 : .9) * hit(start, i ? 12 : 7));
    }

    // ---- terminal, Keepsake, Aide ----
    function tools() {
      const from = D + 5 * L + Q;
      if (b < 3) {
        const n = String(Math.min(19, Math.max(0, Math.floor(b * 8)))).padStart(2, "0");
        fill("#eef4fd");
        camera(.006 * hit(from + Math.floor(b * 8) * P / 8, 20), () => screen(`terminal-${n}`, { wide: 5200, x: 98, y: 110, fx: TERMINAL.x, fy: TERMINAL.y, frame: false }), 0, 0);
        slam("Terminal.", 90, 760, 250, .5, 3, { align: "left", colour: "#0b1a38" });
        small("A real shell, in a tab.", 98, 930, 62, 1.5, 3, { align: "left", colour: "#41557d" });
        flash(.2 * hit(from, 10));
      } else if (b < 5.5) {
        fill(INK);
        const p = out(0, .5, (b - 3) * P);
        glow(w * .7, h * .5, 1100 * u, BLUE, .5 + .2 * bass());
        c.save();
        c.beginPath();
        c.roundRect(1010 * u, mix(1200, 90, p) * u, 760 * u, 1000 * u, 34 * u);
        c.clip();
        screen("clipboard", { wide: 2486, x: 1010, y: mix(1200, 90, p), fx: 1000 / 2880, fy: 320 / 1800, frame: false });
        c.restore();
        slam("Keepsake.", 80, 480, 178, 3.5, 5.5, { align: "left" });
        small("Everything you copied.", 90, 620, 58, 4, 5.5, { align: "left" });
        flash(.16 * hit(from + 3 * P, 10));
      } else {
        paint("#5b46c8", .6);
        const p = out(0, .4, (b - 5.5) * P);
        for (let i = 0; i < 3; i++) ring(960, 380, 170 + i * 90 + 40 * ((t * .8) % 1) + 30 * bass(), 4, .30 - i * .08);
        glyph(icon.sparkles, 960, 380, mix(900, 250, p) * (1 + .08 * bass()), "#ffffff", p, 256);
        slam("Aide.", 960, 720, 260, 6, 8);
        small("Lets an assistant use luno for you. It asks every time.", 960, 890, 54, 6.5, 8, { colour: "#e2dcff" });
        flash(.2 * hit(from + 5.5 * P, 10));
      }
    }

    // ---- Chrome ----
    function chrome() {
      const from = D + 6 * L + Q;
      if (b < 4) {
        paint("#1f9c86", .62);
        for (let row = 0; row < 6; row++) {
          c.save();
          font(210, 850);
          c.globalAlpha = .13;
          c.fillStyle = "#ffffff";
          c.textBaseline = "middle";
          const words = "CHROME EXTENSIONS   ", wide = c.measureText(words).width, go = (b + Math.floor(b * 2) / 2 + out(0, .5, b % .5)) * 190 * u;
          for (let x = -((row % 2 ? go : wide * 40 - go) % wide) - wide; x < w; x += wide) c.fillText(words, x, (90 + row * 190) * u);
          c.restore();
        }
        const p = out(0, .4, b * P);
        glow(w / 2, h * .46, 700 * u, "#063c33", .9);
        glyph(icon.extension, 960, 370, mix(1200, 330, p) * (1 + .07 * bass()), "#ffffff", p);
        slam("Chrome extensions.", 960, 690, 190, .5, 4);
        small("Added from the Chrome Web Store.", 960, 840, 62, 1.5, 4, { colour: "#d3f3ec" });
        flash(.2 * hit(from, 10));
      } else {
        // the recording of in_step.py: a bookmark made in Chrome (left) is opened in luno (right)
        const s = (b - 4) * P, second = b >= 6, n = String(Math.round(25 * (second ? mix(19.9, 23.4, at(6, 8, b)) : mix(9.4, 11.2, at(4, 6, b)))) + 1).padStart(3, "0");
        fill(INK);
        glow(w * (second ? .75 : .25), h / 2, 1100 * u, second ? BLUE : "#f2b632", .4 + .2 * bass());
        const go = io(5.86, 6.2, b), near = mix(1.05, 1, out(0, .5, s));
        screen(`step-${n}`, { wide: 2600 * near, x: mix(1290, 700, go), y: 640, fx: mix(.235, .73, go), fy: mix(.34, .30, go), lit: second ? BLUE : "#f2b632" });
        shade("up", 1);
        slam("Bookmark it in Chrome.", 90, 930, 150, 4.5, 6, { align: "left" });
        slam("Open it in luno.", 90, 930, 150, 6.5, 8, { align: "left" });
        flash(.16 * hit(from + 4 * P, 10));
      }
    }

    // ---- what a window is made of ----
    function layers() {
      const from = D + 7 * L + Q, open = b < 7 ? out(0, .9, (b - .5) * P) : 1 - io(7, 7.5, b);
      fill(INK);
      glow(w * .4, h * .5, 1300 * u, "#2f6fe0", .42 + .2 * bass());
      const PARTS = [["The sky", null, 0, 0, 1, 1], ["The page", "layer-page", 472 / 2880, 20 / 1800, 2388 / 2880, 1760 / 1800], ["uBlock Origin", null, 0, 0, 1, 1], ["Spaces", "layer-spaces", 0, 0, 472 / 2880, 1], ["Search", "layer-search", 612 / 2880, 570 / 1800, 1655 / 2880, 359 / 1800], ["Halo", "layer-halo", .358, 0, 816 / 2880, 327 / 1800]];
      const W = 990, H = W * .625, lean = .42 * open, turn = .16 * open;
      PARTS.forEach(([name, picture, x, y, pw, ph], i) => {
        const up = (i - 2.5) * -122 * open, now = Math.floor(b - 1) == i && b < 7, lift = now ? 34 * hit(from + (1 + i) * P, 5) + 14 : 0;
        c.save();
        c.translate((mix(960, 640, open)) * u, (560 + up - lift) * u);
        c.transform(1, -turn, lean, mix(1, .52, open), 0, 0);
        c.translate(-W / 2 * u, -H / 2 * u);
        const X = x * W * u, Y = y * H * u, PW = pw * W * u, PH = ph * H * u, image = picture ? pictures(picture) : null;
        c.beginPath();
        c.roundRect(X, Y, PW, PH, 14 * u);
        c.shadowColor = "rgba(0,0,0,.5)";
        c.shadowBlur = 40 * u * open;
        c.shadowOffsetY = 22 * u * open;
        if (i == 0) {
          const g = c.createLinearGradient(0, Y, 0, Y + PH);
          g.addColorStop(0, "#3f92ef");
          g.addColorStop(1, "#bfe0fd");
          c.fillStyle = g;
          c.fill();
        } else if (i == 2) {
          c.fillStyle = `rgba(74,163,255,${.20 * open})`;
          c.shadowColor = "transparent";
          c.fill();
          glyph(icon["tracking-protection"], W * .58, H * .5, 230, "#ffffff", open);
        } else {
          c.fillStyle = "#dcebfb";
          if (i != 5) c.fill();
          c.shadowColor = "transparent";
          c.save();
          if (i != 5) c.clip();
          if (image) c.drawImage(image, X, Y, PW, PH);
          c.restore();
        }
        c.shadowColor = "transparent";
        if (open > .02 && i != 5) {
          c.globalAlpha = open;
          c.lineWidth = (now ? 5 : 1.5) * u;
          c.strokeStyle = now ? "#ffffff" : "rgba(255,255,255,.4)";
          c.beginPath();
          c.roundRect(X, Y, PW, PH, 14 * u);
          c.stroke();
        }
        c.restore();
        if (b >= 1 + i && b < 7) {
          c.save();
          c.globalAlpha = now ? 1 : .42;
          font(now ? 90 : 66, 750);
          c.textAlign = "left";
          c.textBaseline = "middle";
          c.fillStyle = "#ffffff";
          c.fillText(name, (1400 + 60 * (1 - out(0, .3, (b - 1 - i) * P))) * u, (880 - i * 132) * u);
          c.restore();
        }
      });
      flash(.16 * hit(from, 10) + .5 * hit(from + 7.5 * P, 9));
    }

    // ---- the second quiet part: night ----
    function night() {
      const s = b * P, near = mix(1.02, 1.25, smooth(0, 4, b));
      fill(INK);
      const place = { wide: 2200 * near, x: 960, y: 540, fx: 1666 / 2880, fy: .40, frame: false };
      screen("newtab-day", place);
      screen("newtab-dimmed", { ...place, alpha: smooth(.7, 1.4, b) });
      screen("newtab-night", { ...place, alpha: smooth(1.7, 2.5, b) });
      shade("up", .55);
      small("Bright.", 110, 930, 130, .15, 1.05, { align: "left", colour: "#ffffff" });
      small("Dimmed.", 110, 930, 130, 1.1, 2.05, { align: "left", colour: "#ffffff" });
      small("Night.", 110, 930, 130, 2.1, 3.7, { align: "left", colour: "#ffffff" });
      flash(1 - smooth(0, .4, s));
      fill(rgba("#000000", smooth(3.45, 3.92, b)));
    }

    // ---- third drop: all of it, fast ----
    const FAST = [["space-travel", "Spaces", "#e0703f", .55, .3, 2300], ["search-5", "Search", "#e0703f", .5, .42, 3000], [null, "uBlock Origin", "#24407c", "tracking-protection"], ["mac-open", "Halo", "#2f86e6", .5, .175, 4300],
      ["terminal-19", "Terminal", "#dfeafa", .325, .14, 4600, INK], ["clipboard", "Keepsake", "#4aa3ff", .5, .42, 3900], [null, "Aide", "#5b46c8", "sparkles"], ["break", "Lull", "#4a9cf0", .57, .68, 3600],
      ["colours-1", "Colours", "#ec7fae", .30, .36, 3200], [null, "Extensions", "#1f9c86", "extension"], [null, "Icons", "#e0703f", "spaces/star.svg"], ["newtab-night", "Night", "#0a1330", .5785, .32, 3400]];
    function fast() {
      const from = D + 8 * L + 2 * Q, quick = b >= 6, i = quick ? 12 + Math.floor((b - 6) * 4) : Math.floor(b * 2), start = quick ? 6 + (i - 12) / 4 : i / 2;
      const p = out(0, .26, (b - start) * P);
      if (!quick) {
        const [picture, name, colour, fx, fy, wide, ink] = FAST[i];
        paint(colour, .55);
        if (picture) {
          screen(picture, { wide: wide * mix(1.16, 1, p) * (1 + .03 * (b - start) * 2), x: 960, y: 420, fx, fy, frame: false });
          if (!ink) { shade("up", 1); shade("up", .7); }
        } else glyph(icon[fx], 960, 380, mix(800, 380, p) * (1 + .08 * bass()), "#ffffff");
        slam(name, 960, 850, name.length > 10 ? 230 : 280, start, start + .52, { big: 1.35, colour: ink ?? "#ffffff" });
      } else {
        const [name, picture, colour] = SPACES[(i - 12) % 4];
        paint(colour, .4);
        screen(picture, { wide: mix(2500, 2150, p), x: 960, y: 540, frame: false, fx: .5, fy: .45 });
        fill(rgba(INK, .30));
        luno(960 * u, 540 * u, mix(170 + (i - 12) * 34, 200 + (i - 12) * 34, p) * u, { night: i % 2 });
      }
      flash((i ? .14 : .95) * hit(from + start * P, i ? 14 : 7));
    }

    // ---- every computer, and the price ----
    function everywhere() {
      const from = D + 9 * L + 2 * Q;
      if (b < 5) {
        fill(INK);
        glow(w / 2, h * .42, 1300 * u, "#2f86e6", .42 + .25 * bass());
        const together = out(3, 3.8, b), come = n => out(0, .5, (b - n) * P);
        const side = (n, name, x) => { if (b >= n) screen(name, { x: mix(mix(n % 2 ? -900 : 2800, 960, come(n)), x, together), y: mix(470, 450, together), wide: mix(1500, 800, together) }); };
        if (b < 3) {
          if (b < 2) laptop(mix(mix(960, 960, come(0)), 2600, come(1)), 440, 1300, 1);
          side(1, "windows-open", 410);
          side(2, "linux-open", 1510);
        } else {
          side(1, "windows-open", 410);
          side(2, "linux-open", 1510);
          laptop(960, mix(1500, 500, together), 940, 1);
        }
        if (b < 3) shade("up", .9);
        slam("Mac.", 960, 920, 230, .25, 1);
        slam("Windows.", 960, 920, 230, 1.25, 2);
        slam("Linux.", 960, 920, 230, 2.25, 3);
        slam("All of them.", 960, 940, 170, 3.5, 5);
        for (let i = 0; i < 4; i++) flash(.12 * hit(from + i * P, 12));
      } else {
        const free = b < 6.5;
        sky();
        if (!free) paint("#0d1c4a", .6);
        bars(540, 900, free ? .25 : .30, "#ffffff");
        slam("Free.", 960, 540, 520, 5, 6.5, { big: 1.5 });
        slam("Open source.", 960, 540, 300, 6.5, 8.02, { big: 1.5 });
        flash(.4 * hit(from + 5 * P, 9) + .3 * hit(from + 6.5 * P, 9));
      }
    }

    // ---- the name ----
    function name() {
      const s = b * P, from = D + 10 * L + 2 * Q;
      fill(INK);
      glow(w / 2, 410 * u, 950 * u, "#2f7fe8", .45 + .25 * bass());
      const all = music.bands[frame()], beats = all.length * 4; // the song goes round the moon, and fades with it
      c.save();
      c.strokeStyle = "#a9d8ff";
      c.lineCap = "round";
      c.lineWidth = 7 * u;
      for (let i = 0; i < beats; i++) {
        const v = all[Math.abs(i % 64 - 32) % 32], a = i / beats * Math.PI * 2 - Math.PI / 2, r = 262, far = r + 4 + v * v * 95;
        c.globalAlpha = .75 * smooth(.2, 1, s) * (1 - smooth(6, 9, s));
        c.beginPath();
        c.moveTo((960 + Math.cos(a) * r) * u, (410 + Math.sin(a) * r) * u);
        c.lineTo((960 + Math.cos(a) * far) * u, (410 + Math.sin(a) * far) * u);
        c.stroke();
      }
      c.restore();
      luno(960 * u, 410 * u, 205 * mix(1.8, 1, out(0, .5, s)) * u, { night: 1 });
      if (b >= .5) wordmark(960 * u, 790 * u, 2.7 * mix(1.5, 1, out(0, .4, s - P / 2)) * u, clamp((s - P / 2) / .06));
      small("The calm browser.", 960, 904, 56, 1.5, 99, { colour: "#ffffff" });
      small("thebrowserluno.vercel.app", 960, 980, 36, 2.5, 99, { colour: "#9fb2d6" });
      flash(.7 * hit(from, 7));
      fill(rgba("#000000", smooth(music.length - 1.6, music.length - .3, t)));
    }

    const starts = [[0, noise], [D, luno_], [D + L, spaces], [D + 2 * L, ads], [D + 3 * L, yours], [D + 4 * L, lull], [D + 4 * L + Q, halo], [D + 5 * L + Q, tools], [D + 6 * L + Q, chrome], [D + 7 * L + Q, layers],
      [D + 8 * L + Q, night], [D + 8 * L + 2 * Q, fast], [D + 9 * L + 2 * Q, everywhere], [D + 10 * L + 2 * Q, name]];
    const film = (seconds, width, height) => {
      [t, w, h, u] = [seconds, width, height, height / 1080];
      begin(t, w, h);
      const [from, scene] = starts.findLast(([from]) => t >= from - 1e-6);
      b = Math.max(0, (t - from) / P);
      c.globalAlpha = 1;
      scene();
      c.globalAlpha = 1;
    };
    /** How many moments to mix into one frame: things move fast just after a cut. Never across one. */
    film.moments = seconds => {
      const [from] = starts.findLast(([from]) => seconds >= from - 1e-6), quarter = ((seconds - from) / P % .25) * P;
      return seconds < D ? (seconds > D - .55 ? 6 : 2) : quarter < .13 ? 6 : 1;
    };
    return film;
  }
  return { create };
})();
