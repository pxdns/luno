/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The person's accounts with providers, and the models each one brings. */

import { models as listed } from "./api.mjs";
import { readFile } from "./signin.mjs";

const { providers, efforts } = await (await fetch(new URL("providers.json", import.meta.url))).json();
export const PROVIDERS = providers;
export const provider = id => providers.find(p => p.id == id);
/** How hard a model can be told to think, from least to most. */
export const EFFORTS = {
  none: ["Off", "answers at once"],
  minimal: ["Minimal", "hardly thinks"],
  low: ["Low", "quick, for small things"],
  medium: ["Medium", "in between"],
  high: ["High", "careful"],
  xhigh: ["Extra high", "for hard work, slower"],
  max: ["Max", "all it can, slowest"],
};
export const levels = model => (typeof model?.effort == "number" ? efforts[model.effort].split(" ") : model?.effort ?? []);
const MORE = ["another account", "a third account", "a fourth account", "a fifth account", "one more account"];

/** "NVIDIA", then "NVIDIA, another account", and so on, until the person gives it a name of their own. */
export function nameFor(id, accounts, own = "") {
  const { name } = provider(id) ?? { name: "My own server" };
  const taken = new Set(accounts.map(account => account.name.toLowerCase()));
  if (own.trim()) {
    const wanted = own.toLowerCase().includes(name.toLowerCase()) ? own.trim() : `${name}, ${own.trim()}`;
    if (!taken.has(wanted.toLowerCase())) {
      return wanted;
    }
  }
  if (!taken.has(name.toLowerCase())) {
    return name;
  }
  const free = MORE.find(more => !taken.has(`${name}, ${more}`.toLowerCase()));
  return free ? `${name}, ${free}` : `${name}, added ${new Date().toLocaleString()}`;
}

const local = base => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(base);

const ASKS = {
  AZURE_RESOURCE_NAME: "Resource name", AZURE_COGNITIVE_SERVICES_RESOURCE_NAME: "Resource name", CLOUDFLARE_ACCOUNT_ID: "Account ID", CLOUDFLARE_GATEWAY_ID: "Gateway ID",
  AWS_REGION: "Region, such as us-east-1", GOOGLE_VERTEX_LOCATION: "Location, such as global", WATSONX_REGION: "Region, such as us-south", WATSONX_AI_PROJECT_ID: "Project ID",
  NEON_AI_GATEWAY_BASE_URL: "Gateway address", DATABRICKS_HOST: "Workspace host", INFOMANIAK_PRODUCT_ID: "Product ID", SNOWFLAKE_ACCOUNT: "Account name",
};
/** What a provider needs besides a key: [{ id, label }]. */
export const asked = id => (provider(id)?.asks ?? []).map(ask => ({ id: ask, label: ASKS[ask] ?? ask.toLowerCase().replaceAll("_", " ") }));
const put = (address, values) => address?.replace(/\$\{(\w+)\}/g, (whole, name) => values?.[name] ?? whole);

/** An account, checked, or an Error that says what is missing. asks: what goes into the provider's address. */
export function account({ id, own, key, base, asks = {} }, accounts) {
  const known = provider(id);
  const file = readFile(known?.sign, String(key ?? ""));
  const values = { ...file?.values };
  for (const { id: ask, label } of asked(id)) {
    const value = String(asks[ask] ?? "").trim().replace(/\/+$/, "");
    const good = ask.endsWith("_URL") ? URL.parse(value)?.protocol == "https:" : /^[\w.-]+$/.test(value);
    if (!good) {
      throw new Error(`Missing or not right: ${label}.`);
    }
    values[ask] = value;
  }
  if (values.GOOGLE_VERTEX_LOCATION) {
    const where = values.GOOGLE_VERTEX_LOCATION;
    values.GOOGLE_VERTEX_ENDPOINT = where == "global" ? "aiplatform.googleapis.com" : /^(us|eu)$/.test(where) ? `aiplatform.${where}.rep.googleapis.com` : `${where}-aiplatform.googleapis.com`;
  }
  const address = put(known?.base ?? base ?? "", values).trim().replace(/\/+$/, "");
  if (!URL.canParse(address) || !(address.startsWith("https://") || local(address))) {
    throw new Error("The address has to start with https://, or be one on this computer.");
  }
  key = file?.key ?? String(key ?? "").trim();
  if (!key && !local(address)) {
    throw new Error("The key is missing.");
  }
  if (!file && /[^\x21-\x7e]/.test(key)) {
    throw new Error("That does not look like a key.");
  }
  return { at: crypto.randomUUID(), provider: known?.id ?? "own", name: nameFor(id, accounts, own), base: address, key, ...(Object.keys(values).length && { values }) };
}

const unknown = id => ({ id, name: id, reads: 128000, writes: 4096, sees: 1, effort: ["none", "low", "medium", "high"] });
const live = new Map(); // what a provider itself said it has

/**
 * Asks a provider for its own list. A server of the person's own has only that one. For the others,
 * models that are not on it go to the end and get gone: some have been retired since our list was
 * made, but a few providers leave out models that do work, so none is hidden.
 */
export async function look(one) {
  if (one.provider == "own" || local(one.base)) {
    live.set(one.at, (await listed({ who: one.name, base: one.base, key: one.key, signal: AbortSignal.timeout(8000) })).map(unknown));
    return;
  }
  const { format, sign, models } = provider(one.provider) ?? {};
  if (sign || !models || (format && !/^(responses|messages)$/.test(format))) {
    return;
  }
  const has = new Set(await listed({ who: one.name, base: one.base, key: one.key, format, signal: AbortSignal.timeout(4000) }).catch(() => []));
  const is = model => has.has(model.as ?? model.id);
  if (models.some(is)) {
    live.set(one.at, [...models.filter(is), ...models.filter(model => !is(model)).map(model => ({ ...model, gone: 1 }))]);
  }
}

/** Each account with all of its models: one section each, even when two are with the same provider. */
export const sections = accounts => accounts.map(one => ({ account: one, models: live.get(one.at) ?? provider(one.provider)?.models ?? [] }));

/** What the person chose, if this model has it, or else the nearest one that it has. Null is the model's own way. */
function effortOf(model, wanted) {
  const all = Object.keys(EFFORTS);
  const far = level => Math.abs(all.indexOf(level) - all.indexOf(wanted));
  const can = levels(model);
  if (!all.includes(wanted) || !can.length) {
    return null;
  }
  return can.includes(wanted) ? wanted : can.filter(level => level != "none").sort((a, b) => far(a) - far(b))[0] ?? null;
}

/** What a choice ({ account, model }) means now, or null when there is nothing to ask. */
export function chosen({ accounts = [], choice, effort }) {
  const one = accounts.find(a => a.at == choice?.account) ?? accounts[0];
  if (!one) {
    return null;
  }
  const models = live.get(one.at) ?? provider(one.provider)?.models ?? [];
  const wanted = one.at == choice?.account ? choice.model : null;
  const model = models.find(m => m.id == wanted) ?? (wanted ? unknown(wanted) : models[0]);
  if (!model) {
    return null;
  }
  const { format, sign } = provider(one.provider) ?? {};
  return { account: one, model: { ...model, ...(model.base && { base: put(model.base, one.values) }), think: effortOf(model, effort) }, link: { who: one.name, base: one.base, key: one.key, values: one.values, format, sign } };
}
