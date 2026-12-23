#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Cuts the advert's song to length and writes down its beat, for ad.js.

usage: ad_music.py SONG OUT_DIR           writes OUT_DIR/mix.wav and OUT_DIR/music.json
       ad_music.py join FRAMES OUT_DIR OUT.mp4

The song is not part of luno and is not in this repository. The numbers below are for the one the advert was
made with: a quiet lead-in, a drop, six loops of eight bars that repeat to the sample, and a fade. The cut
uses the quiet part again before the fifth and the ninth loop, so there are three drops.
"""
import json
import os
import subprocess
import sys

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfiltfilt

RATE, FPS = 44100, 60
LOOP = 10.6652  # seconds, from the song's likeness to itself
BAR = LOOP / 8  # its snare is in the middle of each
ORDER = [0, 1, 2, 3, None, 4, 0, 1, 2, None, 3, 5]  # which loop follows which; None is four quiet bars


def samples(seconds):
    return int(round(seconds * RATE))


def cut(song, out):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", song, "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    y = np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)
    near = np.abs(y[samples(2.7):samples(3)]).max(1)
    drop = 2.7 + np.argmax(near > .25) / RATE - .004  # just before the first hit
    quiet = (drop - 2 * BAR, drop, 7)  # from, to, decibels louder
    parts = [(0, drop, 5)]
    for n in ORDER:
        parts += [quiet, quiet] if n is None else [(drop + n * LOOP, drop + (n + 1) * LOOP, 0)]
    parts.append((drop + 6 * LOOP, len(y) / RATE, 0))
    fade = samples(.004)
    rise = np.linspace(0, 1, fade)[:, None]
    mix = np.zeros((0, 2))
    for start, end, louder in parts:
        x = y[max(0, samples(start) - (fade if len(mix) else 0)):samples(end)] * 10 ** (louder / 20)
        if len(mix):
            mix[-fade:] = mix[-fade:] * (1 - rise) + x[:fade] * rise
            x = x[fade:]
        mix = np.vstack([mix, x])
    drops = [drop, drop + 4 * LOOP + 4 * BAR, drop + 8 * LOOP + 8 * BAR]
    dice = np.random.default_rng(4)

    def air(seconds, low, high):
        x = sosfiltfilt(butter(2, [low, high], "band", fs=RATE, output="sos"), dice.standard_normal((samples(seconds), 2)), axis=0)
        return x / np.abs(x).max(), np.linspace(0, 1, len(x))[:, None]

    for i, at in enumerate(drops):  # air rushes in, a tenth of a second of nothing, the drop
        long = 1.5 if i == 0 else 2.6
        x, t = air(long, 500, 6000)
        first = samples(at - long - .10)
        mix[first:first + len(x)] += x * t ** 3 * .22
        hush = np.linspace(1, .05, samples(.10))[:, None]
        mix[samples(at - .10):][:len(hush)] *= hush
        x, t = air(1.6, 1500, 9000)
        mix[samples(at):][:len(x)] += x * np.exp(-6 * t) * .10
    wavfile.write(os.path.join(out, "mix.wav"), RATE, (mix / max(1, np.abs(mix).max() / .98)).astype(np.float32))

    # What the pictures follow, for every frame.
    mono, size, step = mix.mean(1), 4096, RATE // FPS
    frames = int(len(mix) / RATE * FPS)
    padded = np.pad(mono, (size // 2, size))
    window = np.hanning(size)
    seen = np.array([np.abs(np.fft.rfft(padded[i * RATE // FPS:][:size] * window)) for i in range(frames)])
    pitch, edges = np.fft.rfftfreq(size, 1 / RATE), np.geomspace(35, 12000, 33)
    bands = np.array([np.sqrt((seen[:, (pitch >= a) & (pitch < max(b, a + 11))] ** 2).mean(1)) for a, b in zip(edges, edges[1:])]).T
    bands = np.log1p(bands)
    bands /= np.percentile(bands, 99, axis=0) + 1e-9
    low = sosfiltfilt(butter(2, 120, fs=RATE, output="sos"), mono)[:frames * step].reshape(frames, step)
    bass = np.sqrt((low ** 2).mean(1))
    bass /= np.percentile(bass, 99)
    with open(os.path.join(out, "music.json"), "w") as f:
        json.dump({"drop": round(drop, 4), "bar": BAR, "length": round(len(mix) / RATE, 3), "bass": [round(float(v), 3) for v in np.clip(bass, 0, 1)],
                   "bands": [[round(float(v), 2) for v in np.clip(row, 0, 1.1)] for row in bands]}, f)
    print("drops at", [round(d, 2) for d in drops], "length", round(len(mix) / RATE, 2))


def join(frames, out, film):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", f"{frames}/%04d.jpg", "-i", os.path.join(out, "mix.wav"),
                    "-af", "volume=-3dB,alimiter=limit=0.84:level=false,aresample=48000", "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "256k", "-metadata", "title=luno", "-movflags", "+faststart", "-shortest", film], check=True)


if __name__ == "__main__":
    if sys.argv[1] == "join":
        join(*sys.argv[2:])
    else:
        cut(*sys.argv[1:])
