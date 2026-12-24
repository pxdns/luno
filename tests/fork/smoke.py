#!/usr/bin/env python3
"""Opens a finished copy of luno and checks that it works on this system. Prints what it saw.

usage: tests/fork/smoke.py PROGRAM PICTURES_FOLDER
"""
import base64
import http.server
import json
import os
import struct
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image  # noqa: E402
from marionette import Browser  # noqa: E402

PAGE = b"<!doctype html><title>A test page</title><h1 style='font:48px sans-serif'>Hello from a real page</h1><script>document.title += ' ' + (6 * 7)</script>"


def picture(size=300):
    """A blue PNG."""
    def part(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    rows = (b"\0" + b"\x4a\xa3\xff" * size) * size
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(rows)) + part(b"IEND", b"")


COVER = picture()
SONG = b"""<!doctype html><title>A song</title><audio src="/tone.wav" autoplay loop></audio><script>
navigator.mediaSession.metadata = new MediaMetadata({ title: "Heard for real", artist: "luno", artwork: [{ src: "/cover.png", sizes: "300x300", type: "image/png" }] })</script>"""
TONE = b"RIFF" + struct.pack("<I", 36 + 160000) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16) + b"data" + struct.pack("<I", 160000) + struct.pack("<hhhh", 0, 900, 0, -900) * 20000


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body, kind = {"/song": (SONG, "text/html"), "/tone.wav": (TONE, "audio/wav"), "/cover.png": (COVER, "image/png")}.get(self.path, (PAGE, "text/html"))
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


OPEN = """
  const tab = window.gBrowser.addTrustedTab(args[0], { inBackground: false });
  window.gBrowser.selectedTab = tab;
  const until = Date.now() + 25000;
  while (Date.now() < until) {
    const b = tab.linkedBrowser;
    if (!b.webProgress?.isLoadingDocument && b.currentURI.spec != "about:blank") {
      break;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  return [tab.linkedBrowser.currentURI.spec, tab.label, tab.linkedBrowser.remoteType];
"""


def name(b, _):
    seen = b.js("return [Services.appinfo.name, Services.appinfo.version, Services.appinfo.OS, Services.dirsvc.get('XREExeF', Ci.nsIFile).path, Services.dirsvc.get('UAppData', Ci.nsIFile).path];")
    assert seen[0] == "luno", seen
    return seen


def web_page(b, url):
    seen = b.js(OPEN, url)
    b.wait("window.gBrowser.selectedTab.label == 'A test page 42'")
    return seen


def ad_blocker(b, _):
    b.wait("(await (ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManager.getAddonByID('uBlock0@raymondhill.net')))?.isActive", 40)
    return "uBlock Origin is on"


def new_tab(b, _):
    """The sky, the clock and the break button of an empty tab."""
    b.wait("document.querySelector('.luno-rest')?.getClientRects().length")
    time.sleep(1)
    b.js("window.gBrowser.selectedTab = window.gBrowser.addTrustedTab('about:newtab');")
    b.wait("window.gBrowser.selectedBrowser.currentURI.spec == 'about:newtab' && !window.gBrowser.selectedBrowser.webProgress.isLoadingDocument")
    b.js("window.gBrowser.removeTab(window.gBrowser.selectedTab);")
    return "the sky is there, and luno://newtab opens"


def terminal(b, _):
    """The shell runs in a real terminal device: it answers a sum it was typed."""
    return b.js("""
      const { LunoTerminal } = ChromeUtils.importESModule("resource:///modules/LunoTerminal.sys.mjs");
      let seen = "";
      const shell = await LunoTerminal.open({ columns: 80, rows: 24, onExit: () => {}, onData: d => { seen += new TextDecoder().decode(d); } });
      const windows = Services.appinfo.OS == "WINNT";
      await new Promise(r => setTimeout(r, 4000));
      if (windows) {
        shell.write("\\x1b[1;1R"); // where the cursor is; Windows asks before it shows anything
        await new Promise(r => setTimeout(r, 2000));
      }
      shell.write(windows ? "set /a 1200+34\\r" : "echo $((1200+34))\\r");
      const until = Date.now() + 20000;
      while (!seen.includes("1234") && Date.now() < until) {
        await new Promise(r => setTimeout(r, 100));
      }
      shell.close();
      if (!seen.includes("1234")) {
        throw new Error("the shell did not answer; it wrote " + JSON.stringify(seen));
      }
      return "the shell answered";
    """)


