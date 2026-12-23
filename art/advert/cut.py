# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Makes the music of the advert 16 seconds longer by playing one part of it again.

usage: cut.py RAINBOWS.mp3 OUT.wav      "Rainbows" by Scott Buckley, CC BY 4.0, www.scottbuckley.com.au"""
import numpy as np,subprocess,sys
R=48000
def load(f): return np.frombuffer(subprocess.run(["ffmpeg","-v","error","-i",f,"-f","f32le","-ac","2","-ar",str(R),"-"],capture_output=True,check=True).stdout,np.float32).reshape(-1,2).astype(np.float64)
def best(x,a,b,span=.03): # b moved a hair so that both sides line up
    n=int(.35*R); A=x[int(a*R)-n//2:][:n].mean(1); s=int(span*R); B=x[int(b*R)-n//2-s:][:n+2*s].mean(1)
    c=np.correlate(B,A,"valid"); e=np.sqrt(np.convolve(B*B,np.ones(n),"valid"))+1e-9; k=int(np.argmax(c/e)); return b+(k-s)/R,(c/e/np.sqrt((A*A).sum()+1e-9))[k]
def join(x,parts,fade=.012):
    out=np.zeros((0,2)); f=int(fade*R)
    for i,(a,b) in enumerate(parts):
        p=x[max(int(a*R)-f,0) if i else int(a*R):int(b*R)+f].copy(); w=np.sin(np.linspace(0,np.pi/2,2*f))[:,None]
        if i: out[-2*f:]=out[-2*f:]*w[::-1]+p[:2*f]*w; p=p[2*f:]
        out=np.concatenate([out,p])
    return out
x=load(sys.argv[1]); out=sys.argv[2]; jumps=[(56.86,40.86)]; end=len(x)/R-.05
parts=[]; at=0
for p,q in jumps: q2,c=best(x,p,q); print(f"{p:.2f} -> {q2:.3f} alike {c:.2f}"); parts.append((at,p)); at=q2
parts.append((at,end)); y=join(x,parts); n=len(y)
t=0
for a,c in parts: print(f"from {t:.2f}: {a:.2f}-{c:.2f}"); t+=c-a
print("length",len(y)/R,"peak",abs(y).max()); y*=.84/abs(y).max()
subprocess.run(["ffmpeg","-v","error","-y","-f","f32le","-ac","2","-ar",str(R),"-i","-",out],input=y.astype(np.float32).tobytes(),check=True)
