/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * What a folder or another app has set up to run beside the agent, in the open layouts that other
 * coding agents use too: MCP servers (.mcp.json, ~/.claude.json, plugins) and hooks
 * (.claude/settings.json). The person is asked once about each, and again when it has changed.
 */

const read = async (disk, path) => {
  try {
    return JSON.parse(new TextDecoder().decode(await disk.read(path)).replace(/^\uFEFF/, ""));
  } catch (e) {
    return null; // not there, or not in order
  }
};
const isObject = value => !!value && typeof value == "object" && !Array.isArray(value);
const strings = value => Object.fromEntries(Object.entries(isObject(value) ? value : {}).map(([key, one]) => [key, String(one)]));

/** ${NAME} and ${NAME:-otherwise}, as in a shell. */
const put = (text, env) => String(text).replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (_, name, other) => env(name) ?? other ?? "");

/** One entry of an mcpServers list, or null when it is not one. */
function entry(name, is, env) {
  if (!isObject(is) || is.disabled === true || is.enabled === false) {
    return null;
  }
  const url = is.url && put(is.url, env);
  if (url) {
    const headers = Object.fromEntries(Object.entries(strings(is.headers)).map(([key, value]) => [key, put(value, env)]));
    return { name, url, headers, old: is.type == "sse" };
  }
  const [command, ...args] = [is.command, is.args ?? []].flat(2).filter(part => part !== undefined).map(part => put(part, env));
  return command ? { name, command, args, env: Object.fromEntries(Object.entries(strings(is.env ?? is.environment)).map(([key, value]) => [key, put(value, env)])) } : null;
}

/** "npx -y 'some thing'" in parts, without a shell. */
export const split = line => [...line.matchAll(/(?:"([^"]*)"|'([^']*)'|[^\s"']+)+/g)].map(([part]) => part.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b));

/** Every server there is: [{ name, from, url, headers } or { name, from, command, args, env }]. The nearest wins. */
export async function servers(host, plugins = []) {
  const { disk, settings } = host;
  const found = new Map();
  const add = (list, from, env = name => host.env?.(name)) => {
    for (const [name, is] of Object.entries(isObject(list) ? list : {})) {
      const one = entry(name, is, env);
      if (one) {
        found.set(name, { ...one, from });
      }
    }
  };
  if (disk?.home) {
    for (const { name, path } of plugins) {
      const file = disk.join(path, ".mcp.json");
      const is = await read(disk, file);
      add(is?.mcpServers ?? is, `the plugin ${name}`, key => (key == "CLAUDE_PLUGIN_ROOT" ? path : host.env?.(key)));
    }
    const file = disk.join(disk.home, ".claude.json");
    const is = await read(disk, file);
    add(is?.mcpServers, file);
    add(is?.projects?.[disk.root]?.mcpServers, file);
  }
  if (disk) {
    for (const [name, key] of [["opencode.json", "mcp"], [".mcp.json", "mcpServers"]]) {
      const file = disk.join(disk.root, name);
      add((await read(disk, file))?.[key], file);
    }
  }
  for (const { name, line, key } of settings.servers ?? []) {
    const web = /^https?:/i.test(line);
    const [command, ...args] = split(line);
    found.set(name, { name, from: "you", mine: true, ...(web ? { url: line, headers: key ? { Authorization: `Bearer ${key}` } : {} } : { command, args, env: {} }) });
  }
  return [...found.values()];
}

/** The hooks of the person's and the folder's settings: [{ from, event, matcher, command, timeout }], and how many there are of kinds not known here. */
export async function hooks(disk, plugins = []) {
  const out = [];
  let other = 0;
  if (!disk) {
    return { list: out, other };
  }
  const files = [...plugins.map(({ path }) => disk.join(path, "hooks", "hooks.json")), disk.home && disk.join(disk.home, ".claude", "settings.json"), disk.join(disk.root, ".claude", "settings.json"), disk.join(disk.root, ".claude", "settings.local.json")];
  for (const file of new Set(files.filter(Boolean))) {
    const is = await read(disk, file);
    const plugin = plugins.find(({ path }) => disk.within(path, file))?.path;
    if (is?.disableAllHooks === true || !isObject(is?.hooks)) {
      continue;
    }
    for (const [event, groups] of Object.entries(is.hooks)) {
      for (const group of Array.isArray(groups) ? groups : []) {
        for (const hook of Array.isArray(group?.hooks) ? group.hooks : []) {
          if (hook?.type != "command" || typeof hook.command != "string" || !EVENTS.has(event)) {
            other++;
            continue;
          }
          out.push({ from: file, event, matcher: typeof group.matcher == "string" ? group.matcher : "", command: hook.command, timeout: Number(hook.timeout) || 60, async: hook.async === true, ...(plugin && { plugin }) });
        }
      }
    }
  }
  return { list: out, other };
}

export const EVENTS = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Notification", "Stop", "SubagentStop", "PreCompact", "SessionEnd"]);

/** A short name for exactly this, so that a yes does not count for something else later. */
export async function mark(thing) {
  const sum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(thing)));
  return [...new Uint8Array(sum)].slice(0, 16).map(byte => byte.toString(16).padStart(2, "0")).join("");
}

