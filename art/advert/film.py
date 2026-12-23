# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""luno's advert. Every cut stands on a bar of the music.

usage: film.py WORK OUT.mp4 [WIDTH] [SECOND,SECOND,...]

WORK holds rainbows.wav (cut.py), mark.png (luno's icon, 800 wide), room/ (scene.py), rec/ (record.py, with the
recordings of a Mac's screen as mac.mp4) and pics/ (../trailer/capture.py and desktop.py). Needs pip install
opencv-python-headless numba OpenEXR."""
import sys,os,subprocess,math
from multiprocessing import Pool
import cv2,numpy as np
from PIL import Image,ImageDraw,ImageFont
from room import Room,shine,tone
cv2.setNumThreads(1)
WORK,OUT=os.path.abspath(sys.argv[1]),sys.argv[2]; PICS=WORK+"/pics/"; REC=WORK+"/rec/"; HI=WORK+"/room"
W=int(sys.argv[3]) if len(sys.argv)>3 else 1920; H=W*9//16; FPS=30; K=W/1920
ease=lambda x:(lambda x:x*x*x*(x*(6*x-15)+10))(min(max(x,0),1)); sm=lambda x:min(max(x,0),1)**2*(3-2*min(max(x,0),1))
# --- shots: kind, what, length in bars of each song, what is on the screen, words
P=lambda n:("pic",n); V=lambda n,*pts:("rec",n,pts)
SHOTS=[
 ("room","dawn",7,P("newtab-day.png"),"",{"on":3}),
 ("room","mug",4,P("newtab-day.png"),"This is luno."),
 ("room","wide",4,V("spaces",(0,.9),(4,1.9)),"A calm web browser."),
 ("macro",((.16,.18,.62,-.42,.10),(.20,.24,.56,-.34,.08)),5,V("tabs",(0,.6),(2.2,3.5),(2.21,5.92),(5,8.9)),"Your tabs, down the side."),
 ("macro",((.24,.55,.80,.36,.14),(.24,.55,.72,.26,.10)),4,V("spaces",(0,1.93),(1,3.66),(2,5.88),(3,7.18),(4,8.6)),"Spaces for your tabs."),
 ("room","side",3,V("spaces",(0,1.96),(1,3.66),(2,5.88),(3,7.15)),""),
 ("macro",((.42,.42,.72,-.30,.12),(.46,.42,.62,-.18,.08)),4,V("search",(0,1.9),(.25,2.15),(1.2,2.85),(2.4,3.6),(3.4,4.4),(4,4.7)),"One search box."),
 ("room","nearl",4,V("search",(0,4.78),(1.5,5.7),(3,6.9),(4,8.0)),""),
 ("room","lull",5,V("lull",(0,1.2),(5,8.26)),"Lull is for taking a break."),
 ("macro",((.62,.62,.74,.20,.14),(.62,.64,.64,.10,.10)),5,V("lull",(0,8.26),(5,15.3)),"Rain, waves, wind or music."),
 ("room","nside",4,V("term",(0,.6),(1.2,1.7),(3,3.5),(3.3,3.8),(4,4.9)),"A terminal, in a tab."),
 ("macro",((.24,.12,.34,-.26,.12),(.26,.12,.30,-.16,.08)),3,V("term",(0,.8),(.8,1.7),(2.1,3.5),(2.3,3.8),(3,4.9)),""),
 ("black",None,2,None,"uBlock Origin is built in."),
 ("macro",((.24,.22,.54,.34,.12),(.22,.22,.44,.22,.08)),4,V("shield",(0,2.98),(4,5.8)),""),
 ("room","near",4,V("split",(0,1.6),(.06,1.66),(1.9,3.4),(4,5.4)),"Two pages, side by side."),
 ("macro",((.26,.36,.70,-.36,.12),(.28,.36,.58,-.24,.08)),5,V("tint",(0,1.3),(.625,2.13),(1.25,3.0),(1.875,3.9),(2.5,4.76),(3.125,5.6),(3.75,6.46),(5,7.3)),"Pick any colour."),
 ("room","keys",4,P("clipboard.png"),"Keepsake holds what you copied."),
 ("macro",((.50,.12,.52,.22,.14),(.50,.12,.44,.12,.08)),5,V("mac",(0,5.6),(5,12.4)),"Halo shows what is playing."),
 ("room","over",2,V("mac",(0,6.5),(2,9)),"On Mac,"),
 ("macro",((.50,.40,.98,-.34,.16),(.50,.40,.90,-.28,.14)),2,("wide16","windows-open.png"),"Windows"),
 ("macro",((.50,.40,.98,.34,.16),(.50,.40,.90,.28,.14)),2,P("linux-music.png"),"and Linux."),
 ("room","end",3,P("newtab-day.png"),"Free and open source."),
 ("room","end",8,P("newtab-day.png"),"",{"last":1}),
]
# Two seconds a bar; the parts of this music start at 16.86, 32.86 ... 96.86 and its loud end is at 114.86.
first,bar,total=.86,2.0,130.0; bars=[8,3,3,2, 3,2,3, 2,3,3, 2,2,1,3, 2,3,3, 3,2,2,2, 3,1]; cuts=[0]; n=0
for b in bars[:-1]: n+=b; cuts.append(first+n*bar)
cuts.append(total); SHOTS[0]=SHOTS[0][:5]+({"on":2},)
font=lambda size,w="Medium":ImageFont.truetype(f"/usr/share/fonts/opentype/inter/InterDisplay-{w}.otf",round(size*K))
def words(x,text,a,size=62,centre=False,y=.865,shade=True):
    if not text or a<=0: return x
    f=font(size); im=Image.new("L",(W,H)); d=ImageDraw.Draw(im); w=d.textlength(text,font=f); d.text(((W-w)/2 if centre else 110*K,H*y),text,font=f,fill=255,anchor="lm"); m=np.asarray(im,np.float32)[...,None]/255*a
    if shade: # a soft fall of the light where the words are
        g=np.clip((np.arange(H,dtype=np.float32)/H-.66)/.34,0,1)[:,None,None]; g=g*g*(3-2*g); x=x*(1-.62*g*a)
    return x*(1-m)+m*np.float32(.97)
class Screen: # what luno shows at a moment
    def __init__(s,what): s.w=what; s.c=None; s.at=-1; s.f=None
    def __call__(s,b):
        k=s.w[0]
        if k in("pic","wide16"):
            if s.f is None: s.f=cv2.imread(PICS+s.w[1]); s.f=s.crop(s.f) if k=="wide16" else s.f
            return s.f
        pts=s.w[2]; t=float(np.interp(b,[p[0] for p in pts],[p[1] for p in pts])); n=int(t*30+.01)
        if s.c is None: s.c=cv2.VideoCapture(REC+s.w[1]+".mp4"); s.at=-1
        while s.at<n:
            if not s.c.grab(): break
            s.at+=1
            if s.at==n: s.f=s.c.retrieve()[1]
        if s.f is None: raise RuntimeError(f"no picture {s.w}")
        return s.f
    @staticmethod
    def crop(f): h,w=f.shape[:2]; n=round(h*1.6); return f[:,(w-n)//2:(w-n)//2+n]
class Macro:
    """The display from very near: a camera close to the glass, sharp where it looks."""
    def __init__(s,a,b,room): s.a,s.b,s.bg=np.array(a),np.array(b),room
    def frame(s,ui,t):
        u,v,wide,yaw,pitch=s.a+(s.b-s.a)*t; h,w=ui.shape[:2]; f=1.9*W # the display is 1.6 wide, 1 high
        n=np.array([math.sin(yaw)*math.cos(pitch),math.sin(pitch),-math.cos(yaw)*math.cos(pitch)]); c=np.array([(u-.5)*1.6,v-.5,0.]); d=wide*1.6*f/W; at=c+n*d; z=-n; x=np.cross((0,1,0),z); x/=np.linalg.norm(x); y=np.cross(z,x); R=np.stack([x,y,z])
        def put(p): q=(np.array(p)-at)@R.T; return np.float32(np.stack([q[:,0]/q[:,2]*f+W/2,q[:,1]/q[:,2]*f+H/2],1))
        box=lambda e:[(-.8-e,-.5-e,0),(.8+e,-.5-e,0),(.8+e,.5+e,0),(-.8-e,.5+e,0)]
        M=cv2.getPerspectiveTransform(np.float32([[0,0],[w,0],[w,h],[0,h]]),put(box(0))); px=np.linalg.norm(np.diff(put([c-(.01,0,0),c+(.01,0,0)]),axis=0))/.02*1.6/w; src=ui # px: picture dots to film dots
        if px<.55: src=cv2.resize(ui,(w//2,h//2),interpolation=cv2.INTER_AREA); M=M@np.diag([2,2,1.]); px*=2
        if px<.9: src=cv2.GaussianBlur(src,(0,0),.42/px)
        pic=cv2.warpPerspective(src,M,(W,H),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_CONSTANT); pic=shine(np.clip(pic,0,255).astype(np.uint8))
        # edge of the display: black glass, then the metal, then the room out of focus
        def fill(e,r=0):
            m=np.zeros((H,W),np.float32); p=[]
            if r:
                X,Y=.8+e,.5+e
                for cx,cy,a0 in((X-r,-Y+r,-90),(X-r,Y-r,0),(-X+r,Y-r,90),(-X+r,-Y+r,180)): p+=[(cx+r*math.cos(math.radians(a0+k*9)),cy+r*math.sin(math.radians(a0+k*9)),0) for k in range(11)]
            else: p=box(e)
            q=put(p); q=np.clip(q,-20000,20000); cv2.fillPoly(m,[np.int32(q*16)],1,cv2.LINE_AA,4); return m[...,None]
        x_=s.bg*(1-fill(.047,.085))+np.float32((.34,.33,.32))*fill(.047,.085); g=fill(.042,.08); x_=x_*(1-g)+.006*g; g=fill(0); x_=x_*(1-g)+(pic+.006)*g
        # how far each point of the glass is, and so how soft it is
        uu,vv=np.meshgrid((np.arange(W//4)+.5)*4-W/2,(np.arange(H//4)+.5)*4-H/2); ray=np.stack([uu/f,vv/f,np.ones_like(uu)],-1)@R; dist=np.clip(-at[2]/np.where(ray[...,2]<1e-3,1e-3,ray[...,2]),0,d*3); soft=np.abs(1-d/dist)
        soft=cv2.resize(np.clip((soft-.035)/.20,0,1).astype(np.float32),(W,H))[...,None]*2
        b1=cv2.GaussianBlur(x_,(0,0),3.2*K); small=cv2.resize(x_,(W//4,H//4),interpolation=cv2.INTER_AREA); b2=cv2.resize(cv2.GaussianBlur(small,(0,0),2.6*K),(W,H))
        x_=np.where(soft<1,x_*(1-soft)+b1*soft,b1*(2-soft)+b2*(soft-1)); gl=cv2.GaussianBlur(cv2.resize(np.maximum(np.minimum(x_,1.5)-.8,0),(W//8,H//8),interpolation=cv2.INTER_AREA),(0,0),10*K); gl=.2*gl+.8*gl.mean(2,keepdims=True); return x_+cv2.resize(gl,(W,H))*.10
yy,xx=np.mgrid[0:H,0:W].astype(np.float32); VIG=(1-.30*np.clip(((xx/W-.5)**2+(yy/H-.5)**2)*2-.12,0,1))[...,None]
def mark(px): # luno's mark
    im=cv2.imread(WORK+"/mark.png",cv2.IMREAD_UNCHANGED); return cv2.resize(im,(px,px),interpolation=cv2.INTER_AREA).astype(np.float32)/255
def paint(job):
    i,frames,folder=job; S=SHOTS[i]; kind,what,_,scr,text=S[:5]; op=S[5] if len(S)>5 else {}; t0,t1=cuts[i],cuts[i+1]; own=bars[i]; asked=S[2]
    screen=Screen(scr) if scr else None; rm=None
    if kind=="room": rm=Room(HI,what,(W,H))
    if kind=="macro":
        night=i in(9,11); q=Room(HI,"lull" if night else "nearl",(W,H)); bg=q.plate(1,{"lamp":.8} if night else {"day":.32}); sml=cv2.GaussianBlur(cv2.resize(bg,(W//8,H//8),interpolation=cv2.INTER_AREA),(0,0),7*K); bg=cv2.resize(sml,(W,H)); rm=Macro(*what,bg); del q
    noise=np.random.default_rng(i)
    for n in frames:
        t=n/FPS; p=min(max((t-t0)/(t1-t0),0),1); b=(t-t0)/(t1-t0)*asked; q=.5*p+.5*sm(p) # starts and stops softly, never stands still
        if kind=="black": x=np.zeros((H,W,3),np.float32); y=tone(x)
        elif kind=="macro": y=tone(rm.frame(screen(b),q)*VIG)
        else:
            day,lamp,bright,glow=1.,0.,1.,1.; ui=screen(b)
            if what in("lull","nside"): day,lamp,bright=0.,1.,.62; glow=1.3
            if op.get("on") is not None:
                s=(t-first)/bar-op["on"]; on=sm(s/.35); d=ease((s-.6)/3.0); day,lamp=d,(1-d)*.9*sm((t+.2)/2.2); bright=on*(.45+.55*d)
            if what=="end":
                a,z=cuts[-3],cuts[-1]; q=(t-a)/(z-a); q=.6*q+.4*sm(q)
            y=tone(rm.frame(ui,q,day,lamp,glow,bright)*VIG)
        secs=t-t0; left=t1-t; a=sm((secs-.25)/.55)*sm((left-.05)/.35)
        if kind=="black": a=sm((secs-.1)/.4)*sm((left-.02)/.25); y=words(y,text,a,84,True,.5,False)
        elif text: y=words(y,text,a)
        if op.get("last"):
            c=sm((secs-.2)/1.5); y=y*(1-c)+np.float32((.985,.955,.925))*c # clear sky white
            a=sm((secs-1.1)/.9); m=mark(round(230*K)); s=m.shape[0]; X,Y=(W-s)//2,round(H*.27); al=m[...,3:]*a; y[Y:Y+s,X:X+s]=y[Y:Y+s,X:X+s]*(1-al)+m[...,:3]*al
            for tx,yy_,size,wt,st in(("luno",.60,118,"SemiBold",1.4),("thebrowserluno.vercel.app",.735,40,"Medium",2.0)):
                a=sm((secs-st)/.9); im=Image.new("L",(W,H)); ImageDraw.Draw(im).text((W/2,H*yy_),tx,font=font(size,wt),fill=255,anchor="mm"); mm=np.asarray(im,np.float32)[...,None]/255*a; y=y*(1-mm)+np.float32((.30,.13,.05))*mm
            y=y*(1-sm((secs-(t1-t0-1.3))/1.2))
        y=y*sm(t/.8)
        y=np.clip(y*255+noise.normal(0,1.1,(H,W,1)).astype(np.float32),0,255).astype(np.uint8); cv2.imwrite(f"{folder}/{n:05d}.png",y,[cv2.IMWRITE_PNG_COMPRESSION,1])
    return i
if __name__=="__main__":
    for i,(c,s) in enumerate(zip(cuts,SHOTS)): print(f"{i:2} {c:7.2f} {s[0]:6} {s[1] if s[0]=='room' else '':6} {s[4]}")
    folder=OUT+".frames"; os.makedirs(folder,exist_ok=True); some=len(sys.argv)>4; N=round(total*FPS)
    want=[round(float(v)*FPS) for v in sys.argv[4].split(",")] if some else range(N)
    jobs=[]
    for i in range(len(SHOTS)):
        f=[n for n in want if cuts[i]<=n/FPS+1e-6<cuts[i+1] and not(os.path.exists(f"{folder}/{n:05d}.png") and not some)]
        for k in range(0,len(f),75): jobs.append((i,f[k:k+75],folder))
    with Pool(int(os.environ.get("JOBS","4"))) as p:
        for i in p.imap_unordered(paint,jobs,1): print("done",i,flush=True)
    if not some: subprocess.run(["ffmpeg","-v","error","-y","-framerate",str(FPS),"-i",folder+"/%05d.png","-i",WORK+"/rainbows.wav","-t",str(total),"-c:v","libx264","-preset","slow","-crf","17","-pix_fmt","yuv420p","-colorspace","bt709","-color_primaries","bt709","-color_trc","bt709","-vf","scale=out_color_matrix=bt709","-c:a","aac","-b:a","256k","-movflags","+faststart",OUT],check=True)
