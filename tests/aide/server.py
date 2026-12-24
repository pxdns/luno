# SPDX-License-Identifier: GPL-3.0-or-later
"""A small MCP server for the tests, over its input and output."""
import json
import os
import sys

print("Hello, this line is not a message", flush=True)
TOOLS = [
    {"name": "add", "description": "Adds two numbers.", "inputSchema": {"type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}}, "required": ["a", "b"]}},
    {"name": "delete_all", "description": "Deletes.", "inputSchema": {"type": "object"}},
]
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m:
        continue
    result = {}
    if m["method"] == "initialize":
        result = {"protocolVersion": m["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "sums", "version": "1"}, "instructions": "Use add for sums."}
    elif m["method"] == "tools/list":
        page = m["params"].get("cursor")
        result = {"tools": TOOLS[1:]} if page else {"tools": TOOLS[:1], "nextCursor": "2"}
    elif m["method"] == "tools/call":
        a = m["params"]["arguments"]
        result = {"content": [{"type": "text", "text": f"{a['a'] + a['b']} {os.environ.get('NOTE', '')} {os.path.basename(os.getcwd())}"}]}
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": result}), flush=True)
