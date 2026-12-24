#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Builds luno from a published Zen Browser release.

usage: fork/build.py [--platform NAME] [--cache DIR] [--out DIR]

NAME is linux-x64, linux-arm64, macos-arm64, macos-x64, windows-x64 or windows-arm64. The launcher is
compiled for it, so build each on its own system (either Mac can build both Mac versions).

Downloads the pinned release and uBlock Origin, checks both against the checksums in
upstream.json, applies edits.py and overlay/, and writes a ready-to-run folder to OUT/luno
(OUT/luno.app on a Mac).
"""
import argparse
import concurrent.futures
import hashlib
import io
import json
import os
import platform
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from PIL import Image  # pip: pillow

import edits  # noqa: E402
import omnijar  # noqa: E402

UPSTREAM = json.load(open(os.path.join(HERE, "upstream.json")))
VERSION, ZEN, UBLOCK = UPSTREAM["version"], UPSTREAM["zen"], UPSTREAM["ublock"]


def fetch(url, sha256, cache):
    path = os.path.join(cache, os.path.basename(url))
    if not os.path.exists(path):
        os.makedirs(cache, exist_ok=True)
        print("downloading", url)
        with urllib.request.urlopen(url) as r, open(path + ".part", "wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        os.replace(path + ".part", path)
    with open(path, "rb") as f:
        found = hashlib.file_digest(f, "sha256").hexdigest()
    if found != sha256:
        sys.exit(f"{path}: checksum is {found}, expected {sha256}")
    return path


def edit(files, changes):
    problems = []
    for name, pairs in changes.items():
        text = files[name].decode()
        for old, new in pairs:
            old = old.replace("@ZEN@", ZEN["version"])
            if text.count(old) != 1:
                problems.append(f"{name}: expected this text once, found it {text.count(old)} times:\n{old}")
            text = text.replace(old, new.replace("@LUNO@", VERSION))
        files[name] = text.encode()
    if problems:
        raise SystemExit("\n".join(problems))


def rename_strings(files):
    """The product's name in every language, without touching message names."""
    word = re.compile(r"(?<![A-Za-z{$-])Zen(?![A-Za-z])")
    for name, body in files.items():
        if not name.endswith((".ftl", ".properties")):
            continue
        if name.endswith("branding/brand.ftl"):
            files[name] = edits.STRINGS["branding/brand.ftl"].encode()
            continue
        text = body.decode()
        new = word.sub("luno", text.replace("Zen Browser", "Zen").replace("Zen OSS Team", "luno contributors"))
        for key in ("zen-welcome-title-line2", "-zen-engine-name"):
            new = re.sub(rf"^{key} =.*$", lambda _: f"{key} = {edits.STRINGS[key]}", new, flags=re.M)
        if name.endswith("/zen-command-palette.ftl"):
            new += "\nluno-action-new-terminal = New Terminal\nluno-action-break = Lull (Quiet Break)\nluno-action-galaxy = Galaxy\nluno-action-clipboard = Keepsake (Clipboard History)\nluno-action-island = Halo\nluno-action-saved-spaces = Saved Spaces\nluno-action-downloads = Where Downloads Came From\nluno-action-aide = Aide\nluno-action-aide-terminal = Aide in the Terminal\nluno-action-ai = Connect Other AI Assistants\nluno-action-tour = Tour of luno\n"
        if name.endswith("/zen-migration.ftl"):
            new += "\nluno-migration-settings = Settings and site permissions\nluno-migration-list-settings = settings\n"
        if new != text:
            files[name] = new.encode()


def put_folder(files, source, target):
    for name in sorted(os.listdir(source)):
        with open(os.path.join(source, name), "rb") as f:
            files[target + name] = f.read()


def as_webp(body):
    """The picture as WebP. It takes seconds and never changes, so it is kept beside the downloads."""
    kept = os.path.join(HERE, "cache", "pictures", hashlib.sha256(body).hexdigest() + ".webp")
    if not os.path.exists(kept):
        small = io.BytesIO()
        Image.open(io.BytesIO(body)).convert("RGBA").save(small, "WEBP", quality=88, method=6)
        os.makedirs(os.path.dirname(kept), exist_ok=True)
        with open(f"{kept}.{os.getpid()}", "wb") as f:
            f.write(small.getvalue())
        os.replace(f.name, kept)
    with open(kept, "rb") as f:
        return f.read()


