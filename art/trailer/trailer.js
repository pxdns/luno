// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
//
// luno's trailer, flat and drawn with canvas over the film's sky (art/film/film.js). The windows are
// pictures of the real browser (capture.py). Every scene starts on a beat of `theme.py OUT trailer`:
// 80 beats a minute, so a bar is three seconds.
"use strict";

const Trailer = (() => {
  const DURATION = 48;
  const { ease, mix, clamp, blendHex } = Film;
  const PICTURES = ["newtab-day", "newtab-night", "space-home", "space-travel", "space-study", "space-weekend", "search", "terminal", "colours"];
  const DAY = ["#4a9cf0", "#b9defc"];
  const INK = "#081b3d";
  // from, to, words, what the sky is like
  const LINES = [
    [2.6, 5.7, "Meet luno."],
    [6.1, 11.8, "Every new tab opens on the sky."],
    [12, 17.8, "Every part of life. Its own Space."],
    [18.2, 22.3, "Ads, stopped at the door."],
    [22.6, 25.4, "Type. You’re there."],
    [25.6, 28.4, "A terminal, in a tab."],
    [28.6, 31.4, "Any colour you want."],
    [36.2, 40.2, "When it gets late, the sky knows."],
  ];
  const SPACES = [["space-home", DAY], ["space-travel", ["#ee9670", "#ffdcc8"]], ["space-study", ["#43ad9b", "#c6f0e6"]], ["space-weekend", ["#8b7bdc", "#dfd7fb"]]];
  const LATER = [["search", 22.5, ["#ee9670", "#ffdcc8"]], ["terminal", 25.5, ["#ee9670", "#ffdcc8"]], ["colours", 28.5, DAY]];
  const skies = [[0, DAY], [13.5, SPACES[1][1]], [15, SPACES[2][1]], [16.5, SPACES[3][1]], [18, DAY], [22.5, LATER[0][2]], [28.5, DAY]];
  const ADS = ["Sale!", "Ad", "Sign up", "Only today", "Ad", "Accept all", "Click here", "Ad", "Win!", "Subscribe", "Ad", "50% off", "Ad", "Last chance"]
    .map((words, i) => ({ words, angle: (i % 2 ? Math.PI - 1 : -.15) + (i * .37) % 1.15, // from the sides and below, clear of the words
      hit: 18.9 + i * .1875, colour: ["#ffd45c", "#ff8a7a", "#ffffff", "#9be3b4"][i % 4] }));

  function sky(t) {
    let i = 0;
    while (i < skies.length - 1 && skies[i + 1][0] <= t) i++;
    const [from, to] = [skies[Math.max(0, i - 1)][1], skies[i][1]], x = ease(skies[i][0] - .1, skies[i][0] + .8, t);
    return [0, 1].map(k => blendHex(from[k], to[k], i ? x : 1));
  }

  function create(c, logo, pictures) {
    const film = Film.create(c, logo);
    return (t, w, h) => {
      const u = h / 1080, W = 1180 * u, H = W * .625, top = 262 * u;
      const night = ease(36.9, 39.2, t);

      /** One flat window; `x` in window widths from the middle, `up` 1 when it is in place. */
      const card = (name, { x = 0, up = 1, zoom = 1, over, mixing = 0 } = {}) => {
        if (up <= 0 || Math.abs(x) > 1.6) return;
        const cw = W * zoom, ch = H * zoom, cx = w / 2 + x * W * 1.1, y = top + (H - ch) / 2 + (1 - up) * (h - top + 40 * u);
        c.save();
        c.beginPath();
        c.roundRect(cx - cw / 2, y, cw, ch, 20 * u);
        c.shadowColor = `rgba(8,34,84,${.28 + .2 * night})`;
        c.shadowBlur = 60 * u;
        c.shadowOffsetY = 24 * u;
        c.fillStyle = "#dcecfb";
        c.fill();
        c.shadowColor = "transparent";
        c.clip();
        c.imageSmoothingQuality = "high";
        c.drawImage(pictures[name], cx - cw / 2, y, cw, ch);
        if (mixing) {
          c.globalAlpha = mixing;
          c.drawImage(pictures[over], cx - cw / 2, y, cw, ch);
        }
        c.restore();
      };

      const windows = () => {
        // 6: the first window comes up out of the clouds. 12: it moves aside for the Spaces.
        const up = ease(6, 7.3, t) * (1 - ease(17.6, 18.5, t));
        const zoom = 1 + .025 * clamp((t - 6) / 6);
        const at = ease(11.7, 12.7, t) + ease(13.2, 14.2, t) + ease(14.7, 15.7, t) + ease(16.2, 17.2, t);
        if (t < 18.6) {
          card("newtab-day", { x: -at, up, zoom });
          SPACES.forEach(([name], i) => card(name, { x: i + 1 - at, up: t > 11.6 ? up : 0, zoom: 1.025 }));
        }
        if (t > 22 && t < 32) {
          const row = ease(25.1, 26.1, t) + ease(28.1, 29.1, t);
          LATER.forEach(([name], i) => card(name, { x: i - row, up: ease(22.2, 23.3, t) * (1 - ease(31, 32, t)), zoom: 1 + .02 * clamp((t - 22) / 9) }));
        }
        if (t > 35.6 && t < 41.4) {
          card("newtab-day", { up: ease(35.7, 36.9, t) * (1 - ease(40, 41.3, t)), over: "newtab-night", mixing: night });
        }
      };

      // The film's own opening until its luno has met the sky, and its own end for the moon.
      const end = t >= 40.4;
      const opening = 1 - ease(5.4, 6.4, t);
      const dream = ease(18, 18.8, t) * (1 - ease(21.7, 22.5, t));
      film(end ? 8.6 + (t - 40.4) * 1.15 : Math.min(t, 6), w, h, {
        clock: t,
        middle: true,
        now: { dusk: 0, night: end ? 1 : night },
        sky: end ? undefined : sky(t),
        logo: end ? ease(40.6, 42, t) : opening,
        between: windows,
      });

      if (dream > 0) ads(t, w, h, u, dream);
      if (t > 31.3 && t < 36.3) breath(t, w, h, u);

      c.textAlign = "center";
      for (const [from, to, words] of LINES) {
        const alpha = ease(from, from + .7, t) * (1 - ease(to - .5, to, t));
        if (alpha > 0) {
          c.globalAlpha = alpha;
          c.fillStyle = from > 36 ? "#fff" : INK;
          c.font = `600 ${(words == "Meet luno." ? 120 : 84) * u}px luno`;
          c.letterSpacing = `${-2.4 * u}px`;
          c.fillText(words, w / 2, (words == "Meet luno." ? 290 : 178) * u + 22 * u * (1 - ease(from, from + .8, t)));
        }
      }
      const last = ease(44.2, 45.2, t);
      if (last > 0) {
        c.globalAlpha = last;
        c.fillStyle = "#fff";
        c.letterSpacing = "0px";
        c.font = `500 ${40 * u}px luno`;
        c.fillText("The calm browser.", w / 2, 860 * u);
        c.globalAlpha = last * .75;
        c.font = `400 ${26 * u}px luno`;
        c.fillText("thebrowserluno.vercel.app", w / 2, 915 * u);
      }
      c.globalAlpha = 1;
      const black = ease(47.1, 47.9, t) + 1 - ease(0, .7, t);
      if (black > 0) {
        c.globalAlpha = Math.min(1, black);
        c.fillStyle = t < 1 ? "#ffffff" : "#050a1c";
        c.fillRect(0, 0, w, h);
        c.globalAlpha = 1;
      }

      /** Little adverts come at luno and burst. It sleeps on. */
      function ads(t, w, h, u, alpha) {
        const x = w / 2, y = 600 * u, r = 205 * u, nod = .05 * Math.sin(t * 1.1);
        c.save();
        c.globalAlpha = alpha;
        c.translate(x, y);
        c.scale(mix(.7, 1, alpha), mix(.7, 1, alpha));
        for (const ad of ADS) {
          const left = ad.hit - t;
          if (left > 0 && left < 1.1) {
            const far = r + 120 * u + left ** 1.25 * 980 * u;
            c.save();
            c.translate(Math.cos(ad.angle) * far * 1.25, Math.sin(ad.angle) * far * .8);
            c.rotate(Math.sin(ad.angle * 3) * .12);
            c.font = `700 ${34 * u}px luno`;
            c.letterSpacing = "0px";
            const wide = c.measureText(ad.words).width + 60 * u;
            c.fillStyle = ad.colour;
            c.beginPath();
            c.roundRect(-wide / 2, -38 * u, wide, 76 * u, 14 * u);
            c.fill();
            c.fillStyle = INK;
            c.textAlign = "center";
            c.fillText(ad.words, 0, 12 * u);
            c.restore();
          } else if (left <= 0 && left > -.6) {
            const p = 1 - (1 + left / .6) ** 3;
            c.fillStyle = ad.colour;
            for (let i = 0; i < 8; i++) {
              const a = i * Math.PI / 4 + ad.angle;
              c.beginPath();
              c.arc(Math.cos(ad.angle) * (r + 120 * u) * 1.25 + Math.cos(a) * 95 * u * p, Math.sin(ad.angle) * (r + 120 * u) * .8 + Math.sin(a) * 95 * u * p, 11 * u * (1 - p), 0, 7);
              c.fill();
            }
          }
        }
        c.rotate(nod);
        c.scale(r / 44, r / 44);
        c.translate(-50, -50);
        c.fillStyle = "#fff";
        c.beginPath();
        c.arc(50, 50, 43.4, 0, 7);
        c.fill();
        const blue = c.createLinearGradient(22, 12, 76, 92);
        blue.addColorStop(0, "#4aa3ff");
        blue.addColorStop(1, "#1b2f86");
        c.fillStyle = blue;
        c.fill(new Path2D(logo), "evenodd");
        c.restore();
      }

      /** A slow breath: in for two seconds, and out again. */
      function breath(t, w, h, u) {
        const alpha = ease(31.6, 32.6, t) * (1 - ease(35.4, 36.2, t));
        const size = mix(.72, 1, ease(31.5, 33.9, t) - ease(34, 36.6, t) * .8);
        for (const [r, a] of [[400, .16], [330, .24], [262, .92]]) {
          c.globalAlpha = alpha * a;
          c.fillStyle = "#fff";
          c.beginPath();
          c.arc(w / 2, 520 * u, r * size * u, 0, 7);
          c.fill();
        }
        c.globalAlpha = alpha;
        c.fillStyle = INK;
        c.textAlign = "center";
        c.letterSpacing = `${-1.6 * u}px`;
        c.font = `600 ${60 * u}px luno`;
        c.fillText("Take a break.", w / 2, 540 * u);
        c.globalAlpha = 1;
      }
    };
  }
  return { create, DURATION, PICTURES };
})();
