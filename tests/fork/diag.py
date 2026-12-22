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



CT = r"""
const { ctypes } = ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
const out = [], say = (...a) => out.push(a.join(" "));
const U = ctypes.open("user32.dll"), S = ctypes.open("shell32.dll"), W = ctypes.winapi_abi, P = ctypes.voidptr_t;
const GUID = new ctypes.StructType("GUID", [{ a: ctypes.uint32_t }, { b: ctypes.uint16_t }, { c: ctypes.uint16_t }, { d: ctypes.uint8_t.array(8) }]);
const ID = new ctypes.StructType("NOTIFYICONIDENTIFIER", [{ cbSize: ctypes.uint32_t }, { hWnd: P }, { uID: ctypes.uint32_t }, { guid: GUID }]);
const RECT = new ctypes.StructType("RECT", [{ l: ctypes.int32_t }, { t: ctypes.int32_t }, { r: ctypes.int32_t }, { b: ctypes.int32_t }]);
const DATA = new ctypes.StructType("NOTIFYICONDATAW", [{ cbSize: ctypes.uint32_t }, { hWnd: P }, { uID: ctypes.uint32_t }, { uFlags: ctypes.uint32_t }, { uCallbackMessage: ctypes.uint32_t }, { hIcon: P }, { szTip: ctypes.char16_t.array(128) }, { dwState: ctypes.uint32_t }, { dwStateMask: ctypes.uint32_t }, { szInfo: ctypes.char16_t.array(256) }, { uVersion: ctypes.uint32_t }, { szInfoTitle: ctypes.char16_t.array(64) }, { dwInfoFlags: ctypes.uint32_t }, { guid: GUID }, { hBalloon: P }]);
const find = U.declare("FindWindowExW", W, P, P, P, ctypes.char16_t.ptr, ctypes.char16_t.ptr);
const cls = U.declare("GetClassNameW", W, ctypes.int, P, ctypes.char16_t.ptr, ctypes.int);
const title = U.declare("GetWindowTextW", W, ctypes.int, P, ctypes.char16_t.ptr, ctypes.int);
const pid = U.declare("GetWindowThreadProcessId", W, ctypes.uint32_t, P, ctypes.uint32_t.ptr);
const load = U.declare("LoadIconW", W, P, P, P);
const rect = S.declare("Shell_NotifyIconGetRect", W, ctypes.long, ID.ptr, RECT.ptr);
const notify = S.declare("Shell_NotifyIconW", W, ctypes.bool, ctypes.uint32_t, DATA.ptr);
const mine = [];
for (const from of [new P(), P(ctypes.Int64(-3))]) {
  let h = new P();
  while (!(h = find(from, h, null, null)).isNull()) {
    const who = ctypes.uint32_t(0); pid(h, who.address());
    if (who.value != Services.appinfo.processID) continue;
    const a = ctypes.char16_t.array(200)(), b = ctypes.char16_t.array(200)(); cls(h, a, 200); title(h, b, 200);
    mine.push([h, a.readString(), b.readString()]);
  }
}
for (const [h, c, t] of mine) {
  const rs = [0, 1, 2, 3].map(n => { const id = ID(); id.cbSize = ID.size; id.hWnd = h; id.uID = n; const r = RECT(); const hr = rect(id.address(), r.address()); return Number(hr) == 0 ? `ICON ${n} at ${r.l},${r.t},${r.r},${r.b}` : ""; }).join("");
  say(c, "|", t, "|", rs);
}
if (args[0]) {
  const [h] = mine.find(m => m[1] == "MozillaWindowClass");
  const d = DATA(); d.cbSize = DATA.size; d.hWnd = h; d.uID = 77; d.uFlags = 7; d.uCallbackMessage = 0x8001; d.hIcon = load(new P(), P(32512));
  [..."direct icon"].forEach((c, i) => { d.szTip[i] = c; });
  say("direct add:", notify(0, d.address()), "error", ctypes.winLastError, "size", DATA.size);
}
return out;
"""
control = subprocess.Popen(["powershell", "-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $i = New-Object Windows.Forms.NotifyIcon; $i.Icon = [Drawing.SystemIcons]::Information; $i.Text = 'control icon'; $i.Visible = $true; [Windows.Forms.Application]::Run()"])
b = Browser(glob.glob("fork/out/*/luno.exe")[0], {"zen.welcome-screen.seen": True}, size=(1280, 800))


def tell(name, *a):
    print("--", name)
    try:
        for line in b.js(CT, *a):
            print("  ", line)
    except Exception as e:
        print("   failed:", e)
    sys.stdout.flush()


try:
    time.sleep(5)
    print("the state:")
    tell("as it starts", False)
    print(b.js("""
      const s = Cc["@mozilla.org/widget/systemstatusbar;1"].getService(Ci.nsISystemStatusBar);
      const w = window, m = w.document.createXULElement("menu"); m.id = "x"; m.className = "menu-iconic"; m.setAttribute("label", "in the browser window");
      m.style.setProperty("--menuitem-icon", "url(chrome://browser/skin/notification-icons/camera.png)"); m.append(w.document.createXULElement("menupopup")); w.document.getElementById("mainPopupSet").append(m);
      try { s.addItem(m); return "browser window: no error" } catch (e) { return String(e) }"""))
    tell("just after adding one in the browser window", False)
    time.sleep(3)
    tell("later, and a direct one", True)
    look("tray")
finally:
    control.kill()
    b.close()
