import hashlib, os, pathlib, sqlite3, subprocess, sys, tempfile
import real_chrome as r
os.makedirs(sys.argv[2], exist_ok=True)
if r.MAC: r.allow_keychain(sys.argv[1])
made = pathlib.Path(tempfile.mkdtemp()) / "chrome"
p = r.chrome(made, "first"); seen = r.answer(p); p.wait(30)
import json
print("os_crypt:", {k: (len(v) if isinstance(v, str) else v) for k, v in json.load(open(made / "Local State")).get("os_crypt", {}).items()})
blob = sqlite3.connect(made / "Default" / "Login Data").execute("SELECT password_value FROM logins").fetchone()[0]
print("prefix", blob[:3], "length", len(blob))
if r.MAC:
    print("items:", [l.strip() for l in subprocess.run(["security", "dump-keychain"], capture_output=True, text=True).stdout.splitlines() if "svce" in l or "acct" in l or "keychain:" in l])
    mine = subprocess.run(["security", "find-generic-password", "-s", "Chrome Safe Storage", "-w"], capture_output=True, text=True)
    print("own key length", len(mine.stdout.strip()), mine.stderr[:200])
    for name, word in (("mine", mine.stdout.strip()), ("mock", "mock_password"), ("empty", ""), ("peanuts", "peanuts")):
        for rounds in (1003, 1):
            key = hashlib.pbkdf2_hmac("sha1", word.encode(), b"saltysalt", rounds, 16).hex()
            o = subprocess.run(["openssl", "enc", "-d", "-aes-128-cbc", "-K", key, "-iv", "20" * 16], input=blob[3:], capture_output=True)
            print(name, rounds, o.returncode, o.stdout[-20:] if not o.returncode else "")