def shrink_pictures(files):
    """Large PNGs as WebP under the same names: the engine looks at the content, not the name."""
    large = [n for n, body in files.items() if n.endswith(".png") and len(body) > 30_000 and body.startswith(b"\x89PNG")]
    with concurrent.futures.ThreadPoolExecutor() as pool:
        different = list({files[n] for n in large})  # the same picture has several names, and is made once
        made = dict(zip(different, pool.map(as_webp, different)))
        for name in large:
            small = made[files[name]]
            if len(small) < len(files[name]) * .8:
                files[name] = small


def replace_art(files, where):
    """Puts luno's logo where Zen and Firefox show the fox and theirs (see brand/replace.json)."""
    with open(os.path.join(HERE, "brand", "replace.json")) as f:
        wanted = json.load(f)
    brand = lambda *name: open(os.path.join(HERE, "brand", *name), "rb").read()
    for path, art in wanted.items():
        jar, name = path.split("/", 1)
        if jar != where:
            continue
        if name not in files:
            sys.exit(f"{path}: Zen no longer has this picture; update brand/replace.json")
        if not name.endswith(".svg"):  # shown whatever the file is called: the engine looks at the content
            files[name] = brand("app", "about-logo.png")
            continue
        head = re.search(rb"<svg\b[^>]*>", files[name])[0].decode()
        size = [re.search(rf'\b{side}="([\d.]+)(?:px)?"', head) for side in ("width", "height")]
        box = re.search(r'viewBox="[-\d.]+[ ,]+[-\d.]+[ ,]+([\d.]+)[ ,]+([\d.]+)"', head)
        width, height = [s[1] for s in size] if all(size) else box.groups()
        if art == "plain":
            body = brand("app", "plain.svg").decode()
        elif art == "logo":
            body = brand("app-icon.svg").decode()
        elif art.startswith("shield"):
            body = brand("shields", art + ".svg").decode()
        else:
            body = brand("mark-light.svg").decode()
        body = re.sub(r'(<svg\b[^>]*?)\s(?:width|height)="[^"]*"', r"\1", re.sub(r'(<svg\b[^>]*?)\swidth="[^"]*"', r"\1", body, count=1), count=1)
        files[name] = body.replace("<svg", f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}"' if "xmlns" not in body.split(">")[0] else f'<svg width="{width}" height="{height}"', 1).encode()


def change_app(files):
    edit(files, edits.APP)
    # Suggested sites for a new profile: only those that are not Mozilla's own.
    sites = json.loads(files["defaults/settings/main/top-sites.json"])
    sites["data"] = [s for s in sites["data"] if "mozilla" not in s["url"]]
    files["defaults/settings/main/top-sites.json"] = json.dumps(sites).encode()
    # A new profile starts with no bookmarks, not with a folder of Mozilla's.
    name = "chrome/browser/content/browser/default-bookmarks.html"
    files[name], n = re.subn(rb"<dl><p>.*</dl>", b"<dl><p>\n</dl>", files[name], flags=re.S)
    if n != 1:
        sys.exit(f"{name}: its list was not found")
    replace_art(files, "app")
    rename_strings(files)
    files["defaults/preferences/firefox.js"] += edits.PREFS.encode()
    overlay = os.path.join(HERE, "overlay")
    put_folder(files, os.path.join(overlay, "modules"), "modules/")
    put_folder(files, os.path.join(overlay, "content"), "chrome/browser/content/browser/luno/")
    # Aide is the same as in the Chrome extension, but for its host.mjs.
    aide = "chrome/browser/content/browser/luno/aide/"
    for name in ("accounts.mjs", "agent.mjs", "api.mjs", "chats.mjs", "commands.mjs", "icons.mjs", "look.mjs", "mcp.mjs", "panel.css", "panel.html", "panel.mjs", "programs.mjs", "providers.json", "signin.mjs", "skills.mjs", "tools.mjs", "tui.mjs", "words.mjs"):
        with open(os.path.join(HERE, "..", "extensions", "aide", name), "rb") as f:
            files[aide + name] = f.read()
    put_folder(files, os.path.join(overlay, "aide"), aide)
    # The galaxy toy is the same files the engine prototype in app/ uses.
    for name, source in (("galaxy.js",) * 2, ("galaxy-ui.js",) * 2, ("galaxy.css",) * 2):
        with open(os.path.join(HERE, "..", "ui", "shell", source), "rb") as f:
            files["chrome/browser/content/browser/luno/" + name] = f.read()
    files["chrome/browser/content/browser/luno/galaxy.css"] += (b"\n:root{--accent:#7fb2e6}body{margin:0;background:#000}"
        b".toast{position:fixed;z-index:99;left:50%;bottom:48px;translate:-50%;margin:0;padding:10px 14px;background:#000c;color:#fff;font:13px system-ui;border-radius:10px}\n")
    icons = "chrome/browser/skin/classic/browser/zen-icons/"
    for group, target in (("interface", icons), ("spaces", icons + "selectable/")):
        for name in os.listdir(os.path.join(HERE, "icons", group)):
            if target + name not in files and name not in ("boost-hollow.svg", "clipboard.svg"):  # only on a Mac
                sys.exit(f"{target}{name}: Zen no longer has this icon")
        put_folder(files, os.path.join(HERE, "icons", group), target)
    known = {f"{icons}{g}{n}" for g, d in (("", "interface"), ("selectable/", "spaces"))
             for n in os.listdir(os.path.join(HERE, "icons", d))}
    new = [n for n in files if re.fullmatch(re.escape(icons) + r"(selectable/)?[^/]+\.svg", n)
           and n not in known and not n.endswith("/blank.svg")]
    if new:
        sys.exit(f"icons without a luno version: {new}")
    put_folder(files, os.path.join(HERE, "icons", "island"), icons)  # luno's own additions
    branding = "chrome/browser/content/branding/"
    mine = set(os.listdir(os.path.join(HERE, "brand", "app")))
    theirs = {n[len(branding):] for n in files if n.startswith(branding)} - {"aboutDialog.css"}
    if theirs - mine:
        sys.exit(f"brand files without a luno version: {sorted(theirs - mine)}")
    put_folder(files, os.path.join(HERE, "brand", "app"), branding)
    files.pop(branding + "plain.svg")
    del files["chrome/browser/content/browser/zen-videos/welcome-background.mp4"]
    shrink_pictures(files)


