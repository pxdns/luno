"""Temporary: why Windows shows no icon beside the clock."""
import ctypes
import glob
import os
import subprocess
import sys
import tempfile
import time
from ctypes import wintypes

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from marionette import Browser  # noqa: E402
from smoke import TRAY  # noqa: E402

folder = os.path.abspath(sys.argv[1])
os.makedirs(folder, exist_ok=True)
U = ctypes.windll.user32


def ps(text, *args):
    with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False) as f:
        f.write(text)
    done = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f.name, *args], capture_output=True, text=True, timeout=120, check=False)
    return (done.stdout + done.stderr[-800:]).strip()


def look(name):
    print("--", name)
    print(ps(TRAY.replace("Press $icon }", "}").replace("luno Keepsake", "Keepsake"), os.path.join(folder, name + ".png"), os.path.join(folder, name + "-icon.png")), flush=True)


def windows():
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(h, _):
        a, b, r = ctypes.create_unicode_buffer(200), ctypes.create_unicode_buffer(200), wintypes.RECT()
        U.GetClassNameW(h, a, 200)
        U.GetWindowTextW(h, b, 200)
        U.GetWindowRect(h, ctypes.byref(r))
        if "ozilla" in a.value or "tatus" in a.value or "luno" in b.value:
            found.append((a.value, b.value, bool(U.IsWindowVisible(h)), hex(U.GetWindowLongW(h, -20) & 0xFFFFFFFF), hex(U.GetWindowLongW(h, -16) & 0xFFFFFFFF), U.GetWindow(h, 4), (r.left, r.top, r.right, r.bottom)))
        return True
    U.EnumWindows(each, 0)
    U.FindWindowExW.argtypes, U.FindWindowExW.restype = [wintypes.HWND, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR], wintypes.HWND
    h, names = None, []
    while h := U.FindWindowExW(-3, h, None, None):
        a = ctypes.create_unicode_buffer(200)
        U.GetClassNameW(h, a, 200)
        names.append(a.value)
    print("   message windows:", sorted(set(names)))
    print("   registered:", ps("Get-ChildItem 'HKCU:\\Control Panel\\NotifyIconSettings' -ErrorAction SilentlyContinue | ForEach-Object { $p = Get-ItemProperty $_.PSPath; \"$($p.ExecutablePath) | $($p.InitialTooltip) | promoted $($p.IsPromoted)\" }"))
    for w in found:
        print("  ", w)


control = subprocess.Popen(["powershell", "-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $i = New-Object Windows.Forms.NotifyIcon; $i.Icon = [Drawing.SystemIcons]::Information; $i.Text = 'control icon'; $i.Visible = $true; [Windows.Forms.Application]::Run()"])
b = Browser(glob.glob("fork/out/*/luno.exe")[0], {"zen.welcome-screen.seen": True}, size=(1280, 800))
try:
    time.sleep(5)
    print("the state:", b.js("""
      const w = Services.wm.getMostRecentWindow("luno:tray"), m = w?.document.getElementById("luno-tray");
      return { contract: "@mozilla.org/widget/systemstatusbar;1" in Cc, window: !!w, menu: !!m, parent: m?.parentNode?.nodeName, items: m?.querySelectorAll("menuitem").length,
        icon: m && w.getComputedStyle(m.querySelector(".menu-icon")).content, display: m && w.getComputedStyle(m).display, system: m?.getAttribute("system"), state: w?.windowState, size: w && [w.outerWidth, w.outerHeight, w.screenX, w.screenY],
        said: Services.console.getMessageArray().map(x => String(x.message ?? x)).filter(x => /tray|status|luno/i.test(x)).slice(-12) }"""), flush=True)
    windows()
    look("first")
    print("added again:", b.js("""
      const w = Services.wm.getMostRecentWindow("luno:tray"), m = w.document.getElementById("luno-tray");
      try { Cc["@mozilla.org/widget/systemstatusbar;1"].getService(Ci.nsISystemStatusBar).addItem(m); return "no error" } catch (e) { return String(e) }"""))
    time.sleep(3)
    windows()
    look("again")
    hidden = """
      const w = Services.wm.getMostRecentWindow(args[0]);
      w.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIBaseWindow).visibility = false;"""
    b.js(hidden, "luno:tray")
    b.js(hidden, "luno:island")
    b.js("""const { LunoIsland: I } = ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs"); (I.open ?? I.show).call(I)""")
    time.sleep(2)
    windows()
    look("hidden-windows")
    print(ps(TRAY, os.path.join(folder, "pressed.png"), os.path.join(folder, "pressed-icon.png")))
finally:
    control.kill()
    b.close()
