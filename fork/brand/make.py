#!/usr/bin/env python3
"""Draws luno's app icons and marks as SVG, from logo.svg. fork/brand/render.cjs turns them into PNG, ICO and ICNS."""
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))


def shapes(name):  # drawn by logo.py
    with open(os.path.join(HERE, name)) as f:
        return f.read().split(">", 1)[1].rsplit("</svg>", 1)[0]


def save(name, body, box="0 0 96 96"):
    with open(os.path.join(HERE, name), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="{box}" role="img" '
                f'aria-label="luno">\n  <title>luno</title>\n  {body}\n</svg>\n')


def tile(sky, moon, logo, scale):
    """The app icon: the logo as a full moon in the night, one that is easy to find among blue and white icons."""
    at, shape = 48 - 50 * scale, re.search(r' d="([^"]+)"', shapes(logo))[1]
    return (f'<defs><linearGradient id="sky" x1=".2" y1="0" x2=".7" y2="1"><stop stop-color="{sky[0]}"/><stop offset="1" stop-color="{sky[1]}"/></linearGradient>'
            f'<linearGradient id="moon" x1=".2" y1="0" x2=".8" y2="1"><stop stop-color="{moon[0]}"/><stop offset="1" stop-color="{moon[1]}"/></linearGradient></defs>'
            f'<rect x="4" y="4" width="88" height="88" rx="21" fill="url(#sky)"/>'
            f'<path transform="translate({at:.2f} {at:.2f}) scale({scale})" fill="url(#moon)" fill-rule="evenodd" d="{shape}"/>')


NIGHT, MOON = ("#1f3a86", "#070d2a"), ("#fff6e3", "#ffd59a")
save("app-icon.svg", tile(NIGHT, MOON, "logo.svg", .75))
save("app-icon-small.svg", tile(NIGHT, MOON, "logo-small.svg", .86))
save("app-icon-private.svg", tile(("#5b3a9e", "#1c0f3d"), ("#f4ecff", "#c9b0ff"), "logo.svg", .75))
for name, logo, line in (("luno-day.svg", "logo.svg", "#fff"), ("luno-night.svg", "logo-dark.svg", "#16245c")):
    # On the sky of a new tab the line keeps its own colour, whatever cloud is behind it.
    for folder in ("overlay/content", "../site/assets/sky"):
        save(os.path.join("..", folder, name), f'<circle cx="50" cy="50" r="43.4" fill="{line}"/>' + shapes(logo), "4 4 92 92")
save("mark-light.svg", shapes("logo.svg"), "0 0 100 100")
save("mark-dark.svg", shapes("logo-dark.svg"), "0 0 100 100")


def plain(name, colour, size=16):
    """The logo in one colour, for small places in the interface."""
    with open(os.path.join(HERE, "app", name), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="4 4 92 92" fill="{colour}" fill-opacity="context-fill-opacity">'
                + shapes("logo-plain.svg").replace(' fill="currentColor"', "") + "</svg>\n")


def wordmark(name, colour, box, scale, x, y):
    # "luno" in plain strokes, so it needs no font.
    letters = "M4 2V34 M16 14V24A10 10 0 0 0 36 24V14 M48 34V24A10 10 0 0 1 68 24V34 M80 24A10 10 0 1 0 100 24A10 10 0 1 0 80 24"
    path = f'<path d="{letters}" fill="none" stroke="{colour}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'
    with open(os.path.join(HERE, "app", name), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}"><g transform="translate({x} {y}) scale({scale})">{path}</g></svg>\n')


wordmark("about-wordmark.svg", "#fff", "0 0 260 56", 1.3, 4, 4)
wordmark("firefox-wordmark.svg", "context-fill #1B4F96", "0 0 80 56", 0.7, 3, 14)
with open(os.path.join(HERE, "app-icon.svg")) as source, open(os.path.join(HERE, "app", "about-logo.svg"), "w") as f:
    f.write(source.read())
with open(os.path.join(HERE, "app", "document_pdf.svg"), "w") as f:
    f.write('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">'
            '<path d="M56 10H158L214 66V230A16 16 0 0 1 198 246H56A16 16 0 0 1 40 230V26A16 16 0 0 1 56 10Z" fill="#F4F9FF" stroke="#8a8f9c" stroke-width="4"/>'
            '<path d="M158 10V50A16 16 0 0 0 174 66H214" fill="none" stroke="#8a8f9c" stroke-width="4"/>'
            '<rect x="24" y="140" width="164" height="68" rx="14" fill="#B3402A"/>'
            '<path d="M50 192V156H63A11 11 0 0 1 63 178H50 M92 156V192H100A18 18 0 0 0 100 156Z M138 192V156H160 M138 174H155" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>\n')
plain("plain.svg", "context-fill")
# Keepsake's icon. A black one is tinted by the Mac itself, to suit the menu bar.
with open(os.path.join(HERE, "../overlay/content/tray-mac.svg"), "w") as f:
    f.write('<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="4 4 92 92" fill="#000">' + shapes("logo-plain.svg").replace(' fill="currentColor"', "") + "</svg>\n")
with open(os.path.join(HERE, "app-icon-small.svg")) as source, open(os.path.join(HERE, "../overlay/content/tray.svg"), "w") as f:
    f.write(source.read().replace('width="1024" height="1024"', 'width="32" height="32"'))
try:
    from PIL import Image
except ImportError:
    print("tray.argb was not made anew: that needs Pillow, and app/icon64.png from render.cjs")
else:  # as Linux wants it
    points = Image.open(os.path.join(HERE, "app", "icon64.png")).convert("RGBA").tobytes()
    with open(os.path.join(HERE, "../launcher/src/tray.argb"), "wb") as f:
        f.write(b"".join(points[i + 3:i + 4] + points[i:i + 3] for i in range(0, len(points), 4)))


def shield(name, mark):
    with open(os.path.join(HERE, "shields", name), "w") as f:
        f.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#CFE7FF"/><stop offset="1" stop-color="#4C9CF0"/></linearGradient></defs>'
                '<path d="M100 14L172 38V98C172 144 140 174 100 188C60 174 28 144 28 98V38Z" fill="url(#a)"/><path d="M100 14L172 38V98C172 144 140 174 100 188Z" fill="#1B4F96" opacity=".18"/>'
                f'<path d="{mark}" fill="none" stroke="#fff" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/></svg>\n')


shield("shield-check.svg", "M66 100L91 126L138 72")
shield("shield-alert.svg", "M100 58V106M100 140V140.1")
shield("shield-cross.svg", "M74 72L126 128M126 72L74 128")
