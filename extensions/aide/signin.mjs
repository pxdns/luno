/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Providers that take more than a key: each gives { headers, base, add } for a request. Passes that they
 * hand out for a short time are kept in memory only, until shortly before they end.
 */

const kept = new Map(); // what it is for and the key -> { pass, until }
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const said = text => new TextEncoder().encode(text);

async function pass(name, key, signal, get) {
  const id = `${name} ${key}`;
  const old = kept.get(id);
  if (old && old.until > Date.now() + 120_000) {
    return old.pass;
  }
  const { pass: fresh, seconds } = await get(async (address, options) => {
    const response = await fetch(address, { ...options, signal, credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" });
    if (!response.ok) {
      throw Object.assign(new Error(`did not accept the key (${response.status}).`), { sign: true });
    }
    return response.json();
  });
  kept.set(id, { pass: fresh, until: Date.now() + (Number(seconds) || 1500) * 1000 });
  return fresh;
}

const form = fields => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });

const WAYS = {
  /** A Google service account signs a note with its private key and gets a pass for it. */
  google: ({ key }, signal) => pass("google", key, signal, async ask => {
    const account = JSON.parse(key);
    const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0));
    const signer = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const now = Math.floor(Date.now() / 1000);
    const note = [{ alg: "RS256", typ: "JWT", kid: account.private_key_id }, { iss: account.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }].map(part => b64(said(JSON.stringify(part)))).join(".");
    const mark = b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, said(note))));
    const got = await ask("https://oauth2.googleapis.com/token", form({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${note}.${mark}` }));
    return { pass: { headers: { Authorization: `Bearer ${got.access_token}` } }, seconds: got.expires_in };
  }),

  ibm: ({ key }, signal) => pass("ibm", key, signal, async ask => {
    const got = await ask("https://iam.cloud.ibm.com/identity/token", form({ grant_type: "urn:ibm:params:oauth:grant-type:apikey", apikey: key }));
    return { pass: { headers: { Authorization: `Bearer ${got.access_token}` } }, seconds: got.expires_in };
  }),

  /** GitLab hands out a pass for its own gateway, with the headers that belong to it. */
  gitlab: ({ key }, signal) => pass("gitlab", key, signal, async ask => {
    const got = await ask("https://gitlab.com/api/v4/ai/third_party_agents/direct_access", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: "{}" });
    const headers = Object.fromEntries(Object.entries(got.headers ?? {}).filter(([name]) => !/^(x-api-key|authorization|host)$/i.test(name)));
    return { pass: { headers: { ...headers, Authorization: `Bearer ${got.token}`, "anthropic-version": "2023-06-01" } }, seconds: 1500 };
  }),

  sap: ({ key }, signal) => pass("sap", key, signal, async ask => {
    const { clientid, clientsecret, url, serviceurls } = JSON.parse(key);
    const got = await ask(`${url}/oauth/token`, { ...form({ grant_type: "client_credentials" }), headers: { Authorization: `Basic ${btoa(`${clientid}:${clientsecret}`)}`, "Content-Type": "application/x-www-form-urlencoded" } });
    const headers = { Authorization: `Bearer ${got.access_token}`, "AI-Resource-Group": "default" };
    const { resources = [] } = await ask(`${serviceurls.AI_API_URL}/v2/lm/deployments?scenarioId=orchestration&status=RUNNING`, { headers });
    if (!resources[0]) {
      throw Object.assign(new Error("has no orchestration deployment that is running. Start one in SAP AI Core."), { sign: true });
    }
    return { pass: { headers, base: `${serviceurls.AI_API_URL}/v2/inference/deployments/${encodeURIComponent(resources[0].id)}` }, seconds: got.expires_in };
  }),

  "api-key": async ({ key }) => ({ headers: { "api-key": key, "anthropic-version": "2023-06-01" } }),
  "cf-gateway": async ({ key }) => ({ headers: { "cf-aig-authorization": `Bearer ${key}`, "anthropic-version": "2023-06-01" } }),
  "cf-workers": async ({ key, values }) => ({ headers: { Authorization: `Bearer ${key}`, "cf-aig-gateway-id": values.CLOUDFLARE_GATEWAY_ID } }),
  bearer: async ({ key }) => ({ headers: { Authorization: `Bearer ${key}`, "anthropic-version": "2023-06-01" } }),
};

export const signIn = (way, link, signal) => WAYS[way](link, signal);

/** What the "key" is when it is a whole file: checked, and what the addresses need from it. */
export function readFile(way, text) {
  if (way != "google" && way != "sap") {
    return null;
  }
  let file;
  try {
    file = JSON.parse(text);
  } catch (e) {}
  const good = way == "google" ? file?.private_key && file.client_email && file.project_id : file?.clientid && file.clientsecret && /^https:/.test(file.url) && /^https:/.test(file.serviceurls?.AI_API_URL);
  if (!good) {
    throw new Error(way == "google" ? "Paste the whole key file (JSON) of a Google service account." : "Paste the whole service key (JSON) of SAP AI Core.");
  }
  return { key: JSON.stringify(file), values: way == "google" ? { GOOGLE_VERTEX_PROJECT: file.project_id } : {} };
}
