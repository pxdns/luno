"""Temporary: the Windows tray and Halo, without the rest."""
import glob
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import smoke  # noqa: E402
os.makedirs(sys.argv[1], exist_ok=True)
b = smoke.Browser(glob.glob("fork/out/*/luno.exe")[0], {"zen.welcome-screen.seen": True}, size=(1280, 800), args=smoke.START)
print("the state:")
time.sleep(4)
bad = 0
for check in (smoke.island, smoke.tray):
    try:
        print("ok", check(b, sys.argv[1]))
    except Exception as e:
        bad = 1
        print("Error", check.__name__, repr(e))
b.close()
sys.exit(bad)
