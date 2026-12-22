#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""luno's logo: a resting seal, head and tail up, in the shape of a crescent moon.

The body is a spine with a thickness along it, so every contour is one smooth curve.
Needs numpy and shapely.
"""
import math
import os

import numpy as np
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

HERE = os.path.dirname(os.path.abspath(__file__))


def spline(points, n=400):
    """A centripetal Catmull-Rom curve through the points."""
    p = np.array(points, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    per = n // (len(p) - 3)
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        t0 = 0
        t1 = t0 + np.linalg.norm(b - a) ** .5
        t2 = t1 + np.linalg.norm(c - b) ** .5
        t3 = t2 + np.linalg.norm(d - c) ** .5
        t = np.linspace(t1, t2, per, endpoint=False)[:, None]
        a1 = (t1 - t) / (t1 - t0) * a + (t - t0) / (t1 - t0) * b
        a2 = (t2 - t) / (t2 - t1) * b + (t - t1) / (t2 - t1) * c
        a3 = (t3 - t) / (t3 - t2) * c + (t - t2) / (t3 - t2) * d
        b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
        b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
        out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    return np.vstack(out + [p[-2][None]])


def tube(spine, widths):
    """The outline of a spine whose half-width is given at even steps along it."""
    s = spline(spine)
    step = np.r_[0, np.cumsum(np.hypot(*np.diff(s, axis=0).T))]
    w = spline([(i * 10, v) for i, v in enumerate(widths)])
    r = np.interp(step / step[-1] * w[-1, 0], w[:, 0], w[:, 1])
    return unary_union([Polygon([*_pair(s[i], s[i + 1], r[i], r[i + 1])]).buffer(0) for i in range(len(s) - 1)]
                       + [Point(*q).buffer(max(v, .01), 48) for q, v in zip(s, r)])


def _pair(p, q, a, b):
    d = q - p
    n = np.array([-d[1], d[0]]) / (np.hypot(*d) or 1)
    return p + n * a, q + n * b, q - n * b, p - n * a


def leaf(spine, width):
    return tube(spine, [.5, width * .8, width, width * .82, width * .35])


def path(shape, digits=2):
    """A shape as SVG cubics, thinned to the points that matter."""
    parts = getattr(shape, "geoms", [shape])
    out = []
    for part in parts:
        for ring in [part.exterior, *part.interiors]:
            pts = np.array(ring.simplify(.012).coords)[:-1]
            n = len(pts)
            d = f"M{pts[0][0]:.{digits}f} {pts[0][1]:.{digits}f}"
            for i in range(1, n):
                d += f"L{pts[i][0]:.{digits}f} {pts[i][1]:.{digits}f}"
            out.append(d + "Z")
    return "".join(out)


def arc(cx, cy, r, start, end, n=9):
    """Points on a circle; angles in degrees, clockwise from the right as SVG's y points down."""
    return [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in np.linspace(start, end, n)]


def fin(root, tip, bulge, width):
    """A flipper: pointed where it starts, broad and round at the end."""
    root, tip = np.array(root, float), np.array(tip, float)
    side = np.array([-(tip - root)[1], (tip - root)[0]]) * bulge
    return tube([root, root + (tip - root) * .35 + side, root + (tip - root) * .7 + side * .9, tip],
                [width * .55, width * .85, width, width * .72])


def flow(shape, sigma):
    """Evens out the curvature all the way round, so no corner is left by the construction."""
    ring = shape.exterior
    n = 1600
    pts = np.array([ring.interpolate(i / n, normalized=True).coords[0] for i in range(n)])
    k = sigma / (ring.length / n)
    i = np.arange(-int(4 * k), int(4 * k) + 1)
    g = np.exp(-i ** 2 / (2 * k * k))
    g /= g.sum()
    long = np.vstack([pts[-len(i):], pts, pts[:len(i)]])
    return Polygon(np.column_stack([np.convolve(long[:, c], g, "same") for c in (0, 1)])[len(i):-len(i)])


def seal():
    # 100 x 100. The body follows one circle, tail top left, head top right, like a crescent moon.
    body = tube(arc(47, 38, 32.5, 186, 8, 14), [2.6, 4.4, 7, 9.8, 12.2, 13.8, 14.2, 13.4, 12.2, 11.4])
    head = Point(78.4, 32).buffer(13.4, 64)
    muzzle = tube([(82, 34.5), (86, 35.4), (89.6, 35.6)], [9.8, 8.4, 6.6])
    tail = unary_union([fin((15.4, 39), (3.4, 24.6), .12, 4.6), fin((15.4, 39), (22.8, 20.6), -.12, 4.6)])
    smooth = lambda shape, r: shape.buffer(r, 64).buffer(-r, 64)  # rounds inner corners only
    whole = smooth(unary_union([body, head]), 15)
    whole = smooth(unary_union([whole, muzzle]), 10)
    whole = flow(smooth(unary_union([whole, tail]), 2), 1.1)
    crease = tube(arc(51, 55.5, 21.5, -8, 66, 24), [1.6, 1.6, 1.6])
    eye = Point(83, 29).buffer(2.35, 48)
    return whole.difference(crease).difference(eye)


MOON = (45.4, 28.5, 10.4)


if __name__ == "__main__":
    d = path(seal())
    with open(os.path.join(HERE, "logo.svg"), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="luno"><path fill="currentColor" fill-rule="evenodd" d="{d}"/><circle cx="{MOON[0]}" cy="{MOON[1]}" r="{MOON[2]}" fill="var(--moon, currentColor)"/></svg>\n')
