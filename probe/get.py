import io, json, os, struct, subprocess, urllib.request, zipfile
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})).read()
def put(name, data):
    try: zipfile.ZipFile(io.BytesIO(data)).extractall("ext/" + name); print("got", name, len(data))
    except Exception as e: print("FAILED", name, e)
for name, i in {"darkreader": "eimadpbcbfnmbkopoojfekhnkhdbieeh", "bitwarden": "nngceckbapebfimnlniiiahkandclblb", "tampermonkey": "dhdgffkkebhmkfjojejmpbldmpobfkfo", "ubol-chrome": "ddkjiahejlhfcafbddmgiahcphecmpfh"}.items():
    d = get(f"https://clients2.google.com/service/update2/crx?response=redirect&prodversion=143.0.0.0&acceptformat=crx3&x=id%3D{i}%26uc")
    put(name, d[12 + struct.unpack("<I", d[8:12])[0]:])
r = json.loads(subprocess.check_output(["gh", "api", "repos/uBlockOrigin/uBOL-home/releases/latest"]))
for a in r["assets"]:
    print("asset", r["tag_name"], a["name"], a["size"], a.get("digest"))
    if "safari" in a["name"]: put("ubol-safari", get(a["browser_download_url"]))
put("ubo-full", get("https://github.com/gorhill/uBlock/releases/download/1.78.0/uBlock0_1.78.0.chromium.zip"))

import re, posixpath
PRE = "globalThis.importScripts ??= () => {}; globalThis.skipWaiting ??= () => Promise.resolve(); globalThis.clients ??= { claim: async () => {}, matchAll: async () => [] };\n"
for name in ("darkreader", "bitwarden", "tampermonkey", "ubol-chrome"):
    f = f"ext/{name}/manifest.json"; m = json.loads(open(f, encoding="utf-8-sig").read()); b = m["background"]; w = b["service_worker"].lstrip("/"); print("MANIFEST", name, json.dumps(b), m.get("permissions"), m.get("optional_permissions"))
    src = open(f"ext/{name}/{w}", encoding="utf-8").read(); imp = []
    if b.get("type") != "module":
        for l in re.findall(r"\bimportScripts\s*\(([^)]*)\)", src):
            imp += [posixpath.normpath(posixpath.join(posixpath.dirname(w), p)).lstrip("/") for p in re.findall(r"[\"'`]([^\"'`$]+)[\"'`]", l)]
    open(f"ext/{name}/luno-prelude.js", "w").write(PRE)
    m["background"] = {"scripts": ["luno-prelude.js", *dict.fromkeys(imp), w], "persistent": False}
    if b.get("type") == "module": m["background"]["type"] = "module"
    print("NOW", json.dumps(m["background"])); m.pop("key", None); m.pop("update_url", None); json.dump(m, open(f, "w"))
