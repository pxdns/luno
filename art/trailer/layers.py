# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Cuts pictures of the real browser into the parts of the exploded view, of the website.

usage: layers.py CAPTURE_DIR   (after capture.py and desktop.py, whose pictures lie there)
"""
import os
import sys

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
# name, picture, left, top, right, bottom, how round, width on the website
PARTS = [("page", "space-travel", 472, 20, 2860, 1780, 26, 1400),
         ("spaces", "space-travel", 0, 0, 472, 1800, 0, 420),
         ("search", "search-5", 612, 570, 2267, 929, 44, 1100),
         ("halo", "linux-open", 1033, 0, 1849, 327, 0, 816)]
for name, picture, left, top, right, bottom, r, width in PARTS:
    part = Image.open(os.path.join(sys.argv[1], picture + ".png")).convert("RGBA").crop((left, top, right, bottom))
    if name == "halo":  # square above, round below
        r = 54
    if r:
        mask = Image.new("L", (part.width * 2, part.height * 2))
        ImageDraw.Draw(mask).rounded_rectangle((0, -400 if name == "halo" else 0, mask.width - 1, mask.height - 1), r * 2, fill=255)
        part.putalpha(mask.resize(part.size, Image.LANCZOS))
    part.save(os.path.join(sys.argv[1], f"layer-{name}.png"))
    small = part.resize((width, round(width * part.height / part.width)), Image.LANCZOS)
    small.save(os.path.join(ROOT, "site", "assets", "app", f"layer-{name}.webp"), quality=84, method=6)
    print(name, small.size, [round(100 * v, 2) for v in (left / 2880, top / 1800, (right - left) / 2880, (bottom - top) / 1800)])
