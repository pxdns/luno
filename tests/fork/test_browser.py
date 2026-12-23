"""Starts the built luno (fork/out/luno, or LUNO_BROWSER) and checks what makes it luno. Needs a display.

    python3 -m unittest discover -s tests/fork        (pip package: cryptography)
"""
import base64
import contextlib
import datetime
import hashlib
import http.server
import io
import json
import math
import os
import re
import shutil
import socket
import sqlite3
import struct
import subprocess
import sys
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
SHOP = b"""<!doctype html><title>Quiet shop</title><h1>Quiet shop</h1><p>Tea for calm evenings.</p>
<a href="/">Home</a> <span hidden>not shown</span>
<form action="/shop" onsubmit="event.preventDefault(); done.textContent = 'Sent: ' + who.value + ', ' + size.value + ', ' + gift.checked">
<label>Your name <input id="who" name="who"></label><label>Password <input type="password" id="secret" value="hunter2"></label>
<label>Size <select id="size"><option value="s">Small</option><option value="l">Large</option></select></label>
<label><input type="checkbox" id="gift"> A gift</label><button>Order</button></form><p id="done"></p>
<button id="menu">Menu</button><div id="host"></div><iframe src="http://pictures.test:%d/frame"></iframe>
<div style="position:relative"><button id="under">Under</button><div style="position:absolute;inset:0;background:#fff">Cover</div></div>
<script>menu.addEventListener('pointerdown', e => { if (e.isTrusted) menu.textContent = 'Menu is open' });
const root = host.attachShadow({ mode: 'closed' }); root.innerHTML = '<button>Inside</button>'; root.firstChild.onclick = e => { e.target.textContent = 'Pressed inside' };
</script>"""


class Assistant:
    """An assistant's app: starts `luno --mcp` and speaks MCP over its pipes."""

    def __init__(self, arguments):
        self.process = subprocess.Popen(arguments, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.last = 0

    def ask(self, method, params=None):
        self.last += 1
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.last, "method": method, "params": params or {}}) + "\n")
        self.process.stdin.flush()
        return self.last

    def hear(self, number):
        answer = json.loads(self.process.stdout.readline())
        assert answer["id"] == number, answer
        return answer.get("result", answer.get("error"))

    def tool(self, name, /, **arguments):
        got = self.hear(self.ask("tools/call", {"name": "browser_" + name, "arguments": arguments}))
        return got["isError"], got["content"][0].get("text", got["content"][0])

    def close(self):
        with contextlib.suppress(BrokenPipeError):  # luno may have ended it already
            self.process.stdin.close()
        self.process.wait(10)
        self.process.stdout.close()
        self.process.stderr.close()

with open(os.path.join(ROOT, "tests", "shell", "ArchivoBlack-Regular.ttf"), "rb") as f:
    FONT = f.read()