def pages(b, folder):
    seen = []
    for page in ("terminal", "break", "clipboard", "spaces", "downloads", "ai", "settings"):
        seen.append(b.js(OPEN, "luno://" + page))
        time.sleep(1.5)
        b.shot(os.path.join(folder, page + ".png"))
    return seen


def island(b, folder):
    """The island is at the very top of the screen, and wraps around a Mac's camera."""
    module = "const { LunoIsland: L } = ChromeUtils.importESModule('resource:///modules/LunoIsland.sys.mjs'); "
    parts = module + "const d = Services.wm.getMostRecentWindow('luno:island')?.document, w = d?.defaultView; "
    if not b.js(module + "return L.possible;"):
        return "no island on this system"
    where = parts + """
      await new Promise(r => setTimeout(r, 900));
      const o = d.getElementById("panel").getOuterScreenRect(), s = w.screen;
      return [o.left - s.left, o.top - s.top, o.width, o.height, s.width];"""
    b.js(module + "L.hear({ track: { source: 'check', title: 'A test song', artist: 'Nobody', art: '', playing: true, position: 20, length: 60 } });")
    until = time.time() + 15
    while not b.js(parts + "return d?.getElementById('panel')?.state == 'open';"):
        assert time.time() < until, "the island did not open"
        time.sleep(.2)
    seen = {"plain": b.js(where), "real camera": b.js(module + "return L.notch;")}
    if sys.platform == "darwin":
        program = b.js("return Services.dirsvc.get('XREExeF', Ci.nsIFile).parent.path;") + "/luno"
        seen["luno --notch"] = json.loads(subprocess.run([program, "--notch"], capture_output=True, text=True, check=True).stdout)
        assert seen["luno --notch"]["screen"] == seen["plain"][4], seen
    screen_picture(folder, "island")
    left, width, height = 500, 185, 32
    b.js(module + "L.notch = args[0];", {"left": left, "width": width, "height": height})
    seen["around a camera"] = b.js(where)
    screen_picture(folder, "island-camera")
    b.js(parts + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseenter'));")
    seen["open"] = b.js(where)
    screen_picture(folder, "island-camera-open")
    b.js(parts + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseleave')); L.notch = null; L.hear({ track: null });")
    print("     ", json.dumps(seen))
    x, top, wide, _, screen = seen["plain"]
    assert top == 0 and abs(x + wide / 2 - screen / 2) <= 1, "not at the top, in the middle"
    x, top, wide, high, _ = seen["around a camera"]
    assert top == 0 and height <= high <= height + 4 and x < left - 30 and x + wide > left + width + 30, "not around the camera"
    assert seen["open"][1] == 0 and seen["open"][3] > 150, "it does not open"
    return "at the top of the screen"


def computer(b, _):
    """What this computer says about itself; which of it there is depends on the machine."""
    module = "const { LunoIsland: L } = ChromeUtils.importESModule('resource:///modules/LunoIsland.sys.mjs'); "
    if not b.js(module + "return L.possible;"):
        return "no island on this system"
    b.js(module + "L.send('stats on');")
    until = time.time() + 30
    while time.time() < until and not b.js(module + "return L.stats && L.computer;"):
        time.sleep(.5)
    seen = b.js(module + "L.send('stats off'); return { computer: L.computer, stats: L.stats, battery: L.battery };")
    print("     ", json.dumps(seen))
    assert seen["computer"], "nothing about the volume and the brightness"
    assert seen["stats"] and seen["stats"]["total"] > 1 and 0 <= seen["stats"]["cpu"] <= 100, "no numbers for the processor and the memory"
    if sys.platform == "win32" and seen["computer"]["volume"] is None:
        # Either there is no sound output here, or the question itself is wrong: Windows tells which.
        with open(os.path.join(os.path.dirname(__file__), "..", "..", "fork", "launcher", "src", "computer.rs"), encoding="utf-8") as f:
            script = f.read().split('const WATCH: &str = r#"$ErrorActionPreference = \'SilentlyContinue\'')[1].split("$consent")[0]
        script += "\n'answer: ' + [Speakers]::Now()\n" + "(Get-Service AudioSrv).Status\n(Get-CimInstance Win32_SoundDevice).Name"
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False) as f:
            f.write(script)
        said = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f.name], capture_output=True, text=True, check=False)
        print("      about the sound:", said.stdout, said.stderr[-1500:])
        assert "0x80070490" in said.stderr, "the question about the volume is wrong"  # there is no sound output
    if sys.platform == "darwin" and seen["computer"]["volume"] is not None:
        old = seen["computer"]["volume"]
        new = 60 if old < 50 else 30
        subprocess.run(["osascript", "-e", f"set volume output volume {new}"], check=True)
        until = time.time() + 10
        while (now := b.js(module + "return [L.computer.volume, L.activity?.kind];")) != [new, "volume"]:
            assert time.time() < until, f"the new volume did not show: {now}"
            time.sleep(.2)
        subprocess.run(["osascript", "-e", f"set volume output volume {old}"], check=True)
        return f"volume {old} to {new}, and the island shows it"
    return ", ".join(k for k, v in seen["computer"].items() if v is not None)


