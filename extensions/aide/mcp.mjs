/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * A client for MCP servers (modelcontextprotocol.io): programs on this computer, over their input and
 * output, and servers on the web, over "streamable HTTP". Only their tools are used.
 */

import { events } from "./api.mjs";

const VERSION = "2025-06-18";
const MOST_TEXT = 60_000;
const local = url => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);

/** A program: one message in each line. */
function overPipes(is, host, folder, got, gone) {
  let rest = "";
  let said = "";
  const stop = new AbortController();
  const child = host.start({ program: is.command, args: is.args }, {
    folder, env: is.env, signal: stop.signal,
    heard(text) {
      rest += text;
      const lines = rest.split("\n");
      rest = lines.pop();
      for (const line of lines) {
        try {
          [JSON.parse(line)].flat().forEach(got);
        } catch (e) {} // some greet in words first
      }
    },
    erred: text => { said = (said + text).slice(-2000); },
  });
  child.then(({ ended }) => ended).then(code => gone(`It ended${code ? ` (${code})` : ""}.${said.trim() ? ` It said: ${said.trim().slice(-400)}` : ""}`), e => gone(e.message));
  return {
    send: async message => (await child).write(`${JSON.stringify(message)}\n`),
    end: () => stop.abort(),
  };
}

/** A server on the web: each message is a request, whose answer may come as a stream. */
function overWeb(is, got) {
  if (!is.url.startsWith("https://") && !local(is.url)) {
    throw new Error("Its address has to start with https://, or be on this computer.");
  }
  const stop = new AbortController();
  let session = null;
  let version = null;
  const headers = () => ({ ...is.headers, ...(session && { "Mcp-Session-Id": session }), ...(version && { "MCP-Protocol-Version": version }) });
  const ask = (method, body) => fetch(is.url, {
    method, body, signal: stop.signal, credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", // the key goes nowhere else
    headers: { ...headers(), ...(body && { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }) },
  });
  return {
    agreed: is => { version = is; },
    async send(message) {
      const response = await ask("POST", JSON.stringify(message));
      session = response.headers.get("mcp-session-id") ?? session;
      if (response.status == 401 || response.status == 403) {
        throw new Error("It wants a key, or for you to sign in. Aide can send a key, but cannot sign in for you yet.");
      }
      if (!response.ok) {
        throw new Error(`It answered with an error (${response.status}).`);
      }
      if (message.id === undefined || response.status == 202) {
        return;
      }
      if (response.headers.get("content-type")?.includes("text/event-stream")) {
        for await (const data of events(response)) {
          [JSON.parse(data)].flat().forEach(got);
        }
      } else {
        [await response.json()].flat().forEach(got);
      }
    },
    end() {
      const last = session && fetch(is.url, { method: "DELETE", headers: headers(), credentials: "omit", redirect: "error", keepalive: true }).catch(() => {});
      stop.abort();
      return last;
    },
  };
}

export class Server {
  tools = [];
  state = "starting"; // then "on" or "off"
  problem = "";
  #next = 1;
  #waiting = new Map();

