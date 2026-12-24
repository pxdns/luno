"""Aide in the built luno: its panel and its terminal, with real tabs, files and commands.

Only the model is a stand-in: a small server on this computer that answers as an OpenAI-like provider does.
"""
import http.server
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time

from test_browser import LUNO, Luno as Base


class Model(http.server.BaseHTTPRequestHandler):
    script = []  # (words, [(tool, arguments)…]), next first
    asked = []

    def do_GET(self):
        self.answer(json.dumps({"data": [{"id": "stand-in-large"}, {"id": "stand-in-small"}]}), "application/json")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Model.asked.append((self.headers["Authorization"], body))
        words, calls = Model.script.pop(0) if Model.script else ("There is nothing left to say.", [])
        if callable(calls):
            calls = calls(body)
        parts = [{"choices": [{"delta": {"content": words[i:i + 7]}}]} for i in range(0, len(words), 7)]
        for i, (name, arguments) in enumerate(calls):
            parts.append({"choices": [{"delta": {"tool_calls": [{"index": i, "id": f"c{len(Model.asked)}{i}", "function": {"name": name, "arguments": json.dumps(arguments)}}]}}]})
        parts.append({"choices": [], "usage": {"total_tokens": 1000}})
        self.answer("".join(f"data: {json.dumps(p)}\n\n" for p in parts) + "data: [DONE]\n\n", "text/event-stream")

    def answer(self, text, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(text.encode())

    def log_message(self, *args):
        pass


PANEL = "const w = document.querySelector('#luno-aide browser')?.contentWindow; const d = w?.document; const $ = id => d.getElementById(id); "


class Aide(Base):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.model = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Model)
        threading.Thread(target=cls.model.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.model.shutdown()
        super().tearDownClass()

    def setUp(self):
        Model.script, Model.asked = [], []
        self.folder = os.path.realpath(tempfile.mkdtemp(prefix="aide-work-"))
        self.addCleanup(shutil.rmtree, self.folder)
        self.js("""const { LunoAide } = ChromeUtils.importESModule("resource:///modules/LunoAide.sys.mjs"); await LunoAide.load();
          for (const key of Object.keys(LunoAide.settings)) delete LunoAide.settings[key]; LunoAide.settings.accounts = []; await LunoAide.save();""")

    def shot(self, name):
        if os.environ.get("LUNO_SHOTS"):
            time.sleep(0.5)
            self.browser.shot(os.path.join(os.environ["LUNO_SHOTS"], name + ".png"))

    def panel(self):
        self.js("document.getElementById('cmd_lunoAide').doCommand()")
        self.addCleanup(self.js, "document.getElementById('luno-aide')?.remove(); document.getElementById('luno-aide-splitter')?.remove()")
        self.assertTrue(self.until(PANEL + "return !!w?.aide"))

    def write(self, words):
        self.js(PANEL + "$('words').value = args[0]; $('write').requestSubmit()", words)

    def press(self, label):
        """Clicks the button of that name in Aide's question."""
        find = "[...$('ask').querySelectorAll('button')].find(b => b.textContent == args[0])"
        self.assertTrue(self.until(PANEL + f"return !$('ask').hidden && !!{find}", label), label)
        self.js(PANEL + find + ".click()", label)

    def test_panel(self):
        port = self.model.server_port
        self.open(f"http://news.test:{self.server.server_port}/shop")
        self.panel()
        self.assertIn("Bring your own model", self.js(PANEL + "return $('chat').textContent"))
        self.shot("aide-start")

        # two accounts with the same provider, each with a name and a section of its own
        self.js(PANEL + "$('setup').click()")
        for key in ("one", "two"):
            self.js(PANEL + "$('settings').hidden && $('setup').click(); $('provider').value = 'nvidia'; $('provider').dispatchEvent(new w.Event('input'))")
            self.js(PANEL + "$('providers').querySelector('button').click()")
            if key == "two":
                self.shot("aide-add")
            self.js(PANEL + "$('key').value = args[0]; $('add').requestSubmit()", key)
            self.assertTrue(self.until(PANEL + "return !$('models').hidden"), self.js(PANEL + "return $('problem').textContent"))
            if key == "one":
                self.js(PANEL + "$('setup').click()")
        self.assertEqual(self.js(PANEL + "return [...$('modellist').querySelectorAll('h2')].map(h => h.textContent)"), ["NVIDIA", "NVIDIA, another account"])
        count = self.js(PANEL + "return [...$('modellist').querySelectorAll('h2')].map(h => { let n = 0; while ((h = h.nextElementSibling)?.localName == 'button') n++; return n; })")
        self.assertEqual(count[0], count[1])
        self.assertGreater(count[0], 10)
        self.shot("aide-models")

        # a server on this computer
        self.js(PANEL + "$('settings').hidden && $('setup').click(); $('provider').value = 'my own'; $('provider').dispatchEvent(new w.Event('input'))")
        self.js(PANEL + "$('providers').querySelector('button').click(); $('asks').querySelector('input').value = args[0]; $('key').value = 'secret-key'; $('add').requestSubmit()", f"http://127.0.0.1:{port}/v1")
        self.assertTrue(self.until(PANEL + "return $('model').textContent == 'stand-in-large, My own server'"), self.js(PANEL + "return [$('model').textContent, $('problem').textContent]"))
        kept = self.js("return IOUtils.readUTF8(PathUtils.join(PathUtils.profileDir, 'luno-aide.json'))")
        self.assertNotIn("secret-key", kept)
        self.js(PANEL + "$('setup').click()")

        self.write("/folder " + self.folder)
        self.press("Yes, work here")
        self.assertTrue(self.until(PANEL + "return $('folder').textContent == args[0]", os.path.basename(self.folder)))

        # it reads the page, fills in the form with the person's yes, and writes a file
        tab = self.js("return ChromeUtils.importESModule('resource:///modules/LunoAgent.sys.mjs').LunoAgent.hands(window).now().tab")
        handle = lambda body, words: next(line.split("[")[-1].rstrip("]").split("]")[0] for m in body["messages"] if m["role"] == "tool" for line in m["content"].splitlines() if words in line and "[n" in line)
        Model.script = [
            ("I will look at the shop.", [("TodoWrite", {"todos": [{"content": "Read the shop", "status": "in_progress"}, {"content": "Fill in the form", "status": "pending"}]}), ("browser_get_accessibility_tree", {"tab": tab})]),
            ("", lambda body: [("browser_type", {"tab": tab, "element": handle(body, 'Your name'), "text": "Sam"})]),
            ("", [("Write", {"file_path": "shop.md", "content": "# Quiet shop\n\nTea for calm evenings.\n"})]),
            ("", [("Bash", {"command": "wc -l shop.md; echo done", "description": "Count the lines"})]),
            ("The shop sells **tea**. I put your name in the form and wrote `shop.md`. I did not order anything.", []),
        ]
        self.write("Fill in my name and write down what they sell")
        self.assertTrue(self.until(PANEL + "return !$('ask').hidden"), self.js(PANEL + "return $('chat').textContent"))
        self.assertIn("news.test", self.js(PANEL + "return $('ask').textContent"))
        self.shot("aide-ask-site")
        self.press("Yes")
        self.assertTrue(self.until(PANEL + "return $('ask').textContent.includes('Write shop.md')"))
        self.assertFalse(os.path.exists(os.path.join(self.folder, "shop.md")))
        self.shot("aide-ask-file")
        self.press("Yes")
        self.assertTrue(self.until(PANEL + "return $('ask').textContent.includes('Count the lines')"))
        self.press("Yes")
        self.assertTrue(self.until(PANEL + "return !w.aide.agent.running && $('chat').textContent.includes('did not order')"), self.js(PANEL + "return $('chat').textContent"))
        self.shot("aide-done")
        with open(os.path.join(self.folder, "shop.md")) as f:
            self.assertIn("Tea for calm", f.read())
        self.assertIn("3 shop.md\ndone", next(m["content"] for m in Model.asked[-1][1]["messages"][::-1] if m["role"] == "tool"))
        self.assertEqual(self.js('return gBrowser.selectedBrowser.currentURI.filePath'), "/shop")
        self.assertEqual(Model.asked[0][0], "Bearer secret-key")
        self.assertNotIn("hunter2", json.dumps(Model.asked))  # the page's password
        self.assertEqual(self.js(PANEL + "return $('chat').querySelectorAll('script, img').length"), 0)

    def ready(self):
        """An account with the stand-in, and the folder."""
        self.js(PANEL + "const { settings } = w.aide.host; settings.accounts.push({ at: 'x', provider: 'own', name: 'Mine', base: args[0], key: 'k' }); settings.choice = { account: 'x', model: 'stand-in-small' }; settings.trusted = [args[1]]; await w.aide.host.work(args[1]); await w.aide.agent.refresh()", f"http://127.0.0.1:{self.model.server_port}/v1", self.folder)

    def test_servers_hooks_and_old_chats(self):
        server = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "aide", "server.py")
        os.mkdir(os.path.join(self.folder, ".claude"))
        with open(os.path.join(self.folder, ".mcp.json"), "w") as f:
            json.dump({"mcpServers": {"sums": {"command": "python3", "args": [server], "env": {"NOTE": "a 'b' $c"}}}}, f)
        with open(os.path.join(self.folder, ".claude", "settings.json"), "w") as f:
            json.dump({"hooks": {
                "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "grep -q secret && { echo Not that one >&2; exit 2; }; exit 0"}]}],
                "PostToolUse": [{"matcher": "mcp__.*", "hooks": [{"type": "command", "command": "cat > \"$CLAUDE_PROJECT_DIR/seen.json\""}]}],
            }}, f)
        self.panel()
        self.ready()
        Model.script = [("", [("mcp__sums__add", {"a": 2, "b": 3})]), ("", [("Bash", {"command": "cat secret"})]), ("It is 5.", [])]
        self.write("Add two and three")
        self.assertTrue(self.until(PANEL + "return $('ask').textContent.includes('Start the MCP server sums')"), self.js(PANEL + "return $('chat').textContent"))
        self.shot("aide-ask-server")
        self.press("Yes")
        self.assertTrue(self.until(PANEL + "return $('ask').textContent.includes('Use these hooks')"))
        self.press("Yes")
        self.assertTrue(self.until(PANEL + "return $('ask').textContent.includes('sums: add')"), self.js(PANEL + "return $('chat').textContent"))
        self.press("Yes")
        self.assertTrue(self.until(PANEL + "return !w.aide.agent.running && $('chat').textContent.includes('It is 5.')"), self.js(PANEL + "return $('chat').textContent"))
        results = [m["content"] for m in Model.asked[-1][1]["messages"] if m["role"] == "tool"]
        self.assertIn(f"5 a 'b' $c {os.path.basename(self.folder)}", results[0])
        self.assertIn("said no: Not that one", results[1])
        with open(os.path.join(self.folder, "seen.json")) as f:
            seen = json.load(f)
        self.assertEqual((seen["tool_name"], seen["tool_input"]), ("mcp__sums__add", {"a": 2, "b": 3}))

        # themes, and what the settings say about all this
        self.js(PANEL + "$('setup').click(); $('tabs').querySelector('[data-tab=servers]').click()")
        self.assertIn("2 tools", self.js(PANEL + "return $('servers').textContent"))
        self.js(PANEL + "$('tabs').querySelector('[data-tab=hooks]').click()")
        self.assertIn("Bash", self.js(PANEL + "return $('hooks').textContent"))
        self.js(PANEL + "$('tabs').querySelector('[data-tab=look]').click(); d.querySelector('input[name=mode][value=dark]').click(); d.querySelector('input[name=theme][value=forest]').click()")
        self.shot("aide-look-luno")
        self.assertEqual(self.js(PANEL + "return w.getComputedStyle(d.documentElement).colorScheme"), "dark")

        # the server ends with the panel, and the chat is there in a new one
        alive = lambda: subprocess.run(["pgrep", "-f", server], stdout=subprocess.PIPE).stdout.split()
        self.assertTrue(alive())
        self.js(PANEL + "await w.aide.agent.keep(); document.getElementById('luno-aide').remove(); document.getElementById('luno-aide-splitter').remove()")
        end = time.time() + 8
        while alive() and time.time() < end:
            time.sleep(0.2)
        self.assertEqual(alive(), [])
        self.js("document.getElementById('cmd_lunoAide').doCommand()")
        self.assertTrue(self.until(PANEL + "return !!w?.aide"))
        self.assertEqual(self.js(PANEL + "return d.documentElement.dataset.theme"), "forest")
        self.js(PANEL + "$('old').click()")
        self.assertTrue(self.until(PANEL + "return $('chatlist').textContent.includes('Add two and three')"))
        self.js(PANEL + "$('chatlist').querySelector('button').click()")
        self.assertTrue(self.until(PANEL + "return $('chat').textContent.includes('It is 5.')"))
        self.shot("aide-reopened")
        Model.script = [("As I said, 5.", [])]
        self.write("Sure?")
        self.assertTrue(self.until(PANEL + "return !w.aide.agent.running && $('chat').textContent.includes('As I said')"), self.js(PANEL + "return $('chat').textContent"))
        self.assertIn("Add two and three", json.dumps(Model.asked[-1][1]["messages"]))

    def test_stop_ends_what_a_command_started(self):
        self.panel()
        self.js(PANEL + "w.aide.host.settings.accounts.push({ at: 'x', provider: 'own', name: 'Mine', base: args[0], key: 'k' }); w.aide.host.settings.choice = { account: 'x', model: 'stand-in' }; await w.aide.host.work(args[1]); await w.aide.agent.refresh()", f"http://127.0.0.1:{self.model.server_port}/v1", self.folder)
        mark = os.path.join(self.folder, "alive")
        Model.script = [("", [("Bash", {"command": "(while true; do date > alive; sleep 0.1; done) & echo begun; sleep 60"})])]
        self.write("run it")
        self.press("Yes")
        self.assertTrue(self.until("return IOUtils.exists(args[0])", mark))
        self.js(PANEL + "$('send').click()")
        self.assertTrue(self.until(PANEL + "return !w.aide.agent.running"))
        time.sleep(0.6)
        os.remove(mark)
        time.sleep(0.6)
        self.assertFalse(os.path.exists(mark))

    def test_paths(self):
        os.symlink("/etc", os.path.join(self.folder, "away"))
        place = lambda p: self.js("return ChromeUtils.importESModule('resource:///modules/LunoAide.sys.mjs').place(args[0], args[1])", self.folder, p)
        self.assertEqual(place("a/../b/./c.txt"), self.folder + "/b/c.txt")
        self.assertEqual(place("../../../../etc/passwd"), "/etc/passwd")
        self.assertEqual(place("away/hostname"), os.path.realpath("/etc/hostname"))  # so it counts as outside
        self.assertEqual(place("~/x"), os.environ["HOME"] + "/x")

    # ---- in the terminal ----

    def screen(self):
        return self.js("const t = gBrowser.selectedBrowser.contentWindow.wrappedJSObject?.term ?? gBrowser.selectedBrowser.contentWindow.term; const b = t.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join('\\n').trimEnd()")

    def sees(self, words, seconds=20):
        end = time.time() + seconds
        while words not in (now := self.screen()) and time.time() < end:
            time.sleep(0.2)
        self.assertIn(words, now)

    def keys(self, text):
        self.js("gBrowser.selectedBrowser.contentWindow.term.input(args[0])", text)

    def test_terminal(self):
        self.js("""const { LunoAide } = ChromeUtils.importESModule("resource:///modules/LunoAide.sys.mjs");
          LunoAide.settings.accounts.push({ at: 'x', provider: 'own', name: 'Mine', base: args[0], key: 'k' }); LunoAide.settings.choice = { account: 'x', model: 'stand-in-small' };""", f"http://127.0.0.1:{self.model.server_port}/v1")
        self.js("document.getElementById('cmd_lunoNewTerminal').doCommand(); (window.testTabs ??= []).push(gBrowser.selectedTab)")
        self.addCleanup(self.js, "for (const t of window.testTabs?.splice(0) ?? []) if (t.isConnected) gBrowser.removeTab(t, { animate: false })")
        self.assertTrue(self.until("return !!gBrowser.selectedBrowser.contentWindow?.term"))
        time.sleep(1)
        self.keys(f"cd {self.folder} && {LUNO} aide\r")
        self.sees("Do you trust what is in this folder?")
        self.keys("\r")
        self.sees("/help shows what you can type")
        self.shot("aide-terminal-start")
        Model.script = [
            ("Making it.", [("Write", {"file_path": "hello.py", "content": "print('hello from Aide')\n"})]),
            ("", [("Bash", {"command": "python3 hello.py", "description": "Run it"})]),
            ("## Done\n\n- `hello.py` prints **hello**\n- ran it once", []),
        ]
        self.keys("Make a hello script")
        self.keys("\r")
        self.sees("+ print('hello from Aide')")
        self.shot("aide-terminal-ask")
        self.keys("1")
        self.sees("Run: Run it")
        self.keys("\r")
        self.sees("• hello.py prints hello")
        self.assertIn("hello from Aide", self.screen())
        self.shot("aide-terminal-done")
        with open(os.path.join(self.folder, "hello.py")) as f:
            self.assertEqual(f.read(), "print('hello from Aide')\n")
        self.keys("\x1b[Z")
        self.sees("Accept edits (Shift+Tab)")
        self.keys("/model\r")
        self.sees("Search:")
        self.shot("aide-terminal-models")
        self.keys("large")
        self.sees("› stand-in-large")
        self.keys("\r")
        self.sees("Now with stand-in-large, Mine.")
        self.keys("/effort\r")
        self.sees("How hard stand-in-large thinks")
        self.shot("aide-terminal-effort")
        self.keys("\x1b[B\x1b[B\r")
        self.sees("effort low")
        self.keys("/effort high\r")
        self.sees("effort high")
        self.keys("/new\r")
        self.sees("A new chat.")
        self.keys("/resume\r")
        self.sees("Go on with which chat?")
        self.shot("aide-terminal-resume")
        self.keys("\r")
        self.sees("• hello.py prints hello")
        self.keys("/mcp\r")
        self.sees("None yet. Add one with")
        self.keys("/exit\r")
        self.assertTrue(self.until("return !gBrowser.selectedBrowser.contentWindow.aide || gBrowser.selectedBrowser.contentWindow.aide.closed"))
        self.keys("echo back-$((40+2))\r")  # the shell is still there
        self.sees("back-42")


for name in dir(Base):  # only its helpers are wanted here
    if name.startswith("test_"):
        setattr(Aide, name, None)
del Base


def load_tests(loader, tests, pattern):
    import unittest
    return unittest.TestSuite(Aide(name) for name in ("test_panel", "test_servers_hooks_and_old_chats", "test_stop_ends_what_a_command_started", "test_paths", "test_terminal"))
