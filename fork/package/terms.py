# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""luno's terms, read from the website's own page, in the forms the installers need."""
import html.parser
import os
import textwrap

PAGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "site", "terms.html")
SITE = "https://thebrowserluno.vercel.app"


class Reader(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts, self.inside, self.link = [], False, None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        self.inside = self.inside or tag == "main"
        if self.inside and tag in ("h1", "h2", "p"):
            self.parts.append([tag, ""])
        elif self.inside and tag == "a":
            self.link = attrs["href"]

    def handle_endtag(self, tag):
        if tag == "main":
            self.inside = False
        elif tag == "a" and self.link:  # these texts cannot be clicked
            address = self.link if self.link.startswith("https:") else f"{SITE}/{self.link}"
            self.parts[-1][1] += f" ({address})"
            self.link = None

    def handle_data(self, data):
        if self.inside and self.parts:
            self.parts[-1][1] += data


def parts():
    """[("h1" | "h2" | "p", text)]"""
    reader = Reader()
    with open(PAGE, encoding="utf-8") as f:
        reader.feed(f.read())
    found = [(kind, " ".join(text.split())) for kind, text in reader.parts]
    if len(found) < 10 or found[0] != ("h1", "Terms and conditions"):
        raise SystemExit("site/terms.html does not read as expected")
    return found


def text(width=74):
    return "\n\n".join(textwrap.fill(t.upper() if kind != "p" else t, width, break_long_words=False, break_on_hyphens=False) for kind, t in parts()) + "\n"


def rtf(size=10):
    def safe(t):
        return "".join("\\" + c if c in "\\{}" else c if ord(c) < 128 else f"\\u{ord(c)}?" for c in t)
    body = ""
    for kind, t in parts():
        look = {"h1": f"\\b\\fs{size * 3} ", "h2": f"\\b\\fs{size * 2 + 2} ", "p": f"\\b0\\fs{size * 2} "}[kind]
        body += f"\\pard\\sa{120 if kind == 'p' else 60}{look}{safe(t)}\\par\n"
    return "{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\fswiss Segoe UI;}}\\f0\n" + body + "}\n"


def template():
    """The Linux package's questions (debconf): agree first, and how to start once it is installed."""
    def long(t):
        return "\n".join(" ." if not line.strip() else f" {line.strip()}" for line in t.rstrip("\n").split("\n"))
    return f"""Template: luno/terms
Type: boolean
Default: true
Description: Do you agree to luno's terms?
{long(text())}

Template: luno/start
Type: note
Description: luno is installed
{long(HOW_LINUX)}
"""


HOW_LINUX = """1. Open luno from your apps, or type luno in a terminal.

2. The first time, luno shows you around. It can also bring your bookmarks and passwords from another browser.

3. For Chrome's bookmarks and what changes in them later, link Chrome in Settings.

Something wrong? https://github.com/pxdns/luno/issues
"""
