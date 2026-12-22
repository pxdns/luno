"""Turns the captures (capture.py) into the website's pictures.  usage: pictures.py CAPTURE_DIR"""
import os
import sys

from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "site", "assets", "app")
for name, source in ({n: n for n in ("newtab-day", "newtab-night", "space-home", "space-travel", "space-study", "space-weekend", "colours")} | {"search": "search-5", "terminal": "terminal-19"}).items():
    picture = Image.open(os.path.join(sys.argv[1], source + ".png")).convert("RGB")
    picture.resize((2000, 1250), Image.LANCZOS).save(os.path.join(OUT, name + ".webp"), quality=80, method=6)
