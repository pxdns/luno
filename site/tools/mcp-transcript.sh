#!/usr/bin/env bash
# Real output of `luno mcp` for the website. Usage: site/tools/mcp-transcript.sh > site/assets/mcp-transcript.txt
set -euo pipefail
bin=${1:-./target/debug/luno}
run() { # grant, json-lines...
  g=$1; shift
  echo "\$ luno mcp --grant $g"
  for l in "$@"; do echo "> $l"; done
  printf '%s\n' '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{}}' "$@" | "$bin" mcp --grant "$g" 2>/dev/null | tail -n +2 | python3 -c '
import sys, json
for l in sys.stdin:
    l = l.strip()
    if not l.startswith("{"): continue
    d = json.loads(l)
    if "tools" in d.get("result", {}):
        names = [t["name"] for t in d["result"]["tools"]]
        print("< %d tools: %s" % (len(names), ", ".join(names)))
    else:
        print("< " + json.dumps(d, separators=(",", ":"))[:240])
'
  echo
}
run read '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"browser_click","arguments":{"tab":1,"element":"n1"}}}'
run interact '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
