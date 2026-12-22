#!/usr/bin/env python3
"""luno follows the real Google Chrome of this computer: what a person has in Chrome comes over, and later changes too.

usage: tests/fork/real_chrome.py LUNO PICTURES_FOLDER

For the computers that GitHub builds on (.github/workflows/_package.yml), where Chrome is installed and has never been
used. It fills Chrome's own profile folder with made-up things, so it refuses to run where there is one already.
"""
import json
import os
import pathlib
import secrets
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from marionette import Browser  # noqa: E402

HOME = pathlib.Path.home()
WINDOWS, MAC = sys.platform == "win32", sys.platform == "darwin"
PROFILE = pathlib.Path(os.environ["LOCALAPPDATA"], "Google", "Chrome", "User Data") if WINDOWS else HOME / (
    "Library/Application Support/Google/Chrome" if MAC else ".config/google-chrome")

SYNC = 'const { LunoChromeSync } = ChromeUtils.importESModule("resource:///modules/LunoChromeSync.sys.mjs"); '
STATE = """
  const tree = await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.toolbarGuid);
  const names = n => n.children ? { [n.title]: n.children.map(names) } : n.title;
  const visited = [];
  for (const n of ["lakes", "rivers", "mountains"]) {
    if (await PlacesUtils.history.hasVisits(`http://${n}.example/`)) { visited.push(n); }
  }
  const { formAutofillStorage } = ChromeUtils.importESModule("resource://autofill/FormAutofillStorage.sys.mjs");
  await formAutofillStorage.initialize();
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  return {
    bookmarks: (tree.children ?? []).filter(n => n.title == "Chrome").map(names), visited,
    passwords: Object.fromEntries((await Services.logins.getAllLogins()).map(l => [l.origin, l.password])),
    cards: (await formAutofillStorage.creditCards.getAll()).map(c => [c["cc-name"], c["cc-exp-year"]]),
    extensions: (await AddonManager.getAddonsByTypes(["extension"])).filter(a => !a.isSystem && !a.isBuiltin).map(a => a.name),
    font: Services.prefs.getIntPref("font.size.variable.x-western"),
    says: Services.prefs.getStringPref("luno.chrome-sync.problem", ""),
  };"""


def chrome(folder, part):
    """Playwright is looked for where npm puts what is installed for everyone."""
    root = subprocess.run("npm root -g", shell=True, capture_output=True, text=True, check=True).stdout.strip()
    return subprocess.Popen(["node", os.path.join(HERE, "real_chrome.cjs"), str(folder), part], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            text=True, encoding="utf-8", env={**os.environ, "NODE_PATH": os.environ.get("NODE_PATH", root), "PICTURES": os.path.abspath(sys.argv[2])})


def answer(process):
    seen = json.loads(process.stdout.readline() or '{"error": "Chrome said nothing"}')
    print("      Chrome:", json.dumps(seen, ensure_ascii=False))
    assert "error" not in seen, seen["error"]
    return seen


def allow_keychain(program):
    """The Mac asks the person whether Chrome and luno may use Chrome's key. On a test computer nobody can answer, so it gets a
    keychain of its own in which both already may. (That the question comes, and what luno does after a no, is not checked here.)"""
    if not os.environ.get("CI"):
        sys.exit("on a Mac this check changes the keychain in use; it is for test computers only")
    run = lambda *args: subprocess.run(["security", *args], check=True, capture_output=True, text=True).stdout
    keychain, word = os.path.join(tempfile.mkdtemp(), "luno-check.keychain-db"), secrets.token_urlsafe(16)
    run("create-keychain", "-p", word, keychain)
    run("set-keychain-settings", keychain)
    run("unlock-keychain", "-p", word, keychain)
    run("list-keychains", "-d", "user", "-s", keychain)
    run("default-keychain", "-d", "user", "-s", keychain)
    run("add-generic-password", "-a", "Chrome", "-s", "Chrome Safe Storage", "-w", secrets.token_urlsafe(16), "-A", keychain)
    may = ["apple-tool:", "apple:", "teamid:EQHXZ8M8AV"]  # Google's
    for part in (program, program + "-bin"):  # luno is not signed by a known developer, so it is known by its contents
        if os.path.exists(part):
            shown = subprocess.run(["codesign", "-dvvv", part], capture_output=True, text=True).stderr
            may += ["cdhash:" + line.split("=")[1] for line in shown.splitlines() if line.startswith("CDHash=")]
    run("set-generic-password-partition-list", "-S", ",".join(may), "-s", "Chrome Safe Storage", "-a", "Chrome", "-k", word, keychain)


