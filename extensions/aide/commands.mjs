/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** What a line starting with / does, the same in the panel and in the terminal. */

import { chosen, EFFORTS, levels } from "./accounts.mjs";
import { MODES } from "./agent.mjs";

export const COMMANDS = {
  new: "Start a new chat",
  model: "Choose a model",
  effort: "How hard the model thinks before it answers",
  accounts: "Add or change accounts and keys",
  folder: "Choose the folder to work in",
  plan: "Plan only: look around and change nothing",
  mode: "Change what Aide may do without asking",
  compact: "Sum up the chat to make room",
  context: "How full the model's memory is",
  skills: "The skills, commands and helpers it found",
  memory: "What it keeps in mind for every chat",
  init: "Write a CLAUDE.md that explains this folder to agents",
  help: "What can be typed here",
};
const SAME = { clear: "new", login: "accounts", connect: "accounts", models: "model", "?": "help" };
const INIT = "Look through this folder: its README, settings, build files and main code. Then write CLAUDE.md in it, or improve the one that is there, for agents that work here later. Put in: how to build, run and test, with the exact commands, one single test too; how the parts fit together, where that takes more than one file to see; and rules of this project that are not obvious. Only what you found in the files. Keep it under 60 lines.";

export const effortName = model => EFFORTS[model?.think]?.[0] ?? "Usual";
/** What can be chosen: { level, name, about, now }. */
export const effortsOf = model => [undefined, ...levels(model)].map(level => ({ level, name: EFFORTS[level]?.[0] ?? "Usual", about: EFFORTS[level]?.[1] ?? "as the model does by itself", now: (model.think ?? undefined) == level }));
export async function think(host, level) {
  host.settings.effort = level ?? null;
  await host.save();
}

/** Everything that can follow the /, for suggestions: [name, about]. */
export function known(agent) {
  const { commands, skills } = agent.found ?? {};
  return [...Object.entries(COMMANDS), ...[...(commands?.values() ?? []), ...(skills?.values() ?? [])].map(({ name, about }) => [name, about])];
}

const title = map => [...map.values()].map(({ name, about }) => `- **${name}**${about ? `: ${about.slice(0, 160)}` : ""}`).join("\n");

/**
 * Does what the person typed. ui has: show(markdown), models(), efforts(), accounts(), folder(), fresh(), mode().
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