  constructor(is, host, folder) {
    this.is = is;
    this.name = is.name;
    this.ready = this.#start(host, folder).then(() => { this.state = "on"; }, e => {
      this.end(e.message);
    });
  }

  async #start(host, folder) {
    if (this.is.old) {
      throw new Error("It uses the old way (SSE), which Aide does not speak. Many servers have a newer address, often ending in /mcp.");
    }
    if (this.is.command && !host.start) {
      throw new Error("It is a program, and Chrome does not let extensions start programs. It works in luno.");
    }
    const got = message => this.#got(message);
    this.line = this.is.url ? overWeb(this.is, got) : overPipes(this.is, host, folder, got, why => this.end(why));
    const hello = await this.request("initialize", { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "Aide", version: "1" } }, { late: 60_000 }); // npx may have to download it first
    this.line.agreed?.(hello.protocolVersion);
    this.told = String(hello.instructions ?? "").slice(0, 2000);
    await this.line.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    await this.#list();
  }

  async #list() {
    const all = [];
    for (let cursor, page = 0; page < 20; page++) {
      const { tools = [], nextCursor } = await this.request("tools/list", cursor ? { cursor } : {}, { late: 30_000 });
      all.push(...tools);
      if (!(cursor = nextCursor)) {
        break;
      }
    }
    this.tools = all.filter(tool => typeof tool?.name == "string");
  }

  #got(message) {
    if (message.method) {
      if (message.id !== undefined) { // it asks us; only a sign of life is given
        this.line.send({ jsonrpc: "2.0", id: message.id, ...(message.method == "ping" ? { result: {} } : { error: { code: -32601, message: "Not supported" } }) }).catch(() => {});
      } else if (message.method == "notifications/tools/list_changed" && this.state == "on") {
        this.#list().catch(console.error);
      } else if (message.method == "notifications/progress") {
        this.#waiting.get(message.params?.progressToken)?.told?.(String(message.params.message ?? ""));
      }
      return;
    }
    const mine = this.#waiting.get(message.id);
    if (message.error) {
      mine?.stop(new Error(String(message.error.message ?? "It gave an error.").slice(0, 1000)));
    } else {
      mine?.done(message.result ?? {});
    }
  }

  request(method, params, { signal, late, told } = {}) {
    if (this.state == "off") {
      return Promise.reject(new Error(this.problem));
    }
    const id = this.#next++;
    const end = AbortSignal.any([signal, late && AbortSignal.timeout(late)].filter(Boolean));
    return new Promise((done, stop) => {
      const left = () => {
        this.line.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } }).catch(() => {});
        stop(signal?.aborted ? signal.reason : new Error(`It did not answer within ${late / 1000} s.`));
      };
      end.addEventListener("abort", left, { once: true });
      this.#waiting.set(id, { done, stop, told });
      this.line.send({ jsonrpc: "2.0", id, method, params: { ...params, ...(told && { _meta: { progressToken: id } }) } }).catch(e => stop(e instanceof TypeError ? new Error("It cannot be reached.") : e));
    }).finally(() => this.#waiting.delete(id));
  }

  /** { text, pictures, bad } */
  async call(name, args, { signal, told }) {
    const { content = [], structuredContent, isError } = await this.request("tools/call", { name, arguments: args }, { signal, told });
    const pictures = content.filter(part => part.type == "image" && /^image\/(png|jpeg|gif|webp)$/.test(part.mimeType)).map(({ mimeType, data }) => ({ type: "image", mimeType, data }));
    let text = content.map(part => part.type == "text" ? part.text : part.type == "resource" ? part.resource?.text ?? `[a file: ${part.resource?.uri}]` : part.type == "resource_link" ? `${part.name ?? ""} ${part.uri}` : part.type == "image" ? "" : `[${part.type}]`).filter(Boolean).join("\n");
    text ||= structuredContent ? JSON.stringify(structuredContent, null, 1) : pictures.length ? "A picture." : "(nothing)";
    return { text: text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}\n[cut short]` : text, bad: isError === true, outside: true, ...(pictures.length && { pictures }) };
  }

  end(why = "It was stopped.") {
    if (this.state == "off") {
      return;
    }
    this.state = "off";
    this.problem = why;
    this.tools = [];
    this.#waiting.forEach(({ stop }) => stop(new Error(why)));
    this.line?.end();
  }
}

const safe = name => name.replace(/[^\w-]/g, "_");

/** The servers' tools by the names the model knows them by: mcp__server__tool. */
export function toolsOf(servers, heavy) {
  const all = {};
  for (const server of servers) {
    for (const tool of server.tools) {
      const name = `mcp__${safe(server.name)}__${safe(tool.name)}`.slice(0, 64);
      const words = String(tool.title ?? tool.annotations?.title ?? tool.name).slice(0, 80);
      all[name] = {
        about: `${String(tool.description ?? "").slice(0, 2000)}\n(From the MCP server ${server.name}.)`,
        schema: tool.inputSchema?.type == "object" ? tool.inputSchema : { type: "object", properties: {} },
        title: () => `${server.name}: ${words}`,
        asks: args => ({ kind: "tool", site: `the MCP server ${server.name}`, detail: Object.keys(args).length ? JSON.stringify(args, null, 1).slice(0, 4000) : "", always: "Yes, and do not ask about this tool again in this chat", rule: `mcp ${server.name} ${tool.name}`, heavy: heavy.test(`${tool.name} ${words}`.replace(/[_-]|(?<=[a-z])(?=[A-Z])/g, " ")) }),
        run: (args, how) => server.call(tool.name, args, how),
      };
    }
  }
  return all;
}
