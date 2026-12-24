// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

// Providers that take more than a key. Checks what is sent, and where; the providers themselves are not asked.
import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterEach, test } from "node:test";
import "./helpers.mjs";

const { answer } = await import("../../extensions/aide/api.mjs");
const accounts = await import("../../extensions/aide/accounts.mjs");
const usual = globalThis.fetch;
afterEach(() => { globalThis.fetch = usual; });

const messages = [
  { role: "user", text: "hi" },
  { role: "assistant", text: "", thoughts: "", calls: [{ id: "a", name: "Read", arguments: '{"file_path":"x"}' }] },
  { role: "tool", id: "a", name: "Read", text: "{{?secret}} words" },
];
const tools = [{ name: "Read", description: "Reads.", parameters: { type: "object", properties: { file_path: { type: "string" } } } }];

/** Asks the first model of the account that `pick` likes, and gives back all that was sent. */
async function ask(fields, pick, reply, others = () => null) {
  const one = accounts.account(fields, []);
  const model = accounts.sections([one])[0].models.find(pick);
  assert.ok(model, "no such model");
  const { link, model: ready } = accounts.chosen({ accounts: [one], choice: { account: one.at, model: model.id } });
  const sent = [];
  globalThis.fetch = async (url, options) => {
    const is = { url: String(url), headers: options.headers, body: String(options.body ?? "") };
    sent.push(is);
    const other = others(is);
    return new Response(other ? JSON.stringify(other) : typeof reply == "string" ? reply : JSON.stringify(reply));
  };
  const got = await answer({ link, model: ready, rules: "Rules.", messages, tools });
  const last = sent.at(-1);
  assert.ok(!last.url.includes("${"), last.url);
  return { got, sent, url: last.url, headers: last.headers, body: JSON.parse(last.body), model: ready };
}
const chat = 'data: {"choices":[{"delta":{"content":"Yes."}}]}\n\ndata: [DONE]\n\n';
const claude = 'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Yes."}}\n\n';
const newer = 'data: {"type":"response.output_text.delta","delta":"Yes."}\n\n';

test("Azure", async () => {
  const fields = { id: "azure", key: "k", asks: { AZURE_RESOURCE_NAME: "mine" } };
  const a = await ask(fields, m => !m.format, newer);
  assert.equal(a.url, "https://mine.openai.azure.com/openai/v1/responses");
  assert.equal(a.headers["api-key"], "k");
  assert.equal(a.got.text, "Yes.");
  const b = await ask(fields, m => m.format == "messages", claude);
  assert.equal(b.url, "https://mine.services.ai.azure.com/anthropic/v1/messages");
  assert.throws(() => accounts.account({ ...fields, asks: { AZURE_RESOURCE_NAME: "evil.com/x" } }, []), /Resource name/);
});

test("Cloudflare", async () => {
  const fields = { id: "cloudflare-ai-gateway", key: "k", asks: { CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_GATEWAY_ID: "gate" } };
  const a = await ask(fields, m => !m.format, chat);
  assert.equal(a.url, "https://api.cloudflare.com/client/v4/accounts/acc/ai/v1/chat/completions");
  assert.equal(a.headers["cf-aig-gateway-id"], "gate");
  const b = await ask(fields, m => m.format == "messages", claude);
  assert.equal(b.url, "https://gateway.ai.cloudflare.com/v1/acc/gate/anthropic/v1/messages");
  assert.equal(b.headers["cf-aig-authorization"], "Bearer k");
  assert.doesNotMatch(b.body.model, /\/|\./);
});

test("Amazon Bedrock", async () => {
  const fields = { id: "amazon-bedrock", key: "k", asks: { AWS_REGION: "us-east-1" } };
  const a = await ask(fields, m => !m.format && m.id.includes(":"), { output: { message: { content: [{ text: "Yes." }, { toolUse: { toolUseId: "t", name: "Read", input: { file_path: "y" } } }] } }, stopReason: "tool_use", usage: { totalTokens: 9 } });
  assert.equal(a.url, `https://bedrock-runtime.us-east-1.amazonaws.com/model/${encodeURIComponent(a.model.id)}/converse`);
  assert.equal(a.headers.Authorization, "Bearer k");
  assert.deepEqual(a.body.messages[1].content, [{ toolUse: { toolUseId: "a", name: "Read", input: { file_path: "x" } } }]);
  assert.deepEqual([a.got.text, a.got.calls[0].name, a.got.used], ["Yes.", "Read", 9]);
  const b = await ask(fields, m => m.format == "responses", newer);
  assert.match(b.url, /^https:\/\/bedrock-mantle\.us-east-1\.api\.aws\/(openai\/)?v1\/responses$/);
});