def now_playing(b, url):
    """What the Mac itself says is playing, with its cover. A machine without sound may stay silent: that is said, not failed."""
    if sys.platform != "darwin":
        return "looked at on Macs only"
    b.js("Services.prefs.setIntPref('media.autoplay.default', 0);")
    b.js(OPEN, url + "song")
    track = "return ChromeUtils.importESModule('resource:///modules/LunoIsland.sys.mjs').LunoIsland.track;"
    until, seen = time.time() + 25, None
    while time.time() < until and not (seen and seen["title"] == "Heard for real" and seen["art"]):
        time.sleep(.5)
        seen = b.js(track)
    if not seen:
        return "nothing was heard on this machine, so this was NOT checked"
    b.js("window.gBrowser.removeTab(window.gBrowser.selectedTab);")
    assert seen["title"] == "Heard for real" and seen["art"], seen
    return seen


def screen_picture(folder, name):
    """The whole screen, which the browser's own pictures cannot show."""
    if sys.platform == "darwin":
        subprocess.run(["screencapture", "-x", os.path.join(folder, name + "-screen.png")], check=False)


# luno gives up an administrator's rights when it starts. GitHub's desktop keeps them, and a taskbar with more
# rights than an app takes no icon from it. On a usual computer both have the usual ones.
START = ["--no-deelevate"] if sys.platform == "win32" else []


def in_the_taskbar():
    """The names of luno's windows that Windows shows in the taskbar."""
    import ctypes
    from ctypes import wintypes
    user, found = ctypes.windll.user32, []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(window, _):
        kind, title = ctypes.create_unicode_buffer(99), ctypes.create_unicode_buffer(99)
        user.GetClassNameW(window, kind, 99)
        user.GetWindowTextW(window, title, 99)
        tool = user.GetWindowLongW(window, -20) & 0x80
        if kind.value in ("MozillaWindowClass", "MozillaDialogClass") and user.IsWindowVisible(window) and not user.GetWindow(window, 4) and not tool:
            found.append(title.value)
        return True
    user.EnumWindows(each, 0)
    return found