def change_engine(files):
    edit(files, edits.GRE)
    replace_art(files, "gre")
    with open(os.path.join(HERE, "overlay", "pages.css"), "rb") as f:
        files["chrome/toolkit/skin/classic/global/in-content/common.css"] += f.read()
    rename_strings(files)
    constants = files["modules/AppConstants.sys.mjs"].decode()
    for key in edits.KEYS:
        constants, n = re.subn(rf'({key}:\s*)"[^"]*"', rf'\1"no-{key.lower().replace("_", "-")}"', constants)
        if n != 1 and f"{key}:" in constants:
            sys.exit(f"AppConstants.sys.mjs: {key} was not removed")
    files["modules/AppConstants.sys.mjs"] = constants.encode()


def check(files, where):
    """Nothing may still point at Zen's servers or show its name."""
    problems = []
    allowed = re.compile(rb"github\.com/zen-browser/desktop/(issues/\d+|commit/)|theme-store")
    address = re.compile(rb"zen-browser\.app|github\.com/zen-browser|zen-browser\.github\.io")
    for name, body in files.items():
        # buildconfig.html says where the engine's source code came from, and must stay true.
        if name.endswith((".png", ".ico", ".woff2", ".jpg", "/buildconfig.html")):
            continue
        for match in address.finditer(body):
            line = body[max(body.rfind(b"\n", 0, match.start()) + 1, match.start() - 200) : match.start()].lstrip()
            comment = line.startswith((b"//", b"*", b"/*", b"#"))
            if not comment and not allowed.match(body, match.start()):
                problems.append(f"{where}/{name}: still refers to {body[match.start() - 20 : match.end() + 40]!r}")
    if problems:
        raise SystemExit("\n".join(problems))


def omni(path, change):
    files = omnijar.read(path)
    change(files)
    check(files, os.path.basename(os.path.dirname(path)))
    omnijar.write(path, files)


def patch_binary(path):
    with open(path, "rb") as f:
        body = f.read()
    for old, new, pad in edits.BINARY:
        if old not in body and not (path.endswith(".dll") and old.endswith(b"as root")):
            sys.exit(f"{path}: {old!r} not found")
        body = body.replace(old, new + pad * (len(old) - len(new)))
    with open(path, "wb") as f:
        f.write(body)


