# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Films the screen while luno is linked to a real Chrome and follows it, for the website.

usage: DISPLAY=:N in_step.py CHROME LUNO OUT.mkv [look]

N: a Linux desktop of 2880x1800. Needs xdotool, ffmpeg and port 80. The two browsers are real, and are used with a real
pointer and keyboard; only the profile is made up: a new home folder with a few bookmarks. "look" takes one picture and stops.
"""
import http.server
import json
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
STYLE = """*{box-sizing:border-box;margin:0}body{font:17px/1.6 Inter,system-ui,sans-serif;color:#17202e;background:#fff}img{display:block;width:100%;height:330px;object-fit:cover}
main{padding:36px 34px}h1{font-size:42px;line-height:1.05;letter-spacing:-.035em;font-weight:650;margin-bottom:14px}p{color:#4a5568}"""
PAGES = {
    "fjord": ("A cabin by the sea", "lofoten", "Four days on the coast, one red house, and nothing planned after lunch."),
    "lakes": ("Lakes to walk to", "moraine-lake", "The path is steep, the water is cold, and the view is yours if you leave early."),
    "birds": ("Morning birds", "misty-lake-eagle", "Bring a thermos, sit very still, and let the lake wake up around you."),
    "winter": ("The frozen river", "frozen-waterfall", "How a waterfall slows down, drop by drop, until it stands still."),
}


class Pages(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        name = self.path.strip("/")
        if name.endswith(".jpg"):
            with open(os.path.join(PHOTOS, os.path.basename(name)), "rb") as f:
                body, kind = f.read(), "image/jpeg"
        else:
            title, photo, text = PAGES[self.headers["Host"].split(".")[0]]
            icon = f"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' rx='4' fill='hsl({len(title) * 47 % 360} 60% 55%)'/></svg>"
            body = f'<!doctype html><meta charset="utf-8"><title>{title}</title><link rel="icon" href="data:image/svg+xml,{icon}"><style>{STYLE}</style><img src="/{photo}.jpg"><main><h1>{title}</h1><p>{text}</p></main>'.encode()
            kind = "text/html"
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def do(*args):
    return subprocess.run(["xdotool", *map(str, args)], check=True, capture_output=True, text=True).stdout


here = [2000, 1500]


def go(x, y, seconds=.8):
    """The pointer travels as a hand would move it."""
    x0, y0 = here
    steps = max(2, round(seconds * 60))
    started = time.time()
    for i in range(1, steps + 1):
        t = i / steps
        t = t * t * (3 - 2 * t)
        do("mousemove", round(x0 + (x - x0) * t), round(y0 + (y - y0) * t))
        time.sleep(max(0, started + seconds * i / steps - time.time()))
    here[:] = [x, y]


def click(x, y, seconds=.8):
    go(x, y, seconds)
    time.sleep(.25)
    do("click", 1)


def main():
    chrome, luno, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), sys.argv[3]
    threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", 80), Pages).serve_forever, daemon=True).start()
    home = os.environ["HOME"] = tempfile.mkdtemp(prefix="luno-in-step-")
    profile = os.path.join(home, ".config", "google-chrome")
    os.makedirs(os.path.join(profile, "Default"))
    link = lambda n, page: {"type": "url", "id": str(n), "name": PAGES[page][0], "url": f"http://{page}.example/", "date_added": "13300000000000000"}
    folder = lambda n, name, items: {"type": "folder", "id": str(n), "name": name, "children": items, "date_added": "13300000000000000", "date_modified": str(14 - n) + "0" * 15}
    with open(os.path.join(profile, "Default", "Bookmarks"), "w") as f:
        json.dump({"version": 1, "roots": {"bookmark_bar": folder(1, "Bookmarks bar", [link(4, "lakes"), link(5, "birds")]),
                                           "other": folder(2, "Other bookmarks", []), "synced": folder(3, "Mobile bookmarks", [])}}, f)
    with open(os.path.join(profile, "Default", "Preferences"), "w") as f:
        json.dump({"bookmark_bar": {"show_on_all_tabs": True}, "profile": {"name": "Sam"}}, f)
    names = ",".join(p + ".example" for p in PAGES)
    c = subprocess.Popen([chrome, f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check", "--test-type", "--disable-infobars", "--no-sandbox", "--password-store=basic", "--force-device-scale-factor=2", "--no-proxy-server",
                          "--host-resolver-rules=MAP *.example 127.0.0.1", "--window-position=20,45", "--window-size=640,770", "http://fjord.example/"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    state, until = os.path.join(profile, "Local State"), time.time() + 30
    while not (os.path.exists(state) and '"info_cache"' in open(state).read()):  # Chrome writes its list of profiles a little later
        assert time.time() < until, "Chrome did not start"
        time.sleep(.5)
    b = Browser(luno, {"zen.welcome-screen.seen": True, "layout.css.devPixelsPerPx": "2", "network.dns.localDomains": names, "network.proxy.type": 0, "dom.security.https_first": False,
                       "luno.intro.seen": True, "zen.view.grey-out-inactive-windows": False, "luno.island.enabled": False})
    film = None
    try:
        b.js("""document.getElementById("remote-control-box").style.display = "none"; window.resizeTo(740, 440);
          gNavToolbox.setAttribute("width", "190"); gNavToolbox.style.width = "190px"; document.documentElement.style.setProperty("--zen-sidebar-width", "190px");
          const w = window.lunoSettings = window.openDialog("chrome://browser/content/zen-components/windows/zen-settings-window.xhtml", "", "chrome,width=740,height=330");
          await new Promise(r => setTimeout(r, 2500)); w.document.getElementById("luno-chrome-profile").closest(".zen-settings-group").scrollIntoView({ block: "center" });""")
        where = lambda code: [round(v * 2) for v in b.js(code + "; const r = e.getBoundingClientRect(), v = e.ownerDocument.defaultView; return [v.mozInnerScreenX + r.x + r.width / 2, v.mozInnerScreenY + r.y + r.height / 2]")]
        setting = lambda i: where(f"const e = window.lunoSettings.document.getElementById('{i}')")
        for title, x, y in (("^luno$", 1360, 90), ("^Settings$", 1360, 1010)):
            do("search", "--onlyvisible", "--name", title, "windowmove", x, y)
        folder = lambda: where("const e = document.querySelector('#PlacesToolbarItems toolbarbutton[label=Chrome]')")
        do("mousemove", *here)
        time.sleep(3)
        if sys.argv[4:] == ["look"]:
            click(*setting("luno-chrome-link"))
            time.sleep(3)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "x11grab", "-video_size", "2880x1800", "-i", os.environ["DISPLAY"], "-frames:v", "1", out], check=True)
            print(folder())
            return
        film = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "x11grab", "-framerate", "25", "-video_size", "2880x1800", "-i", os.environ["DISPLAY"],
                                 "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", out], stdin=subprocess.PIPE)
        time.sleep(1.5)
        click(*setting("luno-chrome-link"))
        time.sleep(2.5)
        click(*folder(), 1)
        time.sleep(2.2)
        do("key", "Escape")
        click(620, 1420, 1)  # Chrome's page
        time.sleep(.4)
        do("key", "ctrl+d")
        time.sleep(1.6)
        do("key", "Return")
        time.sleep(3)  # Chrome writes its bookmarks down
        click(*setting("luno-chrome-now"), 1)
        time.sleep(1.6)
        x, y = folder()
        click(x, y, 1)
        time.sleep(1.2)
        click(*where("const e = [...document.querySelectorAll('#PlacesToolbarItems toolbarbutton[label=Chrome] menuitem')].find(i => i.label == 'A cabin by the sea')"), .7)
        time.sleep(3)
        print(b.js("return gBrowser.contentTitle"))
    finally:
        if film:
            film.communicate(b"q")
        c.terminate()
        b.close()


if __name__ == "__main__":
    main()
