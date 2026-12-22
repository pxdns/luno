#!/usr/bin/env python3
"""Runs the website's install.sh and fix/fix.sh, and the installers' own questions, answering at a terminal as a person would.

usage: tests/fork/installers.py dist PICTURES, or disk FILE.dmg PICTURES on a Mac     (a machine of its own only: it installs luno and removes it again)
"""
import functools
import glob
import http.server
import os
import plistlib
import pty
import re
import select
import shutil
import subprocess
import sys
import tempfile
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MAC = sys.platform == "darwin"
APP = "/Applications/luno.app"


def person(command, answers, env=None, limit=400):
    """Runs a command in a terminal, types each answer when its question shows, and returns (exit code, all that was shown)."""
    child, screen = pty.fork()
    if not child:
        os.environ.update({"TERM": "xterm-256color", **(env or {})})
        os.execvp(command[0], command)
    shown, waiting, end = b"", list(answers), time.time() + limit
    while time.time() < end:
        if select.select([screen], [], [], 1)[0]:
            try:
                more = os.read(screen, 65536)
            except OSError:
                break
            if not more:
                break
            shown += more
        if waiting and waiting[0][0].encode() in shown:
            os.write(screen, waiting.pop(0)[1].encode() + b"\n")
    else:
        os.kill(child, 9)
        print(shown.decode(errors="replace")[-3000:])
        raise SystemExit(f"FAIL: {command} did not finish")
    return os.waitstatus_to_exitcode(os.waitpid(child, 0)[1]), shown.decode(errors="replace")


def check(true, what, shown=""):
    if not true:
        raise SystemExit(f"FAIL: {what}\n{shown[-3000:]!s}\n(end of what was shown)")
    print("ok -", what, flush=True)


def starts(program):
    return "luno" in subprocess.run([program, "--version"], capture_output=True, text=True, timeout=60).stdout


def disk(dmg, pictures):
    """The terms are in the disk, and opening it as a person does shows them. (hdiutil in a terminal opens it without asking.)"""
    info = subprocess.run(["hdiutil", "imageinfo", dmg], capture_output=True, text=True).stdout
    terms = plistlib.loads(subprocess.run(["hdiutil", "udifderez", "-xml", dmg], capture_output=True, check=True).stdout)
    check("Software License Agreement: true" in info and b"No warranty" in terms["RTF "][0]["Data"], "the disk carries the terms", info)
    before = os.listdir("/Volumes")
    subprocess.run(["open", dmg], check=True)
    time.sleep(15)
    os.makedirs(pictures, exist_ok=True)
    subprocess.run(["screencapture", "-x", os.path.join(pictures, "terms.png")])
    check(os.listdir("/Volumes") == before, "opened from the Finder, it stays shut until someone agrees")