def application_ini(original):
    keep = dict(re.findall(r"^(BuildID|MinVersion|MaxVersion|ID)=(.*)$", original, re.M))
    return f"""[App]
Vendor=luno
Name=luno
RemotingName=luno
CodeName=luno
Version={VERSION}
Profile=luno
BuildID={keep["BuildID"]}
SourceRepository={edits.REPO}
ID={keep["ID"]}

[Gecko]
MinVersion={keep["MinVersion"]}
MaxVersion={keep["MaxVersion"]}

[XRE]
EnableProfileMigrator=1
"""


RUST = {"macos-arm64": "aarch64-apple-darwin", "macos-x64": "x86_64-apple-darwin"}


def launcher(name):
    folder = os.path.join(HERE, "launcher")
    target = ["--target", RUST[name]] if name in RUST else []
    subprocess.run(["cargo", "build", "--locked", "--release", *target], cwd=folder, check=True)
    return os.path.join(folder, "target", *target[1:], "release", "luno.exe" if os.name == "nt" else "luno")


def thin(path, cpu):
    """Keeps one processor's half of a Mac program that holds two."""
    with open(path, "rb") as f:
        body = f.read()
    if body[:4] != b"\xca\xfe\xba\xbe":
        return
    for i in range(struct.unpack(">I", body[4:8])[0]):
        kind, _, offset, size, _ = struct.unpack(">5I", body[8 + i * 20 : 28 + i * 20])
        if kind == cpu:
            with open(path, "wb") as f:
                f.write(body[offset : offset + size])
            return
    sys.exit(f"{path}: has no part for this processor")


def info_plist(path):
    with open(path, "rb") as f:
        info = plistlib.load(f)
    for key in ("SMPrivilegedExecutables", "CFBundleIconName"):
        del info[key]
    info.update(CFBundleExecutable="luno", CFBundleIdentifier="io.github.pxdns.luno", CFBundleName="luno",
                CFBundleGetInfoString=f"luno {VERSION}", CFBundleShortVersionString=VERSION, CFBundleVersion=VERSION,
                CFBundleIconFile="luno.icns")
    for kind in info["CFBundleDocumentTypes"]:
        kind["CFBundleTypeIconFile"] = "luno.icns"
    for kind in info["CFBundleURLTypes"]:
        kind.pop("CFBundleURLIconFile", None)
    info = {k: re.sub(r"\bZen\b", "luno", v) if isinstance(v, str) else v for k, v in info.items()}
    with open(path, "wb") as f:
        plistlib.dump(info, f)


def unpack_mac(archive, target, name):
    """The app from Zen's disk image, for one processor."""
    with tempfile.TemporaryDirectory() as folder:
        if sys.platform == "darwin":
            subprocess.run(["hdiutil", "attach", archive, "-mountpoint", folder, "-nobrowse", "-readonly", "-quiet"], check=True)
            try:
                shutil.copytree(os.path.join(folder, "Zen.app"), target, symlinks=True)
            finally:
                subprocess.run(["hdiutil", "detach", folder, "-force", "-quiet"], check=False)
        else:  # good enough to look at the result; 7z objects to the image's link to /Applications
            subprocess.run(["7z", "x", "-y", "-o" + folder, archive], stdout=subprocess.DEVNULL, check=False)
            shutil.copytree(os.path.join(folder, "Zen", "Zen.app"), target, symlinks=True)
    cpu = {"macos-arm64": 0x0100000C, "macos-x64": 0x01000007}[name]
    for folder, _, names in os.walk(target):
        for file in names:
            path = os.path.join(folder, file)
            if not os.path.islink(path):
                thin(path, cpu)


def finish_mac(app):
    contents = os.path.join(app, "Contents")
    resources = os.path.join(contents, "Resources")
    info_plist(os.path.join(contents, "Info.plist"))
    for name in ("firefox.icns", "document.icns"):
        os.remove(os.path.join(resources, name))
    shutil.copy(os.path.join(HERE, "brand", "luno.icns"), resources)
    with open(os.path.join(resources, "en.lproj", "InfoPlist.strings"), "w", encoding="utf-16") as f:
        f.write('CFBundleName = "luno";\n')
    programs = os.path.join(contents, "MacOS")
    for helper in ("gpu-helper", "media-plugin-helper", "plugin-container"):
        path = os.path.join(programs, helper + ".app", "Contents", "Info.plist")
        with open(path, "rb") as f:
            info = plistlib.load(f)
        # The engine looks for the program inside by its old name, so only the shown name changes.
        info["CFBundleName"] = info["CFBundleDisplayName"] = "luno " + helper.replace("-", " ")
        with open(path, "wb") as f:
            plistlib.dump(info, f)
    if sys.platform == "darwin":
        # Changed programs need a new signature to run at all on Apple silicon. "-" is a signature
        # without a name: a Mac still warns about a downloaded copy until luno has an Apple certificate.
        subprocess.run(["codesign", "--force", "--deep", "--sign", "-", app], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)


