# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Takes the pictures of the real browser that the trailer and the website use.

usage: DISPLAY=:N capture.py OUT_DIR      N: a screen of 2880x1800 without a window manager,
                                         e.g. Xvfb :78 -screen 0 2880x1800x24
Runs as root or with port 80 free: the example pages are served on this computer.
"""
import http.server
import os
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "tests", "fork"))
from marionette import Browser  # noqa: E402

PHOTOS = os.path.join(ROOT, "ui", "assets", "newtab")
STYLE = """*{box-sizing:border-box;margin:0}body{font:17px/1.6 Inter,system-ui,sans-serif;color:#17202e;background:#fff}
img{display:block;width:100%;object-fit:cover}main{max-width:820px;margin:0 auto;padding:52px 40px 90px}
h1{font-size:54px;line-height:1.05;letter-spacing:-.035em;font-weight:650;margin-bottom:18px}p{color:#4a5568;margin-bottom:16px}
.row{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin:30px 0}.row img{height:250px;border-radius:14px}
li{padding:13px 0;border-bottom:1px solid #e6ebf2;list-style:none}ul{padding:0}"""
PAGES = {
    "fjord": ("A cabin by the sea", "lofoten", "Four days on the coast, one red house, and nothing planned after lunch.", ["baikal", "moraine-lake"]),
    "lakes": ("Lakes to walk to", "moraine-lake", "The path is steep, the water is cold, and the view is yours if you leave early.", ["misty-lake-eagle", "lofoten"]),
    "winter": ("The frozen river", "frozen-waterfall", "How a waterfall slows down, drop by drop, until it stands still.", ["baikal", "misty-lake-eagle"]),
    "birds": ("Morning birds", "misty-lake-eagle", "Bring a thermos, sit very still, and let the lake wake up around you.", ["moraine-lake", "baikal"]),
    "shore": ("Books by the shore", "baikal", "A short list of long books for a quiet week.", ["lofoten", "frozen-waterfall"]),
}
SPACES = [
    ("Home", "cloud", [("Books by the shore", "shore"), ("Morning birds", "birds")]),
    ("Travel", "map", [("A cabin by the sea", "fjord"), ("Lakes to walk to", "lakes"), ("The frozen river", "winter")]),
    ("Study", "book", [("The frozen river", "winter"), ("Books by the shore", "shore"), ("Lakes to walk to", "lakes")]),
    ("Weekend", "leaf", [("Morning birds", "birds"), ("A cabin by the sea", "fjord")]),
]


class Pages(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        name = self.path.strip("/")
        if name.endswith(".jpg"):
            with open(os.path.join(PHOTOS, os.path.basename(name)), "rb") as f:
                body, kind = f.read(), "image/jpeg"
        else:
            title, photo, text, more = PAGES[self.headers["Host"].split(".")[0]]
            icon = f"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' rx='4' fill='hsl({len(title) * 47 % 360} 60% 55%)'/></svg>".replace("#", "%23")
            body = (f'<!doctype html><meta charset="utf-8"><title>{title}</title><link rel="icon" href="data:image/svg+xml,{icon}"><style>{STYLE}</style>'
                    f'<img src="/{photo}.jpg" style="height:470px"><main><h1>{title}</h1><p>{text}</p><div class="row">'
                    + "".join(f'<img src="/{m}.jpg">' for m in more) + f"</div><p>{text}</p></main>").encode()
            kind = "text/html"
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


out = sys.argv[1]
os.makedirs(out, exist_ok=True)
threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", 80), Pages).serve_forever, daemon=True).start()


def shot(name, wait=1.0):
    time.sleep(wait)
    # The example pages have no certificate; the address field would say http:// before each name.
    b.js("if (gURLBar.value.startsWith('http://') && !gURLBar.focused) gURLBar.inputField.value = gURLBar.value.replace(/^http:..|\\/$/g, '')")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "x11grab", "-draw_mouse", "0", "-video_size", "2880x1800", "-i", os.environ["DISPLAY"], "-frames:v", "1", os.path.join(out, name + ".png")], check=True)
    print(name, flush=True)


def session(dark):
    # A pleasant time of day on the clock: a little after ten, in the morning or at night.
    ahead = ((22 if dark else 10) - time.gmtime().tm_hour + 12) % 24 - 12
    os.environ["TZ"] = f"luno{-ahead:+d}"
    os.environ["HOME"] = tempfile.mkdtemp(prefix="luno-capture-")
    for name in (".bashrc", ".bash_profile"):  # the shell in the tab may be a login shell
        with open(os.path.join(os.environ["HOME"], name), "w") as f:
            f.write("PS1='~ $ '\n")
    for folder in ("notes", "photos", "recipes", "trips"):
        os.mkdir(os.path.join(os.environ["HOME"], folder))
    with open(os.path.join(os.environ["HOME"], "notes", "today"), "w") as f:
        f.write("Walk to the water. Leave the phone at home.\n")
    b = Browser(os.path.join(ROOT, "fork", "out", "luno", "luno"), size=(1440, 900), prefs={
        "zen.welcome-screen.seen": True, "ui.systemUsesDarkTheme": dark, "layout.css.devPixelsPerPx": "2", "zen.view.grey-out-inactive-windows": False,
        "network.dns.localDomains": ",".join(p + ".example" for p in PAGES), "network.proxy.type": 0, "dom.security.https_first": False,
        "browser.search.suggest.enabled": False, "browser.urlbar.trimHttps": False})
    b.js("""gNavToolbox.setAttribute("width", "236"); gNavToolbox.style.width = "236px"; document.documentElement.style.setProperty("--zen-sidebar-width", "236px")""")
    # Automation shows a robot in the address field; people never see it.
    b.js("document.getElementById('remote-control-box').style.display = 'none'")
    return b


def spaces(b):
    ids = b.js("""
      const spaces = args[0], ids = [];
      for (const [i, [name, icon, tabs]] of spaces.entries()) {
        const url = `chrome://browser/skin/zen-icons/selectable/${icon}.svg`;
        let space;
        if (i == 0) {
          space = gZenWorkspaces.getActiveWorkspaceFromCache();
          Object.assign(space, { name, icon: url });
          gZenWorkspaces.saveWorkspace(space);
        } else {
          space = await gZenWorkspaces.createAndSaveWorkspace(name, url);
        }
        ids.push(space.uuid);
        const opened = tabs.map(([, page]) => gBrowser.addTrustedTab(`http://${page}.example/`)).reverse();
        for (const tab of opened) if (tab.linkedBrowser.webProgress?.isLoadingDocument) await new Promise(r => setTimeout(r, 350));
        gBrowser.selectedTab = opened.at(-1);
        await new Promise(r => setTimeout(r, 500));
      }
      return ids;""", SPACES)
    return ids


b = session(0)
try:
    shot("newtab-day", 2)
    b.js("document.getElementById('cmd_lunoBreak').doCommand()")
    time.sleep(1.5)
    b.js("gBrowser.selectedBrowser.contentDocument.getElementById('start').click()")
    shot("break", 3.4)
    b.js("gBrowser.selectedBrowser.contentDocument.getElementById('start').click(); gBrowser.removeTab(gBrowser.selectedTab)")
    b.js("PanelMultiView.openPopup(gZenThemePicker.panel, gZenThemePicker.toolbox, { position: 'topright topleft', x: -10, y: 0 })")
    shot("colours", 1.5)
    b.js("gZenThemePicker.panel.hidePopup()")
    ids = spaces(b)
    first = {name: tabs[0][1] for name, _, tabs in SPACES}
    for (name, _, _), i in zip(SPACES, ids):
        b.js("""await gZenWorkspaces.changeWorkspaceWithID(args[0]); await new Promise(r => setTimeout(r, 700));
          gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec == args[1])""", i, f"http://{first[name]}.example/")
        shot("space-" + name.lower(), 1.6)
    b.js("await gZenWorkspaces.changeWorkspaceWithID(args[0])", ids[1])
    b.js("gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.includes('fjord'))")
    b.js("document.getElementById('cmd_newNavigatorTab').doCommand(); await new Promise(r => setTimeout(r, 900)); gURLBar.search('lakes')")
    shot("search", 1.8)
    b.js("gURLBar.view.close(); gURLBar.handleRevert?.(); gURLBar.blur(); gBrowser.selectedTab = gBrowser.addTrustedTab('about:terminal')")
    time.sleep(1.5)
    for key in "cd ~; clear\ue007ls\ue007cat notes/today\ue007":
        b.cmd("WebDriver:PerformActions", {"actions": [{"type": "key", "id": "k", "actions": [{"type": "keyDown", "value": key}, {"type": "keyUp", "value": key}]}]})
    shot("terminal", 1)
finally:
    b.close()
b = session(1)
try:
    shot("newtab-night", 2)
    b.js("document.querySelector('.luno-dark-choice [data-sky=dimmed]').click()")
    shot("newtab-dimmed", 1)
finally:
    b.close()
