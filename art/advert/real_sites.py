# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
"""Records luno being used on real websites, the way record.py does on its own pages.

usage: real_sites.py OUT_DIR WHAT[,WHAT...]    tabs, spaces, search, split, tint, term, stills or fan
Goes through the proxy in HTTPS_PROXY; its certificates are read from PROXY_CA, if that is set."""
import os,sys,re
O=sys.argv[1]
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),"record.py")).read()
a=src.index("if set(WHAT)&"); b_=src.index("finally: b.close()")
head=src[:a].replace('.split(\'if sys.argv[2:] == ["panels"]:\')[0]','''.split('if sys.argv[2:] == ["panels"]:')[0].replace('"network.proxy.type": 0','"network.proxy.type": 1, "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": int(os.environ["HTTPS_PROXY"].rsplit(":",1)[1].strip("/")), "network.proxy.no_proxies_on": ".example", "zen.view.compact.enable-at-startup": False')''')
assert head!=src[:a]
head=head.replace("    do(\"mousemove\",*here); time.sleep(1.5)\n",'''    do("mousemove",*here); time.sleep(1.5)
    import re
    ca=open(os.environ['PROXY_CA']).read() if 'PROXY_CA' in os.environ else ''; certs=[re.sub(r'\\s','',c) for c in re.findall(r'BEGIN CERTIFICATE-----(.*?)-----END',ca,re.S)]
    js("const db=Cc['@mozilla.org/security/x509certdb;1'].getService(Ci.nsIX509CertDB); for(const c of args[0]) try{db.addCertFromBase64(c,'CT,,')}catch(e){}",certs[-3:])
''')
body='''
    SITES=[("Music","music",["https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M","https://www.youtube.com/@BlenderOfficial/videos","https://open.spotify.com/genre/0JQ5DAqbMKFSi39LMRT0Cy"]),
           ("Read","book",["https://en.wikipedia.org/wiki/Moon","https://en.wikipedia.org/wiki/Aurora","https://www.w3.org/"]),
           ("Work","terminal",["https://github.com/pxdns/luno/tree/main/site","https://developer.mozilla.org/en-US/docs/Web/CSS","https://docs.rs/"])]
    ids=js("""const ids=[]; for(const [i,[name,icon,tabs]] of args[0].entries()){ const url=`chrome://browser/skin/zen-icons/selectable/${icon}.svg`; let s;
      if(i==0){s=gZenWorkspaces.getActiveWorkspaceFromCache(); Object.assign(s,{name,icon:url}); gZenWorkspaces.saveWorkspace(s)} else s=await gZenWorkspaces.createAndSaveWorkspace(name,url);
      ids.push(s.uuid); const o=tabs.map(u=>gBrowser.addTrustedTab(u)).reverse(); gBrowser.selectedTab=o.at(-1); await new Promise(r=>setTimeout(r,900)); } return ids;""",SITES)
    pick=lambda part: js("const t=[...gBrowser.tabs].find(t=>t.linkedBrowser.currentURI.spec.includes(args[0])); if(t) gBrowser.selectedTab=t; return !!t",part)
    to=lambda k: (js("await gZenWorkspaces.changeWorkspaceWithID(args[0])",ids[k]),time.sleep(.6))
    time.sleep(14)
    for k,(_,_,tabs) in enumerate(SITES):
        to(k)
        for u in tabs[::-1]: pick(u.split("//")[1][:40]); time.sleep(3)
    to(0); pick("playlist"); time.sleep(1); go(1700,1100,.1)
    for _ in range(4): do("click",5); time.sleep(.2)
    print(js("return [...gBrowser.tabs].map(t=>t.label)"))
    def still(n): subprocess.run(["ffmpeg","-v","error","-y","-f","x11grab","-draw_mouse","0","-video_size","2880x1800","-i",os.environ["DISPLAY"],"-frames:v","1",f"{O}/{n}.png"],check=True)
    if "stills" in WHAT:
        for k,(_,_,tabs) in enumerate(SITES):
            to(k)
            for i,u in enumerate(tabs): pick(u.split("//")[1][:40]); time.sleep(1.2); still(f"s{k}{i}")
    tab=lambda i: mid(f"const e=gBrowser.visibleTabs.filter(t=>!t.hasAttribute('zen-empty-tab'))[{i}]")
    dots=lambda: [mid(f"const e=document.querySelectorAll('#zen-workspaces-button toolbarbutton')[{k}]") for k in range(3)]
    if "tabs" in WHAT:
        to(0); pick("playlist"); go(1700,1100,.1); time.sleep(1)
        with Film("tabs"):
            for _ in range(4): do("click",5); time.sleep(.16)
            time.sleep(.7); n=js("return gBrowser.visibleTabs.filter(t=>!t.hasAttribute('zen-empty-tab')).length")
            order=[i for i in range(n) if i!=js("return gBrowser.visibleTabs.filter(t=>!t.hasAttribute('zen-empty-tab')).indexOf(gBrowser.selectedTab)")]
            for i in order: click(*tab(i),.45); time.sleep(.8)
            go(1700,1100,.5)
            for _ in range(4): do("click",5); time.sleep(.13)
            time.sleep(.8)
    if "spaces" in WHAT:
        to(0); pick("playlist"); d=dots(); go(600,1500,.1); time.sleep(.6)
        with Film("spaces"):
            for k in (1,2,0,1,0): click(*d[k],.4); time.sleep(.9)
    if "search" in WHAT:
        to(1); pick("Aurora"); go(1700,1200,.1); time.sleep(1)
        with Film("search"):
            time.sleep(.3); do("key","ctrl+t"); time.sleep(.8); typ("moon",.11); time.sleep(.8); do("key","Down"); time.sleep(.3); do("key","Return"); time.sleep(1.4); go(1700,1000,.4)
            for _ in range(6): do("click",5); time.sleep(.13)
            time.sleep(1)
        js("gURLBar.view.close(); gURLBar.blur()")
    if "split" in WHAT:
        to(1); go(1500,1000,.1)
        with Film("split"):
            time.sleep(.5); js("const t=gBrowser.visibleTabs.filter(t=>/Moon|Aurora/.test(t.linkedBrowser.currentURI.spec)); gZenViewSplitter.splitTabs(t.slice(0,2),'vsep')"); time.sleep(1.2); go(2200,1000,.7)
            for _ in range(5): do("click",5); time.sleep(.15)
            time.sleep(1)
        js("gZenViewSplitter.unsplitCurrentView()")
    if "tint" in WHAT:
        to(0); pick("playlist"); js("gZenThemePicker.panel.setAttribute('noautohide','true'); PanelMultiView.openPopup(gZenThemePicker.panel, gZenThemePicker.toolbox, { position: 'topright topleft', x: -10, y: 0 })"); time.sleep(1.5)
        with Film("tint"):
            for i in (3,5,1,6,2,7,0):
                q=f"[...document.querySelectorAll('#PanelUI-zen-gradient-generator-color-pages box')].filter(e=>e.getClientRects().length)[{i}]"
                go(*mid("const e="+q),.3); time.sleep(.08); js(q+".click()"); time.sleep(.45)
        js("gZenThemePicker.panel.hidePopup()")
    if "fan" in WHAT:
        to(0); pick("playlist"); js("gZenThemePicker.panel.setAttribute('noautohide','true')")
        for n,i in enumerate((1,2,3,4,5,6,0)):
            js("PanelMultiView.openPopup(gZenThemePicker.panel, gZenThemePicker.toolbox, { position: 'topright topleft', x: -10, y: 0 })"); time.sleep(.9)
            q=f"[...document.querySelectorAll('#PanelUI-zen-gradient-generator-color-pages box')].filter(e=>e.getClientRects().length)[{i}]"; js(q+".click()"); time.sleep(.5); js("gZenThemePicker.panel.hidePopup()"); time.sleep(.9); still(f"tint{n}")
    if "dark" in WHAT: js("Services.prefs.setIntPref('ui.systemUsesDarkTheme',1)"); time.sleep(1); WHAT.append("term")
    if "term" in WHAT:
        to(2); js("gBrowser.selectedTab=gBrowser.addTrustedTab('about:terminal')"); time.sleep(1.8); click(1700,900,.1); typ("cd ~; clear",.02); do("key","Return"); time.sleep(.6)
        with Film("term"):
            time.sleep(.3); typ("ls",.09); do("key","Return"); time.sleep(.6); typ("cat notes/today",.07); time.sleep(.2); do("key","Return"); time.sleep(1.2)
'''
code=(head+body+src[b_:]); exec(compile(code,"rec2","exec"),{"__file__":__file__,"__name__":"r"})
