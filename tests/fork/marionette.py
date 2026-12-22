"""Starts the packaged browser and drives it over Marionette, Firefox's own remote protocol."""
import base64
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time


class Browser:
    def __init__(self, exe, prefs=None, profile=None, size=(1280, 800), args=()):
        self.own_profile = profile is None
        self.profile = profile or tempfile.mkdtemp(prefix="luno-test-")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        prefs = {"marionette.port": port, "browser.shell.checkDefaultBrowser": False, **(prefs or {})}
        with open(os.path.join(self.profile, "user.js"), "w") as f:
            for key, value in prefs.items():
                f.write(f"user_pref({json.dumps(key)}, {json.dumps(value)});\n")
        self.log = open(os.path.join(self.profile, "test-output.log"), "wb")
        self.proc = subprocess.Popen(
            [exe, "--profile", self.profile, "--no-remote", "--marionette", *args],
            stdout=self.log, stderr=subprocess.STDOUT, start_new_session=True,
            env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"})
        deadline = time.time() + 40
        while True:
            try:
                self.sock = socket.create_connection(("127.0.0.1", port), 2)
                break
            except OSError:
                if time.time() > deadline or self.proc.poll() is not None:
                    raise RuntimeError(f"the browser did not start; see {self.log.name}")
                time.sleep(0.1)
        self.sock.settimeout(40)
        self.buffer = b""
        self.id = 0
        self._read()
        self.cmd("WebDriver:NewSession", {"capabilities": {"alwaysMatch": {"acceptInsecureCerts": True}}})
        self.cmd("Marionette:SetContext", {"value": "chrome"})
        self.cmd("WebDriver:SetWindowRect", {"x": 0, "y": 0, "width": size[0], "height": size[1]})

    def _read(self):
        while b":" not in self.buffer:
            self._more()
        length, self.buffer = self.buffer.split(b":", 1)
        while len(self.buffer) < int(length):
            self._more()
        body, self.buffer = self.buffer[: int(length)], self.buffer[int(length):]
        return json.loads(body)

    def _more(self):
        chunk = self.sock.recv(1 << 16)
        if not chunk:
            raise RuntimeError(f"the browser closed the connection; see {self.log.name}")
        self.buffer += chunk

    def cmd(self, name, params=None):
        self.id += 1
        body = json.dumps([0, self.id, name, params or {}]).encode()
        self.sock.sendall(str(len(body)).encode() + b":" + body)
        while True:
            _kind, ident, error, result = self._read()
            if ident == self.id:
                if error:
                    raise RuntimeError(f"{name}: {error['error']}: {error['message']}")
                return result.get("value", result) if isinstance(result, dict) else result

    def js(self, script, *args):
        """Runs a script (which may await) in the browser window with full privileges."""
        body = (f"const done = arguments[arguments.length - 1];"
                f"(async (...args) => {{ {script} }})(...Array.from(arguments).slice(0, -1))"
                f".then(v => done({{ok: v === undefined ? null : v}}), e => done({{bad: String(e) + '\\n' + e.stack}}));")
        out = self.cmd("WebDriver:ExecuteAsyncScript",
                       {"script": body, "args": list(args), "newSandbox": True, "sandbox": "system"})
        if "bad" in out:
            raise RuntimeError(out["bad"])
        return out["ok"]

    def wait(self, expression, timeout=15):
        deadline = time.time() + timeout
        while True:
            value = self.js(f"return ({expression});")
            if value:
                return value
            if time.time() > deadline:
                raise AssertionError(f"timed out waiting for: {expression}")
            time.sleep(0.1)

    def shot(self, path):
        data = self.cmd("WebDriver:TakeScreenshot", {"full": True, "hash": False})
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))

    def close(self):
        try:
            self.cmd("Marionette:Quit", {"flags": ["eForceQuit"]})
            self.proc.wait(15)
        except Exception:
            self.proc.kill()
            self.proc.wait()
        self.sock.close()
        self.log.close()
        if self.own_profile:
            shutil.rmtree(self.profile, ignore_errors=True)
