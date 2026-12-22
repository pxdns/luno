"""Starts the built luno (fork/out/luno, or LUNO_BROWSER) and checks what makes it luno. Needs a display.

    python3 -m unittest discover -s tests/fork        (pip package: cryptography)
"""
import base64
import http.server
import io
import json
import math
import os
import shutil
import sqlite3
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
RADIO = b"""<!doctype html><title>Radio</title><audio src="tone.wav" autoplay loop></audio>
<script>navigator.mediaSession.metadata = new MediaMetadata({ title: "Above the clouds", artist: "The \\"Quiet\\" Band" });</script>"""


def tone(seconds=20, rate=8000, pitch=440):
    """A WAV file with one steady note."""
    samples = b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * pitch * n / rate))) for n in range(seconds * rate))
    return b"RIFF" + struct.pack("<I", 36 + len(samples)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16) + b"data" + struct.pack("<I", len(samples)) + samples


TONE = tone()


class Site(http.server.BaseHTTPRequestHandler):
    seen = []

    def do_GET(self):
        host = self.headers["Host"].split(":")[0]
        Site.seen.append(host + self.path)
        port = self.server.server_port
        page = (f'<!doctype html><title>News</title><h1>News</h1><img id="picture" src="http://pictures.test:{port}/photo.gif">'
                f'<img id="advert" src="http://ad.doubleclick.net:{port}/banner.gif">').encode()
        body, kind = {"/": (page, "text/html"), "/radio": (RADIO, "text/html"), "/tone.wav": (TONE, "audio/wav")}.get(self.path, (PIXEL, "image/gif"))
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
        cls.bus = None
        if shutil.which("dbus-daemon"):  # an own session bus, so that no real player joins in
            cls.old_bus = os.environ.get("DBUS_SESSION_BUS_ADDRESS")
            cls.bus = subprocess.Popen(["dbus-daemon", "--session", "--nofork", "--print-address=1"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            os.environ["DBUS_SESSION_BUS_ADDRESS"] = cls.bus.stdout.readline().strip()
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.browser = Browser(LUNO, prefs={"zen.welcome-screen.seen": True, "network.dns.localDomains": ",".join(SITES),
                                           "network.proxy.type": 0, "dom.security.https_first": False})

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.server.shutdown()
        if cls.bus:
            cls.bus.terminate()
            cls.bus.wait()
            cls.bus.stdout.close()
            os.environ.pop("DBUS_SESSION_BUS_ADDRESS")
            if cls.old_bus:
                os.environ["DBUS_SESSION_BUS_ADDRESS"] = cls.old_bus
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
        for picture in ("sky-day.jpg", "sky-night.jpg", "luno-day.svg", "luno-night.svg"):
            size = self.js("const i = new Image(); i.src = 'chrome://browser/content/luno/' + args[0]; await i.decode(); return i.naturalWidth", picture)
            self.assertGreater(size, 100, picture)

    def test_new_tab_blur(self):
        blur = "return getComputedStyle(document.getElementById('luno-home'), '::before').filter"
        self.assertIn("blur(6px)", self.js(blur))
        self.js("Services.prefs.setIntPref('luno.newtab.blur', 20)")
        self.assertIn("blur(20px)", self.js(blur))
        self.js("Services.prefs.clearUserPref('luno.newtab.blur')")

    def test_import_from_chrome(self):
        """A made-up Chrome profile, read by the import wizard's own code."""
        folder = os.path.join(os.environ["HOME"], ".config", "google-chrome", "Profile 1")
        os.makedirs(folder)
        web = "https://search.example/?q={searchTerms}"
        extension = lambda **more: {"from_webstore": True, "state": 1, "manifest": {"name": "One"}, **more}
        with open(os.path.join(folder, "..", "Local State"), "w") as f:
            json.dump({"profile": {"last_used": "Profile 1", "info_cache": {"Profile 1": {"name": "Sam"}}}}, f)
        with open(os.path.join(folder, "Preferences"), "w") as f:
            json.dump({
                "webkit": {"webprefs": {"default_font_size": 19, "minimum_font_size": 9999}}, "download": {"prompt_for_download": True, "default_directory": folder},
                "bookmark_bar": {"show_on_all_tabs": True}, "credentials_enable_service": "yes",
                "profile": {"content_settings": {"exceptions": {"notifications": {"https://chat.example:443,*": {"setting": 1}, "[*.]ads.example,*": {"setting": 1}},
                                                                "geolocation": {"https://maps.example:443,https://maps.example:443": {"setting": 2}}}}},
                "partition": {"default_zoom_level": {"x": 1}, "per_host_zoom_levels": {"x": {"small.example": {"zoom_level": 2}}}},
                "extensions": {"settings": {"a" * 32: extension(), "b" * 32: extension(state=0), "c" * 32: extension(was_installed_by_default=True), "d" * 32: extension(from_webstore=False)}}}, f)
        with open(os.path.join(folder, "Secure Preferences"), "w") as f:
            json.dump({"session": {"restore_on_startup": 4, "startup_urls": ["https://news.example/", "javascript:alert(1)"]},
                       "default_search_provider_data": {"template_url_data": {"short_name": "Example Search", "keyword": "ex", "url": web}}}, f)
        done = self.js("""
          const { MigrationUtils } = ChromeUtils.importESModule("moz-src:///browser/components/migration/MigrationUtils.sys.mjs");
          const migrator = await MigrationUtils.getMigrator("chrome");
          const profiles = await migrator.getSourceProfiles();
          const resources = await migrator.getResources(profiles[0]);
          const type = MigrationUtils.resourceTypes, settings = resources.find(r => r.type == type.LUNO_SETTINGS);
          const ok = await new Promise(resolve => settings.migrate(resolve));
          const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs");
          const may = (site, what) => Services.perms.testExactPermissionFromPrincipal(Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(site), {}), what);
          const store = Cc["@mozilla.org/content-pref/service;1"].getService(Ci.nsIContentPrefService2);
          const zoom = await new Promise(resolve => { let v; store.getByDomainAndName("small.example", "browser.content.full-zoom", null, { handleResult: p => { v = p.value; }, handleCompletion: () => resolve(v) }); });
          const engine = await SearchService.getDefault();
          return {
            name: profiles[0].name, ok, extensions: resources.find(r => r.type == type.EXTENSIONS).available,
            page: Services.prefs.getIntPref("browser.startup.page"), home: Services.prefs.getStringPref("browser.startup.homepage"),
            font: Services.prefs.getIntPref("font.size.variable.x-western"), small: Services.prefs.prefHasUserValue("font.minimum-size.x-western"),
            ask: !Services.prefs.getBoolPref("browser.download.useDownloadDir"), folder: Services.prefs.getStringPref("browser.download.dir"),
            passwords: Services.prefs.prefHasUserValue("signon.rememberSignons"),
            chat: may("https://chat.example/", "desktop-notification"), maps: may("https://maps.example/", "geo"), zoom,
            search: [engine.name, engine.getSubmission("two words").uri.spec],
          };""")
        self.assertEqual(done, {"name": "Sam", "ok": True, "extensions": 1, "page": 1, "home": "https://news.example/", "font": 19, "small": False, "ask": True,
                                "folder": folder, "passwords": False, "chat": 1, "maps": 2, "zoom": 1.44, "search": ["Example Search", "https://search.example/?q=two+words"]})

    def test_stays_in_step_with_chrome(self):
        folder = os.path.join(os.environ["HOME"], ".config", "chromium", "Default")
        os.makedirs(folder)
        with open(os.path.join(folder, "..", "Local State"), "w") as f:
            json.dump({"profile": {"last_used": "Default", "info_cache": {"Default": {"name": "Sam"}}}}, f)
        now = lambda: int((time.time() + 11644473600) * 1e6)
        db = sqlite3.connect(os.path.join(folder, "History"))
        db.execute("CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, hidden INTEGER DEFAULT 0)")
        db.execute("CREATE TABLE visits (id INTEGER PRIMARY KEY, url INTEGER, visit_time INTEGER, transition INTEGER DEFAULT 0)")

        def chrome_changes(n, bar):
            db.execute("INSERT INTO urls (id, url, title) VALUES (?, ?, ?)", (n, f"https://visited{n}.example/", f"Page {n}"))
            db.execute("INSERT INTO visits (url, visit_time) VALUES (?, ?)", (n, now()))
            db.commit()
            with open(os.path.join(folder, "Bookmarks"), "w") as f:
                json.dump({"roots": {"bookmark_bar": {"children": bar}, "other": {"children": []}}}, f)

        link = lambda name: {"type": "url", "name": name, "url": f"https://{name}.example/"}
        sync = 'const { LunoChromeSync } = ChromeUtils.importESModule("resource:///modules/LunoChromeSync.sys.mjs");'
        state = """
          const tree = await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.toolbarGuid);
          const names = n => n.children ? { [n.title]: n.children.map(names) } : n.title;
          const seen = []; for (const n of [1, 2]) seen.push(await PlacesUtils.history.hasVisits(`https://visited${n}.example/`));
          return [(tree.children ?? []).filter(n => n.title == "Chrome").map(names), seen, Services.prefs.getStringPref("luno.chrome-sync.problem", "")];"""
        chrome_changes(1, [link("one"), {"type": "folder", "name": "Trips", "children": [link("two")]}, {"type": "url", "name": "bad", "url": "chrome://settings/"}])
        found = self.js(sync + "const all = await LunoChromeSync.profiles(); await LunoChromeSync.link(all.find(p => p.browser == 'chromium')); return all.find(p => p.browser == 'chromium')")
        self.assertEqual([found["profile"], found["name"]], ["Default", "Chromium: Sam"])
        self.assertEqual(self.js(state), [[{"Chrome": ["one", {"Trips": ["two"]}]}], [True, False], ""])
        time.sleep(.02)
        chrome_changes(2, [link("three")])
        self.js(sync + "await LunoChromeSync.sync()")
        self.assertEqual(self.js(state), [[{"Chrome": ["three"]}], [True, True], ""])
        # The settings window shows and changes the same link, not one of its own.
        shown = self.js("""const w = window.openDialog("chrome://browser/content/zen-components/windows/zen-settings-window.xhtml", "", "chrome,width=900,height=700");
          for (let i = 0; i < 60; i++) {
            await new Promise(r => setTimeout(r, 50));
            const name = w.document.getElementById("luno-chrome-name")?.textContent;
            if (name) { w.document.getElementById("luno-chrome-unlink").click(); w.close(); return name; }
          }""")
        self.assertEqual(shown, "Chromium: Sam")
        self.assertEqual(self.js(state)[0], [{"Chrome": ["three"]}])  # what came over stays
        self.assertIsNone(self.js(sync + "return LunoChromeSync.linked"))
        db.close()

    def test_terminal_command(self):
        self.js("document.getElementById('cmd_lunoNewTerminal').doCommand()")
        self.assertTrue(self.until("return gBrowser.currentURI.spec == 'about:terminal'"))
        self.js("gBrowser.removeTab(gBrowser.selectedTab)")

    def test_opening_film_once(self):
        home = tempfile.mkdtemp(prefix="luno-home-")
        before, os.environ["HOME"] = os.environ["HOME"], home
        try:
            for expected in (True, False):  # only the first start on a computer account
                new = Browser(LUNO)
                try:
                    playing = new.js("""for (let i = 0; i < 40; i++) {
                        const film = document.querySelector(".luno-film");
                        if (film?.currentTime > .3) return [film.videoWidth, Math.round(film.duration)];
                        await new Promise(r => setTimeout(r, args[0]));
                      } return null""", 100 if expected else 40)
                    self.assertEqual(playing, [1280, 17] if expected else None)
                finally:
                    new.close()
        finally:
            os.environ["HOME"] = before
            shutil.rmtree(home, ignore_errors=True)

    def test_clipboard_history(self):
        put = """const t = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable); t.init(null);
          for (const [flavour, text] of Object.entries(args[0])) {
            t.addDataFlavor(flavour);
            const s = Cc["@mozilla.org/supports-string;1"].createInstance(Ci.nsISupportsString); s.data = text;
            t.setTransferData(flavour, s);
          }
          Services.clipboard.setData(t, null, Ci.nsIClipboard.kGlobalClipboard);"""
        module = 'const { LunoClipboard: L, CHANGES } = ChromeUtils.importESModule("resource:///modules/LunoClipboard.sys.mjs");'
        kept = module + "L.check(); return L.items.map(i => [i.kind, i.text ?? i.picture.slice(0, 14)])"
        self.js(put, {"text/plain": "before"})
        self.js("document.getElementById('cmd_lunoClipboard').doCommand()")
        popup = "const w = Services.wm.getMostRecentWindow('luno:clipboard'), d = w?.document; "
        self.assertTrue(self.until(popup + "return !!d && d.getElementById('off')?.hidden === false && !w.location.href.includes('blank')"))
        self.js(popup + "d.getElementById('on').click()")
        self.assertTrue(self.until(module + "return L.enabled"))
        self.assertEqual(self.js(kept), [])  # what was there before turning it on is not kept
        for text, kind in (("a note", "text"), ("https://a.example/?utm_source=x&id=1", "link"), ("#4aa3ff", "colour"), ("const a = () => {};", "code")):
            self.js(put, {"text/plain": text})
            self.assertEqual(self.js(kept)[0], [kind, text])
        self.js(put, {"text/plain": "hunter2", "x-kde-passwordManagerHint": "secret"})
        self.assertEqual(len(self.js(kept)), 4)
        self.js("""const c = new OffscreenCanvas(20, 10); c.getContext("2d").fillRect(0, 0, 9, 9);
          const data = await (await c.convertToBlob()).arrayBuffer();
          const t = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable); t.init(null); t.addDataFlavor("application/x-moz-nativeimage");
          t.setTransferData("application/x-moz-nativeimage", Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools).decodeImageFromArrayBuffer(data, "image/png"));
          Services.clipboard.setData(t, null, Ci.nsIClipboard.kGlobalClipboard);""")
        self.assertEqual(self.js(kept)[0], ["picture", "data:image/png"])
        self.assertEqual(self.js(popup + "const f = d.getElementById('find'); f.value = 'utm'; f.dispatchEvent(new w.Event('input')); return [...d.querySelectorAll('#list li .what')].map(n => n.textContent)"), ["https://a.example/?utm_source=x&id=1"])
        self.js(popup + "const s = d.querySelector('#list select'); s.value = 'Clean link'; s.dispatchEvent(new w.Event('change'))")
        self.assertTrue(self.until("return !Services.wm.getMostRecentWindow('luno:clipboard')"))
        self.assertEqual(self.js(kept)[0], ["link", "https://a.example/?id=1"])
        saved = os.path.join(self.browser.profile, "luno-clipboard.json")
        self.assertTrue(self.until("return IOUtils.exists(args[0])", saved))
        mode = os.stat(saved).st_mode & 0o777
        self.assertEqual(mode, 0o600)
        self.assertEqual(self.js(module + "L.clear(); await L.enable(false); return [L.items.length, L.enabled]"), [0, False])

    def test_island(self):
        """What a tab plays goes to the system's own "now playing", and from there to the island, as any app's would."""
        works = self.js("const c = new window.AudioContext(); await new Promise(r => setTimeout(r, 1500)); return c.state == 'running'")
        if not works or not self.bus:
            print("\nno sound output or session bus here: the island was not checked")
            return
        module = 'const { LunoIsland: L } = ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs"); '
        island = "const d = Services.wm.getMostRecentWindow('luno:island')?.document, w = d?.defaultView; "
        self.js("Services.prefs.setIntPref('media.autoplay.default', 0)")
        try:
            self.open(f"http://news.test:{self.server.server_port}/radio")
            self.assertTrue(self.until(island + "return d?.getElementById('panel')?.state == 'open' && d.getElementById('title').textContent == 'Above the clouds'"))
            self.assertEqual(self.js(island + "return d.getElementById('artist').textContent"), 'The "Quiet" Band, luno')
            self.assertTrue(self.js("return Services.focus.activeWindow == window"))
            where = self.js(island + "const r = d.getElementById('panel').getOuterScreenRect(); return [r.top - w.screen.top, Math.abs(r.left + r.width / 2 - w.screen.left - w.screen.width / 2) < 2]")
            self.assertEqual(where, [0, True])
            if shutil.which("parec"):
                # 440 Hz lies in the lower half of the bands.
                self.assertTrue(self.until(module + "const l = L.levels; return !!l && Math.max(...l) > 20 && l.indexOf(Math.max(...l)) < 9"))
            self.js(island + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseenter')); d.getElementById('play').click()")
            self.assertTrue(self.until(module + "return L.track?.playing === false"))
            self.js(island + "d.getElementById('play').click()")
            self.assertTrue(self.until(module + "return L.track?.playing === true"))
            self.js(island + "d.getElementById('hide').click()")
            self.assertTrue(self.until(island + "return d.getElementById('panel').state == 'closed'"))
            self.js("Services.prefs.setBoolPref('luno.island.enabled', false)")
            self.assertTrue(self.until("return !Services.wm.getMostRecentWindow('luno:island')"))
        finally:
            self.js("Services.prefs.clearUserPref('luno.island.enabled'); Services.prefs.clearUserPref('media.autoplay.default'); gBrowser.removeCurrentTab()")

    def test_galaxy(self):
        self.js("document.getElementById('cmd_lunoGalaxy').doCommand()")
        inside = "const page = gBrowser.selectedBrowser.contentDocument; "
        self.assertTrue(self.until("return gBrowser.currentURI.spec == 'about:galaxy' && !!gBrowser.selectedBrowser.contentDocument?.querySelector('.gt canvas')"))
        self.assertEqual(self.js("return gURLBar.value"), "luno://galaxy")
        self.js(inside + "const r = page.querySelector('input[aria-label=Arms]'); r.value = 5; r.dispatchEvent(new page.defaultView.Event('input'))")
        self.assertTrue(self.until("return JSON.parse(Services.prefs.getStringPref('luno.galaxy', '{}')).arms == 5"))
        self.assertTrue(self.until(inside + "return [...page.querySelector('.gt canvas').getContext('2d').getImageData(0, 0, 400, 400).data].some((v, i) => i % 4 < 3 && v > 60)"))
        self.js(inside + "page.querySelector('#gt-close').click()")
        self.assertTrue(self.until("return gBrowser.currentURI.spec != 'about:galaxy'"))

    def test_break(self):
        self.js("document.getElementById('cmd_lunoBreak').doCommand()")
        inside = "const page = gBrowser.selectedBrowser.contentDocument; "
        self.assertTrue(self.until("return gBrowser.currentURI.spec == 'about:break' && !!gBrowser.selectedBrowser.contentDocument?.querySelector('#sounds button')"))
        self.assertEqual(self.js("return gURLBar.value"), "luno://break")
        self.js(inside + "page.querySelector('#start').click()")
        # Needs a sound output; a virtual one (pulseaudio with module-null-sink) is enough.
        works = self.js("const c = new window.AudioContext(); await new Promise(r => setTimeout(r, 2500)); return c.state == 'running'")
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
