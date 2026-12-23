# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Makes luno's sounds for the iPhone from nothing but arithmetic: python3 phones/sounds/make.py

Every sound uses the same five notes (D flat major pentatonic), so that two at once never clash.
"""
import os
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
RATE = 44100
NOTE = {n: 440 * 2 ** ((m - 69) / 12) for n, m in {
    "Db4": 61, "Ab4": 68, "Db5": 73, "Eb5": 75, "F5": 77, "Ab5": 80, "Bb5": 82, "Db6": 85, "Eb6": 87, "F6": 89, "Ab6": 92}.items()}
noise = np.random.default_rng(7)


def clock(seconds):
    return np.arange(int(seconds * RATE)) / RATE


def bell(note, seconds=.6, soft=.004, air=.25):
    """A small glass bell: a pure tone, a quieter octave and a very short high shimmer."""
    t, f = clock(seconds), NOTE[note]
    tone = np.sin(2 * np.pi * f * t) * np.exp(-t * 7 / seconds)
    tone += air * np.sin(2 * np.pi * 2.001 * f * t) * np.exp(-t * 12 / seconds)
    tone += air * .4 * np.sin(2 * np.pi * 4.07 * f * t) * np.exp(-t * 40 / seconds)
    return tone * np.minimum(1, t / soft)


def drop(start, end, seconds=.12, bend=30):
    """A water drop: one tone that slides from one pitch to another."""
    t = clock(seconds)
    pitch = NOTE[end] + (NOTE[start] - NOTE[end]) * np.exp(-t * bend)
    return np.sin(2 * np.pi * np.cumsum(pitch) / RATE) * np.exp(-t * 6 / seconds) * np.minimum(1, t / .003)


def breath(seconds, low, high, peak=.4):
    """Wind: noise between two pitches that swells and fades."""
    n = int(seconds * RATE)
    spectrum = np.fft.rfft(noise.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / RATE)
    centre, width = np.sqrt(low * high), np.log(high / low) / 2
    spectrum *= np.exp(-(np.log(np.maximum(f, 1) / centre) / width) ** 2)
    x = np.linspace(0, 1, n)
    shape = np.where(x < peak, np.sin(np.pi / 2 * x / peak), np.cos(np.pi / 2 * (x - peak) / (1 - peak))) ** 2
    out = np.fft.irfft(spectrum, n) * shape
    return out / np.abs(out).max()


def mix(*parts):
    """(start in seconds, loudness, sound) laid over each other, with a little room around them."""
    out = np.zeros(int(max(at + len(s) / RATE for at, _, s in parts) * RATE) + int(.35 * RATE))
    for at, loud, sound in parts:
        i = int(at * RATE)
        out[i:i + len(sound)] += loud * sound
    dry = out.copy()
    for delay, loud in ((.043, .16), (.071, .12), (.113, .08), (.167, .05)):
        i = int(delay * RATE)
        out[i:] += loud * dry[:-i]
    fade = int(.05 * RATE)
    out[-fade:] *= np.linspace(1, 0, fade)
    return out


SOUNDS = {
    # name: (loudness of the peak, sound)
    "tap": (.22, mix((0, 1, drop("Ab6", "Db6", .07, 60)))),
    "tab-open": (.38, mix((0, .7, bell("Db5", .35)), (.07, 1, bell("Ab5", .5)))),
    "tab-close": (.32, mix((0, 1, bell("Ab5", .3)), (.07, .7, bell("Db5", .4)))),
    "space": (.34, mix((0, .5, breath(.45, 500, 2600)), (.12, .6, bell("Eb5", .6)), (.18, .5, bell("Bb5", .6)))),
    "blocked": (.30, mix((0, .45, breath(.14, 250, 900, .15)), (0, 1, drop("Db5", "Db4", .13, 35)))),
    "added": (.42, mix((0, .7, bell("Db5", .5)), (.09, .8, bell("F5", .5)), (.18, .9, bell("Ab5", .6)), (.27, 1, bell("Db6", 1.0)))),
    "removed": (.30, mix((0, .4, breath(.3, 300, 1200, .2)), (0, 1, drop("Ab5", "Db5", .22, 14)))),
    "refresh": (.30, mix((0, 1, drop("Db5", "Db6", .1, 28)), (.09, .8, drop("Ab5", "Ab6", .1, 28)))),
    "error": (.30, mix((0, 1, bell("Eb5", .25, air=.1)), (.13, 1, bell("Db5", .4, air=.1)))),
    "hello": (.45, mix((0, .35, breath(2.2, 300, 2400, .55)), (.5, .5, bell("Db4", 2.2, .08)), (.7, .6, bell("Ab4", 2.0, .05)),
                       (.95, .7, bell("F5", 1.8, .02)), (1.25, .8, bell("Ab5", 1.7)), (1.55, .8, bell("Eb6", 1.8)))),
}


def save(path, sound):
    with wave.open(path, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())


if __name__ == "__main__":
    for name, (peak, sound) in SOUNDS.items():
        sound = sound / np.abs(sound).max() * peak
        save(os.path.join(HERE, name + ".wav"), sound)
        print(f"{name:10} {len(sound) / RATE:.2f} s, loudest {20 * np.log10(np.abs(sound).max()):.1f} dB, first and last sample {sound[0]:.3f} {sound[-1]:.3f}")
