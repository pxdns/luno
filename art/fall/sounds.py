# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Lays sound effects under a film. The sounds are the SFX Kit by Wyzowl (CC0), from the npm package sfx-brain-kit 1.0.1;
its list says at which moment each sound hits. sounds.py KIT_DIR OUT.wav"""
import json,sys,wave,subprocess,numpy as np
KIT,OUT=sys.argv[1:3]; R=48000; LIST=json.load(open(KIT+"/manifest.json")); LIST=LIST.get("sounds") or LIST.get("sfx") or LIST
def load(n,c={}):
    if n not in c: x=subprocess.run(["ffmpeg","-v","error","-i",f"{KIT}/audio/{LIST[n]['c']}/{n}.wav","-ac","2","-ar",str(R),"-f","f32le","-"],capture_output=True,check=True).stdout; c[n]=np.frombuffer(x,np.float32).reshape(-1,2).astype(float)
    return c[n]
def put(t,n,db=0.,pan=0.,rate=1.):
    """so that the sound hits at t seconds; its own level from the list, and db on top"""
    x=load(n); s=LIST[n]["s"]
    if rate!=1: k=np.arange(0,len(x)-1,rate); x=np.stack([np.interp(k,np.arange(len(x)),x[:,i]) for i in(0,1)],1); s/=rate
    g=10**((db+LIST[n]["db"])/20); x=x*[g*min(1,1-pan),g*min(1,1+pan)]; i=round((t-s)*R)
    if i<0: x=x[-i:]; i=0
    m=min(len(x),len(y)-i)
    if m>0: y[i:i+m]+=x[:m]; used.add(n)
used=set()
import cut; y=np.zeros((round(cut.END/cut.FPS*R),2)); F=lambda f:f/cut.FPS; a=dict(cut.CUTS); L=cut.LAND; H=cut.HITS
put(F(a["jet"]),"whoosh-medium-hard",-3); put(F(a["jet"]+14),"whoosh-slow-hard",-4,.2); put(F(a["close"]),"whoosh-fast-medium",-4,-.25); put(F(a["down"]+20),"whoosh-slow-hard",-2)
put(F(L),"riser-1s-strong",-6); put(F(L)-.16,"whoosh-fast-hard",-5); put(F(L),"cinematic-slam-big",0); put(F(L),"boom-hit-strong",-1); put(F(L)+.02,"impact-heavy-hard",-1); put(F(L)+.05,"mechanical-latch-light",-6)
for h,k in((H[0],5),(H[1],5),(H[2]+3,4)):
    put(F(h),"whoosh-fast-medium",-7)
    for i in range(k): put(F(h+1.2*i),"foley-card-slide" if i%2 else "foley-card-touch",-2,-.4+.8*i/k,1+.04*i)
put(F(H[3]),"whoosh-medium-medium",-6); put(F(H[3]),"foley-glass-touch",-3); put(F(H[3]),"shimmer-long-soft",-5)
y*=.80/np.abs(y).max(); w=wave.open(OUT,"wb"); w.setnchannels(2); w.setsampwidth(2); w.setframerate(R); w.writeframes((y*32767).astype("<i2").tobytes()); w.close(); print(len(used),"sounds:",", ".join(sorted(used)))
