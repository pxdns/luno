# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Pictures of the whole screen with luno on it, for the trailer and the website; on a Mac also a film.

usage: desktop.py LUNO OUT_DIR

Runs on the Macs and the Windows computers that GitHub builds on (.github/workflows/_package.yml), and on
any Linux desktop (it needs ffmpeg there). Those Macs have no camera in their screen, so luno is told of one in the usual place; the MacBook around the picture is drawn later. Only
the song is made up here: everything else on the screen is the real browser on the real system.
"""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "tests", "fork"))
from marionette import Browser  # noqa: E402

# The sharpest mode of the screen that is about as wide as a MacBook's.
SCREEN = """import AppKit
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
Thread.sleep(forTimeInterval: 1)
for screen in NSScreen.screens {
  try NSWorkspace.shared.setDesktopImageURL(URL(string: CommandLine.arguments[1])!, for: screen, options: [:])
}
"""
WINDOWS = """$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Screen {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Mode {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] string name; ushort a, b; public ushort size; ushort c; public uint fields; int x, y; uint d, e;
    short f, g, h, i, j; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] string form; ushort k; uint bits; public uint width, height; uint l, rate, m, n, o, p, q, r, s, t; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int n, ref Mode mode);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsW(ref Mode mode, int flags);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int what);
  public static string Best() {
    var best = new Mode(); var all = "";
    for (int n = 0; ; n++) {
      var mode = new Mode(); mode.size = (ushort)Marshal.SizeOf(typeof(Mode));
      if (!EnumDisplaySettingsW(null, n, ref mode)) break;
      all += mode.width + "x" + mode.height + " ";
      if (mode.width <= 1920 && mode.width * mode.height > best.width * best.height) best = mode;
    }
    best.fields = 0x180000;
    return all + "chosen " + best.width + " " + best.height + ": " + ChangeDisplaySettingsW(ref best, 0);
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SystemParametersInfoW(int what, int a, string picture, int b);
  public static void Ready() { SetProcessDPIAware(); SetCursorPos(9999, 400); }
}
'@
if ($args[0] -eq 'best') { [Screen]::Best(); [Screen]::SystemParametersInfoW(20, 0, $args[1], 3); exit }
[Screen]::Ready()
$size = New-Object System.Drawing.Size([Screen]::GetSystemMetrics(0), [Screen]::GetSystemMetrics(1))
$picture = New-Object System.Drawing.Bitmap($size.Width, $size.Height)
[System.Drawing.Graphics]::FromImage($picture).CopyFromScreen(0, 0, 0, 0, $size)
$picture.Save($args[0])
"""
MAC, WIN = sys.platform == "darwin", sys.platform == "win32"
MODULE = """const { LunoIsland: L } = ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs");
const I = Services.wm.getMostRecentWindow("luno:island"), d = I?.document, $ = i => d.getElementById(i); """
PAGES = [("Books by the shore", "baikal"), ("Morning birds", "misty-lake-eagle"), ("Lakes to walk to", "moraine-lake"), ("The frozen river", "frozen-waterfall"), ("A cabin by the sea", "lofoten")]
SPACES = [("Weekend", "leaf", ["Morning birds", "Lakes to walk to", "Books by the shore"]), ("Travel", "map", ["A cabin by the sea", "The frozen river"]), ("Study", "book", ["Books by the shore"])]


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, check=False)


def powershell(folder, *what):
    script = os.path.join(folder, "screen.ps1")
    with open(script, "w") as f:
        f.write(WINDOWS)
    said = run("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, *what)
    if said.stdout or said.stderr:
        print(said.stdout[-600:], said.stderr[-900:])


def main():
    program, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
    os.makedirs(out, exist_ok=True)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        if MAC:
            script = os.path.join(folder, "screen.swift")
            with open(script, "w") as f:
                f.write(SCREEN)
            mode = run("swift", script, photos("baikal"))
            print(mode.stdout[-900:], mode.stderr[-900:])
        elif WIN:
            powershell(folder, "best", os.path.join(ROOT, "ui", "assets", "newtab", "baikal.jpg"))
        pages = {}
        for title, photo in PAGES:
            page = pathlib.Path(folder, photo + ".html")
            page.write_text(f"<!doctype html><meta charset=utf-8><title>{title}</title><link rel=icon href=\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' rx='4' fill='hsl({len(title) * 47 % 360} 60% 55%)'/></svg>\"><body style='margin:0'><img src='{photos(photo)}' style='width:100%'>")
            pages[title] = page.as_uri()
        time.sleep(2)
        prefs = {"zen.welcome-screen.seen": True, "ui.systemUsesDarkTheme": 0, "zen.view.grey-out-inactive-windows": False}
        if "LUNO_SCALE" in os.environ:  # a sharp Linux screen
            prefs["layout.css.devPixelsPerPx"] = os.environ["LUNO_SCALE"]
        b = Browser(program, prefs, size=(1200, 760))
        try:
            show(b, out, folder, pages)
        finally:
            b.close()


def photos(name):
    return pathlib.Path(ROOT, "ui", "assets", "newtab", name + ".jpg").as_uri()


def show(b, out, folder, pages):
    kind = "mac" if MAC else "windows" if WIN else "linux"
    b.js("""document.getElementById("remote-control-box").style.display = "none";
      // The desktop shows around the window, as on anyone's computer.
      const wide = Math.round(screen.width * 0.8), high = Math.round(screen.height * 0.76);
      window.resizeTo(wide, high); window.moveTo(Math.round((screen.width - wide) / 2), Math.round(screen.height * 0.095)); window.focus();
      const pages = args[0];
      for (const [i, [name, icon, tabs]] of args[1].entries()) {
        const url = `chrome://browser/skin/zen-icons/selectable/${icon}.svg`;
        if (i == 0) {
          gZenWorkspaces.saveWorkspace(Object.assign(gZenWorkspaces.getActiveWorkspaceFromCache(), { name, icon: url }));
        } else {
          await gZenWorkspaces.createAndSaveWorkspace(name, url);
        }
        for (const title of tabs) gBrowser.addTrustedTab(pages[title]);
        await new Promise(r => setTimeout(r, 600));
      }
      await gZenWorkspaces.changeWorkspaceWithID(gZenWorkspaces.getWorkspaces()[0].uuid);
      gNavToolbox.setAttribute("width", "236"); gNavToolbox.style.width = "236px"; document.documentElement.style.setProperty("--zen-sidebar-width", "236px");
      gURLBar.view.close(); gURLBar.handleRevert?.(); gURLBar.blur(); gBrowser.selectedBrowser.focus();""", pages, SPACES)
    if MAC:
        run("osascript", "-e", 'tell application "luno" to activate')
    size = b.js("return [screen.width, screen.height, screen.availTop, devicePixelRatio];")
    print("screen", size)
    notch = {"left": round((size[0] - 185) / 2), "width": 185, "height": 32} if MAC else None
    with open(os.path.join(out, kind + ".json"), "w") as f:
        json.dump({"screen": size, "notch": notch}, f)
    song = {"source": "luno", "title": "The Field of Dreams", "artist": "pauliuw", "art": photos("lofoten"), "playing": True, "position": 41, "length": 142}
    b.js(MODULE + "L.hear({ track: null }); L.notch = args[0];", notch)
    b.js("window.focus();")
    time.sleep(4)
    print("in front:", b.js("return [Services.focus.activeWindow?.location.href, document.hasFocus()];"))

    def picture(name, wait=1.2):
        time.sleep(wait)
        file = os.path.join(out, f"{kind}-{name}.png")
        if MAC:
            run("screencapture", "-x", file)
        elif WIN:
            powershell(folder, file)
        else:
            run("ffmpeg", "-v", "error", "-y", "-f", "x11grab", "-draw_mouse", "0", "-i", os.environ["DISPLAY"], "-frames:v", "1", file)

    def look(view):
        b.js(MODULE + "L.summoned = true; await new Promise(r => setTimeout(r, 400)); d.querySelector(`[data-view=${args[0]}]`).click();", view)

    def close():
        b.js(MODULE + "$('panel').dispatchEvent(new I.MouseEvent('mouseleave'));")

    def play():
        b.js(MODULE + "L.hear({ track: args[0] });", song)

    picture("idle", 0)
    if MAC:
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
    picture("music")
    look("music")
    picture("open")
    look("system")
    picture("system", 4)
    look("timer")
    picture("timer")
    close()


if __name__ == "__main__":
    main()
