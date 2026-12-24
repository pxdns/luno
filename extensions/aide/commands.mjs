/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What a line starting with / does, the same in the panel and in the terminal. */

import { chosen, EFFORTS, levels } from "./accounts.mjs";
import { MODES } from "./agent.mjs";
import { split } from "./programs.mjs";

export const COMMANDS = {
  new: "Start a new chat",
  resume: "Go on with an old chat",
  model: "Choose a model",
  effort: "How hard the model thinks before it answers",
  accounts: "Add or change accounts and keys",
  folder: "Choose the folder to work in",
  plan: "Plan only: look around and change nothing",
  mode: "Change what Aide may do without asking",
  compact: "Sum up the chat to make room",
  context: "How full the model's memory is",
  mcp: "MCP servers: see them, start them again, add NAME ADDRESS or COMMAND, remove NAME",
  hooks: "Your own commands that run by themselves",
  skills: "The skills, commands and helpers it found",
  memory: "What it keeps in mind for every chat",
  init: "Write a CLAUDE.md that explains this folder to agents",
  help: "What can be typed here",
};
const SAME = { chats: "resume", continue: "resume", clear: "new", login: "accounts", connect: "accounts", models: "model", "?": "help" };
const INIT = "Look through this folder: its README, settings, build files and main code. Then write CLAUDE.md in it, or improve the one that is there, for agents that work here later. Put in: how to build, run and test, with the exact commands, one single test too; how the parts fit together, where that takes more than one file to see; and rules of this project that are not obvious. Only what you found in the files. Keep it under 60 lines.";

export const effortName = model => EFFORTS[model?.think]?.[0] ?? "Usual";
/** What can be chosen: { level, name, about, now }. */
export const effortsOf = model => [undefined, ...levels(model)].map(level => ({ level, name: EFFORTS[level]?.[0] ?? "Usual", about: EFFORTS[level]?.[1] ?? "as the model does by itself", now: (model.think ?? undefined) == level }));
export async function think(host, level) {
  host.settings.effort = level ?? null;
  await host.save();
}

/** The servers as a list: { name, state, about, mine, bad }. */
export function serversOf(agent) {
  const live = [...agent.servers.values()];
  return (agent.known ?? []).map(is => {
    const server = live.find(one => one.name == is.name);
    const n = server?.tools.length;
    return {
      name: is.name, mine: is.mine, bad: server?.state == "off",
      state: is.refused ? "not allowed" : !server ? "starts with your next message" : server.state == "on" ? `${n} tool${n == 1 ? "" : "s"}` : server.state == "off" ? "off" : "starting",
      about: server?.problem || (is.mine ? is.url ?? [is.command, ...is.args].join(" ") : `From ${is.from}`),
    };
  });
}

export async function addServer(host, { name, line, key = "" }) {
  name = String(name ?? "").trim();
  line = String(line ?? "").trim();
  if (!/^[\w-]{1,40}$/.test(name)) {
    throw new Error("Give it a short name of letters, digits, - and _.");
  }
  if (/^https?:/i.test(line) ? !URL.canParse(line) : !split(line).length) {
    throw new Error("Its address or command is missing.");
  }
  host.settings.servers = [...(host.settings.servers ?? []).filter(one => one.name != name), { name, line, key: key.trim() }];
  await host.save();
}

export async function removeServer(host, name) {
  const before = host.settings.servers ?? [];
  host.settings.servers = before.filter(one => one.name != name);
  if (before.length == host.settings.servers.length) {
    throw new Error("You have not added a server of that name. One from a file is taken out there.");
  }
  await host.save();
}

function hooksOf(agent) {
  if (!agent.host.start) {
    return "Hooks are commands, and Chrome does not let extensions run any. They work in luno.";
  }
  const { otherHooks } = agent.found;
  return [agent.hooks.map(({ event, matcher, command }) => `- **${event}**${matcher ? ` (${matcher})` : ""}: \`${command}\``).join("\n") || "None in use. They are set up in `.claude/settings.json`, in your folder or your home folder.", otherHooks ? `${otherHooks} of a kind that Aide does not know ${otherHooks == 1 ? "was" : "were"} left out.` : ""].filter(Boolean).join("\n\n");
}

/** Everything that can follow the /, for suggestions: [name, about]. */
export function known(agent) {
  const { commands, skills } = agent.found ?? {};
  return [...Object.entries(COMMANDS), ...[...(commands?.values() ?? []), ...(skills?.values() ?? [])].map(({ name, about }) => [name, about])];
}

const title = map => [...map.values()].map(({ name, about }) => `- **${name}**${about ? `: ${about.slice(0, 160)}` : ""}`).join("\n");

