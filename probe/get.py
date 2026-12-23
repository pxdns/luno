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
