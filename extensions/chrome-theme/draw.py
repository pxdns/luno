#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Draws the pictures of the themes: the glass of the tabs on the sky, and all of the brushed metal.

Needs numpy and Pillow. The pictures are kept in the repository, so this is only for changing them."""
import os

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
WIDE = 1600


def save(pixels, *path):
    image = Image.fromarray(np.clip(pixels, 0, 255).astype("uint8"))
    os.makedirs(os.path.join(HERE, *path[:-1]), exist_ok=True)
    image.quantize(96, dither=Image.Dither.NONE).save(os.path.join(HERE, *path), optimize=True)


def glass(kind, white, part):
    """The sky as it looks through frosted glass."""
    sky = Image.open(os.path.join(HERE, kind, "img", "sky.png")).convert("RGB").filter(ImageFilter.GaussianBlur(9))
    pixels = np.asarray(sky).astype(float)
    save(pixels * (1 - part) + np.array(white) * part, kind, "img", "tab.png")


def metal(tall, dark, light, seed, strength):
    """Sheet metal, brushed from side to side. Its ends fit together, as Chrome lays it out side by side."""
    noise = np.random.default_rng(seed).normal(size=(tall, WIDE))
    waves = np.fft.rfftfreq(WIDE) * WIDE
    grain = sum(np.fft.irfft(np.fft.rfft(noise, axis=1) * np.exp(-(waves / cut) ** 2), WIDE, axis=1) * np.sqrt(WIDE / cut) for cut in (4, 14, 50)) / 3
    across = np.arange(WIDE) / WIDE * 2 * np.pi
    shine = 0.5 + 0.3 * np.sin(2 * across + 0.6) + 0.2 * np.sin(5 * across + 2)
    tone = np.clip(shine[None, :] + grain * strength, 0, 1.15)[..., None]
    return np.array(dark) * (1 - tone) + np.array(light) * tone


glass("day", (255, 255, 255), 0.34)
glass("night", (120, 150, 215), 0.2)
for kind, frame, away, tab, bar in (
    ("metal-day", ((150, 156, 165), (196, 201, 208)), ((186, 190, 197), (212, 216, 221)), ((184, 189, 197), (222, 226, 231)), ((222, 225, 230), (246, 247, 249))),
    ("metal-night", ((34, 36, 41), (66, 69, 76)), ((40, 42, 47), (56, 58, 64)), ((46, 49, 55), (74, 78, 85)), ((90, 94, 102), (112, 116, 125))),
):
    save(metal(160, *frame, 3, 0.16), kind, "img", "metal.png")
    save(metal(160, *away, 3, 0.1), kind, "img", "metal_away.png")
    plate = metal(160, *tab, 5, 0.16)
    save(plate, kind, "img", "tab.png")
    save(metal(128, *bar, 8, 0.12), kind, "img", "bar.png")