def put_in_place(made):
    """Chrome makes its usual folder even when it is told to use another; what is there then is kept aside."""
    if PROFILE.exists():
        print("      set aside:", [f.name for f in PROFILE.iterdir()][:12])
        PROFILE.rename(PROFILE.with_name(f"before luno's check {time.time_ns()}"))
    PROFILE.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(made, PROFILE)


def main():
    program, pictures = os.path.abspath(sys.argv[1]), sys.argv[2]
    os.makedirs(pictures, exist_ok=True)
    if (PROFILE / "Default" / "Bookmarks").exists():
        sys.exit(f"{PROFILE} is in use; this check is for computers whose Chrome is new")
    if MAC:
        allow_keychain(program)
    # Chrome lets itself be driven only outside its usual folder, so the profile is put there afterwards.
    made = pathlib.Path(tempfile.mkdtemp()) / "chrome"
    process = chrome(made, "first")
    there = answer(process)
    process.wait(30)
    put_in_place(made)

    b = Browser(program, {"zen.welcome-screen.seen": True}, size=(1280, 800))
    try:
        found = b.js(SYNC + "return LunoChromeSync.profiles()")
        assert [f["browser"] for f in found].count("chrome") == 1, found  # Windows has Edge as well
        b.js(SYNC + "await LunoChromeSync.link(args[0])", next(f for f in found if f["browser"] == "chrome"))
        seen = b.js(STATE)
        print("      luno:", json.dumps(seen, ensure_ascii=False))
        assert seen["bookmarks"] == [{"Chrome": ["Lakes", {"Trips": ["Rivers"]}]}], "the bookmarks"
        assert seen["visited"] == ["lakes", "rivers"], "the history"
        assert seen["font"] == 20, "the settings"
        assert seen["passwords"] == {"https://shop.example": "Pässwörd 1"}, "the passwords"
        assert seen["cards"] == [["Sam Test", 2031]] or "cards" in seen["says"], "the cards are missing, and luno does not say so"
        assert not there.get("extension") or any("Dark Reader" in e for e in seen["extensions"]), "the extension"

        # Chrome is moved back to be changed: it cannot be driven where it now is.
        shutil.move(PROFILE, made)
        process = chrome(made, "second")
        answer(process)
        process.stdin.close()
        process.wait(30)
        put_in_place(made)
        b.js(SYNC + "await LunoChromeSync.sync()")
        seen = b.js(STATE)
        print("      luno:", json.dumps(seen, ensure_ascii=False))
        assert seen["bookmarks"] == [{"Chrome": ["Lakes", {"Trips": ["Rivers"]}, "Mountains"]}], "the new bookmark"
        assert seen["visited"] == ["lakes", "rivers", "mountains"], "the new history"
        assert seen["passwords"] == {"https://shop.example": "changed", "https://hut.example": "two"}, "the changed passwords"

        b.js('window.lunoSettings = window.openDialog("chrome://browser/content/zen-components/windows/zen-settings-window.xhtml", "", "chrome,width=960,height=680");')
        time.sleep(3)
        said = b.js('const d = window.lunoSettings.document; const says = ["name", "status"].map(n => d.getElementById("luno-chrome-" + n).textContent); window.lunoSettings.close(); return says')
        print("      Settings says:", said)
        b.js("CustomizableUI.setToolbarVisibility('PersonalToolbar', 'always'); window.openTrustedLinkIn('about:logins', 'tab')")
        time.sleep(3)
        b.shot(os.path.join(pictures, "real-chrome.png"))
        print(f"ok   luno follows Chrome {there['version']} on this computer")
    finally:
        b.close()


if __name__ == "__main__":
    started = time.time()
    main()
    print(f"     {time.time() - started:.0f} s")
