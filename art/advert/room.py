# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Any moment of a camera move, from the few finished pictures of scene.py, with luno on the laptop."""
import json
import os

import cv2
import numba
import numpy as np
import OpenEXR

def exr(f):
    c=OpenEXR.File(f).channels(); c=next(iter(c.values())).pixels if len(c)==1 else np.dstack([c[k].pixels for k in 'RGB']); return np.ascontiguousarray(c[...,2::-1]).astype(np.float32)
lin=lambda x:np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4).astype(np.float32)
def tone(x,exposure=1.0): # filmic, soft in the lights
    x=np.maximum(x*exposure,0); a,b,c,d,e=2.51,.03,2.43,.59,.14; x=x*.62; y=(x*(a*x+b))/(x*(c*x+d)+e); y=np.clip(y,0,1); return np.where(y<=.0031308,12.92*y,1.055*np.power(np.maximum(y,1e-8),1/2.4)-.055).astype(np.float32)
def look(a,b,t,w,h):
    m=lambda p,q:np.array(p,float)*(1-t)+np.array(q,float)*t
    at,to=m(a[0],b[0]),m(a[1],b[1]); f=(a[2]+(b[2]-a[2])*t)/36*w # the film is 36 wide
    z=to-at; z/=np.linalg.norm(z); x=np.cross(z,(0,0,1)); x/=np.linalg.norm(x); y=np.cross(z,x) # y runs down
    return np.stack([x,y,z]),at,f
# what a dot of the screen must be in the room so that the finished film shows it in its own colour
_x=np.linspace(0,6,6000,dtype=np.float32); _y=tone(_x); SHINE=np.interp(np.arange(256)/255*.93,_y,_x).astype(np.float32)
shine=lambda im:SHINE[im]
@numba.njit(fastmath=True,cache=True)
def walk(zs,ray,off,f,w,h,first,last,steps=64):
    """Along every line of sight from near to far: the first thing met is what is seen. Where that is in a finished picture."""
    H,W=zs.shape; mx=np.empty((H,W),np.float32); my=np.empty((H,W),np.float32); err=np.empty((H,W),np.float32); out=np.zeros((H,W),np.bool_); d=(first-last)/steps
    for i in range(H):
        for j in range(W):
            a,b,c=ray[i,j,0],ray[i,j,1],ray[i,j,2]; near=1/first; far=1/last; k=0; exact=0
            while True:
                if exact: z=2/(1/near+1/far)
                else: z=1/(first-d*min(k,steps))
                qz=c*z+off[2]; x=(a*z+off[0])/qz*f+w/2; y=(b*z+off[1])/qz*f+h/2
                u=min(max(x/2-.5,0.),W-1.001); v=min(max(y/2-.5,0.),H-1.001); iu=int(u); iv=int(v); fu=u-iu; fv=v-iv
                zk=(zs[iv,iu]*(1-fu)+zs[iv,iu+1]*fu)*(1-fv)+(zs[iv+1,iu]*(1-fu)+zs[iv+1,iu+1]*fu)*fv
                if exact:
                    if exact==7: break
                    if zk<=qz: far=z
                    else: near=z
                    exact+=1
                elif zk<=qz or k>=steps: far=z; near=1/(1/z+d); exact=1
                else: k+=1
            mx[i,j]=x; my[i,j]=y; err[i,j]=abs(zk-qz)/zk; out[i,j]=x<0 or y<0 or x>w or y>h
    return mx,my,err,out
