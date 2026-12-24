#!/usr/bin/env node
/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * usage: make-providers.mjs FILE_OR_URL     writes providers.json
 *
 * The list of providers and models is models.dev's, the one opencode uses (https://models.dev/api.json,
 * MIT licence). Kept are models that answer in words and can use tools (a provider without any such keeps the others, to chat with).
 */
import fs from "node:fs";
import path from "node:path";

const from = process.argv[2];
const all = JSON.parse(/^https:/.test(from) ? await (await fetch(from)).text() : fs.readFileSync(from, "utf8"));

const FORMATS = { "@ai-sdk/anthropic": "messages", "@ai-sdk/openai": "responses", "@ai-sdk/google": "google" };
// Where a provider lives, for those whose address is only in its own library.
const HOMES = {
  openai: "https://api.openai.com/v1", anthropic: "https://api.anthropic.com/v1", google: "https://generativelanguage.googleapis.com/v1beta",
  groq: "https://api.groq.com/openai/v1", mistral: "https://api.mistral.ai/v1", xai: "https://api.x.ai/v1", cerebras: "https://api.cerebras.ai/v1",
  deepinfra: "https://api.deepinfra.com/v1/openai", togetherai: "https://api.together.xyz/v1", perplexity: "https://api.perplexity.ai",
  cohere: "https://api.cohere.ai/compatibility/v1", vercel: "https://ai-gateway.vercel.sh/v1", venice: "https://api.venice.ai/api/v1", aihubmix: "https://aihubmix.com/v1",
};
// These need more than a key: something about the account, or another way to sign in (signin.mjs).
const azure = name => ({ base: `https://\${${name}}.openai.azure.com/openai/v1`, format: "responses", sign: "api-key", model: ({ format, base }) => ({ format, base: format == "messages" ? base : format == "chat" && base ? `https://\${${name}}.services.ai.azure.com/openai/v1` : undefined }) });
const vertex = "https://${GOOGLE_VERTEX_ENDPOINT}/v1/projects/${GOOGLE_VERTEX_PROJECT}/locations/${GOOGLE_VERTEX_LOCATION}";
const DUO = { "claude-opus-4-5": "claude-opus-4-5-20251101", "claude-sonnet-4-5": "claude-sonnet-4-5-20250929", "claude-haiku-4-5": "claude-haiku-4-5-20251001", "gpt-5.1": "gpt-5.1-2025-11-13", "gpt-5.2": "gpt-5.2-2025-12-11", "gpt-5.4": "gpt-5.4-2026-03-05", "gpt-5.5": "gpt-5.5-2026-04-23" };
const SPECIAL = {
  azure: azure("AZURE_RESOURCE_NAME"),
  "azure-cognitive-services": azure("AZURE_COGNITIVE_SERVICES_RESOURCE_NAME"),
  "cloudflare-ai-gateway": {
    base: "https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1", sign: "cf-workers", asks: ["CLOUDFLARE_GATEWAY_ID"],
    model: ({ id, format, base }) => (format == "chat" ? { format } : { format, base, sign: "cf-gateway", as: id.startsWith("anthropic/") ? id.slice(10).replaceAll(".", "-") : id.replace(/^openai\//, "") }),
  },
  "amazon-bedrock": { base: "https://bedrock-runtime.${AWS_REGION}.amazonaws.com", format: "converse", sign: "bearer", model: ({ format, base }) => ({ format: base ? format : "converse", base }) },
  "google-vertex": {
    base: `${vertex}/publishers/google`, format: "google", sign: "google",
    model: ({ npm, format, base }) => (npm?.endsWith("/anthropic") ? { format: "vertex-messages", base: `${vertex}/publishers/anthropic` } : npm?.endsWith("/mistral") ? { format: "vertex-chat", base: `${vertex}/publishers/mistralai` } : npm ? { format, base } : { format: "google" }),
  },
  "google-vertex-anthropic": { base: `${vertex}/publishers/anthropic`, format: "vertex-messages", sign: "google", model: () => ({ format: "vertex-messages" }) },
  watsonx: { base: "https://${WATSONX_REGION}.ml.cloud.ibm.com/ml/v1/text", format: "watsonx", sign: "ibm", asks: ["WATSONX_AI_PROJECT_ID"], model: () => ({ format: "watsonx" }) },
  gitlab: {
    base: "https://cloud.gitlab.com/ai/v1/proxy/anthropic/v1", format: "messages", sign: "gitlab",
    model({ id }) {
      const name = id.replace("duo-chat-", "").replace(/^(gpt-\d)-(\d)/, "$1.$2");
      if (!/^duo-chat-(gpt|opus|sonnet|haiku|fable)/.test(id)) {
        return null; // these go through a third door
      }
      return name.startsWith("gpt") ? { format: /^gpt-5\.[1245]/.test(name) ? "chat" : "responses", base: "https://cloud.gitlab.com/ai/v1/proxy/openai/v1", as: DUO[name] ?? name } : { format: "messages", as: DUO[`claude-${name}`] ?? `claude-${name}` };
    },
  },
  "sap-ai-core": { base: "https://sap.invalid", format: "sap", sign: "sap", model: () => ({ format: "sap" }) }, // its address is in the key
  "github-copilot": { sign: "bearer" },
  qvac: { base: "http://127.0.0.1:11435/v1" },
  "salad-cloud": { base: "https://ai.salad.cloud/v1" },
};
const FIRST = ["opencode", "opencode-go", "nvidia", "anthropic", "openai", "google", "openrouter", "groq", "mistral", "xai", "deepseek", "togetherai", "cerebras", "huggingface", "ollama", "lmstudio"];
const safe = address => /^https:\/\//.test(address ?? "") || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(address ?? "");

// How hard a model can be told to think. Most models share a few lists, so each is written once.
const LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const efforts = [];
function effort(model, provider, format) {
  if (!/^(chat|responses|messages|google|vertex-messages|vertex-chat)$/.test(format)) {
    return -1;
  }
  const options = model.reasoning_options ?? [];
  const has = new Set(options.find(option => option.type == "effort")?.values);
  if (provider == "nvidia" && options.some(option => option.type == "toggle")) {
    has.add("none"); // NVIDIA takes this for on and off; others each have a way of their own
  }
  if (/google/.test(format)) {
    has.delete("none");
  }
  const levels = LEVELS.filter(level => has.has(level)).join(" ");
  if (!levels) {
    return -1;
  }
  return efforts.includes(levels) ? efforts.indexOf(levels) : efforts.push(levels) - 1;
}

const out = [];
const left = [];
for (const provider of Object.values(all)) {
  const special = SPECIAL[provider.id];
  const base = special?.base ?? provider.api ?? HOMES[provider.id];
  if (!safe(base) && !/^\$\{\w+_URL\}/.test(base ?? "")) {
    left.push(provider.id);
    continue;
  }
  const own = special?.format ?? FORMATS[provider.npm] ?? "chat";
  const wordy = Object.values(provider.models).filter(model => model.modalities?.output?.includes("text") && model.limit?.context > 8000);
  const current = wordy.filter(model => model.status != "deprecated");
  const usable = current.length ? current : wordy;
  const plain = !usable.some(model => model.tool_call); // then they can still chat
  const models = [];
  for (const model of usable) {
    if (!model.tool_call && !plain) {
      continue;
    }
    const { npm, api, shape } = model.provider ?? {};
    const usual = shape == "completions" ? "chat" : shape == "responses" ? "responses" : npm ? FORMATS[npm] ?? "chat" : own;
    const how = special?.model ? special.model({ id: model.id, npm, format: usual, base: api }) : { format: usual, base: api };
    if (!how || (how.base && !safe(how.base) && !how.base.startsWith("${"))) {
      continue;
    }
    const levels = effort(model, provider.id, how.format ?? own);
    models.push({
      id: model.id,
      name: model.name,
      reads: model.limit.context,
      writes: Math.min(model.limit.output || 4096, 32000),
      ...(model.modalities.input.includes("image") && { sees: 1 }),
      ...(model.interleaved && { echo: model.interleaved.field ?? "reasoning_content" }),
      ...(plain && { plain: 1 }),
      ...(levels >= 0 && { effort: levels }),
      ...(how.format != own && { format: how.format }),
      ...(how.base && how.base != base && { base: how.base }),
      ...(how.as && how.as != model.id && { as: how.as }),
      ...(how.sign && { sign: how.sign }),
      ...(model.cost && !model.cost.input && !model.cost.output && { free: 1 }),
      date: model.release_date ?? "",
    });
  }
  if (!models.length) {
    left.push(provider.id);
    continue;
  }
  models.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
  models.forEach(model => delete model.date);
  // The rest of what an address needs is worked out from these and the key.
  const asks = [...new Set([...base.matchAll(/\$\{(\w+)\}/g)].map(m => m[1]).concat(special?.asks ?? []))].filter(ask => !/^GOOGLE_VERTEX_(ENDPOINT|PROJECT)$/.test(ask));
  out.push({
    id: provider.id,
    name: { opencode: "OpenCode Zen", nvidia: "NVIDIA" }[provider.id] ?? provider.name,
    base,
    ...(own != "chat" && { format: own }),
    ...(provider.doc?.startsWith("https://") && { page: provider.doc }),
    ...(special?.sign && { sign: special.sign }),
    ...(asks.length && { asks }),
    models,
  });
}
const place = id => (FIRST.indexOf(id) + 1 || 1000);
out.sort((a, b) => place(a.id) - place(b.id) || a.name.localeCompare(b.name));
const text = `{"from":"models.dev, MIT licence, Copyright (c) 2025 models.dev","efforts":${JSON.stringify(efforts)},"providers":[\n${out.map(p => JSON.stringify(p)).join(",\n")}\n]}\n`;
fs.writeFileSync(path.join(import.meta.dirname, "providers.json"), text);
console.log(`${out.length} providers, ${out.reduce((n, p) => n + p.models.length, 0)} models, ${Math.round(text.length / 1024)} KB. Left out: ${left.join(", ") || "none"}`);
