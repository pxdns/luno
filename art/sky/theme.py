#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""luno's theme, written for the film in scene.js and made entirely here: no samples, no other
recording. usage: theme.py OUT.wav   Needs numpy.

D major, 80 beats a minute, so a bar is three seconds and the changes fall on the picture:
 0 s clouds   1 s the first leap   3 s the dive   4.7 s the second leap   6 s sunset
 9 s night and the climb   12 s the seal curls round the moon   13 s the logo
"""
import sys
import wave

import numpy as np

RATE, LENGTH = 44100, 18.0
N = int(RATE * LENGTH)
rng = np.random.default_rng(20)
dry, wet = np.zeros((N, 2)), np.zeros((N, 2))
NAMES = {"C": 0, "C#": 1, "D": 2, "E": 4, "F#": 6, "G": 7, "G#": 8, "A": 9, "B": 11}


def hz(note):
    return 440 * 2 ** ((NAMES[note[:-1]] + 12 * (int(note[-1]) + 1) - 69) / 12)


def put(sound, start, gain, pan=0.0, room=0.4):
    i = int(start * RATE)
    sound = sound[: max(0, N - i)] * gain
    a = (pan + 1) * np.pi / 4
    stereo = np.column_stack([sound * np.cos(a), sound * np.sin(a)])
    dry[i : i + len(sound)] += stereo * (1 - room * .5)
    wet[i : i + len(sound)] += stereo * room


def time(seconds):
    return np.arange(int(seconds * RATE)) / RATE


def fade(t, attack, end, release):
    return np.clip(t / attack, 0, 1) ** 1.5 * np.clip((end - t) / release, 0, 1) ** 1.5


def piano(note, start, gain, seconds=4.0, pan=0.0):
    """A felt piano: soft hammer, high partials gone quickly."""
    f, t = hz(note), time(seconds)
    out = np.zeros_like(t)
    for k in range(1, 13):
        fk = f * k * np.sqrt(1 + .00035 * k * k)
        if fk > 9000:
            break
        for detune in (-.35, .4):  # two strings a hair apart
            out += np.exp(-t * (.55 + .42 * k) * (f / 330) ** .45) * np.sin(2 * np.pi * (fk + detune * .5) * t + rng.random() * .4) / k ** 1.75
    thump = np.convolve(rng.standard_normal(len(t)), np.ones(90) / 90, "same") * np.exp(-t * 60)
    out = (out + thump * .5) * np.clip(t / .006, 0, 1) * np.clip((seconds - t) / .3, 0, 1)
    put(out, start, gain * .5, pan, .55)


def harp(note, start, gain, pan=0.0):
    """A plucked string (Karplus-Strong)."""
    f = hz(note)
    period = int(RATE / f)
    line = np.convolve(rng.uniform(-1, 1, period), np.ones(7) / 7, "same")
    out = np.empty(int(2.6 * RATE))
    for i in range(0, len(out), period):
        out[i : i + period] = line[: len(out) - i]
        line = .996 * (.5 * line + .5 * np.roll(line, 1))
    put(out * np.clip((2.6 - time(2.6)) / .4, 0, 1), start, gain, pan, .65)


def bell(note, start, gain, pan=0.0):
    f, t = hz(note), time(3.6)
    out = sum(a * np.sin(2 * np.pi * f * m * t) * np.exp(-t * d) for m, a, d in ((1, 1, 1.5), (2.01, .22, 2.6), (3.98, .16, 5), (6.9, .05, 11)))
    put(out * np.clip(t / .003, 0, 1), start, gain, pan, .8)


def strings(note, start, seconds, gain, bright=5.0, attack=1.1, pan=0.0, release=1.2):
    """A small section: seven players, each slightly out of time and tune."""
    f, t = hz(note), time(seconds + release)
    out = np.zeros((len(t), 2))
    for player in range(7):
        rate, depth = 4.8 + rng.random() * .9, .0022 + rng.random() * .0016
        tune = f * (1 + rng.normal(0, .0011))
        phase = 2 * np.pi * np.cumsum(tune * (1 + depth * np.clip(t / 1.4, 0, 1) * np.sin(2 * np.pi * rate * t + rng.random() * 6.3))) / RATE + rng.random() * 6.3
        voice = np.zeros_like(t)
        swell = .7 + .3 * np.sin(np.pi * np.clip(t / seconds, 0, 1))
        for k in range(1, 15):
            if f * k > 7500:
                break
            voice += np.sin(k * phase) / k * np.exp(-(k - 1) / (bright * swell))
        a = (pan + rng.uniform(-.5, .5) + 1) * np.pi / 4
        out += voice[:, None] * [np.cos(a), np.sin(a)]
    out *= (fade(t, attack, seconds + release, release) * gain / 5)[:, None]
    i = int(start * RATE)
    n = min(len(out), N - i)
    dry[i : i + n] += out[:n] * .65
    wet[i : i + n] += out[:n] * .5


def bass(note, start, seconds, gain):
    f, t = hz(note), time(seconds)
    put((np.sin(2 * np.pi * f * t) + .22 * np.sin(4 * np.pi * f * t) + .06 * np.sin(6 * np.pi * f * t)) * fade(t, .12, seconds, .8), start, gain, 0, .15)


def air(start, seconds, gain, low, high, peak=.35):
    """Wind and cloud: noise whose colour rises and falls."""
    n = int(seconds * RATE)
    spectrum = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / RATE)
    a, b = (np.fft.irfft(spectrum * np.exp(-(np.log(np.maximum(f, 1) / c) / .7) ** 2), n) for c in (low, high))
    x = np.arange(n) / n
    shape = np.where(x < peak, x / peak, (1 - x) / (1 - peak)) ** 1.8
    out = a / a.std() * (1 - shape) + b / b.std() * shape
    put(out * shape, start, gain, rng.uniform(-.3, .3), .5)


# ---- the harmony: Dadd9 | Gmaj7 - A | Bm9 - Em9 | Gmaj9 - A | D ----
CHORDS = [(0.0, 3.2, ["D3", "A3", "E4", "F#4"], "D2"), (3.0, 1.7, ["B2", "G3", "D4", "F#4"], "G1"), (4.5, 1.7, ["C#3", "A3", "E4", "A4"], "A1"),
          (6.0, 1.7, ["B2", "F#3", "D4", "A4"], "B1"), (7.5, 1.7, ["B2", "G3", "D4", "F#4"], "E2"),
          (9.0, 1.7, ["D3", "G3", "B3", "A4"], "G1"), (10.5, 1.7, ["C#3", "A3", "D4", "E4"], "A1"), (12.0, 4.6, ["D3", "A3", "D4", "F#4"], "D2")]
LEVEL = [.16, .19, .23, .24, .22, .17, .25, .24]
for (start, seconds, notes, root), level in zip(CHORDS, LEVEL):
    for i, note in enumerate(notes):
        strings(note, max(0, start - .12), seconds, level * (.8 if i else 1), 4 + 14 * level, 1.3 if start == 0 else .5, (i - 1.5) * .3)
    bass(root, start, min(seconds + .3, 4.4), .15 if start else .07)

# ---- the theme: five notes that climb and settle, like the seal ----
THEME = [(1.125, "A4", .5), (1.5, "D5", .62), (2.25, "E5", .5), (2.625, "F#5", .66), (3.75, "D5", .42), (4.125, "B4", .40),
         (4.875, "E5", .56), (5.25, "A5", .74), (6.0, "F#5", .62), (6.75, "E5", .46), (7.125, "D5", .46), (7.5, "G5", .60), (8.25, "F#5", .44), (8.625, "E5", .38),
         (9.375, "B4", .34), (9.75, "D5", .40), (10.5, "E5", .50), (10.875, "F#5", .56), (11.25, "A5", .70), (12.0, "A5", .60), (12.375, "F#5", .44), (12.75, "D5", .62)]
for start, note, gain in THEME:
    piano(note, start + rng.uniform(-.008, .008), gain * .62, pan=.12)
    if start in (1.5, 5.25, 7.5, 11.25, 12.75):
        piano(note[:-1] + str(int(note[-1]) - 1), start, gain * .34, pan=-.12)
# A violin line takes the tune up at sunset and carries it to the moon.
for start, seconds, note, gain in [(5.25, .8, "A5", .10), (6.0, 1.5, "F#5", .13), (7.5, 1.4, "G5", .13), (10.5, .75, "E5", .10), (11.25, .85, "A5", .15), (12.0, .8, "A5", .12), (12.75, 3.6, "D6", .10)]:
    strings(note, start - .06, seconds, gain, 6, .28, .25, .7)

# ---- harp: ripples under the leaps ----
FIGURES = [(3.0, ["G3", "D4", "F#4", "B4"]), (4.5, ["A3", "E4", "A4", "C#5"]), (6.0, ["B3", "F#4", "A4", "D5"]), (7.5, ["E3", "B3", "G4", "D5"]), (10.5, ["A3", "E4", "A4", "D5"])]
for start, notes in FIGURES:
    for i, note in enumerate(notes + notes[2:0:-1] + notes[2:3]):
        if start + i * .1875 < 12:
            harp(note, start + i * .1875 + rng.uniform(0, .008), .075 + .02 * (i == 0), (i % 4 - 1.5) * .35)
for start, notes in [(.86, "D4 F#4 A4 D5 E5 F#5 A5"), (4.42, "A4 C#5 E5 A5 B5 C#6 E6"), (12.55, "D4 A4 D5 E5 F#5 A5 D6 E6 F#6 A6")]:
    for i, note in enumerate(notes.split()):
        harp(note, start + i * .055, .045 + .006 * i, -.6 + .13 * i)

# ---- stars and moon ----
for start, note, pan in [(8.4, "F#6", -.6), (8.8, "B6", .5), (9.2, "D7", -.2), (9.65, "A6", .7), (10.1, "E7", -.5), (10.6, "B6", .3), (11.1, "F#7", -.7), (13.12, "D6", 0), (13.12, "A6", .3), (13.5, "F#6", -.4), (13.9, "E7", .5), (14.6, "A7", -.3)]:
    bell(note, start, .045 if start < 13 else .055, pan)

# ---- cloud ----
air(0, 18, .010, 260, 520, .3)
air(.55, 1.9, .055, 420, 2600)
air(2.75, 1.7, .040, 700, 1300, .5)
air(4.2, 1.9, .055, 420, 2800)
air(11.0, 2.6, .022, 900, 4200, .6)

# ---- the room ----
n = int(3.4 * RATE)
t = np.arange(n) / RATE
f = np.fft.rfftfreq(n, 1 / RATE)
impulse = np.zeros((n, 2))
for low, high, decay in ((90, 500, 1.55), (500, 2200, 1.9), (2200, 9000, 3.4)):
    for c in (0, 1):
        band = np.fft.rfft(rng.standard_normal(n))
        band[(f < low) | (f >= high)] = 0
        impulse[:, c] += np.fft.irfft(band, n) * np.exp(-t * decay * 1.6)
impulse *= (np.clip(t / .025, 0, 1) ** 2)[:, None]
impulse /= np.sqrt((impulse ** 2).sum(0))
size = 1 << int(np.ceil(np.log2(N + n)))
room = np.column_stack([np.fft.irfft(np.fft.rfft(wet[:, c], size) * np.fft.rfft(impulse[:, c], size), size)[:N] for c in (0, 1)])
mix = dry + room * .85
spectrum, f = np.fft.rfft(mix, axis=0), np.fft.rfftfreq(N, 1 / RATE)
spectrum *= (1 / np.sqrt(1 + (32 / np.maximum(f, 1)) ** 6))[:, None]  # nothing below hearing
mix = np.fft.irfft(spectrum, N, axis=0)
mix = np.tanh(mix / np.abs(mix).max() * 1.35)
mix *= .84 / np.abs(mix).max()
clock = np.arange(N) / RATE
mix *= (np.clip(clock / .15, 0, 1) * np.clip((17 - clock) / 2.4, 0, 1) ** 1.3)[:, None]
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes((mix[: 17 * RATE] * 32767).astype("<i2").tobytes())