test("Google Vertex signs in with a service account", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = JSON.stringify({ project_id: "proj", client_email: "a@b.c", private_key_id: "id", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const pass = ({ url }) => (url.startsWith("https://oauth2.googleapis.com/") ? { access_token: "pass", expires_in: 3600 } : null);
  const google = 'data: {"candidates":[{"content":{"parts":[{"text":"Yes."}]}}]}\n\n';
  const a = await ask({ id: "google-vertex", key, asks: { GOOGLE_VERTEX_LOCATION: "global" } }, m => !m.format, google, pass);
  assert.equal(a.url, `https://aiplatform.googleapis.com/v1/projects/proj/locations/global/publishers/google/models/${a.model.id}:streamGenerateContent?alt=sse`);
  assert.equal(a.headers.Authorization, "Bearer pass");
  assert.equal(a.got.text, "Yes.");
  const [head, body, mark] = new URLSearchParams(a.sent[0].body).get("assertion").split(".");
  assert.ok(createVerify("RSA-SHA256").update(`${head}.${body}`).verify(publicKey, mark, "base64url"));
  const b = await ask({ id: "google-vertex-anthropic", key, asks: { GOOGLE_VERTEX_LOCATION: "europe-west1" } }, () => true, claude, pass);
  assert.equal(b.sent.length, 1); // the pass is still good
  assert.equal(b.url, `https://europe-west1-aiplatform.googleapis.com/v1/projects/proj/locations/europe-west1/publishers/anthropic/models/${b.model.id}:streamRawPredict`);
  assert.equal(b.body.model, undefined);
  assert.throws(() => accounts.account({ id: "google-vertex", key: "abc", asks: {} }, []), /whole key file/);
});

test("watsonx", async () => {
  const a = await ask({ id: "watsonx", key: "k", asks: { WATSONX_REGION: "us-south", WATSONX_AI_PROJECT_ID: "p-1" } }, () => true, chat, ({ url }) => (url.includes("iam.cloud.ibm.com") ? { access_token: "pass", expires_in: 3600 } : null));
  assert.match(a.url, /^https:\/\/us-south\.ml\.cloud\.ibm\.com\/ml\/v1\/text\/chat_stream\?version=/);
  assert.deepEqual([a.body.project_id, a.body.model_id, a.headers.Authorization, a.got.text], ["p-1", a.model.id, "Bearer pass", "Yes."]);
});

test("GitLab", async () => {
  const pass = ({ url }) => (url.endsWith("/direct_access") ? { token: "pass", headers: { "X-Gitlab-Realm": "saas", "x-api-key": "no" } } : null);
  const a = await ask({ id: "gitlab", key: "k" }, m => m.id == "duo-chat-haiku-4-5", claude, pass);
  assert.equal(a.url, "https://cloud.gitlab.com/ai/v1/proxy/anthropic/v1/messages");
  assert.deepEqual([a.body.model, a.headers.Authorization, a.headers["X-Gitlab-Realm"], a.headers["x-api-key"]], ["claude-haiku-4-5-20251001", "Bearer pass", "saas", undefined]);
  const b = await ask({ id: "gitlab", key: "k" }, m => m.id == "duo-chat-gpt-5-6-sol", newer, pass);
  assert.deepEqual([b.url, b.body.model], ["https://cloud.gitlab.com/ai/v1/proxy/openai/v1/responses", "gpt-5.6-sol"]);
});

test("SAP AI Core", async () => {
  const key = JSON.stringify({ clientid: "c", clientsecret: "s", url: "https://auth.sap.example", serviceurls: { AI_API_URL: "https://api.sap.example" } });
  const a = await ask({ id: "sap-ai-core", key }, () => true, 'data: {"final_result":{"choices":[{"delta":{"content":"Yes."}}]}}\n\n', ({ url }) => (url.endsWith("/oauth/token") ? { access_token: "pass" } : url.includes("/lm/deployments") ? { resources: [{ id: "d1" }] } : null));
  assert.equal(a.url, "https://api.sap.example/v2/inference/deployments/d1/v2/completion");
  assert.equal(a.got.text, "Yes.");
  assert.ok(!JSON.stringify(a.body).includes("{{?"));
});

test("Neon, Copilot, SaladCloud, QVAC and Perplexity", async () => {
  const neon = await ask({ id: "neon", key: "k", asks: { NEON_AI_GATEWAY_BASE_URL: "https://my.neon.example/" } }, m => !m.format, chat);
  assert.equal(neon.url, "https://my.neon.example/v1/chat/completions");
  assert.throws(() => accounts.account({ id: "neon", key: "k", asks: { NEON_AI_GATEWAY_BASE_URL: "http://my.neon.example" } }, []), /Gateway address/);
  assert.equal((await ask({ id: "github-copilot", key: "k" }, m => !m.format, chat)).headers.Authorization, "Bearer k");
  assert.equal((await ask({ id: "salad-cloud", key: "k" }, () => true, chat)).url, "https://ai.salad.cloud/v1/chat/completions");
  assert.equal((await ask({ id: "qvac", key: "" }, () => true, chat)).url, "http://127.0.0.1:11435/v1/chat/completions");
  assert.equal((await ask({ id: "perplexity", key: "k" }, () => true, chat)).body.tools, undefined); // chat only
});

test("every provider in the list makes a whole address", () => {
  for (const { id, name, sign } of accounts.PROVIDERS) {
    if (sign == "google" || sign == "sap") {
      continue; // above
    }
    const asks = Object.fromEntries(accounts.asked(id).map(ask => [ask.id, ask.id.endsWith("_URL") ? "https://x.example" : "x1"]));
    const one = accounts.account({ id, key: "k", asks }, []);
    assert.equal(one.name, name);
    for (const { id: model } of accounts.sections([one])[0].models) {
      const got = accounts.chosen({ accounts: [one], choice: { account: one.at, model } });
      const base = got.model.base ?? got.link.base;
      assert.ok(!base.includes("${") && URL.canParse(base), `${id} ${model} ${base}`);
    }
  }
});