// ---- running hooks ----

const fits = (matcher, name) => {
  if (!matcher || matcher == "*") {
    return true;
  }
  try {
    return new RegExp(`^(?:${matcher})$`).test(name) || (name == "Agent" && new RegExp(`^(?:${matcher})$`).test("Task"));
  } catch (e) {
    return matcher == name;
  }
};

const answerOf = text => {
  for (const part of [text, text.slice(text.indexOf("\n{") + 1)]) { // a shell's own greeting may come first
    try {
      const json = JSON.parse(part);
      if (isObject(json)) {
        return json;
      }
    } catch (e) {}
  }
  return null;
};

/**
 * Runs the hooks for one event, all at once. Gives { block: why not, allow, question, input, context, stop, notes }.
 * A hook that fails changes nothing, other than one that ends with 2, which says no.
 */
export async function run(list, event, { about = "", data, host, signal }) {
  const got = { block: null, allow: false, question: false, input: null, context: [], stop: null, notes: [] };
  const mine = list.filter(hook => hook.event == event && fits(hook.matcher, about));
  const wire = `${JSON.stringify({ ...data, hook_event_name: event })}\n`;
  const all = await Promise.all(mine.map(async hook => {
    let out = "";
    let err = "";
    const late = AbortSignal.timeout(hook.timeout * 1000);
    const going = host.start({ shell: hook.command }, { folder: host.disk.root, env: { CLAUDE_PROJECT_DIR: host.disk.root, ...(hook.plugin && { CLAUDE_PLUGIN_ROOT: hook.plugin }) }, signal: AbortSignal.any([late, ...(signal && !hook.async ? [signal] : [])]), heard: text => { out = (out + text).slice(0, 200_000); }, erred: text => { err = (err + text).slice(0, 20_000); } })
      .then(async child => (await child.write(wire), child.ended));
    if (hook.async) {
      going.catch(console.error);
      return null;
    }
    try {
      const code = await going;
      return { hook, code: late.aborted ? "late" : code, out: out.trim(), err: err.trim() };
    } catch (e) {
      return { hook, code: -1, out: "", err: e.message };
    }
  }));
  signal?.throwIfAborted();
  for (const { hook, code, out, err } of all.filter(Boolean)) {
    if (code == 2) {
      got.block ??= err || out || "A hook said no.";
      continue;
    }
    if (code !== 0) {
      got.notes.push(code == "late" ? `A hook took longer than ${hook.timeout} s and was stopped: ${hook.command}` : `A hook failed (${code}): ${hook.command}${err ? `. It said: ${err.slice(0, 300)}` : ""}`);
      continue;
    }
    const json = answerOf(out);
    if (!json) {
      if (out && /^(SessionStart|UserPromptSubmit)$/.test(event)) {
        got.context.push(out);
      }
      continue;
    }
    const own = isObject(json.hookSpecificOutput) ? json.hookSpecificOutput : {};
    if (json.systemMessage) {
      got.notes.push(String(json.systemMessage));
    }
    if (json.continue === false) {
      got.stop = String(json.stopReason ?? "A hook stopped this.");
    }
    if (json.decision == "block" || own.permissionDecision == "deny") {
      got.block ??= String(own.permissionDecisionReason ?? json.reason ?? "A hook said no.");
    }
    got.allow ||= own.permissionDecision == "allow" || (event == "PreToolUse" && json.decision == "approve");
    got.question ||= own.permissionDecision == "ask";
    if (isObject(own.updatedInput)) {
      got.input = own.updatedInput;
    }
    if (own.additionalContext) {
      got.context.push(String(own.additionalContext));
    }
  }
  return got;
}
