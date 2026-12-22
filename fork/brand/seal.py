#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Draws luno's seal in each pose as SVG, in seal/. render.cjs makes the PNG copies."""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
INK = "#232B45"
DEFS = """<defs>
<linearGradient id="fur" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#D3DFF3"/><stop offset=".55" stop-color="#9DB3DA"/><stop offset="1" stop-color="#7188BC"/></linearGradient>
<linearGradient id="fin" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#8FA6D1"/><stop offset="1" stop-color="#5F76AB"/></linearGradient>
<linearGradient id="belly" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#F7FAFF"/><stop offset="1" stop-color="#F7FAFF" stop-opacity=".25"/></linearGradient>
<radialGradient id="moon" cx=".36" cy=".3" r=".8"><stop stop-color="#FFE9C9"/><stop offset=".6" stop-color="#F8B872"/><stop offset="1" stop-color="#E88A45"/></radialGradient>
<linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#EAF1FF"/><stop offset="1" stop-color="#8FA8DC"/></linearGradient>
</defs>"""


def moon(x, y, r):
    return (f'<circle cx="{x}" cy="{y}" r="{r}" fill="url(#moon)"/>'
            f'<g fill="#D97A38" opacity=".35"><circle cx="{x + r * .3}" cy="{y + r * .25}" r="{r * .2}"/>'
            f'<circle cx="{x - r * .3}" cy="{y + r * .42}" r="{r * .12}"/><circle cx="{x + r * .12}" cy="{y - r * .4}" r="{r * .13}"/></g>')


def face(eyes, mouth="smile"):
    """The head's features, centred on 100,84."""
    if eyes == "closed":
        e = f'<path d="M58 84Q68 94 78 84M122 84Q132 94 142 84" fill="none" stroke="{INK}" stroke-width="5" stroke-linecap="round"/>'
    else:
        dx, dy = (3, 3) if eyes == "worried" else (0, 0)
        e = "".join(
            f'<ellipse cx="{x}" cy="82" rx="11.5" ry="13.5" fill="{INK}"/>'
            f'<circle cx="{x + 4 - dx}" cy="{77 - dy}" r="4.2" fill="#fff"/><circle cx="{x - 4}" cy="88" r="2" fill="#fff" opacity=".7"/>'
            for x in (68, 132))
    if eyes == "worried":
        e += f'<path d="M54 63Q64 54 76 57M146 63Q136 54 124 57" fill="none" stroke="{INK}" stroke-width="4.5" stroke-linecap="round"/>'
    else:
        e += '<ellipse cx="72" cy="59" rx="6" ry="3.6" fill="#EDF3FF"/><ellipse cx="128" cy="59" rx="6" ry="3.6" fill="#EDF3FF"/>'
    m = {"smile": "M100 107V112M100 112Q92 122 83 115M100 112Q108 122 117 115", "small": "M100 107V113M91 119Q100 111 109 119"}[mouth]
    return (e + '<g fill="#F4F8FF"><ellipse cx="86" cy="108" rx="21" ry="16"/><ellipse cx="114" cy="108" rx="21" ry="16"/></g>'
            f'<path d="M88 97Q100 91 112 97Q110 107 100 108Q90 107 88 97Z" fill="{INK}"/><ellipse cx="96" cy="97.5" rx="4" ry="1.8" fill="#fff" opacity=".45"/>'
            f'<path d="{m}" fill="none" stroke="{INK}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>'
            f'<g fill="{INK}" opacity=".45"><circle cx="78" cy="107" r="1.8"/><circle cx="75" cy="113" r="1.8"/><circle cx="122" cy="107" r="1.8"/><circle cx="125" cy="113" r="1.8"/></g>'
            f'<path d="M66 106L42 101M67 113L43 116M134 106L158 101M133 113L157 116" stroke="{INK}" stroke-width="2.2" stroke-linecap="round" opacity=".55"/>')


def bust(eyes, mouth="smile", extra="", tilt=0):
    return (f'<path d="M34 146C10 150 2 170 6 182C22 186 42 178 52 164ZM166 146C190 150 198 170 194 182C178 186 158 178 148 164Z" fill="url(#fin)"/>'
            f'<path d="M100 200H40C26 172 34 142 42 122H158C166 142 174 172 160 200Z" fill="url(#fur)"/>'
            f'<path d="M100 200H62C54 172 66 138 100 134C134 138 146 172 138 200Z" fill="url(#belly)"/>'
            f'<g transform="rotate({tilt} 100 100)"><path d="M100 24C146 24 170 56 168 94C166 130 138 146 100 146S34 130 32 94C30 56 54 24 100 24Z" fill="url(#fur)"/>'
            f'<path d="M58 44C76 27 124 27 142 44C130 38 118 37 100 37S70 38 58 44Z" fill="url(#shine)"/>{face(eyes, mouth)}</g>{extra}')


