# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Pictures and a film of luno on a real Mac, for the trailer and the website.

usage: mac.py LUNO OUT_DIR

Runs on the Macs that GitHub builds on (.github/workflows/_package.yml). Those have no camera in their
screen, so luno is told of one in the usual place; the MacBook around the picture is drawn later. Only
the song is made up here: everything else on the screen is the real browser on the real macOS.
"""
import json
import os
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "tests", "fork"))
from marionette import Browser  # noqa: E402

# The sharpest mode of the screen that is about as wide as a MacBook's.
SCREEN = """import CoreGraphics
let screen = CGMainDisplayID()
let all = CGDisplayCopyAllDisplayModes(screen, [kCGDisplayShowDuplicateLowResolutionModes: true] as CFDictionary) as! [CGDisplayMode]
for m in all { print(m.width, m.height, m.pixelWidth, m.isUsableForDesktopGUI()) }
let good = all.filter { $0.width >= 1280 && $0.width <= 1920 && $0.isUsableForDesktopGUI() }
if let best = good.max(by: { ($0.pixelWidth / $0.width, -abs($0.width - 1512)) < ($1.pixelWidth / $1.width, -abs($1.width - 1512)) }) {
  var change: CGDisplayConfigRef?
  CGBeginDisplayConfiguration(&change)
  CGConfigureDisplayWithDisplayMode(change, screen, best, nil)
  print("chosen", best.width, best.height, best.pixelWidth, CGCompleteDisplayConfiguration(change, .forSession).rawValue)
}
CGWarpMouseCursorPosition(CGPoint(x: 5000, y: 5000))
"""
MODULE = """const { LunoIsland: L } = ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs");
const I = Services.wm.getMostRecentWindow("luno:island"), d = I?.document, $ = i => d.getElementById(i); """
PAGES = [("Books by the shore", "baikal"), ("Morning birds", "misty-lake-eagle"), ("Lakes to walk to", "moraine-lake")]


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, check=False)


def main():
    program, out = os.path.abspath(sys.argv[1]), sys.argv[2]
    os.makedirs(out, exist_ok=True)
    with tempfile.TemporaryDirectory() as folder:
        script = os.path.join(folder, "screen.swift")
        with open(script, "w") as f:
            f.write(SCREEN)
        mode = run("swift", script)
        print(mode.stdout[-900:], mode.stderr[-900:])
        pages = []
        for title, photo in PAGES:
            pages.append(os.path.join(folder, photo + ".html"))
            with open(pages[-1], "w") as f:
                f.write(f"<!doctype html><meta charset=utf-8><title>{title}</title><body style='margin:0'><img src='file://{ROOT}/ui/assets/newtab/{photo}.jpg' style='width:100%'>")
        time.sleep(2)
        b = Browser(program, {"zen.welcome-screen.seen": True, "ui.systemUsesDarkTheme": 0, "zen.view.grey-out-inactive-windows": False}, size=(1512, 950))
        try:
            show(b, out, [f"file://{p}" for p in pages])
        finally:
            b.close()


def show(b, out, pages):
    b.js("""document.getElementById("remote-control-box").style.display = "none"; // The desktop shows around the window, as on anyone's Mac.
      const wide = Math.round(screen.width * 0.8), high = Math.round(screen.height * 0.74);
      window.resizeTo(wide, high); window.moveTo(Math.round((screen.width - wide) / 2), Math.round(screen.height * 0.095)); window.focus();
      const space = gZenWorkspaces.getActiveWorkspaceFromCache();
      gZenWorkspaces.saveWorkspace(Object.assign(space, { name: "Weekend", icon: "chrome://browser/skin/zen-icons/selectable/leaf.svg" }));
      for (const page of args[0]) gBrowser.addTrustedTab(page);""", pages)
    run("osascript", "-e", 'tell application "luno" to activate')
    size = b.js("return [screen.width, screen.height, screen.availTop, devicePixelRatio];")
    print("screen", size)
    notch = {"left": round((size[0] - 185) / 2), "width": 185, "height": 32}
    with open(os.path.join(out, "mac.json"), "w") as f:
        json.dump({"screen": size, "notch": notch}, f)
    cover = f"file://{ROOT}/ui/assets/newtab/lofoten.jpg"
    song = {"source": "luno", "title": "The Field of Dreams", "artist": "pauliuw", "art": cover, "playing": True, "position": 41, "length": 142}
    b.js(MODULE + "L.hear({ track: null }); L.notch = args[0];", notch)
    time.sleep(4)

    def picture(name, wait=1.2):
        time.sleep(wait)
        subprocess.run(["screencapture", "-x", os.path.join(out, name + ".png")], check=False)

    def look(view):
        b.js(MODULE + "L.summoned = true; await new Promise(r => setTimeout(r, 400)); d.querySelector(`[data-view=${args[0]}]`).click();", view)

    def close():
        b.js(MODULE + "$('panel').dispatchEvent(new I.MouseEvent('mouseleave'));")

    play = lambda: b.js(MODULE + "L.hear({ track: args[0] });", song)
    picture("mac-idle", 0)
    film = subprocess.Popen(["screencapture", "-x", "-v", "-V", "16", os.path.join(out, "mac.mov")])
    time.sleep(2.5)
    play()
    time.sleep(2.5)
    look("music")
    time.sleep(2.5)
    look("timer")
    time.sleep(1.5)
    b.js(MODULE + "d.querySelector('[data-minutes=\"25\"]').click();")
    time.sleep(1.5)
    look("system")
    time.sleep(2.5)
    close()
    try:
        film.wait(30)
    except subprocess.TimeoutExpired:
        film.terminate()
    b.js(MODULE + "L.stopTimer();")
    play()
    picture("mac-music")
    look("music")
    picture("mac-open")
    look("system")
    picture("mac-system", 4)
    look("timer")
    picture("mac-timer")
    close()


if __name__ == "__main__":
    main()
