# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Gets the sky, the concrete and the things on the roof from Poly Haven (polyhaven.com, CC0). fetch.py ASSETS/polyhaven"""
import json,urllib.request,os,sys
from concurrent.futures import ThreadPoolExecutor as P
D=sys.argv[1]; H={"User-Agent":"film-assets"}
WANT=sys.argv[2:] or ["hdr:sunset_jhbcentral:8k","hdr:sunset_jhbcentral:16k","tex:dirty_concrete:4k","tex:cracked_concrete:4k","tex:concrete_wall_008:4k","gltf:exterior_aircon_unit:2k","gltf:modular_industrial_pipes_01:1k"]
def grab(u,p):
    p=os.path.normpath(os.path.join(D,p)); assert p.startswith(os.path.normpath(D)+"/"); os.makedirs(os.path.dirname(p),exist_ok=True)
    if not os.path.exists(p): b=urllib.request.urlopen(urllib.request.Request(u,headers=H),timeout=100).read(); open(p,"wb").write(b)
    return p,os.path.getsize(p)
jobs=[]
for a in WANT:
    kind,name,res=a.split(":"); f=json.load(urllib.request.urlopen(urllib.request.Request("https://api.polyhaven.com/files/"+name,headers=H),timeout=30))
    if kind=="hdr": jobs.append((f["hdri"][res]["exr"]["url"],f"{name}_{res}.exr"))
    if kind=="tex":
        for m in("Diffuse","diff","nor_gl","Rough","rough","Displacement","disp"):
            if m in f: v=f[m][res].get("jpg") or f[m][res]["png"]; jobs.append((v["url"],f"{name}/{m.lower()[:4]}.jpg"))
    if kind=="gltf":
        g=f["gltf"][res]["gltf"]; jobs.append((g["url"],f"{name}/{name}.gltf")); jobs+=[(v["url"],f"{name}/{k}") for k,v in g["include"].items()]
with P(12) as p:
    for r in p.map(lambda j:grab(*j),jobs): print(r[1]>>10,"KB",os.path.relpath(r[0],D))