TRAY = r"""Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -Namespace Luno -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.IntPtr e);'
$root = [Windows.Automation.AutomationElement]::RootElement
function Seen($from) { $from.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) | Where-Object { -not $_.Current.IsOffscreen -and $_.Current.BoundingRectangle.Width -gt 4 -and $_.Current.BoundingRectangle.X -ge 0 } }
function Named($part) { Seen $root | Where-Object { $_.Current.Name -like $part } | Select-Object -First 1 }
function Tray { $root.FindAll('Children', [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ClassName -match 'Shell_TrayWnd|Overflow|XamlExplorer|TopLevelWindowForOverflow' } | ForEach-Object { $_; Seen $_ } | ForEach-Object { "  $($_.Current.ClassName) | $($_.Current.Name) | $($_.Current.ControlType.ProgrammaticName) | $($_.Current.BoundingRectangle)" } }
function Press($e) { $r = $e.Current.BoundingRectangle; [Windows.Forms.Cursor]::Position = New-Object Drawing.Point ([int]($r.X + $r.Width / 2)), ([int]($r.Y + $r.Height / 2)); Start-Sleep -Milliseconds 400; [Luno.Mouse]::mouse_event(2, 0, 0, 0, 0); [Luno.Mouse]::mouse_event(4, 0, 0, 0, 0); Start-Sleep 2 }
function Picture($r, $to) { $b = New-Object Drawing.Bitmap ([int]$r.Width), ([int]$r.Height); [Drawing.Graphics]::FromImage($b).CopyFromScreen([int]$r.X, [int]$r.Y, 0, 0, $b.Size); $b.Save($to) }
$icon = Named '*luno Keepsake*'
if (-not $icon) {
  $more = Named '*hidden icons*'
  if (-not $more) { $more = Named '*Chevron*' }
  if (-not $more) { # nameless on Windows Server: the first button beside the clock
    $corner = $root.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ClassNameProperty), 'TrayNotifyWnd'))
    if ($corner) { $more = Seen $corner | Where-Object { $_.Current.ClassName -eq 'Button' } | Sort-Object { $_.Current.BoundingRectangle.X } | Select-Object -First 1 }
  }
  if ($more) { # another program's icon can come in just then and move it, so that the press lands on that one
    foreach ($try in 1..3) {
      $at = $more.Current.BoundingRectangle
      "opening: $($more.Current.Name) $at"; Press $more
      if ((Named '*luno Keepsake*') -or $more.Current.BoundingRectangle -eq $at) { break }
      "it moved to $($more.Current.BoundingRectangle)"
    }
    Picture ([Windows.Forms.Screen]::PrimaryScreen.Bounds) ($args[1] -replace 'icon', 'hidden'); $icon = Named '*luno Keepsake*'
  } else { 'no way to the hidden icons' }
}
$old = if (-not $icon) { Named 'Overflow Notification Area' }
if ($old) { # the taskbar before Windows 11 does not name its icons: from the newest on, the one that opens luno's menu
  $r = $old.Current.BoundingRectangle
  :all for ($y = $r.Bottom - 20; $y -gt $r.Y; $y -= 40) { for ($x = $r.Right - 20; $x -gt $r.X; $x -= 40) {
    $cell = New-Object Windows.Rect ($x - 20), ($y - 20), 40, 40
    Picture $cell $args[1]
    Press @{ Current = @{ BoundingRectangle = $cell } }
    if (Named 'Kept by luno') { "found: by its menu, at $cell"; break all }
  } }
} elseif ($icon) { "found: $($icon.Current.Name) $($icon.Current.BoundingRectangle)"; Picture $icon.Current.BoundingRectangle $args[1]; Press $icon } else { 'no icon'; Tray }
Picture ([Windows.Forms.Screen]::PrimaryScreen.Bounds) $args[0]
$line = Named 'Kept by luno'
if ($line) { Press $line; 'pressed the line' } else { 'no such line in the menu' }
"""


