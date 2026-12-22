#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Packs what fork/build.py made into the files people download, in dist/.

usage: fork/package/make.py [linux-x64|linux-arm64|macos-arm64|macos-x64|windows-x64|windows-arm64]

Linux: a .deb and a .tar.xz. Mac: a .dmg (needs `pip install dmgbuild`). Windows: an .msi (needs WiX 5).
"""
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
FORK = os.path.dirname(HERE)
sys.path.insert(0, FORK)
import build  # noqa: E402

VERSION = build.VERSION
OUT = os.path.join(FORK, "out")
DIST = os.path.join(os.path.dirname(FORK), "dist")
SITE = "https://thebrowserluno.vercel.app"

DESKTOP = """[Desktop Entry]
Version=1.0
Type=Application
Name=luno
GenericName=Web Browser
Comment=The calm browser
Exec=luno %u
Icon=luno
Terminal=false
StartupNotify=true
StartupWMClass=luno
Categories=Network;WebBrowser;
MimeType=text/html;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;application/pdf;
Actions=new-window;private-window;

[Desktop Action new-window]
Name=New Window
Exec=luno --new-window

[Desktop Action private-window]
Name=New Private Window
Exec=luno --private-window
"""

# Ubuntu 24.04 and later only let named programs build the sandbox a browser puts web pages in.
APPARMOR = """abi <abi/4.0>,
include <tunables/global>

profile luno /opt/luno/{luno,luno-bin} flags=(unconfined) {
  userns,
  include if exists <local/luno>
}
"""

POSTINST = """#!/bin/sh
set -e
if [ "$1" = configure ] && [ -e /etc/apparmor.d/abi/4.0 ] && command -v apparmor_parser >/dev/null; then
  apparmor_parser -r -T -W /etc/apparmor.d/luno || true
fi
"""

DEPENDS = ("libc6 (>= 2.17), libgtk-3-0t64 | libgtk-3-0, libdbus-1-3, libasound2t64 | libasound2, "
           "libx11-xcb1, libxtst6")


def write(path, text, mode=0o644):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", newline="\n") as f:
        f.write(text)
    os.chmod(path, mode)


def tar(folder, out):
    subprocess.run(["tar", "--sort=name", "--owner=0", "--group=0", "--numeric-owner", "-C", os.path.dirname(folder),
                    "-cf", out, "-I", "xz -6 -T0", os.path.basename(folder)], check=True)


def deb(folder, out, cpu):
    with tempfile.TemporaryDirectory() as root:
        os.chmod(root, 0o755)
        shutil.copytree(folder, os.path.join(root, "opt", "luno"), symlinks=True)
        os.makedirs(os.path.join(root, "usr", "bin"))
        os.symlink("/opt/luno/luno", os.path.join(root, "usr", "bin", "luno"))
        write(os.path.join(root, "usr", "share", "applications", "luno.desktop"), DESKTOP)
        write(os.path.join(root, "etc", "apparmor.d", "luno"), APPARMOR)
        for size in (16, 32, 48, 64, 128):
            icons = os.path.join(root, "usr", "share", "icons", "hicolor", f"{size}x{size}", "apps")
            os.makedirs(icons)
            shutil.copyfile(os.path.join(FORK, "brand", "app", f"icon{size}.png"), os.path.join(icons, "luno.png"))
        scalable = os.path.join(root, "usr", "share", "icons", "hicolor", "scalable", "apps")
        os.makedirs(scalable)
        shutil.copyfile(os.path.join(FORK, "brand", "app-icon.svg"), os.path.join(scalable, "luno.svg"))
        docs = os.path.join(root, "usr", "share", "doc", "luno")
        os.makedirs(docs)
        shutil.copyfile(os.path.join(FORK, "NOTICE.md"), os.path.join(docs, "copyright"))
        size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(root) for f in fs if not os.path.islink(os.path.join(d, f)))
        write(os.path.join(root, "DEBIAN", "control"), f"""Package: luno
Version: {VERSION}
Architecture: {cpu}
Maintainer: luno contributors <noreply@github.com>
Installed-Size: {size // 1024}
Depends: {DEPENDS}
Provides: www-browser, gnome-www-browser
Section: web
Priority: optional
Homepage: {SITE}
Description: The calm browser
 A web browser with Spaces for your tabs and uBlock Origin built in.
 Based on Zen Browser and Mozilla Firefox.
""")
        write(os.path.join(root, "DEBIAN", "conffiles"), "/etc/apparmor.d/luno\n")
        write(os.path.join(root, "DEBIAN", "postinst"), POSTINST, 0o755)
        subprocess.run(["dpkg-deb", "--root-owner-group", "-Zxz", "-z6", "--build", root, out], check=True, stdout=subprocess.DEVNULL)


def dmg(app, out):
    import dmgbuild
    dmgbuild.build_dmg(out, "luno", settings={
        "format": "ULMO",  # opens on macOS 10.15 and later, as the app does
        "files": [app],
        "symlinks": {"Applications": "/Applications"},
        "icon": os.path.join(FORK, "brand", "luno.icns"),
        "background": os.path.join(HERE, "background.png"),
        "window_rect": ((200, 160), (640, 428)),
        "icon_locations": {"luno.app": (170, 190), "Applications": (470, 190)},
        "icon_size": 112,
        "text_size": 13,
    })


def msi(folder, out, cpu):
    subprocess.run(["wix", "build", os.path.join(HERE, "luno.wxs"), "-arch", cpu, "-d", f"Version={VERSION}", "-d", f"Folder={folder}",
                    "-d", f"Icon={os.path.join(FORK, 'brand', 'luno.ico')}", "-pdbtype", "none", "-o", out], check=True)


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else build.this_platform()
    system, cpu = name.split("-")
    os.makedirs(DIST, exist_ok=True)
    path = os.path.join(DIST, "luno-" + name)
    folder = os.path.join(OUT, "luno.app" if system == "macos" else "luno")
    if system == "linux":
        tar(folder, path + ".tar.xz")
        deb(folder, path + ".deb", {"x64": "amd64", "arm64": "arm64"}[cpu])
        made = [path + ".tar.xz", path + ".deb"]
    elif system == "macos":
        dmg(folder, path + ".dmg")
        made = [path + ".dmg"]
    else:
        msi(folder, path + ".msi", cpu)
        made = [path + ".msi"]
    for file in made:
        with open(file, "rb") as f:
            digest = hashlib.file_digest(f, "sha256").hexdigest()
        write(file + ".sha256", f"{digest}  {os.path.basename(file)}\n")
        print(f"{file}: {os.path.getsize(file) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
