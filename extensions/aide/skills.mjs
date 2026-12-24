/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/**
 * Skills, commands, helpers and standing notes, in the open layout that other coding agents use too:
 *   .claude/skills/NAME/SKILL.md, .claude/commands/NAME.md, .claude/agents/NAME.md, CLAUDE.md or AGENTS.md
 * in the chosen folder and in the person's home folder, and the skills of plugins they have installed.
 * Skills in the same layout under .agents and .opencode are found as well.
 */

const MOST = 40_000;

/** The few plain "name: value" lines that these files start with, and what follows them. */
export function front(text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const head = {};
  if (!match) {
    return { head, body: text };
  }
  let last = null;
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([\w-]+):\s*(.*)$/.exec(line);
    if (pair) {
      last = pair[1].toLowerCase();
      head[last] = /^[|>][+-]?$/.test(pair[2]) ? "" : pair[2].replace(/^(["'])(.*)\1$/, "$2");
    } else if (last && /^\s+\S/.test(line)) {
      head[last] = `${head[last]} ${line.trim()}`.trim();
    }
  }
  return { head, body: match[2] };
}

const words = async (disk, path) => {
  try {
    return new TextDecoder().decode(await disk.read(path)).slice(0, MOST);
  } catch (e) {
    return null;
  }
};
const inside = async (disk, path) => disk.list(path).catch(() => []);

async function skillsIn(disk, folder, found, plugin = "") {
  await Promise.all((await inside(disk, folder)).map(async ({ name }) => {
    const file = disk.join(folder, name, "SKILL.md");
    const text = await words(disk, file);
    if (text === null) {
      return;
    }
    const { head, body } = front(text);
    const called = `${plugin && `${plugin}:`}${head.name || name}`;
    found.set(called, { name: called, about: head.description ?? "", body, folder: disk.join(folder, name), quiet: head["disable-model-invocation"] == "true" });
  }));
}

async function filesIn(disk, folder, found, prefix = "") {
  await Promise.all((await inside(disk, folder)).map(async ({ name, kind }) => {
    if (kind == "folder") {
      await filesIn(disk, disk.join(folder, name), found, `${prefix}${name}:`);
    } else if (name.endsWith(".md")) {
      const text = await words(disk, disk.join(folder, name));
      if (text !== null) {
        const { head, body } = front(text);
        const called = prefix + (head.name || name.slice(0, -3));
        found.set(called, { name: called, about: head.description ?? "", body, tools: head.tools, folder });
      }
    }
  }));
}

/** Where installed plugins are, by the list that the installer keeps. */
export async function plugins(disk, home) {
  try {
    const { plugins: all } = JSON.parse(await words(disk, disk.join(home, ".claude", "plugins", "installed_plugins.json")));
    return Object.entries(all).flatMap(([id, places]) => [places].flat().map(place => ({ name: id.split("@")[0], path: place.installPath }))).filter(p => typeof p.path == "string");
  } catch (e) {
    return [];
  }
}

/** { skills, commands, helpers: Maps by name, notes: [{ path, text }] }. The folder's own win over the home folder's. */
export async function gather(disk) {
  const got = { skills: new Map(), commands: new Map(), helpers: new Map(), notes: [] };
  if (!disk) {
    return got;
  }
  if (disk.home) {
    for (const { name, path } of await plugins(disk, disk.home)) {
      await skillsIn(disk, disk.join(path, "skills"), got.skills, name);
      await filesIn(disk, disk.join(path, "commands"), got.commands, `${name}:`);
      await filesIn(disk, disk.join(path, "agents"), got.helpers, `${name}:`);
    }
  }
  for (const root of [disk.home, disk.root].filter(Boolean)) {
    for (const place of [".agents", ".opencode", ".claude"]) {
      await skillsIn(disk, disk.join(root, place, "skills"), got.skills);
    }
    await filesIn(disk, disk.join(root, ".claude", "commands"), got.commands);
    await filesIn(disk, disk.join(root, ".claude", "agents"), got.helpers);
    const own = root == disk.home ? [disk.join(root, ".claude", "CLAUDE.md")] : [disk.join(root, "CLAUDE.md"), disk.join(root, "AGENTS.md"), disk.join(root, ".claude", "CLAUDE.md")];
    for (const path of own) {
      const text = await words(disk, path);
      if (text?.trim()) {
        got.notes.push({ path, text });
        break;
      }
    }
  }
  return got;
}

/** A skill or command with what the person wrote after its name put in. */
export function fill(body, args = "") {
  const parts = args.trim().split(/\s+/).filter(Boolean);
  let used = false;
  const text = body.replace(/\$ARGUMENTS|\$(\d)/g, (_, n) => {
    used = true;
    return n === undefined ? args : parts[Number(n) - 1] ?? "";
  });
  return !used && args.trim() ? `${text}\n\nWhat the person added: ${args}` : text;
}
