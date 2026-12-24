/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** Talks to a model through the chat interface that NVIDIA's hosted models use (the OpenAI one). */

export const NVIDIA = "https://integrate.api.nvidia.com/v1";

/** Models that can use tools, newest first: name, whether they see pictures, and how much they can read and write. */
export const MODELS = {
  "nvidia/nemotron-3.5-super-vl-120b-a12b": { name: "Nemotron 3.5 Super VL", sees: true, reads: 1048576, writes: 8192, echo: true },
  "minimaxai/minimax-m3.1-flash": { name: "MiniMax M3.1 Flash", sees: true, reads: 262144, writes: 32768, echo: true },
  "stepfun-ai/step-5-preview": { name: "Step 5 Preview", sees: true, reads: 1048576, writes: 32768, echo: true },
  "deepseek-ai/deepseek-v4.1-flash": { name: "DeepSeek V4.1 Flash", sees: true, reads: 1000000, writes: 32768, echo: true },
  "z-ai/glm-5.3-flash": { name: "GLM 5.3 Flash", sees: true, reads: 1000000, writes: 32768, echo: true },
  "moonshotai/kimi-k3": { name: "Kimi K3", sees: true, reads: 262144, writes: 32768, echo: true },
  "nvidia/nemotron-3-ultra-550b-a55b": { name: "Nemotron 3 Ultra", reads: 1000000, writes: 32768 },
  "nvidia/nemotron-3.5-lightning-30b-a3b": { name: "Nemotron 3.5 Lightning", reads: 262144, writes: 32768 },
  "openai/gpt-oss-20b": { name: "GPT OSS 20B", reads: 131072, writes: 16384 },
};
export const FIRST_MODEL = Object.keys(MODELS)[0];
export const about = id => MODELS[id] ?? { name: id, reads: 128000, writes: 4096 };

/** Something went wrong in a way that can be told to the person. */
export class Problem extends Error {
  constructor(message, more = {}) {
    super(message);
    Object.assign(this, more);
  }
}

export const wait = (ms, signal) => new Promise((done, stop) => {
  signal?.throwIfAborted();
  const end = () => {
    clearTimeout(timer);
    stop(signal.reason);
  };
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", end);
    done();
  }, ms);
  signal?.addEventListener("abort", end, { once: true });
});

/** The data of each event in a stream of server-sent events. */
export async function* events(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? "\n" : decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end).trimEnd();
        buffer = buffer.slice(end + 1);
        if (line.startsWith("data:")) {
          yield line.slice(5).trim();
        }
      }
      if (done) {
        return;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

const REASONS = {
  401: "NVIDIA does not accept this key. Check it in Settings.",
  402: "This NVIDIA account has no credits left.",
  403: "This key may not use that model. Choose another model, or check the key in Settings.",
  404: "NVIDIA does not offer that model now. Choose another one.",
  410: "NVIDIA does not offer that model now. Choose another one.",
  429: "NVIDIA says there were too many questions in a short time. Wait a minute, then try again.",
};

async function problem(response) {
  const body = await response.text().catch(() => "");
  let said = "";
  try {
    const json = JSON.parse(body);
    said = json.error?.message ?? json.detail ?? json.message ?? json.title ?? "";
  } catch (e) {}
  said = String(typeof said == "string" ? said : JSON.stringify(said)).slice(0, 300);
  const long = response.status == 413 || (response.status == 400 && /context|too long|maximum.*token/i.test(said));
  return new Problem(REASONS[response.status] ?? `The model's server answered with an error (${response.status})${said ? `: ${said}` : ""}`, { status: response.status, long });
}

async function open(address, { key, signal, body, retry }) {
  for (let turn = 0; ; turn++) {
    let response;
    try {
      response = await fetch(address, {
        method: body ? "POST" : "GET",
        headers: { ...(key && { Authorization: `Bearer ${key}` }), ...(body && { "Content-Type": "application/json", Accept: "text/event-stream" }) },
        body: body && JSON.stringify(body),
        signal,
        credentials: "omit",
        cache: "no-store",
        redirect: "error", // the key goes nowhere else
        referrerPolicy: "no-referrer",
      });
    } catch (e) {
      signal?.throwIfAborted();
      if (turn >= 2) {
        throw new Problem("The model's server cannot be reached. Check the connection.");
      }
    }
    if (response?.ok) {
      return response;
    }
    if (response && !(response.status == 429 || response.status >= 500)) {
      throw await problem(response);
    }
    if (response && turn >= 4) {
      throw await problem(response);
    }
    const pause = Math.min(30, Number(response?.headers.get("retry-after")) || 2 ** turn);
    retry?.(pause);
    await wait(pause * 1000, signal);
  }
}

/** The names of the models that this key can ask for. */
export async function models({ base = NVIDIA, key, signal }) {
  const { data } = await (await open(`${base}/models`, { key, signal })).json();
  return data.map(model => model.id).filter(id => typeof id == "string").sort();
}

/**
 * One answer. `heard({ text })` and `heard({ thought })` are called while it comes in.
 * Gives { content, thoughts, calls: [{ id, name, arguments }], used, cut }.
 */
export async function answer({ base = NVIDIA, key, model, messages, tools, signal, heard = () => {}, retry }) {
  const body = {
    model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: about(model).writes,
    ...(tools?.length && { tools, tool_choice: "auto" }),
  };
  const response = await open(`${base}/chat/completions`, { key, signal, body, retry });
  const got = { content: "", thoughts: "", calls: [], used: 0, cut: false };
  let inThought = false; // some models write their thoughts into the answer, between <think> and </think>
  const words = text => {
    got.content += text;
    if (got.content.startsWith("<think>") || inThought) {
      inThought = true;
      const end = got.content.indexOf("</think>");
      if (end < 0) {
        return;
      }
      got.thoughts += got.content.slice(7, end);
      got.content = got.content.slice(end + 8).trimStart();
      inThought = false;
      heard({ text: got.content });
      return;
    }
    if (!"<think>".startsWith(got.content)) {
      heard({ text: text.length < got.content.length && "<think>".startsWith(got.content.slice(0, -text.length)) ? got.content : text });
    }
  };
  for await (const data of events(response)) {
    if (data == "[DONE]") {
      break;
    }
    let part;
    try {
      part = JSON.parse(data);
    } catch (e) {
      continue;
    }
    if (part.error) {
      throw new Problem(`The model stopped with an error: ${String(part.error.message ?? part.error).slice(0, 300)}`);
    }
    got.used = part.usage?.total_tokens ?? got.used;
    const choice = part.choices?.[0];
    if (!choice) {
      continue;
    }
    const { delta = {} } = choice;
    const thought = delta.reasoning_content ?? delta.reasoning;
    if (thought) {
      got.thoughts += thought;
      heard({ thought });
    }
    if (delta.content) {
      words(delta.content);
    }
    for (const call of delta.tool_calls ?? []) {
      const at = call.index ?? (call.id ? got.calls.length : Math.max(0, got.calls.length - 1));
      const mine = (got.calls[at] ??= { id: "", name: "", arguments: "" });
      mine.id ||= call.id ?? "";
      mine.name ||= call.function?.name ?? "";
      mine.arguments += call.function?.arguments ?? "";
    }
    got.cut ||= choice.finish_reason == "length";
  }
  if (inThought) {
    got.thoughts = got.content.slice(7);
    got.content = "";
  }
  got.calls = got.calls.filter(call => call?.name).map((call, i) => ({ ...call, id: call.id || `call_${Date.now().toString(36)}_${i}` }));
  return got;
}
