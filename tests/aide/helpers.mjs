// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

// A computer for Aide under Node, and a stand-in for a provider that says what a test tells it to.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const real = globalThis.fetch;
globalThis.fetch = async (address, options) => {
  const url = new URL(address);
  return url.protocol == "file:" ? new Response(await fs.readFile(url)) : real(address, options);
};

export const disk = (root, home) => ({
  root, home,
  join: path.join,
  relative: path.relative,
  absolute: p => path.resolve(root, p),
  within: (folder, p) => !path.relative(folder, p).startsWith("..") && !path.isAbsolute(path.relative(folder, p)),
  read: async p => new Uint8Array(await fs.readFile(p)),
  write: async (p, text) => {
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, text);
  },
  stat: async p => {
    const is = await fs.stat(p).catch(() => null);
    return is && { kind: is.isDirectory() ? "folder" : "file", size: is.size, time: is.mtimeMs };
  },
  list: async p => (await fs.readdir(p, { withFileTypes: true })).map(e => ({ name: e.name, kind: e.isDirectory() ? "folder" : "file" })),
});

export const shell = root => ({
  name: "sh", system: "Linux",
  run: (command, { signal, heard }) => new Promise(done => {
    const child = spawn("sh", ["-c", command], { cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    signal.addEventListener("abort", () => { try { process.kill(-child.pid, "SIGKILL"); } catch (e) {} }, { once: true });
    child.stdout.on("data", d => heard(String(d)));
    child.stderr.on("data", d => heard(String(d)));
    child.on("close", done);
  }),
});

/** Answers in the provider's own form. script: a list of { text, think, calls: [[name, args]], status, body } or functions of the request. */
export async function provider(script) {
  const seen = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const part of request) {
      body += part;
    }
    if (request.url.endsWith("/models")) {
      response.end(JSON.stringify({ data: [{ id: "stand-in" }] }));
      return;
    }
    const asked = { url: request.url, headers: request.headers, body: JSON.parse(body) };
    seen.push(asked);
    let say = script.shift() ?? { text: "The script is over." };
    say = typeof say == "function" ? await say(asked) : say;
    if (say.status) {
      response.writeHead(say.status, { "Retry-After": "0.01" });
      response.end(say.body ?? "");
      return;
    }
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = data => response.write(`data: ${JSON.stringify(data)}\r\n\r\n`);
    const calls = (say.calls ?? []).map(([name, args], i) => ({ id: `c${seen.length}_${i}`, name, args: typeof args == "string" ? args : JSON.stringify(args) }));
    const pieces = (say.text ?? "").match(/[\s\S]{1,5}/g) ?? [];
    if (request.url.includes("/messages")) {
      send({ type: "message_start", message: { usage: { input_tokens: 10, cache_read_input_tokens: 5 } } });
      send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
      pieces.forEach(text => send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }));
      calls.forEach((c, i) => {
        send({ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id: c.id, name: c.name, input: {} } });
        c.args.match(/[\s\S]{1,9}/g).forEach(partial_json => send({ type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json } }));
      });
      send({ type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 7 } });
    } else if (request.url.includes("/responses")) {
      pieces.forEach(delta => send({ type: "response.output_text.delta", delta }));
      send({ type: "response.output_item.done", item: { type: "reasoning", summary: [], encrypted_content: "secret-thought" } });
      calls.forEach(c => send({ type: "response.output_item.done", item: { type: "function_call", call_id: c.id, name: c.name, arguments: c.args } }));
      send({ type: "response.completed", response: { usage: { total_tokens: 22 } } });
    } else if (request.url.includes(":streamGenerateContent")) {
      pieces.forEach(text => send({ candidates: [{ content: { parts: [{ text }] } }] }));
      send({ candidates: [{ content: { parts: calls.map(c => ({ functionCall: { name: c.name, args: JSON.parse(c.args) }, thoughtSignature: "mark" })) } }], usageMetadata: { totalTokenCount: 22 } });
    } else {
      if (say.think) {
        send({ choices: [{ delta: { reasoning_content: say.think } }] });
      }
      pieces.forEach(content => send({ choices: [{ delta: { content } }] }));
      calls.forEach((c, index) => {
        send({ choices: [{ delta: { tool_calls: [{ index, id: c.id, function: { name: c.name, arguments: "" } }] } }] });
        c.args.match(/[\s\S]{1,9}/g).forEach(piece => send({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: piece } }] } }] }));
      });
      send({ choices: [{ delta: {}, finish_reason: calls.length ? "tool_calls" : "stop" }] });
      send({ choices: [], usage: { total_tokens: say.used ?? 22 } });
      response.write("data: [DONE]\n\n");
    }
    response.end();
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return { seen, script, base: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() };
}

/** Starts programs that are talked with, as luno does through its launcher. */
export async function start({ shell: command, program, args }, { folder, env, signal, heard, erred = () => {} }) {
  const [file, ...rest] = command === undefined ? [program, ...args] : ["sh", "-c", command];
  const child = spawn(file, rest, { cwd: folder, env: { ...process.env, ...env }, detached: true, stdio: "pipe" });
  child.stdin.on("error", () => {});
  child.stdout.on("data", d => heard(String(d)));
  child.stderr.on("data", d => erred(String(d)));
  const ended = new Promise((done, stop) => {
    child.on("error", stop);
    child.on("close", done);
  });
  signal.addEventListener("abort", () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (e) {}
  });
  return { write: text => command === undefined ? child.stdin.write(text) : child.stdin.end(text), ended };
}

export function chats() {
  const kept = new Map();
  return {
    kept,
    list: async () => [...kept.values()].map(one => one.about),
    read: async id => JSON.parse(kept.get(id).chat),
    write: async (about, chat) => { kept.set(about.id, { about, chat: JSON.stringify(chat) }); },
    remove: async id => { kept.delete(id); },
  };
}