def main(dist, pictures):
    room = tempfile.mkdtemp()
    os.makedirs(pictures, exist_ok=True)
    for name in ("install.sh", "fix/fix.sh", "terms.txt"):
        os.makedirs(os.path.dirname(os.path.join(room, name)), exist_ok=True)
        shutil.copy(os.path.join(ROOT, "site", name), os.path.join(room, name))
    with open(os.path.join(room, "SHA256SUMS"), "w") as sums:
        for file in glob.glob(os.path.join(os.path.abspath(dist), "luno-*")):
            if file.endswith(".sha256"):
                sums.write(open(file).read())
            else:
                os.symlink(file, os.path.join(room, os.path.basename(file)))

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=room))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    site = f"http://127.0.0.1:{server.server_port}"
    env = {"LUNO_SITE": site, "LUNO_FILES": site}

    def script(name, answers, flags=""):
        """Exactly as the website says to run it: through a pipe."""
        return person(["sh", "-c", f"curl -fsSL {site}/{name} | sh -s -- {flags}"], answers, env)

    question = "Do you agree to these terms?"
    program = APP + "/Contents/MacOS/luno" if MAC else "/usr/bin/luno"
    if MAC:
        shutil.rmtree(APP, ignore_errors=True)
    else:
        subprocess.run(["sudo", "apt-get", "purge", "-y", "-q", "luno"], check=True, stdout=subprocess.DEVNULL)

    code, shown = script("install.sh", [(question, "n")])
    check(code and "NO WARRANTY" in shown and "Nothing was installed" in shown and not os.path.exists(program), "No to the terms installs nothing", shown)

    code, shown = script("install.sh", [(question, "y")])
    with open(os.path.join(pictures, "install.txt"), "w") as f:
        f.write(shown)
    check(not code and "It is the file that was published" in shown and "luno is installed" in shown and starts(program), "install.sh installs it after a yes", shown)
    code, shown = script("install.sh", [], "--agree")
    check(not code and starts(program), "and again over the one that is there", shown)

    done = subprocess.run(["sh", os.path.join(room, "install.sh")], env={**os.environ, **env}, stdin=subprocess.DEVNULL, capture_output=True, text=True, start_new_session=True, timeout=300)
    check(done.returncode and "--agree" in done.stderr, "without a person it does not agree for them", done.stdout + done.stderr)
    with open(os.path.join(room, "SHA256SUMS")) as f:
        true = f.read()
    with open(os.path.join(room, "SHA256SUMS"), "w") as f:
        f.write(re.sub(r"^\w{8}", "00000000", true, flags=re.M))
    code, shown = script("install.sh", [], "--agree")
    check(code and "not the file that was published" in shown and starts(program), "a changed download is refused, and the old luno stays", shown)
    with open(os.path.join(room, "SHA256SUMS"), "w") as f:
        f.write(true)

    if MAC:
        code, shown = script("fix/fix.sh", [])
        check(not code and "nothing to fix" in shown, "fix.sh leaves a luno alone that is not held back", shown)

        def held():
            return "com.apple.quarantine" in subprocess.run(["xattr", "-r", APP], capture_output=True, text=True).stdout
        subprocess.run(["xattr", "-w", "com.apple.quarantine", "0081;00000000;Safari;", APP], check=True)
        code, shown = script("fix/fix.sh", [("Do that?", "n")])
        check(code and held(), "No to fix.sh changes nothing", shown)
        code, shown = script("fix/fix.sh", [("Do that?", "y")])
        with open(os.path.join(pictures, "fix.txt"), "w") as f:
            f.write(shown)
        check(not code and not held() and starts(program), "fix.sh takes the mark off, and luno still opens", shown)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", APP], check=True)
        dmg = glob.glob(os.path.join(dist, "*.dmg"))[0]
        person(["hdiutil", "attach", dmg, "-nobrowse", "-mountpoint", room + "/disk"], [("Y/N", "Y")], {"PAGER": "cat"})
        subprocess.run(["open", room + "/disk"])
        time.sleep(6)
        subprocess.run(["screencapture", "-x", os.path.join(pictures, "disk.png")])
        with open(room + "/disk/INSTALL.md") as f:
            check("curl -fsSL https://thebrowserluno.vercel.app/fix/fix.sh | sh" in f.read(), "INSTALL.md on the disk says how to run the fix")
        subprocess.run(["hdiutil", "detach", room + "/disk", "-quiet"], check=True)
        return

    code, shown = script("install.sh", [], "--agree --portable")
    own = os.path.expanduser("~/.local/bin/luno")
    check(not code and starts(own), "--portable installs it for one person", shown)
    subprocess.run([os.path.expanduser("~/.local/opt/luno/install.sh"), "--remove"], check=True)
    check(not os.path.lexists(own), "and takes it away again")
    # The package's own questions, for whoever installs it by hand.
    subprocess.run(["sudo", "apt-get", "purge", "-y", "-q", "luno"], check=True, stdout=subprocess.DEVNULL)
    deb = os.path.abspath(glob.glob(os.path.join(dist, "*.deb"))[0])
    by_hand = ["sudo", "env", "DEBIAN_FRONTEND=teletype", "TERM=dumb", "PAGER=cat", "dpkg", "-i", deb]
    code, shown = person(by_hand, [("Do you agree to luno's terms?", "no")])
    check(code and "NO WARRANTY" in shown and not os.path.exists(program), "the .deb asks for the terms, and No installs nothing", shown)
    subprocess.run(["sudo", "dpkg", "--purge", "luno"], capture_output=True)
    code, shown = person(by_hand, [("Do you agree to luno's terms?", "yes")])
    check(not code and "Open luno from your apps" in shown and starts(program), "yes installs it and says how to start", shown)


if __name__ == "__main__":
    if sys.argv[1] == "disk":
        disk(*sys.argv[2:4])
    else:
        main(*sys.argv[1:3])
