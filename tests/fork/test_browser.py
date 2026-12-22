"""Starts the built luno (fork/out/luno, or LUNO_BROWSER) and checks what makes it luno. Needs a display.

    python3 -m unittest discover -s tests/fork        (pip package: cryptography)
"""
import base64
import http.server
import io
import json
import os
import struct
import subprocess
import tempfile
import threading
import time
import unittest
import zipfile

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa

from marionette import Browser

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LUNO = os.environ.get("LUNO_BROWSER", os.path.join(ROOT, "fork", "out", "luno", "luno"))
PIXEL = base64.b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")

# Names that the test browser finds on this computer instead of the internet.
SITES = ["news.test", "pictures.test", "ad.doubleclick.net"]


class Site(http.server.BaseHTTPRequestHandler):
    seen = []

    def do_GET(self):
        host = self.headers["Host"].split(":")[0]
        Site.seen.append(host + self.path)
        port = self.server.server_port
        page = (f'<!doctype html><title>News</title><h1>News</h1><img id="picture" src="http://pictures.test:{port}/photo.gif">'
                f'<img id="advert" src="http://ad.doubleclick.net:{port}/banner.gif">').encode()
        body, kind = (page, "text/html") if self.path == "/" else (PIXEL, "image/gif")
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def field(number, data):
    out = bytearray()
    for value in (number << 3 | 2, len(data)):
        while value > 127:
            out.append(value & 127 | 128)
            value >>= 7
        out.append(value)
    return bytes(out) + data


