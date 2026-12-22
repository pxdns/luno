#!/usr/bin/env python3
"""Draws luno's app icons and marks as SVG, from logo.svg. fork/brand/render.cjs turns them into PNG, ICO and ICNS."""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "logo.svg")) as f:  # drawn by logo.py
    SHAPES = f.read().split(">", 1)[1].rsplit("</svg>", 1)[0]


def save(name, body, box="0 0 96 96"):
    with open(os.path.join(HERE, name), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="{box}" role="img" '
                f'aria-label="luno">\n  <title>luno</title>\n  {body}\n</svg>\n')


def seal(colour, moon, scale, x, y):
    shapes = SHAPES.replace("var(--moon, currentColor)", moon).replace("currentColor", colour)
    return f'<g transform="translate({x} {y}) scale({scale})">{shapes}</g>'


def tile(top, bottom, cloud, moon, stars=""):
    """The app icon: the seal and the moon over a bank of cloud."""
    return (f'<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="{top}"/><stop offset="1" stop-color="{bottom}"/></linearGradient>'
            f'<linearGradient id="light" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".5"/><stop offset=".35" stop-color="#fff" stop-opacity="0"/></linearGradient>'
            f'<clipPath id="tile"><rect x="4" y="4" width="88" height="88" rx="21"/></clipPath></defs>'
            f'<g clip-path="url(#tile)"><rect width="96" height="96" fill="url(#sky)"/>{stars}'
            f'<g fill="{cloud}"><g opacity=".45"><circle cx="16" cy="82" r="13"/><circle cx="36" cy="86" r="15"/><circle cx="60" cy="84" r="14"/><circle cx="82" cy="79" r="16"/></g>'
            f'<g opacity=".75"><circle cx="8" cy="94" r="12"/><circle cx="27" cy="97" r="14"/><circle cx="49" cy="98" r="14"/><circle cx="71" cy="96" r="13"/><circle cx="89" cy="94" r="12"/></g></g></g>'
            f'{seal("#fff", moon, .74, 11.5, 9.5)}'
            f'<rect x="4.7" y="4.7" width="86.6" height="86.6" rx="20.3" fill="none" stroke="url(#light)" stroke-width="1.4"/>')


STARS = '<g fill="#fff">' + "".join(f'<circle cx="{x}" cy="{y}" r="{r}"/>' for x, y, r in ((17, 20, .9), (30, 13, .6), (52, 12, .8), (80, 15, .7), (86, 30, .5), (12, 38, .5))) + "</g>"
save("app-icon.svg", tile("#2F8BEF", "#A9D8FF", "#fff", "#FFF3D6"))
save("app-icon-private.svg", tile("#0E1838", "#3A4F8F", "#7F95D0", "#FFE9B8", STARS))
save("mark-light.svg", seal("#1B4F96", "#1B4F96", 1, 0, 0), "0 0 100 100")
save("mark-dark.svg", seal("#fff", "#FFE9B8", 1, 0, 0), "0 0 100 100")


def plain(name, colour, size=16):
    """The logo in one colour, for small places in the interface."""
    with open(os.path.join(HERE, "app", name), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 10 98 80" fill="{colour}" fill-opacity="context-fill-opacity">'
                + SHAPES.replace("var(--moon, currentColor)", "inherit").replace(' fill="currentColor"', "").replace(' fill="inherit"', "") + "</svg>\n")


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


def shield(name, mark):
    with open(os.path.join(HERE, "seal", name), "w") as f:
        f.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#CFE7FF"/><stop offset="1" stop-color="#4C9CF0"/></linearGradient></defs>'
                '<path d="M100 14L172 38V98C172 144 140 174 100 188C60 174 28 144 28 98V38Z" fill="url(#a)"/><path d="M100 14L172 38V98C172 144 140 174 100 188Z" fill="#1B4F96" opacity=".18"/>'
                f'<path d="{mark}" fill="none" stroke="#fff" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/></svg>\n')


shield("shield-check.svg", "M66 100L91 126L138 72")
shield("shield-alert.svg", "M100 58V106M100 140V140.1")
shield("shield-cross.svg", "M74 72L126 128M126 72L74 128")
