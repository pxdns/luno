# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Prepares what luno for Android carries inside: python3 phones/prepare.py [--cache DIR]

Takes Mozilla's own build of Firefox's engine for Android and uBlock Origin, checks both against
their pinned checksums, puts a copy of luno's Chrome extension code into the engine, and lays
uBlock Origin next to it. The files of the computer version are only read. Afterwards: cd phones/android && gradle assembleDebug
"""
import hashlib
import io
import json
import os
import shutil
import sys
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "fork"))
import edits  # noqa: E402
import omnijar  # noqa: E402

ASSETS = os.path.join(HERE, "android/app/src/main/assets")
MODULE = "modules/GeckoViewWebExtension.sys.mjs"

# Every change to the engine's own files. Each old text must be found exactly once.
EDITS = [
    ('  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",\n',
     '  AddonManager: "resource://gre/modules/AddonManager.sys.mjs",\n'
     '  LunoChromeExtensions: "resource://gre/modules/LunoChromeExtensions.sys.mjs",\n'),
    # An address in the Chrome Web Store installs that extension.
    ("    const install = await lazy.AddonManager.getInstallForURL(aUri.spec, {\n",
     "    const chromeId = lazy.LunoChromeExtensions.idFromURL(aUri.spec);\n"
     "    const install = chromeId ? await lazy.LunoChromeExtensions.fetch(chromeId) : await lazy.AddonManager.getInstallForURL(aUri.spec, {\n"),
    ("new AddonInstallObserver();\n",
     "new AddonInstallObserver();\n"
     "lazy.AddonManager.readyPromise.then(() => lazy.LunoChromeExtensions.updateInBackground()).catch(console.error);\n"),
]


def fetch(url, sha256, cache):
    path = os.path.join(cache, url.rsplit("/", 1)[1])
    if not os.path.exists(path):
        os.makedirs(cache, exist_ok=True)
        with urllib.request.urlopen(url) as answer, open(path + ".part", "wb") as out:
            shutil.copyfileobj(answer, out)
        os.replace(path + ".part", path)
    with open(path, "rb") as f:
        found = hashlib.file_digest(f, "sha256").hexdigest()
    if found != sha256:
        os.remove(path)
        raise SystemExit(f"{url}: checksum is {found}, not {sha256}")
    return path


def main():
    cache = sys.argv[sys.argv.index("--cache") + 1] if "--cache" in sys.argv else os.path.join(HERE, "cache")
    with open(os.path.join(HERE, "upstream.json")) as f:
        gecko = json.load(f)["geckoview"]
    with open(os.path.join(ROOT, "fork/upstream.json")) as f:
        ublock = json.load(f)["ublock"]
    aar = fetch(gecko["url"], gecko["sha256"], cache)
    xpi = fetch(ublock["url"], ublock["sha256"], cache)
    shutil.rmtree(ASSETS, ignore_errors=True)
    os.makedirs(ASSETS)

    engine = os.path.join(cache, "omni.ja")
    with zipfile.ZipFile(aar) as z, open(engine, "wb") as out:
        out.write(z.read("assets/omni.ja"))
    files = omnijar.read(engine)
    text = files[MODULE].decode()
    for old, new in EDITS:
        if text.count(old) != 1:
            raise SystemExit(f"{MODULE}: found {text.count(old)} times, not once: {old}")
        text = text.replace(old, new)
    files[MODULE] = text.encode()
    # Extensions converted from the Chrome Web Store carry no Mozilla signature: luno checked Google's.
    # These are the very changes the computer version makes for them; all others still need Mozilla's.
    for name in ("modules/addons/XPIInstall.sys.mjs", "modules/addons/XPIDatabase.sys.mjs"):
        text = files[name].decode()
        for old, new in edits.GRE[name]:
            if text.count(old) != 1:
                raise SystemExit(f"{name}: found {text.count(old)} times, not once: {old}")
            text = text.replace(old, new.replace("resource:///modules/LunoChrome", "resource://gre/modules/LunoChrome"))
        files[name] = text.encode()
    # On phones the background script of every Chrome extension starts with engine/background.js too.
    with open(os.path.join(ROOT, "fork/overlay/modules/LunoChromeExtensions.sys.mjs")) as f:
        module = f.read()
    with open(os.path.join(HERE, "engine/background.js")) as f:
        phone = json.dumps(f.read())
    old = "add(PRELUDE, PRELUDE_SOURCE);"
    if module.count(old) != 1:
        raise SystemExit(f"LunoChromeExtensions.sys.mjs: found {module.count(old)} times, not once: {old}")
    files["modules/LunoChromeExtensions.sys.mjs"] = module.replace(old, f"add(PRELUDE, PRELUDE_SOURCE + {phone});").encode()
    omnijar.write(os.path.join(ASSETS, "omni.ja"), files)

    with zipfile.ZipFile(xpi) as z:
        z.extractall(os.path.join(ASSETS, "ublock"), [n for n in z.namelist() if not n.startswith("META-INF/")])
    print(f"engine {gecko['version']} and uBlock Origin {ublock['version']} are ready in {os.path.relpath(ASSETS, ROOT)}")


main()
