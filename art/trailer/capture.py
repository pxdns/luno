# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Takes the pictures of the real browser that the trailer and the website use.

usage: DISPLAY=:N capture.py OUT_DIR MUSIC.mp3 [panels|window]

The last word asks for one part only, so that two can run at once. The panels need dbus-daemon and pulseaudio, for the island.
N: a screen of 2880x1800 without a window manager,
                                         e.g. Xvfb :78 -screen 0 2880x1800x24
Runs as root or with port 80 free: the example pages are served on this computer.
"""
import ctypes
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
MUSIC = b"""<!doctype html><meta charset="utf-8"><title>The Field of Dreams</title><audio src="/music.mp3" autoplay></audio>
<script>navigator.mediaSession.metadata = new MediaMetadata({ title: "The Field of Dreams", artist: "pauliuw", artwork: [{ src: "/baikal.jpg", sizes: "512x512", type: "image/jpeg" }] })</script>"""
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
        elif name == "music.mp3":
            with open(sys.argv[2], "rb") as f:
                body, kind = f.read(), "audio/mpeg"
        elif self.headers["Host"].startswith("music."):
            body, kind = MUSIC, "text/html"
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
try:
    threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", 80), Pages).serve_forever, daemon=True).start()
except OSError:
    print("port 80 is taken: the pages come from the other capture")
x11 = ctypes.CDLL("libX11.so.6")  # the pointer goes to a corner, where it highlights nothing
x11.XOpenDisplay.restype = ctypes.c_void_p
display = ctypes.c_void_p(x11.XOpenDisplay(None))
x11.XDefaultRootWindow.restype = ctypes.c_ulong
x11.XWarpPointer(display, 0, ctypes.c_ulong(x11.XDefaultRootWindow(display)), 0, 0, 0, 0, 2879, 1799)
x11.XFlush(display)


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
        "network.dns.localDomains": ",".join(p + ".example" for p in [*PAGES, "music"]), "network.proxy.type": 0, "dom.security.https_first": False,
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


def panels():
    """What luno shows outside its window: the island and the clipboard history."""
    global b
    bus = subprocess.Popen(["dbus-daemon", "--session", "--nofork", "--print-address=1"], stdout=subprocess.PIPE, text=True)
    os.environ["DBUS_SESSION_BUS_ADDRESS"] = bus.stdout.readline().strip()
    os.environ["PULSE_RUNTIME_PATH"] = tempfile.mkdtemp(prefix="luno-sound-")
    sound = subprocess.Popen(["pulseaudio", "-n", "--daemonize=no", "--exit-idle-time=-1", "-L", "module-null-sink", "-L", "module-native-protocol-unix"])
    time.sleep(1.5)
    b = session(0)
    try:
        b.js("Services.prefs.setIntPref('media.autoplay.default', 0); gBrowser.selectedTab = gBrowser.addTrustedTab('http://music.example/')")
        island = "const d = Services.wm.getMostRecentWindow('luno:island')?.document; "
        for _ in range(40):
            if b.js(island + "return d?.getElementById('panel')?.state == 'open'"):
                break
            time.sleep(.25)
        b.js("gBrowser.selectedTab = gBrowser.tabs[0]")
        shot("island", 2)
        b.js(island + "d.getElementById('panel').dispatchEvent(new d.defaultView.MouseEvent('mouseenter'))")
        for i in range(8):
            shot(f"island-open-{i}", 1 if i == 0 else .1)
        b.js("Services.prefs.setBoolPref('luno.island.enabled', false); gBrowser.removeTab(gBrowser.tabs[1])")

        b.js("document.getElementById('cmd_lunoClipboard').doCommand()")
        time.sleep(1.5)
        popup = "const w = Services.wm.getMostRecentWindow('luno:clipboard'), d = w.document; "
        b.js(popup + "d.getElementById('on').click()")
        time.sleep(1)
        for text in ("Four days on the coast, one red house", "const calm = tabs => tabs.filter(open);", "#4aa3ff", "https://thebrowserluno.vercel.app/", "Walk to the water. Leave the phone at home."):
            b.js("Cc['@mozilla.org/widget/clipboardhelper;1'].getService(Ci.nsIClipboardHelper).copyString(args[0]); ChromeUtils.importESModule('resource:///modules/LunoClipboard.sys.mjs').LunoClipboard.check()", text)
            time.sleep(.4)
        shot("clipboard", 1)
        print(b.js(popup + "return [w.mozInnerScreenX * 2, w.mozInnerScreenY * 2, w.innerWidth * 2, w.innerHeight * 2]"))
        b.js(popup + "w.close()")
    finally:
        b.close()
        sound.terminate()
        bus.terminate()


if sys.argv[3:] == ["panels"]:
    panels()
    sys.exit()
b = session(0)
try:
    shot("newtab-day", 2)
    b.js("document.getElementById('cmd_lunoBreak').doCommand()")
    time.sleep(1.5)
    b.js("gBrowser.selectedBrowser.contentDocument.getElementById('start').click()")
    shot("break", 3.4)
    b.js("gBrowser.selectedBrowser.contentDocument.getElementById('start').click(); gBrowser.removeTab(gBrowser.selectedTab)")
    b.js("window.calm = structuredClone(gZenWorkspaces.getActiveWorkspaceFromCache().theme)")
    b.js("PanelMultiView.openPopup(gZenThemePicker.panel, gZenThemePicker.toolbox, { position: 'topright topleft', x: -10, y: 0 })")
    shot("colours", 1.5)
    # Each swatch is clicked as a person would, and the whole window follows.
    swatches = b.js("return [...document.querySelectorAll('#PanelUI-zen-gradient-generator-color-pages box')].filter(e => e.getClientRects().length).length")
    print("swatches", swatches)
    for i in range(min(swatches, 9)):
        b.js("""const e = [...document.querySelectorAll('#PanelUI-zen-gradient-generator-color-pages box')].filter(e => e.getClientRects().length)[args[0]];
          e.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }))""", i)
        shot(f"colours-{i}", 1)
    b.js("""gZenThemePicker.panel.hidePopup(); await new Promise(r => setTimeout(r, 500));
      const space = gZenWorkspaces.getActiveWorkspaceFromCache(); space.theme = window.calm; gZenWorkspaces.saveWorkspace(space); gZenThemePicker.onWorkspaceChange(space)""")
    ids = spaces(b)
    first = {name: tabs[0][1] for name, _, tabs in SPACES}
    for (name, _, _), i in zip(SPACES, ids):
        b.js("""await gZenWorkspaces.changeWorkspaceWithID(args[0]); await new Promise(r => setTimeout(r, 700));
          gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec == args[1])""", i, f"http://{first[name]}.example/")
        shot("space-" + name.lower(), 1.6)
    b.js("await gZenWorkspaces.changeWorkspaceWithID(args[0])", ids[1])
    b.js("gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.includes('fjord'))")
    b.js("document.getElementById('cmd_newNavigatorTab').doCommand(); await new Promise(r => setTimeout(r, 900))")
    shot("search-0", .6)
    for i in range(1, 6):
        b.js("gURLBar.search(args[0])", "lakes"[:i])
        shot(f"search-{i}", .8)
    b.js("gURLBar.view.close(); gURLBar.handleRevert?.(); gURLBar.blur(); gBrowser.selectedTab = gBrowser.visibleTabs.find(t => t.linkedBrowser.currentURI.spec.includes('lakes'))")
    shot("arrived", 1.2)
    b.js("gBrowser.selectedTab = gBrowser.addTrustedTab('about:terminal')")
    time.sleep(1.5)

    def press(keys):
        for key in keys:
            b.cmd("WebDriver:PerformActions", {"actions": [{"type": "key", "id": "k", "actions": [{"type": "keyDown", "value": key}, {"type": "keyUp", "value": key}]}]})
    press("cd ~; clear\ue007")
    shot("terminal-00", .6)
    for i, key in enumerate("ls\ue007cat notes/today\ue007", 1):
        press(key)
        shot(f"terminal-{i:02}", .25)
finally:
    b.close()
b = session(1)
try:
    shot("newtab-night", 2)
    b.js("document.querySelector('.luno-dark-choice [data-sky=dimmed]').click()")
    shot("newtab-dimmed", 1)
finally:
    b.close()
if not sys.argv[3:]:
    panels()
