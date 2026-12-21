#!/usr/bin/env python3
"""Package the release binary: dist/luno-<name>.(zip|tar.gz) + .sha256.

usage: package.py <name> [target-triple]
<name> is one of macos-arm64 macos-x64 windows-x64 linux-x64 linux-arm64."""
import hashlib, os, re, shutil, stat, subprocess, sys, tarfile, tempfile, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


LAUNCHER = """#!/bin/bash
# Opens luno in its own native windows. luno-desktop starts and stops the "luno" process next to it.
here="$(cd "$(dirname "$0")" && pwd)"
support="$HOME/Library/Application Support/luno"
mkdir -p "$support"
exec "$here/luno-desktop" --assets "$here/../Resources/assets" --config "$support" >> "$support/shell.log" 2>&1
"""

PLIST = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Luno</string>
<key>CFBundleDisplayName</key><string>Luno</string>
<key>CFBundleIdentifier</key><string>io.github.pxdns.luno</string>
<key>CFBundleExecutable</key><string>luno-launcher</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>{version}</string>
<key>CFBundleVersion</key><string>{version}</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppleEventsUsageDescription</key><string>Shows what Music or Spotify is playing in the Island, and lets you pause or skip it.</string>
</dict></plist>
"""


def workspace_version():
    with open(os.path.join(ROOT, "Cargo.toml")) as f:
        m = re.search(r'^version = "(\d+\.\d+\.\d+[^"]*)"', f.read(), re.M)
    return m.group(1) if m else "0.0.0"


def build_app_bundle(parent, binary, desktop):
    """Creates <parent>/Luno.app around luno-desktop (native windows) and the luno
    engine binary. Unsigned and without an icon (no icon pipeline yet)."""
    app = os.path.join(parent, "Luno.app", "Contents")
    macos, res = os.path.join(app, "MacOS"), os.path.join(app, "Resources")
    os.makedirs(macos)
    os.makedirs(res)
    shutil.copy2(binary, os.path.join(macos, "luno"))
    shutil.copy2(desktop, os.path.join(macos, "luno-desktop"))
    launcher = os.path.join(macos, "luno-launcher")
    with open(launcher, "w") as f:
        f.write(LAUNCHER)
    for exe in (launcher, os.path.join(macos, "luno"), os.path.join(macos, "luno-desktop")):
        os.chmod(exe, os.stat(exe).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    with open(os.path.join(app, "Info.plist"), "w") as f:
        f.write(PLIST.format(version=workspace_version()))
    assets = os.path.join(ROOT, "ui", "assets")
    if os.path.isdir(assets):
        shutil.copytree(assets, os.path.join(res, "assets"), ignore=shutil.ignore_patterns("*.md"))
    return os.path.join(parent, "Luno.app")


def build_dmg(binary, desktop, out):
    """Disk image with Luno.app and an /Applications symlink to drag it onto."""
    with tempfile.TemporaryDirectory() as stage:
        build_app_bundle(stage, binary, desktop)
        os.symlink("/Applications", os.path.join(stage, "Applications"))
        if os.path.exists(out):
            os.remove(out)
        subprocess.run(
            ["hdiutil", "create", "-volname", "Luno", "-srcfolder", stage, "-ov", "-format", "UDZO", out],
            check=True,
        )


def asset_files():
    """Icons and wallpapers, placed next to the binaries where luno-desktop looks for them."""
    base, out = os.path.join(ROOT, "ui", "assets"), []
    for d, _, names in os.walk(base):
        for n in sorted(names):
            if not n.endswith(".md"):
                src = os.path.join(d, n)
                out.append((src, "luno/assets/" + os.path.relpath(src, base).replace(os.sep, "/")))
    return out


def checksum(out):
    h = hashlib.sha256()
    with open(out, "rb") as f:
        h.update(f.read())
    with open(out + ".sha256", "w") as f:
        f.write(f"{h.hexdigest()}  {os.path.basename(out)}\n")


def main():
    if len(sys.argv) > 2 and sys.argv[1] == "--stage-app":
        # Linux-testable: build the .app tree only. usage: package.py --stage-app <dir> <luno> <luno-desktop>
        print(build_app_bundle(sys.argv[2], sys.argv[3], sys.argv[4]))
        return
    name = sys.argv[1]
    target = sys.argv[2] if len(sys.argv) > 2 else None
    exe = "luno.exe" if name.startswith("windows") else "luno"
    tdir = os.path.join(ROOT, "target", target, "release") if target else os.path.join(ROOT, "target", "release")
    binary = os.path.join(tdir, exe)
    dexe = exe.replace("luno", "luno-desktop")
    ddir = os.path.join(ROOT, "desktop", "target", *([target] if target else []), "release")
    desktop = os.path.join(ddir, dexe)
    for b in (binary, desktop):
        if not os.path.isfile(b):
            sys.exit(f"missing binary: {b} (run ./scripts/build and ./scripts/build-desktop first)")
    dist = os.path.join(ROOT, "dist")
    os.makedirs(dist, exist_ok=True)
    extras = [f for f in ("README.md", "LICENSE-MIT", "LICENSE-APACHE") if os.path.isfile(os.path.join(ROOT, f))]
    files = [(binary, f"luno/{exe}"), (desktop, f"luno/{dexe}")] + asset_files() + [(os.path.join(ROOT, f), f"luno/{f}") for f in extras]
    if name.startswith(("windows", "macos")):
        out = os.path.join(dist, f"luno-{name}.zip")
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for src, arc in files:
                zi = zipfile.ZipInfo(arc)
                zi.external_attr = (0o755 if arc.endswith((exe, dexe)) else 0o644) << 16
                zi.compress_type = zipfile.ZIP_DEFLATED
                with open(src, "rb") as f:
                    z.writestr(zi, f.read())
    else:
        out = os.path.join(dist, f"luno-{name}.tar.gz")
        with tarfile.open(out, "w:gz") as t:
            for src, arc in files:
                ti = t.gettarinfo(src, arc)
                ti.uid = ti.gid = 0
                ti.uname = ti.gname = ""
                ti.mode = 0o755 if arc.endswith((exe, dexe)) else 0o644
                with open(src, "rb") as f:
                    t.addfile(ti, f)
    checksum(out)
    print(out)
    if name.startswith("macos") and sys.platform == "darwin":
        dmg = os.path.join(dist, f"luno-{name}.dmg")
        build_dmg(binary, desktop, dmg)
        checksum(dmg)
        print(dmg)


main()