def chrome_package(files, key):
    """A signed Chrome extension (CRX3) and its ID, as the Chrome Web Store would send it."""
    zipped = io.BytesIO()
    with zipfile.ZipFile(zipped, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files.items():
            z.writestr(name, text)
    public = key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    digest = hashes.Hash(hashes.SHA256())
    digest.update(public)
    raw = digest.finalize()[:16]
    signed = field(1, raw)
    message = b"CRX3 SignedData\0" + struct.pack("<I", len(signed)) + signed + zipped.getvalue()
    if isinstance(key, rsa.RSAPrivateKey):
        proof = field(2, field(1, public) + field(2, key.sign(message, padding.PKCS1v15(), hashes.SHA256())))
    else:
        proof = field(3, field(1, public) + field(2, key.sign(message, ec.ECDSA(hashes.SHA256()))))
    header = proof + field(10000, signed)
    return (b"Cr24" + struct.pack("<II", 3, len(header)) + header + zipped.getvalue(),
            "".join(chr(97 + (b >> 4)) + chr(97 + (b & 15)) for b in raw))


EXTENSION = {
    "manifest.json": json.dumps({
        "manifest_version": 3, "name": "Greeter", "version": "1.2", "minimum_chrome_version": "120", "key": "ignored",
        "update_url": "https://clients2.google.com/service/update2/crx", "permissions": ["storage"],
        "host_permissions": ["http://news.test/*"], "background": {"service_worker": "js/worker.js"}, "action": {"default_title": "Greet"},
        "content_scripts": [{"matches": ["http://news.test/*"], "js": ["js/page.js"]}]}),
    "js/worker.js": 'importScripts("words.js");\nchrome.runtime.onMessage.addListener((m, s, reply) => {'
                    ' chrome.storage.local.set({ asked: m }).then(() => chrome.storage.local.get("asked")).then(v => reply(GREETING + v.asked + self.part)); return true; });'
                    # what webpack writes to load a part of a worker
                    'const n = {}; n.p = ""; n.u = e => e + ".part.js"; const load = t => importScripts(n.p + n.u(t));'
                    'const parts = self.webpackChunkTest = self.webpackChunkTest || [], keep = parts.push.bind(parts);'
                    'parts.push = p => { self.part = p; keep(p); }; load(7);',
    "js/7.part.js": '(self.webpackChunkTest = self.webpackChunkTest || []).push(" and more");',
    "js/words.js": 'const GREETING = "Hello from ";',
    "js/page.js": 'chrome.runtime.sendMessage("news", answer => { document.querySelector("h1").textContent = answer; });',
}

INSTALL = """
const { LunoChromeExtensions } = ChromeUtils.importESModule("resource:///modules/LunoChromeExtensions.sys.mjs");
try {
  const install = await LunoChromeExtensions.prepare(Uint8Array.fromBase64(args[0]), args[1]);
  const addon = await install.install();
  return { name: addon.name, version: addon.version, active: addon.isActive };
} catch (e) { return { error: String(e.message ?? e) }; }
"""


class Luno(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home = tempfile.TemporaryDirectory(prefix="luno-home-")
        cls.old_home = os.environ["HOME"]
        os.environ["HOME"] = cls.home.name
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.browser = Browser(LUNO, prefs={"zen.welcome-screen.seen": True, "network.dns.localDomains": ",".join(SITES),
                                           "network.proxy.type": 0, "dom.security.https_first": False})

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.server.shutdown()
        os.environ["HOME"] = cls.old_home

    def js(self, code, *args):
        return self.browser.js(code, *args)

    def until(self, code, *args, wanted=None, seconds=20):
        end = time.time() + seconds
        while True:
            got = self.js(code, *args)
            if (got == wanted if wanted is not None else got) or time.time() > end:
                return got
            time.sleep(0.2)

    def open(self, url):
        self.js("gBrowser.selectedTab = gBrowser.addTrustedTab(args[0])", url)
        self.until("return gBrowser.selectedBrowser.currentURI.spec == args[0] && !gBrowser.selectedBrowser.webProgress.isLoadingDocument", url)

    def test_identity(self):
        self.assertEqual(self.js("return [Services.appinfo.name, Services.appinfo.vendor, document.title.includes('Firefox') || document.title.includes('Zen')]"), ["luno", "luno", False])

    def test_addresses(self):
        for shown, real in {"luno://settings": "about:preferences", "luno://terminal": "about:terminal", "luno://extensions": "about:addons"}.items():
            with self.subTest(shown):
                self.open(real)
                self.assertEqual(self.until("return gURLBar.value == args[0] && gURLBar.value", shown) or self.js("return gURLBar.value"), shown)

    def test_ad_blocking(self):
        self.assertTrue(self.until("return (await AddonManager.getAddonByID('uBlock0@raymondhill.net'))?.isActive"))
        self.until("return WebExtensionPolicy.getByID('uBlock0@raymondhill.net')?.extension?.backgroundState == 'running'")
        address = f"http://news.test:{self.server.server_port}/"
        end = time.time() + 30
        while True:  # the filter lists take a moment to load when luno first starts
            Site.seen.clear()
            self.open(address)
            time.sleep(0.5)
            if "ad.doubleclick.net/banner.gif" not in Site.seen or time.time() > end:
                break
            self.js("Services.cache2.clear()")
        self.assertIn("pictures.test/photo.gif", Site.seen)
        self.assertNotIn("ad.doubleclick.net/banner.gif", Site.seen)

    def test_advert_loads_without_the_blocker(self):
        """So that the test above cannot pass for another reason."""
        self.js("await (await AddonManager.getAddonByID('uBlock0@raymondhill.net')).disable(); Services.cache2.clear()")
        try:
            Site.seen.clear()
            self.open(f"http://news.test:{self.server.server_port}/")
            time.sleep(0.5)
            self.assertIn("ad.doubleclick.net/banner.gif", Site.seen)
        finally:
            self.js("await (await AddonManager.getAddonByID('uBlock0@raymondhill.net')).enable()")

    def test_chrome_extensions(self):
        for key in (rsa.generate_private_key(65537, 2048), ec.generate_private_key(ec.SECP256R1())):
            with self.subTest(type(key).__name__):
                package, extension = chrome_package(EXTENSION, key)
                self.assertEqual(self.js(INSTALL, base64.b64encode(package).decode(), extension), {"name": "Greeter", "version": "1.2", "active": True})
                self.open(f"http://news.test:{self.server.server_port}/")
                # The page's script asked the worker, which used an imported file and storage.
                self.assertEqual(self.until(HEADING, wanted="Hello from news and more"), "Hello from news and more")
                self.js("await (await AddonManager.getAddonByID(args[0])).uninstall()", extension + "@chrome-web-store.luno")

    def test_changed_chrome_extensions_are_refused(self):
        package, extension = chrome_package(EXTENSION, rsa.generate_private_key(65537, 2048))
        changed = bytearray(package)
        changed[-40] ^= 1
        for name, data, wanted in (("changed", bytes(changed), extension), ("another's", package, "a" * 32), ("cut", package[:200], extension), ("not one", b"PK\3\4" * 9, extension)):
            with self.subTest(name):
                self.assertIn("error", self.js(INSTALL, base64.b64encode(data).decode(), wanted))

    def test_new_tab_sky(self):
        self.assertEqual(self.js("return document.getElementById('luno-home').getAttribute('sky')"), "night")
        for sky in ("bright", "dimmed", "night"):
            self.js("document.querySelector(`.luno-dark-choice [data-sky=${args[0]}]`).click()", sky)
            self.assertEqual(self.js("return [document.getElementById('luno-home').getAttribute('sky'), document.querySelector('.luno-dark-choice [aria-pressed=true]').dataset.sky]"), [sky, sky])
        for picture in ("sky-day.jpg", "sky-night.jpg"):
            size = self.js("const i = new Image(); i.src = 'chrome://browser/content/luno/' + args[0]; await i.decode(); return i.naturalWidth", picture)
            self.assertGreater(size, 100, picture)

    def test_terminal_command(self):
        self.js("document.getElementById('cmd_lunoNewTerminal').doCommand()")
        self.assertTrue(self.until("return gBrowser.currentURI.spec == 'about:terminal'"))
        self.js("gBrowser.removeTab(gBrowser.selectedTab)")

    def test_break(self):
        self.js("document.getElementById('cmd_lunoBreak').doCommand()")
        inside = "const page = gBrowser.selectedBrowser.contentDocument; "
        self.assertTrue(self.until("return gBrowser.currentURI.spec == 'about:break' && !!gBrowser.selectedBrowser.contentDocument?.querySelector('#sounds button')"))
        self.assertEqual(self.js("return gURLBar.value"), "luno://break")
        self.js(inside + "page.querySelector('#start').click()")
        # Needs a sound output; a virtual one (pulseaudio with module-null-sink) is enough.
        works = self.js("const c = new window.AudioContext(); await new Promise(r => setTimeout(r, 800)); return c.state == 'running'")
        if not works:
            print("\nno sound output here: the break sounds were not checked")
        for sound in ("music", "rain", "waves", "wind") if works else ():
            with self.subTest(sound):
                self.js(inside + "page.querySelector(`#sounds [data-value=${args[0]}]`).click()", sound)
                self.assertTrue(self.until("return gBrowser.selectedTab.soundPlaying"))
        self.assertEqual(self.js(inside + "return [page.querySelector('#start').textContent, /^\\d:\\d\\d$/.test(page.querySelector('#left').textContent)]"), ["Stop", True])
        self.js(inside + "page.querySelector('#start').click()")
        self.assertEqual(self.js(inside + "return page.querySelector('#say').textContent"), "Take a break")
        self.js("gBrowser.removeTab(gBrowser.selectedTab)")

    def test_version(self):
        out = subprocess.run([LUNO, "--version"], capture_output=True, text=True, timeout=20).stdout
        self.assertIn("luno", out)
        self.assertNotIn("Zen", out)
        self.assertNotIn("Firefox", out)


HEADING = """
return await new Promise(resolve => {
  const mm = gBrowser.selectedBrowser.messageManager;
  mm.addMessageListener("t:heading", function heard({ data }) { mm.removeMessageListener("t:heading", heard); resolve(data); });
  mm.loadFrameScript("data:,sendAsyncMessage('t:heading', content.document.querySelector('h1')?.textContent)", false);
});
"""

if __name__ == "__main__":
    unittest.main()
