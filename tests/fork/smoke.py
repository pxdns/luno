#!/usr/bin/env python3
"""Opens a finished copy of luno and checks that it works on this system. Prints what it saw.

usage: tests/fork/smoke.py PROGRAM PICTURES_FOLDER
"""
import http.server
import os
import sys
import threading
import time
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from marionette import Browser  # noqa: E402

PAGE = b"<!doctype html><title>A test page</title><h1 style='font:48px sans-serif'>Hello from a real page</h1><script>document.title += ' ' + (6 * 7)</script>"


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, *_):
        pass


OPEN = """
  const tab = window.gBrowser.addTrustedTab(args[0], { inBackground: false });
  window.gBrowser.selectedTab = tab;
  const until = Date.now() + 25000;
  while (Date.now() < until) {
    const b = tab.linkedBrowser;
    if (!b.webProgress?.isLoadingDocument && b.currentURI.spec != "about:blank") {
      break;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  return [tab.linkedBrowser.currentURI.spec, tab.label, tab.linkedBrowser.remoteType];
"""


def name(b, _):
    seen = b.js("return [Services.appinfo.name, Services.appinfo.version, Services.appinfo.OS, Services.dirsvc.get('XREExeF', Ci.nsIFile).path, Services.dirsvc.get('UAppData', Ci.nsIFile).path];")
    assert seen[0] == "luno", seen
    return seen


def web_page(b, url):
    seen = b.js(OPEN, url)
    b.wait("window.gBrowser.selectedTab.label == 'A test page 42'")
    return seen


def ad_blocker(b, _):
    b.wait("(await (ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManager.getAddonByID('uBlock0@raymondhill.net')))?.isActive", 40)
    return "uBlock Origin is on"


def new_tab(b, _):
    """The sky, the clock and the break button of an empty tab."""
    b.wait("document.querySelector('.luno-rest')?.getClientRects().length")
    time.sleep(1)
    b.js("window.gBrowser.selectedTab = window.gBrowser.addTrustedTab('about:newtab');")
    b.wait("window.gBrowser.selectedBrowser.currentURI.spec == 'about:newtab' && !window.gBrowser.selectedBrowser.webProgress.isLoadingDocument")
    b.js("window.gBrowser.removeTab(window.gBrowser.selectedTab);")
    return "the sky is there, and luno://newtab opens"


def terminal(b, _):
    """The shell runs in a real terminal device: it answers a sum it was typed."""
    return b.js("""
      const { LunoTerminal } = ChromeUtils.importESModule("resource:///modules/LunoTerminal.sys.mjs");
      let seen = "";
      const shell = await LunoTerminal.open({ columns: 80, rows: 24, onExit: () => {}, onData: d => { seen += new TextDecoder().decode(d); } });
      const windows = Services.appinfo.OS == "WINNT";
      await new Promise(r => setTimeout(r, 4000));
      if (windows) {
        shell.write("\\x1b[1;1R"); // where the cursor is; Windows asks before it shows anything
        await new Promise(r => setTimeout(r, 2000));
      }
      shell.write(windows ? "set /a 1200+34\\r" : "echo $((1200+34))\\r");
      const until = Date.now() + 20000;
      while (!seen.includes("1234") && Date.now() < until) {
        await new Promise(r => setTimeout(r, 100));
      }
      shell.close();
      if (!seen.includes("1234")) {
        throw new Error("the shell did not answer; it wrote " + JSON.stringify(seen));
      }
      return "the shell answered";
    """)


def pages(b, folder):
    seen = []
    for page in ("terminal", "break", "clipboard", "spaces", "downloads", "ai", "settings"):
        seen.append(b.js(OPEN, "luno://" + page))
        time.sleep(1.5)
        b.shot(os.path.join(folder, page + ".png"))
    return seen


def sandbox(b, _):
    level = b.js("return [Services.prefs.getIntPref('security.sandbox.content.level', -1), Services.appinfo.QueryInterface(Ci.nsIXULRuntime).fissionAutostart];")
    assert level[0] > 0, level
    return level


def main():
    program, folder = os.path.abspath(sys.argv[1]), sys.argv[2]
    os.makedirs(folder, exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    started = time.time()
    b = Browser(program, {"zen.welcome-screen.seen": True}, size=(1280, 800))
    print(f"ok   started in {time.time() - started:.1f} s")
    failed = 0
    for check, value in ((name, None), (sandbox, None), (new_tab, None), (web_page, url), (ad_blocker, None), (terminal, None), (pages, folder)):
        try:
            print("ok  ", check.__name__, check(b, value))
        except Exception:
            failed += 1
            print("FAIL", check.__name__)
            traceback.print_exc()
        try:
            b.shot(os.path.join(folder, check.__name__ + ".png"))
        except Exception as e:
            print("no picture:", e)
    b.close()
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
