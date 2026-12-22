// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
//
// luno's opening film, flat and drawn with canvas: the logo floats over the clouds, the day turns
// to night, and it comes to rest as the moon. The moments follow the music in art/sky/theme.py.
// Film.create(context, logoPath) returns draw(seconds, width, height, options). The trailer
// (art/trailer/trailer.js) uses the same sky, with these options: now, the time of day; sky, two
// colours for a day of another colour; logo, how visible luno is; clock, which the clouds follow;
// middle, for a luno that stays there; and between, which draws before the nearest clouds.
"use strict";

const Film = (() => {
  const DURATION = 17;
  const clamp = v => Math.min(1, Math.max(0, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = (a, b, t) => { const x = clamp((t - a) / (b - a)); return x * x * x * (x * (6 * x - 15) + 10); };
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const blend = (a, b, t) => `rgb(${rgb(a).map((v, i) => Math.round(mix(v, rgb(b)[i], t))).join()})`;
  const blendHex = (a, b, t) => "#" + rgb(a).map((v, i) => Math.round(mix(v, rgb(b)[i], t)).toString(16).padStart(2, "0")).join("");
  /** A colour by day, at sunset and by night, with a violet hour in between. */
  const tone = (day, dusk, night, now) => {
    const violet = blendHex(blendHex(dusk, night, .5), "#5b46b4", .55), n = now.night * 2;
    return blend(n > 1 ? violet : blendHex(blendHex(day, dusk, now.dusk), violet, n), night, clamp(n - 1));
  };

  let state = 11;
  const random = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const STARS = Array.from({ length: 150 }, () => ({ x: random(), y: random() * .82, r: .5 + random() ** 4 * 1.7, beat: random() * 6.3 }));
  // From far to near: how high its clouds stand, how big and how fast they are, and their colours.
  const LAYERS = [
    { y: .69, size: .060, speed: .010, day: "#cfe8fd", dusk: "#f0a9a4", night: "#2a3f7c" },
    { y: .77, size: .085, speed: .020, day: "#e0f1fe", dusk: "#f7bfb0", night: "#223468" },
    { y: .87, size: .115, speed: .036, day: "#f0f8ff", dusk: "#fcd5c2", night: "#1a2954" },
    { y: 1.0, size: .160, speed: .062, day: "#ffffff", dusk: "#ffe8d8", night: "#121e41" },
  ].map(layer => ({ ...layer, puffs: Array.from({ length: Math.ceil(3 / layer.size) }, (_, i) => ({ x: i * layer.size * .92, r: layer.size * (.62 + random() * .62), y: (random() - .5) * layer.size * .5 })) }));

  const KEYS = [[-1, 1.12], [0, 1.02], [1.1, .60], [2.1, .42], [3.2, .60], [4.0, .74], [4.9, .54], [5.9, .40], [7.2, .45], [8.6, .43], [10.2, .38], [12.2, .37], [20, .37]];
  function height(t) { // a smooth curve through the keys
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1][0] < t) i++;
    const slope = j => { const a = KEYS[Math.max(0, j - 1)], b = KEYS[Math.min(KEYS.length - 1, j + 1)]; return (b[1] - a[1]) / (b[0] - a[0]); };
    const [t0, y0] = KEYS[i], [t1, y1] = KEYS[i + 1], h = t1 - t0, x = clamp((t - t0) / h);
    return (2 * x ** 3 - 3 * x ** 2 + 1) * y0 + (x ** 3 - 2 * x ** 2 + x) * h * slope(i) + (3 * x ** 2 - 2 * x ** 3) * y1 + (x ** 3 - x ** 2) * h * slope(i + 1);
  }

  function create(c, logo) {
    const shape = new Path2D(logo);
    return (t, w, h, options = {}) => {
      const now = options.now ?? { dusk: ease(4.8, 7, t), night: ease(6.9, 9.4, t) }, rest = ease(9, 12.4, t);
      const sky = c.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, tone(options.sky?.[0] ?? "#4a9cf0", "#7f7fd0", "#070d26", now));
      sky.addColorStop(.75, tone(options.sky?.[1] ?? "#b9defc", "#ffb9a0", "#25366f", now));
      c.fillStyle = sky;
      c.fillRect(0, 0, w, h);
      for (const star of STARS) {
        c.globalAlpha = now.night * (.55 + .35 * Math.sin(t * 1.3 + star.beat));
        c.fillStyle = "#fff";
        c.beginPath();
        c.arc(star.x * w, star.y * h - now.night * h * .03, star.r * h / 720, 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;

      const r = h * mix(.150, .190, rest), x = w * (.5 + (options.middle ? 0 : 1 - rest) * (-.16 + .026 * t)), y = h * (height(t) + .010 * Math.sin(t * 1.5) * (1 - .6 * rest));
      const turn = (1 - rest) * .20 * Math.sin(t * .95 + .6);
      const glow = c.createRadialGradient(x, y, r * .9, x, y, r * 2.6);
      glow.addColorStop(0, `rgba(150,190,255,${.30 * now.night * (options.logo ?? 1)})`);
      glow.addColorStop(1, "rgba(150,190,255,0)");
      c.fillStyle = glow;
      c.fillRect(0, 0, w, h);
      const luno = () => {
        c.save();
        c.globalAlpha = options.logo ?? 1;
        c.translate(x, y);
        c.rotate(turn);
        c.scale(r / 44, r / 44);
        c.translate(-50, -50);
        c.fillStyle = blend("#ffffff", "#16245c", now.night);
        c.beginPath();
        c.arc(50, 50, 43.4, 0, 7);
        c.fill();
        const blue = c.createLinearGradient(22, 12, 76, 92);
        blue.addColorStop(0, blend("#4aa3ff", "#a9d8ff", now.night));
        blue.addColorStop(1, blend("#1b2f86", "#4a86ee", now.night));
        c.fillStyle = blue;
        c.fill(shape, "evenodd");
        c.restore();
      };
      const sink = ease(8.6, 12.4, t) * .10; // the clouds fall away as it rises
      LAYERS.forEach((layer, i) => {
        if (i == 2 && options.logo !== 0) luno(); // two layers behind it, two in front
        if (i == 3) options.between?.();
        c.fillStyle = tone(options.sky ? blendHex(options.sky[1], "#ffffff", .3 + .23 * i) : layer.day, layer.dusk, layer.night, now);
        const span = layer.puffs.length * layer.size * .92, top = layer.y + sink * (1 + i * .5);
        c.beginPath();
        for (const puff of layer.puffs) {
          const px = ((((puff.x - (options.clock ?? t * (1 - .55 * rest)) * layer.speed) % span) + span) % span - layer.size * 2) * h;
          const py = (top + puff.y + .006 * Math.sin(t * .8 + puff.x * 9)) * h;
          c.moveTo(px + puff.r * h, py);
          c.arc(px, py, puff.r * h, 0, 7);
        }
        c.rect(0, top * h, w, h);
        c.fill();
      });

      const word = ease(12.9, 14.2, t);
      if (word > 0) {
        c.globalAlpha = word;
        c.save();
        c.translate(w / 2 - 52 * h / 720 * 1.25, h * (.645 + .012 * (1 - word)));
        c.scale(h / 720 * 1.25, h / 720 * 1.25);
        c.strokeStyle = "#fff";
        c.lineWidth = 7;
        c.lineCap = c.lineJoin = "round";
        c.stroke(new Path2D("M4 2V34 M16 14V24A10 10 0 0 0 36 24V14 M48 34V24A10 10 0 0 1 68 24V34 M80 24A10 10 0 1 0 100 24A10 10 0 1 0 80 24"));
        c.restore();
        c.globalAlpha = 1;
      }
    };
  }
  return { create, DURATION, ease, mix, clamp, blendHex };
})();
if (typeof module !== "undefined") module.exports = Film;
