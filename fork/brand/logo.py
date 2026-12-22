#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""luno's logo: a pangolin asleep, curled up into a circle like the moon.

One circle; one line cut into it draws the head and the tail drawn up under it; a short line is the
closed eye. Writes logo.svg (in colour), logo-dark.svg (brighter, for dark places), logo-small.svg
(bolder lines) and logo-plain.svg (one colour). Needs numpy and shapely.
"""
import math
import os

import numpy as np
from shapely.geometry import LineString, Point

HERE = os.path.dirname(os.path.abspath(__file__))
# Cubic curves: under the tail from outside the circle, round the nose, over the brow to behind the ear.
HEAD = [((99, 50), (93, 64), (83, 74.5), (68, 79)), ((68, 79), (54, 83.2), (38, 79.5), (28.6, 70.6)),
        ((28.6, 70.6), (24.6, 66.8), (25.6, 63.2), (30.6, 62)), ((30.6, 62), (41, 59.5), (47.4, 55.4), (53.4, 49.2)),
        ((53.4, 49.2), (58.4, 44), (64, 41.6), (70.6, 41.8))]


def bezier(p, n=60):
    t = np.linspace(0, 1, n)[:, None]
    a, b, c, d = np.array(p, float)
    return (1 - t)**3 * a + 3 * (1 - t)**2 * t * b + 3 * (1 - t) * t * t * c + t**3 * d


def mark(line=4.6, lid=3.0):
    head = LineString(np.vstack([bezier(p) for p in HEAD])).buffer(line / 2, 32)
    t = np.linspace(0, 1, 40)
    eye = LineString(np.c_[52.2 + 10.4 * t, 64.6 + 2.5 * np.sin(math.pi * t)]).buffer(lid / 2, 32)
    whole = Point(50, 50).buffer(44, 128).difference(head).difference(eye)
    return whole.buffer(-.5, 32).buffer(.5, 32)  # no needle-sharp points


def d(shape):
    out = []
    for part in getattr(shape, "geoms", [shape]):
        for ring in [part.exterior, *part.interiors]:
            out.append("M" + "L".join(f"{x:.2f} {y:.2f}" for x, y in list(ring.simplify(.008).coords)[:-1]) + "Z")
    return "".join(out)


def colour(shape, top, bottom):
    return (f'<defs><linearGradient id="luno" gradientUnits="userSpaceOnUse" x1="22" y1="12" x2="76" y2="92"><stop stop-color="{top}"/><stop offset="1" stop-color="{bottom}"/></linearGradient></defs>'
            f'<path fill="url(#luno)" fill-rule="evenodd" d="{d(shape)}"/>')


if __name__ == "__main__":
    start = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="luno">'
    small = mark(6.6, 5.4)
    for name, inner in (("logo.svg", colour(mark(), "#4aa3ff", "#1b2f86")), ("logo-dark.svg", colour(mark(), "#a9d8ff", "#4a86ee")),
                        ("logo-small.svg", colour(small, "#4aa3ff", "#1b2f86")),
                        ("logo-plain.svg", f'<path fill="currentColor" fill-rule="evenodd" d="{d(small)}"/>')):
        with open(os.path.join(HERE, name), "w") as f:
            f.write(start + inner + "</svg>\n")
