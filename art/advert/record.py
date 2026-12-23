# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Records luno being used, with a real pointer and real keys.

usage: record.py OUT_DIR WHAT[,WHAT...]    colours, shield, spaces, search, split, terminal or lull
Needs a screen of 2880x1800 (Xvfb :9 -screen 0 2880x1800x24) and xdotool; the pages come from ../trailer/capture.py."""
import os,sys,subprocess,time,random
CAP=os.path.join(os.path.dirname(os.path.abspath(__file__)),"../trailer/capture.py")
O=sys.argv[1]; WHAT=sys.argv[2].split(","); sys.argv=["capture.py",O]
src=open(CAP).read().split('if sys.argv[2:] == ["panels"]:')[0]
g={"__file__":CAP,"__name__":"x"}; exec(compile(src,"capture","exec"),g); random.seed(5)
def do(*a): return subprocess.run(["xdotool",*map(str,a)],check=True,capture_output=True,text=True).stdout
here=[1500,1100]
def go(x,y,s=.8):
    x0,y0=here; n=max(2,round(s*60)); t0=time.time(); bend=random.uniform(-.06,.06)*((x-x0)**2+(y-y0)**2)**.5
    for i in range(1,n+1):
        t=i/n; e=t*t*t*(t*(6*t-15)+10); b=bend*4*e*(1-e); do("mousemove",round(x0+(x-x0)*e+b*.5),round(y0+(y-y0)*e+b)); time.sleep(max(0,t0+s*i/n-time.time()))
    here[:]=[x,y]
def click(x,y,s=.8): go(x,y,s); time.sleep(.18); do("click",1)
class Film:
    def __init__(s,name): s.n=name
    def __enter__(s):
        s.p=subprocess.Popen(["ffmpeg","-v","error","-y","-f","x11grab","-framerate","30","-video_size","2880x1800","-i",os.environ["DISPLAY"],"-c:v","libx264","-preset","ultrafast","-crf","8",f"{O}/{s.n}.mp4"],stdin=subprocess.PIPE); time.sleep(.9)
    def __exit__(s,*a): time.sleep(.5); s.p.communicate(b"q"); print(s.n,flush=True)
if "shield" in WHAT: # what a usual page asks for beside its own words
    t=list(g["PAGES"]["birds"]); t[2]+="".join(f'<script async src="https://{u}"></script>' for u in ("securepubads.g.doubleclick.net/tag/js/gpt.js","pagead2.googlesyndication.com/pagead/js/adsbygoogle.js","www.google-analytics.com/analytics.js","cdn.taboola.com/libtrc/loader.js","widgets.outbrain.com/outbrain.js","static.criteo.net/js/ld/ld.js","sb.scorecardresearch.com/beacon.js")); g["PAGES"]["birds"]=tuple(t)
b=g["b"]=g["session"](0); js=b.js
mid=lambda code:[round(v*2) for v in js(code+"; const r=e.getBoundingClientRect(), v=e.ownerDocument.defaultView; return [v.mozInnerScreenX+r.x+r.width/2, v.mozInnerScreenY+r.y+r.height/2]")]
def typ(text,gap=.13):
    for ch in text: do("type","--delay","0",ch); time.sleep(gap*random.uniform(.7,1.4))
clean=lambda: js("if (gURLBar.value.startsWith('http://') && !gURLBar.focused) gURLBar.inputField.value = gURLBar.value.replace(/^http:..|\\/$/g, '')")
try:
    do("mousemove",*here); time.sleep(1.5)
    if "colours" in WHAT:
        js("window.calm=structuredClone(gZenWorkspaces.getActiveWorkspaceFromCache().theme); gZenThemePicker.panel.setAttribute('noautohide','true'); PanelMultiView.openPopup(gZenThemePicker.panel, gZenThemePicker.toolbox, { position: 'topright topleft', x: -10, y: 0 })"); time.sleep(1.5)
        with Film("colours"):
            for i in (1,2,3,4,5,6,7,0):
                q=f"[...document.querySelectorAll('#PanelUI-zen-gradient-generator-color-pages box')].filter(e=>e.getClientRects().length)[{i}]"
                go(*mid("const e="+q),.42); time.sleep(.1); js(q+".click()"); time.sleep(.55)
        js("gZenThemePicker.panel.hidePopup(); await new Promise(r=>setTimeout(r,500)); const s=gZenWorkspaces.getActiveWorkspaceFromCache(); s.theme=window.calm; gZenWorkspaces.saveWorkspace(s); gZenThemePicker.onWorkspaceChange(s)")
    if set(WHAT)&{"spaces","search","split","shield","terminal"}:
        ids=g["spaces"](b); SP=g["SPACES"]
        for (name,_,tabs),i in zip(SP,ids):
            js("await gZenWorkspaces.changeWorkspaceWithID(args[0]); await new Promise(r=>setTimeout(r,500)); gBrowser.selectedTab=gBrowser.visibleTabs.find(t=>t.linkedBrowser.currentURI.spec==args[1])",i,f"http://{tabs[0][1]}.example/"); time.sleep(.3)
    if "spaces" in WHAT:
        js("await gZenWorkspaces.changeWorkspaceWithID(args[0])",ids[0]); time.sleep(1); clean()
        dots=[mid(f"const e=document.querySelectorAll('#zen-workspaces-button toolbarbutton')[{k}]") for k in range(4)]; print(dots)
        go(600,1500,.1); time.sleep(.6)
        with Film("spaces"):
            for k in (1,2,3,0): click(*dots[k],.6 if k==1 else .3); time.sleep(1.1); clean()
    if "search" in WHAT:
        js("await gZenWorkspaces.changeWorkspaceWithID(args[0]); gBrowser.selectedTab=gBrowser.visibleTabs.find(t=>t.linkedBrowser.currentURI.spec.includes('fjord'))",ids[1]); go(1600,1300,.1); time.sleep(1.5); clean()
        with Film("search"):
            time.sleep(.3); do("key","ctrl+t"); time.sleep(.9); typ("lakes"); time.sleep(.8); do("key","Down"); time.sleep(.35); do("key","Return"); time.sleep(.9); clean(); go(1700,1000,.6)
            for _ in range(5): do("click",5); time.sleep(.16)
            time.sleep(1.4)
        js("gURLBar.view.close(); gURLBar.blur()")
    if "shield" in WHAT:
        js("await gZenWorkspaces.changeWorkspaceWithID(args[0]); gBrowser.selectedTab=gBrowser.visibleTabs.find(t=>t.linkedBrowser.currentURI.spec.includes('birds'))",ids[3]); go(1500,1000,.1); time.sleep(1.2); clean()
        go(300,75,.1); time.sleep(.8); print(js("return [...document.querySelectorAll('[id*=ublock i]')].map(e=>e.id+' '+e.getClientRects().length)"))
        p=mid("const e=[...document.querySelectorAll('[id*=ublock i]')].filter(e=>e.getClientRects().length).at(-1)"); go(1500,1000,.1); time.sleep(.5)
        with Film("shield"): click(*p,.9); time.sleep(2.6)
        do("key","Escape")
    if "split" in WHAT:
        js("await gZenWorkspaces.changeWorkspaceWithID(args[0])",ids[1]); time.sleep(1); clean(); go(1500,1000,.1)
        with Film("split"):
            time.sleep(.5); js("const t=gBrowser.visibleTabs.filter(t=>/fjord|lakes/.test(t.linkedBrowser.currentURI.spec)); gZenViewSplitter.splitTabs(t.slice(0,2),'vsep')"); time.sleep(1.2); clean(); go(1000,900,.7); go(2200,1000,.9)
            for _ in range(4): do("click",5); time.sleep(.18)
            time.sleep(1)
        js("gZenViewSplitter.unsplitCurrentView()")
    if "terminal" in WHAT:
        js("await gZenWorkspaces.changeWorkspaceWithID(args[0])",ids[0]); time.sleep(.8); js("gBrowser.selectedTab=gBrowser.addTrustedTab('about:terminal')"); time.sleep(1.8); click(1700,900,.1); typ("cd ~; clear",.02); do("key","Return"); time.sleep(.6)
        with Film("terminal"):
            time.sleep(.3); typ("ls"); do("key","Return"); time.sleep(.7); typ("cat notes/today",.09); time.sleep(.2); do("key","Return"); time.sleep(1.3)
    if "lull" in WHAT:
        js("document.getElementById('cmd_lunoBreak').doCommand()"); time.sleep(1.5); do("mousemove",2879,1799)
        with Film("lull"): js("gBrowser.selectedBrowser.contentDocument.getElementById('start').click()"); time.sleep(23)
finally: b.close()