/**
 * Does what the person typed. ui has: show(markdown), models(), efforts(), accounts(), folder(), fresh(), mode(), chats().
 * Gives the words for the agent, or null when there are none.
 */
export async function typed(words, agent, ui) {
  const match = /^\/([\w:?.-]+)(?:\s+([\s\S]*))?$/.exec(words.trim());
  if (!match) {
    return words;
  }
  const [, first, rest = ""] = match;
  const name = Object.hasOwn(SAME, first) ? SAME[first] : first;
  const { host } = agent;
  switch (name) {
    case "new":
      agent.clear();
      ui.fresh();
      return null;
    case "model":
      ui.models();
      return null;
    case "effort": {
      const model = chosen(host.settings)?.model;
      const wanted = rest.trim().toLowerCase();
      const level = Object.keys(EFFORTS).find(key => key == wanted || EFFORTS[key][0].toLowerCase() == wanted);
      if (!levels(model).length) {
        ui.show(model ? `**${model.name}** decides by itself how much to think.` : "No model is chosen yet.");
      } else if (level || wanted == "usual") {
        await think(host, level);
        ui.mode();
        ui.show(`Effort: ${effortName(chosen(host.settings).model)}.`);
      } else {
        ui.efforts();
      }
      return null;
    }
    case "accounts":
      ui.accounts();
      return null;
    case "folder":
      await ui.folder(rest.trim());
      return null;
    case "plan":
      agent.mode = "plan";
      ui.mode();
      return rest.trim() || null;
    case "mode": {
      const names = Object.keys(MODES);
      agent.mode = names.includes(rest.trim()) ? rest.trim() : names[(names.indexOf(agent.mode) + 1) % names.length];
      ui.mode();
      return null;
    }
    case "resume":
      if (host.chats) {
        await ui.chats();
      }
      return null;
    case "mcp": {
      const [what, called, ...line] = rest.trim().split(/\s+/);
      if (what == "add" || what == "remove") {
        what == "add" ? await addServer(host, { name: called, line: line.join(" ") }) : await removeServer(host, called);
      }
      if (agent.running) {
        ui.show("It is working. This counts from the next message.");
        return null;
      }
      await agent.setup();
      await agent.join(undefined, true);
      ui.show(serversOf(agent).map(({ name, state, about }) => `- **${name}**: ${state}${about ? `. ${about}` : ""}`).join("\n") || "None yet. Add one with `/mcp add NAME ADDRESS`, `/mcp add NAME COMMAND`, or a `.mcp.json` in your folder.");
      return null;
    }
    case "hooks":
      if (agent.running) {
        ui.show("It is working. Stop it first.");
        return null;
      }
      await agent.setup();
      await agent.join(undefined, true);
      ui.show(hooksOf(agent));
      return null;
    case "compact":
      if (agent.running || agent.messages.length < 3) {
        ui.show(agent.running ? "It is working. Stop it first." : "There is not enough in this chat to sum up.");
      } else {
        await agent.shorten();
      }
      return null;
    case "context": {
      const model = chosen(host.settings)?.model;
      ui.show(model ? `**${model.name}** holds about ${model.reads.toLocaleString()} tokens. This chat uses about ${agent.used.toLocaleString()}, or ${Math.round((agent.used / model.reads) * 100)}%.` : "No model is chosen yet.");
      return null;
    }
    case "skills": {
      await agent.refresh();
      const { skills, commands, helpers } = agent.found;
      const parts = [["Skills", skills], ["Commands", commands], ["Helpers", helpers]].filter(([, map]) => map.size).map(([head, map]) => `### ${head}\n${title(map)}`);
      ui.show(parts.join("\n\n") || (host.disk ? "None found. Skills live in `.claude/skills/NAME/SKILL.md`, in this folder or in your home folder." : "Choose a folder first."));
      return null;
    }
    case "memory": {
      await agent.setup();
      const notes = host.settings.notes ?? [];
      ui.show([...agent.found.notes.map(({ path }) => `- the file \`${path}\``), ...notes.map(note => `- ${note}`)].join("\n") || "Nothing yet. Say “remember that…”, or write a CLAUDE.md in your folder.");
      return null;
    }
    case "init":
      if (!host.disk) {
        ui.show("Choose a folder first.");
        return null;
      }
      return INIT;
    case "help":
      ui.show(`${Object.entries(COMMANDS).map(([key, about]) => `- \`/${key}\` ${about}`).join("\n")}\n\nSkills and your own commands work the same way: \`/name\`. What you write while Aide works reaches it at its next step.`);
      return null;
  }
  const more = await agent.slash(first, rest);
  if (more === null) {
    ui.show(`There is no \`/${first}\`. \`/help\` shows what there is.`);
  }
  return more;
}
