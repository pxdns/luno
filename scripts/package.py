#!/usr/bin/env python3
"""Package the release binary: dist/luno-<name>.(zip|tar.gz) + .sha256.

usage: package.py <name> [target-triple]
<name> is one of macos-arm64 macos-x64 windows-x64 linux-x64 linux-arm64."""
import hashlib, os, sys, tarfile, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    name = sys.argv[1]
    target = sys.argv[2] if len(sys.argv) > 2 else None
    exe = "luno.exe" if name.startswith("windows") else "luno"
    tdir = os.path.join(ROOT, "target", target, "release") if target else os.path.join(ROOT, "target", "release")
    binary = os.path.join(tdir, exe)
    if not os.path.isfile(binary):
        sys.exit(f"missing binary: {binary} (run ./scripts/build first)")
    dist = os.path.join(ROOT, "dist")
    os.makedirs(dist, exist_ok=True)
    extras = [f for f in ("README.md", "LICENSE-MIT", "LICENSE-APACHE") if os.path.isfile(os.path.join(ROOT, f))]
    files = [(binary, f"luno/{exe}")] + [(os.path.join(ROOT, f), f"luno/{f}") for f in extras]
    if name.startswith(("windows", "macos")):
        out = os.path.join(dist, f"luno-{name}.zip")
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for src, arc in files:
                zi = zipfile.ZipInfo(arc)
                zi.external_attr = (0o755 if arc.endswith(exe) else 0o644) << 16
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
                ti.mode = 0o755 if arc.endswith(exe) else 0o644
                with open(src, "rb") as f:
                    t.addfile(ti, f)
    h = hashlib.sha256()
    with open(out, "rb") as f:
        h.update(f.read())
    with open(out + ".sha256", "w") as f:
        f.write(f"{h.hexdigest()}  {os.path.basename(out)}\n")
    print(out)


main()