class Room:
    """A camera move through the room, from a few finished pictures along the way and how far away everything in them is."""
    def __init__(s,folder,shot,size=(1920,1080)):
        s.w,s.h=size; d=json.load(open(f"{folder}/{shot}.json")); s.a,s.b,s.keys=d["a"],d["b"],d["keys"]; s.scr=np.array(d["screen"]); s.lights=[]; s.p=[]; s.z=[]; s.rim=[]
        for k in range(s.keys):
            q={}
            for l in("day","lamp","screen"):
                f=f"{folder}/{shot}-{k}-{l}.exr"
                if os.path.exists(f):
                    e=np.clip(exr(f),0,12); q[l]=(e if e.shape[1]==s.w else np.maximum(cv2.resize(e,size,interpolation=cv2.INTER_AREA if e.shape[1]>s.w else cv2.INTER_CUBIC),0)).astype(np.float16)
            z=exr(f"{folder}/{shot}-{k}-z.exr")[...,1]; z=np.where(z<.02,8,z); z=cv2.resize(z,(s.w//2,s.h//2),interpolation=cv2.INTER_AREA); z=cv2.medianBlur(z.astype(np.float32),3); k9=np.ones((9,9),np.uint8); s.z.append(cv2.GaussianBlur(z,(0,0),.7)); s.rim.append(np.clip((cv2.dilate(z,k9)-cv2.erode(z,k9))/cv2.erode(z,k9)/.25,0,1)); s.p.append(q)
        s.lights=list(s.p[0]); u,v=np.meshgrid((np.arange(s.w//2)+.5)*2-s.w/2,(np.arange(s.h//2)+.5)*2-s.h/2); s.uv=np.stack([u,v],-1).astype(np.float32)
    def corners(s,t):
        R,at,f=look(s.a,s.b,t,s.w,s.h); p=(s.scr-at)@R.T; return np.float32(np.stack([p[:,0]/p[:,2]*f+s.w/2,p[:,1]/p[:,2]*f+s.h/2],1))
    def plate(s,t,mix):
        t=min(max(t,0),1); x=t*(s.keys-1); k0=min(int(x),s.keys-2); w1=x-k0; w1=w1*w1*(3-2*w1); R,at,f=look(s.a,s.b,t,s.w,s.h); found=[]
        for k,wt in((k0,1-w1),(k0+1,w1)):
            if wt<.002: continue
            Rk,ak,fk=look(s.a,s.b,k/(s.keys-1),s.w,s.h); Rel=(Rk@R.T).astype(np.float32); off=(Rk@(at-ak)).astype(np.float32); ray=np.dstack([s.uv/np.float32(f),np.ones(s.uv.shape[:2],np.float32)])@Rel.T; zs=s.z[k]
            lo,hi=float(zs.min())*.92,float(zs.max())*1.02
            mx,my,r,out_=walk(zs,ray,off,np.float32(fk),s.w,s.h,1/lo,1/hi); rim=cv2.remap(s.rim[k],mx/2-.5,my/2-.5,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE); sure=np.exp(-(r/.03)**2)*np.where(out_,.02,1)*(1-.97*rim); sure=cv2.GaussianBlur(cv2.erode(sure.astype(np.float32),np.ones((5,5),np.uint8)),(0,0),2.0)
            found.append((k,mx,my,(sure+.004)*np.float32(wt)))
        out=0; whole=sum(q[3] for q in found)
        for k,mx,my,w in found:
            mx=cv2.resize(mx,(s.w,s.h),interpolation=cv2.INTER_LINEAR)-.5; my=cv2.resize(my,(s.w,s.h),interpolation=cv2.INTER_LINEAR)-.5; w=cv2.resize((w/whole).astype(np.float32),(s.w,s.h),interpolation=cv2.INTER_LINEAR)[...,None]
            pic=None
            for l,amount in mix.items():
                if l in s.p[k] and np.any(np.asarray(amount)>0): q=s.p[k][l].astype(np.float32)*np.float32(amount); pic=q if pic is None else pic+q
            if pic is None: return np.zeros((s.h,s.w,3),np.float32)
            out=out+cv2.remap(pic,mx,my,cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)*w
        return np.maximum(out,0)
    def frame(s,ui,t,day=1.,lamp=0.,glow=1.,bright=1.,blur=1):
        mean=lin(cv2.resize(ui,(8,5),interpolation=cv2.INTER_AREA)/np.float32(255)).reshape(-1,3).mean(0)*bright
        x=s.plate(t,{"day":day,"lamp":lamp,"screen":mean*glow*.35}); c=s.corners(t)
        m=np.zeros((s.h*2,s.w*2),np.float32); cv2.fillConvexPoly(m,np.int32(np.round(c*2*16)),1,cv2.LINE_AA,4); m=cv2.GaussianBlur(cv2.resize(m,(s.w,s.h),interpolation=cv2.INTER_AREA),(0,0),.7)[...,None]
        hh,ww=ui.shape[:2]; M=cv2.getPerspectiveTransform(np.float32([[0,0],[ww,0],[ww,hh],[0,hh]]),c-.5); shrink=ww/np.linalg.norm(c[1]-c[0]); src=ui
        while shrink>2.0: src=cv2.resize(src,(src.shape[1]//2,src.shape[0]//2),interpolation=cv2.INTER_AREA); shrink/=2
        if src is not ui: M=M@np.diag([ww/src.shape[1],hh/src.shape[0],1.])
        if shrink>1.15: src=cv2.GaussianBlur(src,(0,0),.40*shrink)
        pic=shine(cv2.warpPerspective(src,M,(s.w,s.h),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE))
        x=x*(1-m)+(pic*bright+x*.25)*m
        g=cv2.GaussianBlur(cv2.resize(np.maximum(np.minimum(x,2)-.75,0),(s.w//8,s.h//8),interpolation=cv2.INTER_AREA),(0,0),9*s.w/1920); g=.25*g+.75*g.mean(2,keepdims=True); return x+cv2.resize(g,(s.w,s.h))*.16