def tray(b, folder):
    """Keepsake's icon, found and pressed on the screen as a person would, and what was copied copied again from its menu."""
    if sys.platform not in ("darwin", "win32"):
        return "tried in test_browser.py on Linux"
    clipboard = 'const { LunoClipboard: L } = ChromeUtils.importESModule("resource:///modules/LunoClipboard.sys.mjs");'
    put = "Cc['@mozilla.org/widget/clipboardhelper;1'].getService(Ci.nsIClipboardHelper).copyString(args[0]);"
    b.js(clipboard + "await L.enable(true);")
    for text in ("Kept by luno", "Copied later"):
        b.js(clipboard + put + "L.check();", text)
    icon = os.path.join(os.path.abspath(folder), "tray-icon.png")
    if sys.platform == "win32":
        names = in_the_taskbar()
        print("      in the taskbar:", names)
        assert len(names) == 1, names
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False) as f:
            f.write(TRAY)
        done = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f.name, os.path.join(os.path.abspath(folder), "tray-screen.png"), icon], capture_output=True, text=True, timeout=120, check=False)
        said = (done.stdout + done.stderr[-1500:]).strip()
    else:
        item = f'menu bar item 1 of menu bar 2 of (first process whose unix id is {b.js("return Services.appinfo.processID;")})'
        events = lambda what: ["osascript", "-e", f'tell application "System Events" to {what}']
        place = subprocess.run(events(f"get {{position, size}} of {item}"), capture_output=True, text=True, timeout=60, check=False)
        print("      the icon is at", place.stdout.strip(), place.stderr.strip())
        subprocess.run(["screencapture", "-x", "-R" + place.stdout.replace(" ", "").strip(), icon], check=False)
        opening = subprocess.Popen(events(f"click {item}"), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        time.sleep(3)
        screen_picture(folder, "tray")
        chosen = subprocess.run(events(f'click menu item "Kept by luno" of menu 1 of {item}'), capture_output=True, text=True, timeout=60, check=False)
        said = f"{opening.communicate(timeout=30)[0]} {chosen.stdout} {chosen.stderr}".strip()
    print("      the system says:", said)
    until = time.time() + 6
    while (now := b.js(clipboard + "return L.look()?.text")) != "Kept by luno" and time.time() < until:
        time.sleep(.3)
    b.js(clipboard + "await L.enable(false); L.clear();")
    assert os.path.exists(icon), "the icon is not on the screen"
    with Image.open(icon) as seen:
        grey = seen.convert("L")
        width, height = grey.size
        dark, light = grey.crop((width // 5, height // 5, width * 4 // 5, height * 4 // 5)).getextrema()
    assert light - dark > 100, f"the icon looks empty: from {dark} to {light}"
    assert now == "Kept by luno", f"the menu did not copy: {now}"
    return "found, seen, opened, and used to copy"


def sandbox(b, _):
    level = b.js("return [Services.prefs.getIntPref('security.sandbox.content.level', -1), Services.appinfo.QueryInterface(Ci.nsIXULRuntime).fissionAutostart];")
    assert level[0] > 0, level
    return level


def main():
    program, folder = os.path.abspath(sys.argv[1]), sys.argv[2]
    os.makedirs(folder, exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    started = time.time()
    b = Browser(program, {"zen.welcome-screen.seen": True}, size=(1280, 800), args=START)
    print(f"ok   started in {time.time() - started:.1f} s")
    failed = 0
    for check, value in ((name, None), (sandbox, None), (new_tab, None), (web_page, url), (ad_blocker, None), (terminal, None), (pages, folder), (island, folder), (computer, None), (now_playing, url), (tray, folder)):
        try:
            print("ok  ", check.__name__, check(b, value))
        except Exception:
            failed += 1
            print("FAIL", check.__name__)
            traceback.print_exc()
        try:
            b.shot(os.path.join(folder, check.__name__ + ".png"))
        except Exception as e:
            print("no picture:", e)
    b.close()
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