def side(extra=""):
    """Lying down, head up, the moon on its nose."""
    return (f'<path d="M22 150C6 138 2 122 8 112C20 116 27 122 33 131C36 119 44 112 56 110C58 124 52 142 40 152Z" fill="url(#fin)"/>'
            f'<path d="M26 146C54 116 96 132 118 104C128 90 124 74 132 60C140 45 160 40 173 50C184 58 183 74 176 84C178 124 162 170 112 176C72 180 40 170 26 146Z" fill="url(#fur)"/>'
            f'<path d="M172 88C172 126 152 164 112 168C138 156 146 130 146 104C152 100 164 96 172 88Z" fill="url(#belly)"/>'
            f'<path d="M108 142C96 158 90 176 74 184C94 192 122 178 130 156Z" fill="url(#fin)"/>'
            f'<path d="M137 62C142 50 158 45 168 53C158 51 146 54 137 62Z" fill="url(#shine)"/>'
            f'<circle cx="153" cy="66" r="6.6" fill="{INK}"/><circle cx="155.4" cy="63.4" r="2.3" fill="#fff"/>'
            f'<path d="M170 52C180 48 190 52 190 60C190 72 180 80 170 78C162 74 162 58 170 52Z" fill="#F4F8FF"/><ellipse cx="185" cy="53.5" rx="6.6" ry="4.6" transform="rotate(20 185 53.5)" fill="{INK}"/>'
            f'<path d="M172 71Q179 74 185 69" fill="none" stroke="{INK}" stroke-width="2.6" stroke-linecap="round"/>'
            f'<path d="M172 66L156 78M174 70L162 86" stroke="{INK}" stroke-width="1.7" stroke-linecap="round" opacity=".5"/>'
            f'{moon(176, 26, 21)}{extra}')


def shield(inner):
    return ('<path d="M100 14L172 38V98C172 144 140 174 100 188C60 174 28 144 28 98V38Z" fill="url(#glass)"/>'
            '<path d="M100 14L172 38V98C172 144 140 174 100 188Z" fill="#5F76AB" opacity=".35"/>'
            f'<g fill="none" stroke="{INK}" stroke-width="17" stroke-linecap="round" stroke-linejoin="round">{inner}</g>')


LOCK = ('<path d="M84 162V150A16 16 0 0 1 116 150V162" fill="none" stroke="#C96D2E" stroke-width="7"/>'
        '<rect x="74" y="158" width="52" height="38" rx="10" fill="url(#moon)"/>'
        f'<circle cx="100" cy="173" r="5" fill="{INK}"/><path d="M100 174V184" stroke="{INK}" stroke-width="5" stroke-linecap="round"/>')
SPARKS = ('<g fill="#F4A259"><circle cx="20" cy="40" r="5"/><circle cx="178" cy="26" r="6"/><rect x="38" y="10" width="9" height="9" rx="2" transform="rotate(24 42 14)"/></g>'
          '<g fill="#6E8FE0"><circle cx="60" cy="14" r="4"/><rect x="150" y="6" width="9" height="9" rx="2" transform="rotate(-18 154 10)"/><circle cx="186" cy="64" r="4"/></g>'
          '<g fill="#D46280"><circle cx="8" cy="76" r="4"/><rect x="104" y="4" width="8" height="8" rx="2" transform="rotate(40 108 8)"/></g>')
SLEEP = f'<g fill="none" stroke="#6E8FE0" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M158 34H174L158 52H174M180 8H192L180 22H192"/></g>'

POSES = {
    "happy": bust("open"),
    "worried": bust("worried", "small", tilt=-5),
    "asleep": bust("closed", "small", SLEEP, tilt=6),
    "locked": bust("open", "smile", LOCK),
    "party": bust("closed", "smile", SPARKS),
    "moon": side(),
    "shield-check": shield('<path d="M66 100L91 126L138 72"/>'),
    "shield-alert": shield('<path d="M100 58V106M100 140V140.1"/>'),
    "shield-cross": shield('<path d="M74 72L126 128M126 72L74 128"/>'),
}
for name, body in POSES.items():
    with open(os.path.join(HERE, "seal", name + ".svg"), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">{DEFS}{body}</svg>\n')