def finish_windows(target):
    if os.name == "nt":
        import windows
        for name in ("luno.exe", "luno-bin.exe", "plugin-container.exe", "nmhproxy.exe", "notification-helper.exe"):
            windows.brand(os.path.join(target, name), os.path.join(HERE, "brand", "luno.ico"), VERSION)


def change(resources, binaries, engine, library, ublock, name):
    """Applies every change to an unpacked release. The two folders differ only on macOS."""
    ini = os.path.join(resources, "application.ini")
    with open(ini) as f:
        original = f.read()
    with concurrent.futures.ProcessPoolExecutor() as pool:
        jobs = [pool.submit(omni, os.path.join(resources, "browser", "omni.ja"), change_app),
                pool.submit(omni, os.path.join(resources, "omni.ja"), change_engine)]
        for job in jobs:
            job.result()
    for unwanted in edits.REMOVE:
        for folder in {resources, binaries}:
            path = os.path.join(folder, *unwanted.split("/"))
            if os.path.isdir(path):
                shutil.rmtree(path)
            elif os.path.exists(path):
                os.remove(path)
    with open(os.path.join(resources, "browser", "application.ini"), "w") as f:
        f.write(application_ini(original))
    patch_binary(os.path.join(binaries, library))
    os.replace(os.path.join(binaries, engine), os.path.join(binaries, "luno-bin" + os.path.splitext(engine)[1]))
    mine = launcher(name)
    shutil.copy(mine, os.path.join(binaries, os.path.basename(mine)))
    extensions = os.path.join(resources, "distribution", "extensions")
    os.makedirs(extensions)
    shutil.copyfile(ublock, os.path.join(extensions, "uBlock0@raymondhill.net.xpi"))
    icons = os.path.join(resources, "browser", "chrome", "icons", "default")
    if os.path.isdir(icons):
        for icon in os.listdir(icons):
            size = re.search(r"\d+", icon)[0]
            shutil.copyfile(os.path.join(HERE, "brand", "app", f"icon{size}.png"), os.path.join(icons, icon))
    legal = os.path.join(resources, "legal")
    shutil.copytree(os.path.join(HERE, "licenses"), legal)
    shutil.copy(os.path.join(HERE, "NOTICE.md"), legal)


def this_platform():
    cpu = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
    return {"darwin": "macos", "win32": "windows"}.get(sys.platform, "linux") + "-" + cpu


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--platform", default=this_platform(), choices=sorted(ZEN["files"]))
    parser.add_argument("--cache", default=os.path.join(HERE, "cache"))
    parser.add_argument("--out", default=os.path.join(HERE, "out"))
    args = parser.parse_args()
    name, sha256 = ZEN["files"][args.platform]
    archive = fetch(ZEN["base"] + name, sha256, args.cache)
    ublock = fetch(UBLOCK["url"], UBLOCK["sha256"], args.cache)
    target = os.path.join(args.out, "luno.app" if args.platform.startswith("macos") else "luno")
    shutil.rmtree(target, ignore_errors=True)
    os.makedirs(args.out, exist_ok=True)
    if args.platform.startswith("linux"):
        with tarfile.open(archive) as t:
            t.extractall(args.out, filter="data")
        os.replace(os.path.join(args.out, "zen"), target)
        os.remove(os.path.join(target, "zen"))  # the same program as zen-bin
        change(target, target, "zen-bin", "libxul.so", ublock, args.platform)
    elif args.platform.startswith("macos"):
        unpack_mac(archive, target, args.platform)
        contents = os.path.join(target, "Contents")
        change(os.path.join(contents, "Resources"), os.path.join(contents, "MacOS"), "zen", "XUL", ublock, args.platform)
        finish_mac(target)
    else:
        with tempfile.TemporaryDirectory(dir=args.out) as folder:
            subprocess.run(["7z", "x", "-y", "-o" + folder, archive], stdout=subprocess.DEVNULL, check=True)
            os.replace(os.path.join(folder, "core"), target)
        change(target, target, "zen.exe", "xul.dll", ublock, args.platform)
        finish_windows(target)
    size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(target) for f in fs)
    print(f"built {target}: {size / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