class Site(http.server.BaseHTTPRequestHandler):
    seen = []

    def do_GET(self):
        host = self.headers["Host"].split(":")[0]
        Site.seen.append(host + self.path)
        port = self.server.server_port
        page = (f'<!doctype html><title>News</title><h1>News</h1><img id="picture" src="http://pictures.test:{port}/photo.gif">'
                f'<img id="advert" src="http://ad.doubleclick.net:{port}/banner.gif">').encode()
        if self.path.startswith("/css2?"):  # as Google Fonts answers
            name = self.path.split("family=")[1].split(":")[0].split("&")[0]
            if name != "Quiet%20Sans":
                self.send_error(400)
                return
            face = "/* {} */\n@font-face {{ font-family: 'Quiet Sans'; font-style: normal; font-weight: {}; src: url(http://news.test:{}/{}.ttf) format('truetype'); }}\n"
            page = "".join(face.format(subset, weight, port, subset) for weight in (400, 700) for subset in ("cyrillic", "latin")).encode()
        body, kind = {"/latin.ttf": (FONT, "font/ttf"), "/cyrillic.ttf": (b"wrong", "font/ttf"), self.path if self.path.startswith("/css2?") else None: (page, "text/css"), "/shop": (SHOP % self.server.server_port, "text/html"), "/frame": (b"<title>Frame</title><button onclick=\"textContent='Pressed'\">Framed</button>", "text/html"), "/": (page, "text/html"), "/radio": (RADIO, "text/html"), "/tone.wav": (TONE, "audio/wav")}.get(self.path, (PIXEL, "image/gif"))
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
        self.js("gBrowser.selectedTab = gBrowser.addTrustedTab(args[0]); (window.testTabs ??= []).push(gBrowser.selectedTab)", url)
        self.addCleanup(self.js, "for (const t of window.testTabs?.splice(0) ?? []) if (t.isConnected && !t.closing) gBrowser.removeTab(t, { animate: false })")
        self.until("return gBrowser.selectedBrowser.currentURI.spec == args[0] && !gBrowser.selectedBrowser.webProgress.isLoadingDocument", url)

    def test_identity(self):
        self.assertEqual(self.js("return [Services.appinfo.name, Services.appinfo.vendor, document.title.includes('Firefox') || document.title.includes('Zen')]"), ["luno", "luno", False])

    def test_help_is_for_luno(self):
        """Nothing of Mozilla's in the bookmarks or behind the help menu."""
        found = self.js("""
          const list = [], walk = n => { if (n.uri) list.push(n.uri); (n.children ?? []).forEach(walk); };
          walk(await PlacesUtils.promiseBookmarksTree(""));
          return list.filter(a => /mozilla|firefox/.test(a));""")
        self.assertEqual(found, [])
        for item, address in {"menu_openHelp": "https://github.com/pxdns/luno#readme", "feedbackPage": "https://github.com/pxdns/luno/issues"}.items():
            with self.subTest(item):
                went = self.js("""
                  const real = window.openTrustedLinkIn;
                  let to = null;
                  window.openTrustedLinkIn = address => { to = address; };
                  document.getElementById(args[0]).doCommand();
                  window.openTrustedLinkIn = real;
                  return to;""", item)
                self.assertEqual(went, address)
        shown = self.js("""
          PanelUI.ensureReady?.();
          const view = PanelMultiView.getViewNode(document, "PanelUI-helpView");
          PanelUI._onHelpViewShow.call(view, { target: view });
          const labels = [...view.querySelectorAll("toolbarbutton")].filter(b => !b.hidden).map(b => b.id);
          return labels;""")
        self.assertIn("appMenu_feedbackPage", shown)
        self.assertNotIn("appMenu_helpSwitchDevice", shown)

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
                # Later checks of what is installed, as at every start, leave it on.
                self.assertTrue(self.js("""const { XPIExports } = ChromeUtils.importESModule("resource://gre/modules/addons/XPIExports.sys.mjs");
                    await XPIExports.XPIDatabase.verifySignatures(); XPIExports.XPIDatabase.updateAddonAppDisabledStates();
                    const addon = await AddonManager.getAddonByID(args[0]); return addon.isActive && !addon.appDisabled;""", extension + "@chrome-web-store.luno"))
                self.js("await (await AddonManager.getAddonByID(args[0])).uninstall()", extension + "@chrome-web-store.luno")

    def test_changed_chrome_extensions_are_refused(self):
        package, extension = chrome_package(EXTENSION, rsa.generate_private_key(65537, 2048))
        changed = bytearray(package)
        changed[-40] ^= 1
        for name, data, wanted in (("changed", bytes(changed), extension), ("another's", package, "a" * 32), ("cut", package[:200], extension), ("not one", b"PK\3\4" * 9, extension)):
            with self.subTest(name):
                self.assertIn("error", self.js(INSTALL, base64.b64encode(data).decode(), wanted))

    def test_faked_chrome_extensions_are_refused(self):
        """An unsigned file from elsewhere stays refused, even when its ID looks like one luno converted."""
        extension = "a" * 32 + "@chrome-web-store.luno"
        manifest = {"manifest_version": 3, "name": "Fake", "version": "1", "browser_specific_settings": {"gecko": {"id": extension}}}
        with tempfile.TemporaryDirectory(prefix="luno-fake-") as folder:
            path = os.path.join(folder, "fake.xpi")
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("manifest.json", json.dumps(manifest))
            found = self.js("""const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile); file.initWithPath(args[0]);
                const install = await AddonManager.getInstallForFile(file, "application/x-xpinstall", { source: "chrome-web-store" });
                await install.install().catch(() => {});
                return { error: install.error, there: !!(await AddonManager.getAddonByID(args[1])), missing: AddonManager.ERROR_SIGNEDSTATE_REQUIRED };""", path, extension)
        self.assertFalse(found["there"], found)
        self.assertEqual(found["error"], found["missing"])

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
            name: type.LUNO_SETTINGS == 0x800 && profiles[0].name, ok, extensions: resources.find(r => r.type == type.EXTENSIONS).available,
            page: Services.prefs.getIntPref("browser.startup.page"), home: Services.prefs.getStringPref("browser.startup.homepage"),
            font: Services.prefs.getIntPref("font.size.variable.x-western"), small: Services.prefs.prefHasUserValue("font.minimum-size.x-western"),
            ask: !Services.prefs.getBoolPref("browser.download.useDownloadDir"), folder: Services.prefs.getStringPref("browser.download.dir"),
            passwords: Services.prefs.prefHasUserValue("signon.rememberSignons"),
            chat: may("https://chat.example/", "desktop-notification"), maps: may("https://maps.example/", "geo"), zoom,
            search: [engine.name, engine.getSubmission("two words").uri.spec],
            bar: document.documentElement.hasAttribute("zen-has-bookmarks"),
          };""")
        self.js("CustomizableUI.setToolbarVisibility('PersonalToolbar', 'never')")
        self.assertEqual(done, {"name": "Sam", "ok": True, "extensions": 1, "page": 1, "home": "https://news.example/", "font": 19, "small": False, "ask": True,
                                "folder": folder, "passwords": False, "chat": 1, "maps": 2, "zoom": 1.44, "search": ["Example Search", "https://search.example/?q=two+words"], "bar": True})

    def test_stays_in_step_with_chrome(self):
        folder = os.path.join(os.environ["HOME"], ".config", "chromium", "Default")
        os.makedirs(folder)
        with open(os.path.join(folder, "..", "Local State"), "w") as f:
            json.dump({"profile": {"last_used": "Default", "info_cache": {"Default": {"name": "Sam"}}}}, f)
        now = lambda: int((time.time() + 11644473600) * 1e6)
        db = sqlite3.connect(os.path.join(folder, "History"))
        db.execute("PRAGMA journal_mode=WAL")  # as Chrome does: what is new is in a second file, and stays there while Chrome runs
        db.execute("CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, hidden INTEGER DEFAULT 0)")
        db.execute("CREATE TABLE visits (id INTEGER PRIMARY KEY, url INTEGER, visit_time INTEGER, transition INTEGER DEFAULT 0)")

        def chrome_changes(n, bar):
            db.execute("INSERT INTO urls (id, url, title) VALUES (?, ?, ?)", (n, f"https://visited{n}.example/", f"Page {n}"))
            db.execute("INSERT INTO visits (url, visit_time) VALUES (?, ?)", (n, now()))
            db.commit()
            with open(os.path.join(folder, "Bookmarks"), "w") as f:
                json.dump({"roots": {"bookmark_bar": {"children": bar}, "other": {"children": []}}}, f)

        def chrome_password(file, site, password, changed, version=b"v10"):
            """As Chrome on Linux keeps it when there is no keyring."""
            key = hashlib.pbkdf2_hmac("sha1", b"peanuts", b"saltysalt", 1, 16).hex()
            locked = version + subprocess.run(["openssl", "enc", "-aes-128-cbc", "-K", key, "-iv", "20" * 16], input=password.encode(), capture_output=True, check=True).stdout
            with contextlib.closing(sqlite3.connect(os.path.join(folder, file))) as store, store:
                store.execute("""CREATE TABLE IF NOT EXISTS logins (origin_url TEXT, action_url TEXT, username_element TEXT, username_value TEXT, password_element TEXT, password_value BLOB,
                                 signon_realm TEXT, scheme INTEGER, date_created INTEGER, times_used INTEGER, date_password_modified INTEGER, blacklisted_by_user INTEGER)""")
                store.execute("DELETE FROM logins WHERE origin_url = ?", (site,))
                store.execute("INSERT INTO logins VALUES (?, '', '', 'sam', '', ?, ?, 0, ?, 0, ?, 0)", (site, locked, site, changed, changed))

        link = lambda name: {"type": "url", "name": name, "url": f"https://{name}.example/"}
        passwords = "return Object.fromEntries((await Services.logins.getAllLogins()).map(l => [l.origin, l.password]))"
        chrome_password("Login Data", "https://shop.example/", "Pässwörd 1", now() - 10**9)
        chrome_password("Login Data For Account", "https://account.example/", "two", now())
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
        self.assertEqual(self.js(passwords), {"https://shop.example": "Pässwörd 1", "https://account.example": "two"})
        time.sleep(.02)
        chrome_password("Login Data", "https://shop.example/", "changed", now())
        chrome_changes(2, [link("three")])
        self.js(sync + "await LunoChromeSync.sync()")
        self.assertEqual(self.js(state), [[{"Chrome": ["three"]}], [True, True], ""])
        self.assertEqual(self.js(passwords), {"https://shop.example": "changed", "https://account.example": "two"})
        # One that Chrome has locked to itself, as on Windows: said, and still said the next time.
        chrome_password("Login Data", "https://locked.example/", "x", now(), b"v20")
        for _ in range(2):
            self.js(sync + "await LunoChromeSync.sync()")
            self.assertIn("One password could not be read", self.js(state)[2])
        chrome_password("Login Data", "https://locked.example/", "x", now() + 1, b"v12")  # and one kept in a way luno does not know
        self.js(sync + "await LunoChromeSync.sync({ again: true })")
        self.assertIn("One password could not be read", self.js(state)[2])
        # The settings window shows and changes the same link, not one of its own.
        shown = self.js("""const w = window.openDialog("chrome://browser/content/zen-components/windows/zen-settings-window.xhtml", "", "chrome,width=900,height=700");
          for (let i = 0; i < 60; i++) {
            await new Promise(r => setTimeout(r, 50));
            const name = w.document.getElementById("luno-chrome-name")?.textContent;
            if (name) { w.document.getElementById("luno-chrome-unlink").click(); w.close(); return name; }
          }""")
        self.assertEqual(shown, "Chromium: Sam")
        self.assertEqual([n for n in os.listdir(tempfile.gettempdir()) if n.startswith("luno-read")], [])  # no copies left behind
        self.js("await Services.logins.removeAllUserFacingLoginsAsync()")
        self.assertEqual(self.js(state)[0], [{"Chrome": ["three"]}])  # what came over stays
        self.assertIsNone(self.js(sync + "return LunoChromeSync.linked"))
        self.js(sync + "await LunoChromeSync.link((await LunoChromeSync.profiles()).find(p => p.browser == 'chromium')); LunoChromeSync.unlink()")
        self.assertEqual(self.js(state)[0], [{"Chrome": ["three"]}])  # not a second folder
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

    def test_tray(self):
        """The icon on Linux, asked for as a desktop does, and the menu that the engine shows on the other systems."""
        tray = 'const { LunoTray: T, lineFor } = ChromeUtils.importESModule("resource:///modules/LunoTray.sys.mjs"), { LunoClipboard: L } = ChromeUtils.importESModule("resource:///modules/LunoClipboard.sys.mjs");'
        opened = "const w = Services.wm.getMostRecentWindow('luno:clipboard'); return !!w && w.document.readyState == 'complete' && !w.location.href.includes('blank')"
        if shutil.which("busctl"):
            bus = lambda *args: subprocess.run(["busctl", "--address=" + os.environ["DBUS_SESSION_BUS_ADDRESS"], *args], capture_output=True, text=True, check=False).stdout
            icons = lambda: [line.split()[0] for line in bus("list", "--no-legend").splitlines() if "StatusNotifierItem-" in line]
            until = time.time() + 10
            while len(icons()) != 1 and time.time() < until:
                time.sleep(.2)
            item = (icons()[0], "/StatusNotifierItem", "org.kde.StatusNotifierItem")
            self.assertIn("luno Keepsake", bus("get-property", *item, "Title"))
            self.assertTrue(bus("get-property", *item, "IconPixmap").startswith("a(iiay) 1 64 64 16384 "))
            bus("call", *item, "Activate", "ii", "1270", "790")
            self.assertTrue(self.until(opened))
            left, top, right, bottom = self.js("const w = Services.wm.getMostRecentWindow('luno:clipboard'); return [w.screenX, w.screenY, w.screenX + w.outerWidth - w.screen.availWidth, w.screenY + w.outerHeight - w.screen.availHeight]")
            self.assertTrue(left > 0 and top > 0 and right <= 0 and bottom <= 0, (left, top, right, bottom))
            bus("call", *item, "Activate", "ii", "1270", "790")
            self.assertTrue(self.until("return !Services.wm.getMostRecentWindow('luno:clipboard')"))
            self.js(tray + "T.enabled = false")
            until = time.time() + 10
            while icons() and time.time() < until:
                time.sleep(.2)
            self.assertEqual(icons(), [])
        else:
            self.js(tray + "T.enabled = false")
        self.assertEqual(self.js(tray + "return [lineFor({ text: '  two\\n lines ' }), lineFor({ text: 'x'.repeat(99) }).length]"), ["two lines", 48])
        self.js(tray + "Services.prefs.clearUserPref('luno.tray.enabled'); T.stop(); T.hold()")
        menu = "const m = Services.wm.getMostRecentWindow('luno:tray')?.document.getElementById('luno-tray'); const lines = [...(m?.querySelectorAll('menuitem') ?? [])]; const press = n => lines.find(l => l.getAttribute('label') == n).doCommand(); "
        labels = menu + "return lines.map(l => l.getAttribute('label'))"
        self.assertTrue(self.until(menu + "return lines.length"))
        self.assertEqual(self.js(labels)[1:], ["Turn On Keepsake", "Hide This Icon"])
        seen = menu + "m.setAttribute('system', args[0]); return m.documentGlobal.getComputedStyle(m.querySelector('.menu-icon')).content"
        for system, picture in (("macosx", "tray-mac.svg"), ("win", "tray.png")):
            self.assertIn(picture, self.js(seen, system))
        self.js(menu + "press('Turn On Keepsake')")
        self.assertTrue(self.until(tray + "return L.enabled"))
        copy = "Cc['@mozilla.org/widget/clipboardhelper;1'].getService(Ci.nsIClipboardHelper).copyString(args[0]); L.check()"
        for text in ("tray one", "tray two"):
            self.js(tray + copy, text)
            self.assertTrue(self.until(tray + "L.check(); return L.items[0]?.text == args[0]", text))
        self.assertEqual(self.js(labels), ["tray two", "tray one", "Open Keepsake", "Clear", "Turn Off Keepsake", "Hide This Icon"])
        self.js(menu + "press('tray one')")
        self.assertEqual(self.js(tray + "return L.look().text"), "tray one")
        self.js(menu + "press('Hide This Icon')")
        self.assertTrue(self.until("return !Services.wm.getMostRecentWindow('luno:tray')"))
        self.js(tray + "Services.prefs.clearUserPref('luno.tray.enabled'); L.clear(); await L.enable(false)")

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
            self.around_a_camera(module, island)
            self.volume_changes(module, island)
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

    def around_a_camera(self, module, island):
        """On a Mac with a camera in its screen, nothing may stand behind that. Here a camera is pretended, off the middle."""
        left, width, height = 500, 185, 32
        self.js(module + "L.notch = args[0]", {"left": left, "width": width, "height": height})
        boxes = island + """
          await new Promise(r => setTimeout(r, 700)); // the island takes a moment to change its shape
          const o = d.getElementById("panel").getOuterScreenRect(), seen = {};
          for (const id of ["island", "art", "bars", "title", "play", "dots"]) {
            const e = d.getElementById(id), b = e.getBoundingClientRect(), r = d.getElementById("island").getBoundingClientRect();
            seen[id] = w.getComputedStyle(e).visibility == "hidden" ? null : [o.left - w.screen.left + b.left - r.left, b.top - r.top, b.width, b.height].map(Math.round);
          }
          return seen;"""
        try:
            closed = self.js(boxes)
            self.assertEqual(closed["island"], [left - 84, 0, width + 168, height + 4])
            self.assertLessEqual(closed["art"][0] + closed["art"][2], left)
            self.assertGreaterEqual(closed["bars"][0], left + width)
            self.assertIsNone(closed["title"])
            self.js(island + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseenter'))")
            opened = self.js(boxes)
            # What is on while something plays, and by itself: never behind the camera either.
            self.js(island + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseleave'))")
            self.js(module + "L.hear({ computer: { ...L.computer, camera: true, microphone: true } })")
            lights = self.js(boxes)["dots"]
            self.assertGreaterEqual(lights[0], closed["art"][0] + closed["art"][2])
            self.assertLessEqual(lights[0] + lights[2], left)
            self.js(module + "L.hear({ computer: { ...L.computer, camera: false, microphone: false } })")
            for part in ("art", "bars", "title", "play"):
                self.assertGreaterEqual(opened[part][1], height + 10, part)
            self.nothing_behind_the_camera(module, island, left, width, height)
        finally:
            self.js(island + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseleave'))")
            self.js(module + "L.stopTimer(); L.notch = null")

    def nothing_behind_the_camera(self, module, island, left, width, height):
        """Every word, picture and button of everything the island can show, closed and open, can be seen."""
        behind = island + module + """
          await new Promise(r => setTimeout(r, 500));
          const o = d.getElementById("panel").getOuterScreenRect(), zero = d.getElementById("island").getBoundingClientRect();
          const x = o.left - w.screen.left - zero.left, [left, width, height] = args, bad = [];
          let seen = 0;
          for (const e of d.querySelectorAll("#island img, #island canvas, #island button, #island strong, #island span, #island time, #island dt, #island dd, #island meter, #island input, #island i:not(#camera), #island p")) {
            const b = e.getBoundingClientRect(), style = w.getComputedStyle(e);
            if (!b.width || !b.height || style.visibility != "visible" || (e.closest("#more") && w.getComputedStyle(d.getElementById("more")).opacity < 0.5)) continue;
            seen++;
            const inside = b.left >= zero.left && b.right <= zero.right + 0.5 && b.bottom <= zero.bottom + 0.5;
            if (!inside || (b.right + x > left && b.left + x < left + width && b.top - zero.top < height)) bad.push([e.id || e.textContent || e.tagName, [b.left + x, b.top, b.width, b.height].map(Math.round)]);
          }
          return [L.activity?.kind ?? null, d.getElementById("island").dataset.view, seen > 1, bad];"""
        look = lambda: self.js(behind, left, width, height)
        self.js(island + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseleave'))")
        lights = "L.hear({ computer: { ...L.computer, camera: true, microphone: true } }); "
        closed = {
            "music": "",
            "volume": "L.tell({ kind: 'volume' }, 1500)",
            "brightness": "L.hear({ computer: { ...L.computer, brightness: 100 } }); L.tell({ kind: 'brightness' }, 1500)",
            "battery": "L.power({ level: 1, charging: false }); L.tell({ kind: 'battery' }, 1500)",
            "ring": "L.startTimer(0.001); await new Promise(r => setTimeout(r, 300))",
            "timer": "L.stopTimer(); L.hide(); L.startTimer(60)",
            "privacy": "L.stopTimer()",
        }
        song = self.js(module + "return L.track")
        for kind, how in closed.items():
            self.js(module + lights + how)
            self.assertEqual(look()[::2], [kind, True], kind)
            self.assertEqual(look()[3], [], kind)
        self.js(module + "L.hear({ track: args[0] })", {**song, "title": "A very long title that goes on and on, " * 3})
        self.js(island + "d.getElementById('panel').dispatchEvent(new w.MouseEvent('mouseenter'))")
        for view in ("music", "timer", "calendar", "clipboard", "system"):
            self.js(island + "d.querySelector(`[data-view=${args[0]}]`).click()", view)
            self.assertEqual(look()[1:], [view, True, []])
        self.js(module + "L.hear({ track: args[0] }); L.hear({ computer: { ...L.computer, brightness: null, camera: false, microphone: false } })", song)

    def volume_changes(self, module, island):
        """The computer's own volume, changed by another program, and an app that uses the microphone."""
        if not shutil.which("pactl"):
            return
        text = island + "return [d.getElementById('title').textContent, d.getElementById('dots').children.length]"
        self.assertTrue(self.until(module + "return L.computer?.volume !== undefined && L.computer.volume !== null"))
        subprocess.run(["pactl", "set-sink-volume", "@DEFAULT_SINK@", "30%"], check=True)
        self.assertTrue(self.until(module + "return L.computer.volume == 30 && L.activity.kind == 'volume'", seconds=5))
        self.assertEqual(self.js(text), ["Volume", 0])
        self.assertTrue(self.until(module + "return L.activity.kind == 'music'", seconds=5))
        subprocess.run(["pactl", "load-module", "module-null-source", "source_name=mouth"], check=True, stdout=subprocess.DEVNULL)
        # The sound server moves luno's own bars to a microphone that is new: they must not stay there.
        kept = lambda: "\tmouth\t" not in subprocess.run("""for n in $(LC_ALL=C pactl list source-outputs | sed -n 's/^\tSource: //p'); do pactl list short sources | grep "^$n\t"; done""",
                                                          shell=True, capture_output=True, text=True, check=False).stdout
        until = time.time() + 5
        while not kept() and time.time() < until:
            time.sleep(0.1)
        self.assertTrue(kept())
        self.assertFalse(self.js(module + "return L.computer.microphone"))
        with subprocess.Popen(["parec", "-d", "mouth"], stdout=subprocess.DEVNULL) as records:
            try:
                self.assertTrue(self.until(module + "return L.privacy.join() == 'microphone'", seconds=5))
                self.assertEqual(self.js(text)[1], 1)
            finally:
                records.terminate()
        self.assertTrue(self.until(module + "return !L.privacy.length", seconds=5))

    def test_island_tools(self):
        """The timer, the calendar, the clipboard, the battery and the computer, in the island."""
        module = 'const { LunoIsland: L } = ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs"); '
        island = module + "const w = Services.wm.getMostRecentWindow('luno:island'), d = w?.document, $ = i => d.getElementById(i), look = v => d.querySelector(`[data-view=${v}]`).click(); "
        calendar = 'const { LunoCalendar: C } = ChromeUtils.importESModule("resource:///modules/LunoCalendar.sys.mjs"); '
        now = datetime.datetime.now(datetime.UTC)
        moment = lambda minutes: (now + datetime.timedelta(minutes=minutes)).strftime("%Y%m%dT%H%M%SZ")
        text = f"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Tea\\, with\r\n  Ada\r\nDTSTART:{moment(5)}\r\nDURATION:PT1H\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        with tempfile.NamedTemporaryFile("w", suffix=".ics", newline="") as file:
            file.write(text)
            file.flush()
            try:
                self.assertTrue(self.until(island + "return !!d && !!L.battery && !L.shown"))
                self.js("document.getElementById('cmd_lunoIsland').doCommand()")
                self.assertTrue(self.until(island + "return $('panel').state == 'open' && $('island').dataset.open == 'true'"))
                self.assertTrue(self.until(island + "look('system'); return L.stats?.total > 0.2 && $('meters').textContent.includes(' GB')"))
                self.assertTrue(self.js(island + "return L.stats.cpu >= 0 && L.stats.cpu <= 100 && L.stats.used < L.stats.total"))
                self.js(island + "look('calendar'); $('add-calendar').click()")
                settings = "const s = Services.wm.getMostRecentWindow('Zen:Settings')?.document; "
                self.assertTrue(self.until(settings + "return s?.getElementById('luno-calendar')?.getClientRects().length > 0"))
                self.js(settings + "s.getElementById('luno-calendar').value = 'https://127.0.0.1:1/x.ics'; s.getElementById('luno-calendar-add').click()")
                self.assertTrue(self.until(settings + "return s.getElementById('luno-calendar-status').textContent == 'That address could not be reached.'"))
                self.js(settings + "s.defaultView.close()")
                # Its key is no one else's.
                keys = self.js("return [...document.querySelectorAll('key[key]')].map(k => [k.getAttribute('key').toLowerCase(), k.getAttribute('modifiers') ?? ''].join())")
                self.assertEqual([keys.count(k) for k in ("n,accel,alt", "p,accel,alt")], [1, 1])
                self.js("document.getElementById('cmd_lunoIsland').doCommand()")
                self.js(island + "look('timer'); d.querySelector('[data-minutes=\"5\"]').click()")
                self.assertTrue(self.until(island + "return /^(5:00|4:5\\d)$/.test($('left').textContent)"))
                self.js(island + "$('panel').dispatchEvent(new w.MouseEvent('mouseleave'))")
                self.assertTrue(self.until(island + "return !L.summoned && $('island').dataset.open == 'false' && /^4:/.test($('value').textContent)"))
                self.js(island + "L.startTimer(0.005)")
                self.assertTrue(self.until(island + "return L.activity?.kind == 'ring' && $('title').textContent == 'Time is up'"))
                self.js(island + "L.hide()")
                self.assertTrue(self.until(island + "return !L.shown && $('panel').state == 'closed'"))
                # It comes by itself, a few minutes before.
                self.js(calendar + "await C.add('file://' + args[0])", file.name)
                self.assertTrue(self.until(island + "return $('title').textContent == 'Tea, with Ada' && /^[45] min$/.test($('value').textContent)"))
                self.js(island + "L.hide()")
                self.assertTrue(self.until(island + "return !L.shown"))
                self.js(island + "L.power({ level: 0.21, charging: false }); L.power({ level: 0.2, charging: false })")
                self.assertEqual(self.js(island + "return [$('title').textContent, $('value').textContent]"), ["Battery is low", "20%"])
                self.js(island + "L.toggle()")
                self.js(island + "look('clipboard'); $('keep-copies').click()")
                self.assertTrue(self.until(island + "return $('keep-copies').hidden"))
                copy = "Cc['@mozilla.org/widget/clipboardhelper;1'].getService(Ci.nsIClipboardHelper).copyString(args[0])"
                for word in ("first", "second"):
                    self.js(copy, word)
                    self.assertTrue(self.until(island + "return $('copied').textContent.startsWith(args[0])", word))
                self.js(island + "[...$('copied').querySelectorAll('button')].find(b => b.textContent == 'first').click()")
                self.assertEqual(self.js("return navigator.clipboard.readText()"), "first")
                with self.assertRaisesRegex(Exception, "https address"):
                    self.js(calendar + "await C.add('ftp://news.test/a.ics')")
            finally:
                self.js(island + calendar + """L.stopTimer(); L.summoned = false; for (const a of C.addresses) C.remove(a);
                  const { LunoClipboard: P } = ChromeUtils.importESModule("resource:///modules/LunoClipboard.sys.mjs"); await P.enable(false); P.clear()""")

    def test_calendar(self):
        """Repeated events, time zones and changes to single days, as Google and Outlook write them."""
        events = lambda body, start, end: self.js("""const { eventsOf } = ChromeUtils.importESModule("resource:///modules/LunoCalendar.sys.mjs");
          return eventsOf(args[0], Date.parse(args[1]), Date.parse(args[2]), "Europe/Berlin").map(e => `${new Date(e.start).toISOString().slice(0, 16)} ${(e.end - e.start) / 60000} ${e.title}`)""",
          "\n".join(["BEGIN:VEVENT", *body, "END:VEVENT"]), start + "T00:00Z", end + "T00:00Z")
        weekly = ["UID:a", "SUMMARY:Run", "DTSTART;TZID=America/New_York:20261026T090000", "DTEND;TZID=America/New_York:20261026T100000", "RRULE:FREQ=WEEKLY;BYDAY=MO,TH"]
        # New York leaves summer time on 1 November.
        self.assertEqual(events(weekly, "2026-10-25", "2026-11-03"), ["2026-10-26T13:00 60 Run", "2026-10-29T13:00 60 Run", "2026-11-02T14:00 60 Run"])
        self.assertEqual(events([*weekly, "EXDATE;TZID=America/New_York:20261029T090000", "END:VEVENT", "BEGIN:VEVENT", "UID:a", "SUMMARY:Run late",
                                 "RECURRENCE-ID;TZID=America/New_York:20261102T090000", "DTSTART;TZID=America/New_York:20261102T120000"], "2026-10-25", "2026-11-03"),
                         ["2026-10-26T13:00 60 Run", "2026-11-02T17:00 0 Run late"])
        start = ["SUMMARY:X", 'DTSTART;TZID="W. Europe Standard Time":20260131T080000', "DURATION:PT30M"]
        for rule, end, days in (
                ("FREQ=MONTHLY", "2026-06-02", ["2026-01-31", "2026-03-31", "2026-05-31"]), ("FREQ=MONTHLY;BYDAY=-1FR", "2026-04-01", ["2026-02-27", "2026-03-27"]),
                ("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2026-04-01", ["2026-02-27", "2026-03-31"]), ("FREQ=DAILY;INTERVAL=2;COUNT=3", "2026-04-01", ["2026-01-31", "2026-02-02", "2026-02-04"]),
                ("FREQ=WEEKLY;INTERVAL=2;UNTIL=20260228T235959Z", "2026-04-01", ["2026-01-31", "2026-02-14", "2026-02-28"]), ("FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "2027-04-01", ["2026-03-08", "2027-03-14"])):
            self.assertEqual([e[:10] for e in events([*start, "RRULE:" + rule], "2026-01-01", end)], days, rule)
        self.assertEqual(events(["DTSTART;VALUE=DATE:20260510", "DTEND;VALUE=DATE:20260512"], "2026-05-01", "2026-06-01"), ["2026-05-09T22:00 2880 Busy"])
        self.assertEqual(events([*start, "STATUS:CANCELLED"], "2026-01-01", "2027-01-01"), [])

    def lock_or_unlock(self, *answers):
        """Uses the Space's own command, and answers the prompts it opens; None cancels one."""
        self.js("""const answers = [...args[0]];
          const answer = subject => {
            const d = subject.document, text = answers.shift(), dialog = d.querySelector("dialog");
            if (text === null || text === undefined) { subject.setTimeout(() => dialog.cancelDialog(), 0); return; }
            d.getElementById("password1Textbox").value = text;
            subject.setTimeout(() => dialog.acceptDialog(), 0);
          };
          window.testLeft = null;
          setTimeout(async () => {
            Services.obs.addObserver(answer, "common-dialog-loaded");
            try { await gZenWorkspaces.toggleSpaceLock(); } finally { Services.obs.removeObserver(answer, "common-dialog-loaded"); window.testLeft = answers.length; }
          }, 300);""", list(answers))
        time.sleep(2.5)  # Marionette closes any prompt that it notices, so it must not look yet
        self.assertEqual(self.until("return window.testLeft === null ? null : [window.testLeft]"), [0])

    def test_own_picture_and_fonts(self):
        look = 'const { LunoLook: L } = ChromeUtils.importESModule("resource:///modules/LunoLook.sys.mjs"); const home = document.getElementById("luno-home"); '
        with tempfile.TemporaryDirectory() as folder:
            picture = os.path.join(folder, "mine.gif")
            with open(picture, "wb") as f:
                f.write(PIXEL)
            wrong = os.path.join(folder, "wrong.png")
            with open(wrong, "w") as f:
                f.write("<svg onload='x()'/>")
            refused = "try { await L.%s(args[0]); return 'taken' } catch (e) { return e.message }"
            self.assertIn("cannot be used", self.js(look + refused % "setPicture", wrong))
            self.assertIn("cannot be used", self.js(look + refused % "addFont", wrong))
            self.assertTrue(self.js(look + "await L.setPicture(args[0]); return home.hasAttribute('own-picture') && getComputedStyle(home, '::before').backgroundImage.includes('/luno-look/')", picture))
            self.assertFalse(self.js(look + "await L.removePicture(); return home.hasAttribute('own-picture')"))
            self.assertEqual(self.js(look + "return IOUtils.getChildren(PathUtils.join(PathUtils.profileDir, 'luno-look'))"), [])
            font = os.path.join(folder, "Quiet Mono-Bold.ttf")
            with open(font, "wb") as f:
                f.write(FONT)
            self.assertEqual(self.js(look + "await L.addFont(args[0]); return L.families", font), [{"family": "Quiet Mono", "weights": [700], "google": False}])
        self.js("Services.prefs.setStringPref('luno.font.google', args[0])", f"http://news.test:{self.server.server_port}")
        self.assertEqual(self.js(look + "try { await L.addGoogleFont('No Such Font'); } catch (e) { return e.message }"), "Google Fonts has no font of that name.")
        self.assertEqual(self.js(look + "return L.addGoogleFont(' Quiet  Sans ')"), "Quiet Sans")
        shown = "return [getComputedStyle(document.getElementById('urlbar')).fontFamily.replaceAll('\"', '').split(',')[0], (await document.fonts.load('14px \"Quiet Sans\"')).length > 0]"
        self.assertEqual(self.js(look + "L.use('interface', 'Quiet Sans'); " + shown), ['Quiet Sans', True])
        self.js("ChromeUtils.importESModule('resource:///modules/LunoStartup.sys.mjs').LunoStartup.openTerminal(window)")
        self.js(look + "L.use('terminal', 'Quiet Mono')")
        self.assertTrue(self.until("return gBrowser.selectedBrowser.contentDocument?.querySelector('.xterm') && gBrowser.selectedBrowser.contentWindow.getComputedStyle(gBrowser.selectedBrowser.contentDocument.querySelector('.xterm-rows, .xterm-char-measure-element')).fontFamily.includes('Quiet Mono')"))
        self.js("gBrowser.removeCurrentTab()")
        self.assertEqual(self.js(look + "for (const { family } of L.families) await L.removeFont(family); return [L.interfaceFont, L.families]"), ["", []])
        self.assertEqual(self.js("return IOUtils.getChildren(PathUtils.join(PathUtils.profileDir, 'luno-look'))")[0][-10:], "fonts.json")

    def test_new_tab_bookmarks(self):
        self.js("await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.toolbarGuid, title: 'Quiet news', url: 'https://quiet.example/' }); Services.prefs.setBoolPref('luno.newtab.bookmarks', true)")
        titles = "return [...document.querySelectorAll('.luno-bookmarks:not([hidden]) span')].some(n => n.textContent == 'Quiet news')"
        self.assertTrue(self.until(titles))
        self.js("Services.prefs.setBoolPref('luno.newtab.bookmarks', false)")
        self.assertTrue(self.until("return document.querySelector('.luno-bookmarks').hidden"))

    def test_bookmarks_bar(self):
        """Always means always, and only then."""
        bar = """const bar = document.getElementById("zen-appcontent-navbar-wrapper"), page = gBrowser.selectedBrowser.getBoundingClientRect();
          return [Number(getComputedStyle(bar).opacity), page.top >= bar.getBoundingClientRect().bottom - 1]"""
        self.assertEqual(self.js(bar)[0], 0)
        try:
            self.js("CustomizableUI.setToolbarVisibility('PersonalToolbar', 'always')")
            self.assertTrue(self.until(bar.replace("return [", "return JSON.stringify([") + ") == '[1,true]'"))
        finally:
            self.js("CustomizableUI.setToolbarVisibility('PersonalToolbar', 'never')")

    def test_tour(self):
        self.js("document.getElementById('cmd_lunoTour').doCommand()")
        steps = self.js("""const seen = []; let next;
          while ((next = document.querySelector('.luno-tour-next')) && seen.length < 20) {
            const light = document.querySelector('.luno-tour-light').getBoundingClientRect(), card = document.querySelector('.luno-tour-card').getBoundingClientRect();
            const inside = card.left >= 0 && card.top >= 0 && card.right <= innerWidth && card.bottom <= innerHeight;
            seen.push([document.getElementById('luno-tour-title').textContent, document.activeElement == next && inside]);
            next.click();
          } return seen""")
        self.assertGreaterEqual(len(steps), 6)
        self.assertEqual([s for s in steps if not s[1]], [])
        self.assertTrue(self.js("return !document.getElementById('luno-tour') && Services.prefs.getBoolPref('luno.tour.done')"))

    def test_saved_and_archived_spaces(self):
        spaces = 'const { LunoSpaces: L } = ChromeUtils.importESModule("resource:///modules/LunoSpaces.sys.mjs"); const Z = gZenWorkspaces; '
        port = self.server.server_port
        self.js(spaces + "await Z.createAndSaveWorkspace('Trip', undefined, false)")
        self.open(f"http://news.test:{port}/")
        self.js("const t = gBrowser.addTrustedTab(args[0], { createLazyBrowser: true, inBackground: true, lazyTabTitle: 'Later' }); t.setAttribute('zen-workspace-id', gZenWorkspaces.activeWorkspace); gZenWorkspaces.moveTabToWorkspace(t, gZenWorkspaces.activeWorkspace)", f"http://pictures.test:{port}/")
        entry = self.js(spaces + "return L.archive(window)")
        self.assertEqual(sorted((t["url"], t["title"]) for t in entry["tabs"]), [(f"http://news.test:{port}/", "News"), (f"http://pictures.test:{port}/", "Later")])
        order = [t["title"] for t in entry["tabs"]]
        self.assertTrue(self.until("return !gZenWorkspaces.getWorkspaces().some(s => s.name == 'Trip')"))
        self.js("document.getElementById('cmd_lunoSavedSpaces').doCommand()")
        page = "const d = gBrowser.selectedBrowser.contentDocument; "
        self.assertTrue(self.until("return gURLBar.value == 'luno://spaces' && gBrowser.selectedBrowser.contentDocument.querySelectorAll('#list > li').length == 1"))
        self.js(page + "[...d.querySelectorAll('#list button')].find(b => b.textContent == 'Open').click()")
        self.assertTrue(self.until("return gZenWorkspaces.getActiveWorkspace().name == 'Trip'"))
        self.assertEqual(self.until("return gZenWorkspaces.allStoredTabs.filter(t => t.getAttribute('zen-workspace-id') == gZenWorkspaces.activeWorkspace && !t.hasAttribute('zen-empty-tab')).map(t => t.label)", wanted=order, seconds=6), order)
        self.assertEqual(self.js(spaces + "return (await L.list()).length"), 0)  # out of the archive again
        self.js(spaces + "const id = Z.activeWorkspace; await Z.changeWorkspaceWithID(Z.getWorkspaces().find(s => s.uuid != id).uuid); await Z.removeWorkspace(id)")

    def test_locked_space(self):
        if not sys.platform.startswith("linux"):
            self.skipTest("macOS and Windows ask in their own way")
        self.js("await gZenWorkspaces.createAndSaveWorkspace('Private', undefined, false)")
        locked = "return [!!gZenWorkspaces.getActiveWorkspace().locked, gZenWorkspaces.isSpaceLocked(gZenWorkspaces.activeWorkspace)]"
        self.lock_or_unlock("calm sea", "calm sea")
        self.assertEqual(self.until(locked, wanted=[True, False]), [True, False])
        self.assertNotIn("calm sea", self.js("return Services.prefs.getStringPref('luno.spaces.password')"))
        self.js("gZenWorkspaces.lockSpacesNow()")
        self.assertEqual(self.js(locked), [True, True])
        self.assertIn("locked Space", self.js("try { await ChromeUtils.importESModule('resource:///modules/LunoSpaces.sys.mjs').LunoSpaces.save(window) } catch (e) { return e.message }"))
        self.lock_or_unlock("wrong", None)
        self.assertEqual(self.js(locked), [True, True])
        self.lock_or_unlock("calm sea")
        self.assertEqual(self.until(locked, wanted=[False, False]), [False, False])
        self.js("const Z = gZenWorkspaces, id = Z.activeWorkspace; await Z.changeWorkspaceWithID(Z.getWorkspaces().find(s => s.uuid != id).uuid); await Z.removeWorkspace(id)")

    def test_downloads_know_where_they_came_from(self):
        downloads = 'const { LunoDownloads: L } = ChromeUtils.importESModule("resource:///modules/LunoDownloads.sys.mjs"); '
        base = f"http://news.test:{self.server.server_port}/"
        sha256 = hashlib.sha256(FONT).hexdigest()
        with tempfile.TemporaryDirectory() as folder:
            self.js("Services.prefs.setIntPref('browser.download.folderList', 2); Services.prefs.setStringPref('browser.download.dir', args[0]); Services.prefs.setBoolPref('luno.downloads.by-space', true)", folder)
            space = self.js("return gZenWorkspaces.getActiveWorkspace().name")
            self.open(base)
            click = "await gBrowser.selectedBrowser.browsingContext.currentWindowGlobal.getActor('MarionetteCommands').executeScript(\"const a = document.createElement('a'); a.href = '/latin.ttf'; a.download = 'quiet.ttf'; document.body.append(a); a.click()\", [], {})"
            for _ in range(2):
                self.js(click)
                time.sleep(0.8)
            got = self.until(downloads + "return L.list(window).length == 2 && L.list(window)")
            newest = got[0]
            self.assertEqual((newest["url"], newest["page"], newest["sha256"], newest["space"]["name"]), (base + "latin.ttf", base, sha256, space))
            self.assertEqual(newest["same"], "quiet.ttf")
            self.assertEqual(os.path.dirname(newest["path"]), os.path.join(folder, "luno", space.replace("/", "_")))
            self.assertIn("no SHA-256", self.js(downloads + "try { await L.verify(args[0], 'abc') } catch (e) { return e.message }", newest["id"]))
            self.js("document.getElementById('cmd_lunoDownloads').doCommand()")
            page = "const d = gBrowser.selectedBrowser.contentDocument; "
            self.assertTrue(self.until("return gURLBar.value == 'luno://downloads' && gBrowser.selectedBrowser.contentDocument.querySelectorAll('#list > li').length == 2"))
            paste = page + "const li = d.getElementById(args[0]); li.querySelector('input').value = args[1]; li.querySelector('form').requestSubmit()"
            self.js(paste, newest["id"], f"{sha256}  quiet.ttf")
            self.assertTrue(self.until(page + "return d.getElementById('say').textContent.endsWith('is right.')"))
            self.js(paste, newest["id"], "0" * 64)
            self.assertTrue(self.until(page + "return d.getElementById('say').textContent.includes('Do not open it')"))
            self.js("await gZenWorkspaces.createAndSaveWorkspace('Trip: two', undefined, true)")
            moved = self.js(downloads + "await L.move(args[0], { id: 'x', name: 'Trip: two' }); const { Downloads } = ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs'); const all = await (await Downloads.getList(Downloads.PUBLIC)).getAll(); const p = L.list(window)[0].path; return [p, await IOUtils.exists(p), all.some(x => x.target.path == p && x.target.exists)]", newest["id"])
            self.assertEqual(moved, [os.path.join(folder, "luno", "Trip_ two", newest["name"]), True, True])
            with open(moved[0], "wb") as f:
                f.write(b"something else")  # the file is read again, not trusted from memory
            self.assertFalse(self.js(downloads + "return L.verify(args[0], args[1])", newest["id"], sha256))
            self.js("Services.obs.notifyObservers(null, 'browser:purge-session-history')")
            self.assertEqual(self.js(downloads + "return L.list(window)"), [])
            self.js("for (const p of ['browser.download.folderList', 'browser.download.dir', 'luno.downloads.by-space']) Services.prefs.clearUserPref(p); gBrowser.removeCurrentTab(); await gZenWorkspaces.removeWorkspace(gZenWorkspaces.getWorkspaces().find(s => s.name == 'Trip: two').uuid)")

    def assistant(self, answer, checked=True):
        """Connects one, and answers luno's question with a button: 0 act, 1 refuse, 2 look."""
        self.js("""window.testAsked = null;
          Services.obs.addObserver(function answer(subject) {
            Services.obs.removeObserver(answer, "common-dialog-loaded");
            const d = subject.document;
            subject.setTimeout(() => {
              window.testAsked = d.getElementById("infoBody").textContent;
              if (d.getElementById("checkbox").checked != args[1]) d.getElementById("checkbox").click();
              d.querySelector("dialog").getButton(["accept", "cancel", "extra1"][args[0]]).click();
            }, 0);
          }, "common-dialog-loaded");""", answer, checked)
        one = Assistant(self.js("const how = ChromeUtils.importESModule('resource:///modules/LunoAgent.sys.mjs').LunoAgent.command; return [how.command, ...how.args]"))
        self.addCleanup(one.close)
        hello = one.hear(one.ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "Test assistant"}}))
        self.assertEqual((hello["serverInfo"]["name"], hello["protocolVersion"]), ("luno", "2025-06-18"))
        time.sleep(1.5)  # Marionette closes any prompt that it notices
        self.assertIn("Test assistant", self.until("return window.testAsked"))
        return one

    def test_ai_control(self):
        ai = 'const { LunoAgent: L } = ChromeUtils.importESModule("resource:///modules/LunoAgent.sys.mjs"); '
        file = self.js(ai + "return L.command.args[1]")
        self.assertFalse(os.path.exists(file))  # off by default
        off = subprocess.run([self.js(ai + "return L.command.command"), "--mcp", file], input="", capture_output=True, text=True, timeout=10)
        self.assertEqual(off.returncode, 1)
        self.assertIn("Aide is off", off.stderr)

        self.js("document.getElementById('cmd_lunoAI').doCommand()")
        page = "const d = gBrowser.selectedBrowser.contentDocument; "
        self.assertTrue(self.until("return gURLBar.value == 'luno://aide' && !!gBrowser.selectedBrowser.contentDocument.getElementById('settings')?.textContent"))
        self.js(page + "d.getElementById('switch').click()")
        self.assertTrue(self.until("return IOUtils.exists(args[0])", file))
        self.assertEqual(os.stat(file).st_mode & 0o777, 0o600)
        with open(file) as f:
            port, key = f.read().split()
        with socket.create_connection(("127.0.0.1", int(port)), 5) as web:  # as a web page would
            web.sendall(b"POST / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            self.assertEqual(web.recv(100), b"")

        url = f"http://news.test:{self.server.server_port}/shop"
        self.js("await gZenWorkspaces.createAndSaveWorkspace('Other', undefined, true)")
        self.open(url)
        one = self.assistant(0)
        tools = one.hear(one.ask("tools/list"))["tools"]
        self.assertIn("browser_click", [t["name"] for t in tools])
        bad, tabs = one.tool("list_tabs")
        tabs = json.loads(tabs)
        self.assertEqual([t["url"] for t in tabs], [url])  # not luno's own page
        tab = tabs[0]["tab"]

        def see():
            bad, tree = one.tool("get_accessibility_tree", tab=tab)
            self.assertFalse(bad, tree)
            return tree

        def handle(line):
            return re.search(re.escape(line) + r".*?\[(\w+)\]", see())[1]

        tree = see()
        for wanted in ('heading 1 "Quiet shop"', "Tea for calm evenings.", 'link "Home"', 'combobox "Size"', 'button "Inside"', 'button "Framed"'):
            self.assertIn(wanted, tree)
        self.assertNotIn("not shown", tree)
        self.assertNotIn("hunter2", tree)
        for tool, line, more in (("type", 'textbox "Your name"', {"text": "Ada"}), ("select", 'combobox "Size"', {"value": "Large"}), ("click", 'checkbox "A gift"', {}), ("click", 'button "Menu"', {}), ("click", 'button "Inside"', {}), ("click", 'button "Framed"', {}), ("click", 'button "Order"', {})):
            bad, said = one.tool(tool, tab=tab, element=handle(line), **more)
            self.assertFalse(bad, (line, said))
        tree = see()
        for wanted in ("Sent: Ada, l, true", 'button "Menu is open"', 'button "Pressed inside"', 'button "Pressed"'):
            self.assertIn(wanted, tree)
        self.assertFalse(one.tool("type", tab=tab, element=handle('textbox "Your name"'), text="Grace", submit=True)[0])
        self.assertIn("Sent: Grace", see())
        self.assertIn("textbox", one.tool("find_element", tab=tab, name="your NAME")[1])
        self.assertTrue(one.tool("type", tab=tab, element=re.search(r"\[(\w+)\]", one.tool("find_element", tab=tab, name="Your name")[1])[1].replace("n", "n9"), text="x")[0])
        self.assertIn("covers it", one.tool("click", tab=tab, element=handle('button "Under"'))[1])
        self.assertTrue(base64.b64decode(one.tool("screenshot", tab=tab)[1]["data"]).startswith(b"\x89PNG"))
        for wrong in ("about:config", "file:///etc/passwd", "luno://terminal", "javascript:alert(1)"):
            self.assertTrue(one.tool("navigate", tab=tab, url=wrong)[0], wrong)
        bad, said = one.tool("click", tab=tab, element=handle('link "Home"'))
        self.assertEqual(json.loads(said)["title"], "News")
        self.assertEqual(json.loads(one.tool("go_back", tab=tab)[1])["title"], "Quiet shop")
        bad, said = one.tool("open_tab", url=f"http://pictures.test:{self.server.server_port}/frame")
        self.assertEqual(json.loads(said)["title"], "Frame")
        self.assertFalse(one.tool("close_tab", tab=json.loads(said)["tab"])[0])

        self.assertIn("Test assistant can use luno", self.js("return document.querySelector('#luno-ai-pill span').textContent"))
        # It was allowed in this Space only, and not while the Space is locked.
        self.js("const Z = gZenWorkspaces, id = Z.activeWorkspace; await Z.changeWorkspaceWithID(Z.getWorkspaces().find(s => s.uuid != id).uuid)")
        self.open(f"http://news.test:{self.server.server_port}/")
        self.assertEqual([t["url"] for t in json.loads(one.tool("list_tabs")[1])], [url])
        self.js("const Z = gZenWorkspaces; Z.testLock = Z.isSpaceLocked; Z.isSpaceLocked = () => true")
        self.assertEqual(one.tool("list_tabs")[1], "[]")
        self.assertTrue(one.tool("get_text", tab=tab)[0])
        self.assertTrue(one.tool("open_tab", url=url)[0])
        self.js("const Z = gZenWorkspaces; Z.isSpaceLocked = Z.testLock; delete Z.testLock")
        log = self.js(ai + "return L.log")
        self.assertIn({"who": "Test assistant", "tool": "browser_click", "where": "news.test", "ok": True}, [{k: e[k] for k in ("who", "tool", "where", "ok")} for e in log])
        self.assertNotIn("Grace", json.dumps(log))
        self.js("document.querySelector('#luno-ai-pill button:last-child').click()")
        self.assertEqual(one.process.wait(10), 0)
        self.assertTrue(self.until("return !document.getElementById('luno-ai-pill')"))

        two = self.assistant(2, checked=False)  # may look, everywhere
        tabs = json.loads(two.tool("list_tabs")[1])
        self.assertEqual(len(tabs), 2)
        self.assertIn("Quiet shop", two.tool("get_text", tab=tab)[1])
        self.assertEqual(two.tool("reload", tab=tab), (True, "The person allowed looking only."))
        three = self.assistant(1)
        self.assertTrue(three.tool("list_tabs")[0])
        self.js("Services.prefs.setBoolPref('luno.ai.enabled', false)")
        self.assertEqual(two.process.wait(10), 0)
        self.assertTrue(self.until("return !(await IOUtils.exists(args[0]))", file))
        self.js("const Z = gZenWorkspaces; await Z.removeWorkspace(Z.getWorkspaces().find(s => s.name == 'Other').uuid)")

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

    def test_names_in_search(self):
        """luno's own features are found by their names and by what they do, and stay away from other words."""
        found = """
          gURLBar.focus(); gURLBar.search(args[0]);
          await gURLBar.lastQueryContextPromise; await new Promise(r => setTimeout(r, 400));
          const texts = [...gURLBar.view.panel.querySelectorAll('.urlbarView-row')].map(r => r.textContent.trim());
          gURLBar.view.close(); gURLBar.handleRevert(); return texts;"""
        for word, name in (("lull", "Lull"), ("quiet break", "Lull"), ("halo", "Halo"), ("keepsake", "Keepsake"), ("clipboard", "Keepsake"), ("aide", "Aide")):
            self.assertTrue(any(name in text for text in self.js(found, word)), word)
        self.assertFalse(any("Lull" in text for text in self.js(found, "lakes")))

    def test_folder_and_space_icons(self):
        """A folder and a Space take an icon or an emoji from the picker; the emoji can take the Space's colour."""
        pick = """
          const panel = document.getElementById('PanelUI-zen-emojis-picker');
          await new Promise(r => { panel.addEventListener('popupshown', r, { once: true }); open(); });
          panel.querySelector(args[0]).doCommand();
          await new Promise(r => { panel.addEventListener('popuphidden', r, { once: true }); panel.hidePopup(); }); """
        self.js("window.lunoTestFolder = gZenFolders.createFolder([gBrowser.addTrustedTab('about:blank')], { label: 'Trips' })")
        try:
            folder = "const open = () => gZenFolders.changeFolderUserIcon(lunoTestFolder); " + pick + "return lunoTestFolder.iconURL"
            self.assertEqual(self.js(folder, "[icon='map.svg']"), "chrome://browser/skin/zen-icons/selectable/map.svg")
            self.assertTrue(self.js(folder, ".zen-emojis-picker-emoji[label='🌊']").startswith("data:image/svg+xml;base64,"))
            shown = "return getComputedStyle(lunoTestFolder.icon.querySelector('image')).filter"
            self.assertIn("#luno-tint", self.js(shown))
            self.js("""const panel = document.getElementById('PanelUI-zen-emojis-picker'), box = panel.querySelector('#luno-emoji-tint input');
              await new Promise(r => { panel.addEventListener('popupshown', r, { once: true }); gZenFolders.changeFolderUserIcon(lunoTestFolder); });
              box.click(); panel.hidePopup();""")
            self.assertEqual(self.js(shown), "none")
            space = "const open = () => gZenWorkspaces.changeWorkspaceIcon(); " + pick + "await new Promise(r => setTimeout(r, 300)); return gZenWorkspaces.getActiveWorkspace().icon"
            self.assertEqual(self.js(space, ".zen-emojis-picker-emoji[label='🌊']"), "🌊")
            self.assertTrue(self.js(space, "[icon='leaf.svg']").endswith("/leaf.svg"))
        finally:
            self.js("Services.prefs.clearUserPref('luno.emoji.tint'); await lunoTestFolder.delete(); delete window.lunoTestFolder")

    def test_break(self):
        self.js("document.getElementById('cmd_lunoBreak').doCommand()")
        inside = "const page = gBrowser.selectedBrowser.contentDocument; "
        self.assertTrue(self.until("return gBrowser.currentURI.spec == 'about:break' && !!gBrowser.selectedBrowser.contentDocument?.querySelector('#sounds button')"))
        self.assertEqual(self.js("return gURLBar.value"), "luno://lull")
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
        self.assertEqual(self.js(inside + "return page.querySelector('#say').textContent"), "Lull")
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
