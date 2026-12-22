#!/usr/bin/env python3
"""Draws luno's mark and app icons as SVG. fork/brand/render.cjs turns them into PNG, ICO and ICNS."""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
RX, RY = 44, 13
RING = "translate(48 57) rotate(-20)"
STAR = "M48 18C49.8 31 53.5 34.7 66 36.5C53.5 38.3 49.8 42 48 55C46.2 42 42.5 38.3 30 36.5C42.5 34.7 46.2 31 48 18Z"
WINDOW = '<rect x="20" y="10" width="56" height="70" rx="17"'


def mark(window, ring, star=None):
    arc = lambda sweep, width, colour: (
        f'<path d="M{"-" if sweep else ""}{RX} 0A{RX} {RY} 0 0 1 {"" if sweep else "-"}{RX} 0" '
        f'fill="none" stroke="{colour}" stroke-width="{width}" stroke-linecap="round"/>')
    return f'''<defs>
    <mask id="window" maskUnits="userSpaceOnUse" x="0" y="0" width="96" height="96"><rect width="96" height="96" fill="#fff"/><path d="{STAR}" fill="#000"/><g transform="{RING}">{arc(False, 17, "#000")}</g></mask>
    <mask id="behind" maskUnits="userSpaceOnUse" x="0" y="0" width="96" height="96"><rect width="96" height="96" fill="#fff"/>{WINDOW} fill="#000"/></mask>
  </defs>
  <g mask="url(#behind)"><g transform="{RING}">{arc(True, 7.5, ring)}</g></g>
  {WINDOW} fill="{window}" mask="url(#window)"/>
  <g transform="{RING}">{arc(False, 7.5, ring)}</g>'''


def save(name, body, box="0 0 96 96"):
    with open(os.path.join(HERE, name), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="{box}" role="img" '
                f'aria-label="luno">\n  <title>luno</title>\n  {body}\n</svg>\n')


def tile(top, bottom, *colours):
    return (f'<defs><linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop stop-color="{top}"/>'
            f'<stop offset="1" stop-color="{bottom}"/></linearGradient></defs>'
            f'<rect x="4" y="4" width="88" height="88" rx="21" fill="url(#tile)"/>\n  '
            f'<g transform="translate(9.6 11.5) scale(.8)">{mark(*colours)}</g>')


save("app-icon.svg", tile("#2B3658", "#12151F", "#F6F3EC", "#F4A259"))
save("app-icon-private.svg", tile("#4B2F63", "#1C1228", "#F6F3EC", "#C79BFF"))
save("mark-dark.svg", mark("#F6F3EC", "#F4A259"), "1 0 94 94")
save("mark-light.svg", mark("#1B2030", "#DB7F38"), "1 0 94 94")


def wordmark(name, colour, box, scale, x, y):
    # "luno" in plain strokes, so it needs no font.
    letters = "M4 2V34 M16 14V24A10 10 0 0 0 36 24V14 M48 34V24A10 10 0 0 1 68 24V34 M80 24A10 10 0 1 0 100 24A10 10 0 1 0 80 24"
    path = f'<path d="{letters}" fill="none" stroke="{colour}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'
    with open(os.path.join(HERE, "app", name), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}"><g transform="translate({x} {y}) scale({scale})">{path}</g></svg>\n')


wordmark("about-wordmark.svg", "#fff", "0 0 260 56", 1.3, 4, 4)
wordmark("firefox-wordmark.svg", "context-fill #14161d", "0 0 80 56", 0.7, 3, 14)
with open(os.path.join(HERE, "app-icon.svg")) as source, open(os.path.join(HERE, "app", "about-logo.svg"), "w") as f:
    f.write(source.read())
with open(os.path.join(HERE, "app", "document_pdf.svg"), "w") as f:
    f.write('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">'
            '<path d="M56 10H158L214 66V230A16 16 0 0 1 198 246H56A16 16 0 0 1 40 230V26A16 16 0 0 1 56 10Z" fill="#F6F3EC" stroke="#8a8f9c" stroke-width="4"/>'
            '<path d="M158 10V50A16 16 0 0 0 174 66H214" fill="none" stroke="#8a8f9c" stroke-width="4"/>'
            '<rect x="24" y="140" width="164" height="68" rx="14" fill="#B3402A"/>'
            '<path d="M50 192V156H63A11 11 0 0 1 63 178H50 M92 156V192H100A18 18 0 0 0 100 156Z M138 192V156H160 M138 174H155" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>\n')
