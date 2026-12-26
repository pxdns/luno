/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The panel: draws what the agent does, and takes what the person says. */

import { account, asked, chosen, look, nameFor, PROVIDERS, provider, sections, levels } from "./accounts.mjs";
import { Agent, MODES } from "./agent.mjs";
import { shown, when } from "./chats.mjs";
import { addServer, effortName, effortsOf, known, removeServer, serversOf, think, typed } from "./commands.mjs";
import { host as open, changed } from "./host.mjs";
import { icon } from "./icons.mjs";
import { FONTS, lookOf, MODES as LIGHTS, putOn, SPACES, THEMES } from "./look.mjs";
import { draw as plainDraw } from "./words.mjs";

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const chat = $("chat");
const words = $("words");
const host = await open();
const { settings } = host;
const agent = new Agent({ host, say, ask });
putOn(settings);
for (const node of document.querySelectorAll("[data-icon]")) {
  node.prepend(icon(node.dataset.icon));
}
const put = (id, text) => {
  $(id).querySelector("span").textContent = text;
};

/** Words with their Markdown drawn, and a button on each piece of code to copy it. */
function draw(text) {
  const nodes = plainDraw(text);
  return nodes.map(node => {
    if (node.localName != "pre") {
      return node;
    }
    const button = make("button", { type: "button", title: "Copy", ariaLabel: "Copy" }, icon("copy"));
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(node.textContent);
      button.replaceChildren(icon("check"));
      setTimeout(() => button.replaceChildren(icon("copy")), 1500);
    });
    return make("div", { className: "code" }, node, button);
  });
}
function sending(busy) {
  $("send").replaceChildren(icon(busy ? "stop" : "up"));
  $("send").dataset.now = busy ? "stop" : "send";
  $("send").title = $("send").ariaLabel = busy ? "Stop" : "Send";
}
sending(false);
let answering = null; // the question on show

// ---- the chat ----

const atEnd = () => chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
function add(...nodes) {
  const stay = !atEnd();
  $("start")?.remove();
  chat.append(...nodes);
  if (!stay) {
    chat.scrollTop = chat.scrollHeight;
  }
}

let part = null; // the answer that is coming in: { text, thought, box, thoughts, drawn }
const steps = new Map();

function redraw(is) {
  const stay = !atEnd();
  is.box.replaceChildren(...draw(is.text));
  is.drawn = 0;
  if (!stay) {
    chat.scrollTop = chat.scrollHeight;
  }
}

function say(event) {
  switch (event.type) {
    case "busy":
      sending(event.busy);
      heading();
      $("status").textContent = "";
      if (!event.busy) {
        part = null;
        $("todo").hidden = true;
        steps.clear();
        for (const step of chat.querySelectorAll('[data-state="busy"]')) {
          step.dataset.state = "no";
        }
      }
      break;
    case "answer":
      part = null;
      $("status").textContent = "Thinking…";
      break;
    case "heard": {
      if (!part) {
        part = { text: "", thought: "", box: make("div", { className: "said" }) };
        add(part.box);
      }
      if (event.thought) {
        if (!part.thoughts) {
          part.thoughts = make("pre");
          part.box.before(make("details", {}, make("summary", {}, make("span", { textContent: "Thoughts" })), part.thoughts));
        }
        part.thoughts.append(event.thought);
      } else {
        $("status").textContent = "";
        part.text += event.text;
        const is = part;
        is.drawn ||= requestAnimationFrame(() => redraw(is));
      }
      break;
    }
    case "tool": {
      part = null;
      $("status").textContent = "";
      const out = make("pre", { textContent: Object.entries(event.args).map(([key, value]) => `${key}: ${typeof value == "string" ? value : JSON.stringify(value)}`).join("\n").slice(0, 4000) });
      const step = make("details", {}, make("summary", {}, make("span", { textContent: event.title })), out);
      step.dataset.state = "busy";
      steps.set(event.id, { step, out, start: out.textContent });
      add(step);
      break;
    }
    case "progress":
    case "done": {
      const is = steps.get(event.id);
      if (is) {
        is.out.textContent = `${is.start}\n\n${event.text}`.trim().slice(0, 20_000);
        if (event.type == "done") {
          is.step.dataset.state = event.ok ? "yes" : "no";
        }
      }
      break;
    }
    case "list":
      $("todo").hidden = !event.list.length || event.list.every(item => item.state == "completed");
      $("todo").replaceChildren(...event.list.map(({ text, state }) => {
        const item = make("li", { textContent: text });
        item.dataset.state = state;
        return item;
      }));
      break;
    case "used":
      fullness();
      break;
    case "mode":
      show();
      break;
    case "status":
      $("status").textContent = event.text;
      break;
    case "note":
    case "error":
      add(make("p", { className: event.type, textContent: event.text }));
  }
}

// ---- questions ----

const lines = text => text.split("\n").map(line => make("div", { className: line.startsWith("- ") ? "less" : line.startsWith("+ ") ? "more" : "", textContent: line || " " }));

/** Shows one question at a time, and gives what the person said. */
let queue = Promise.resolve();
function ask(question, signal) {
  const mine = queue.then(() => new Promise((done, stop) => {
    signal?.throwIfAborted();
    const box = $("ask");
    delete box.dataset.first;
    const end = said => {
      signal?.removeEventListener("abort", stopped);
      box.hidden = true;
      box.replaceChildren();
      answering = null;
      words.focus();
      return done(said);
    };
    const stopped = () => {
      end();
      stop(signal.reason);
    };
    signal?.addEventListener("abort", stopped, { once: true });
    const button = (label, said) => {
      const node = make("button", { type: "button", textContent: label, className: /^(yes|Yes)\b/.test(said) && !box.dataset.first ? "main" : "" });
      if (node.className) {
        box.dataset.first = "1";
      }
      node.addEventListener("click", () => end(said));
      return node;
    };
    const reply = make("input", { placeholder: question.kind == "permission" ? "No, and say what to do instead" : "Something else", ariaLabel: "Your own answer" });
    reply.addEventListener("keydown", event => {
      if (event.key == "Enter" && !event.isComposing && reply.value.trim()) {
        event.preventDefault();
        end(reply.value.trim());
      }
    });
    if (question.kind == "permission") {
      const { title, detail, site, heavy, always } = question;
      box.replaceChildren(
        make("p", {}, make("strong", { textContent: `${title}?` }), make("br"), make("span", { textContent: `${site == "your files" ? "In" : "On"} ${site}.${heavy ? " This one is asked about every time." : ""}` })),
        ...(detail ? [make("pre", {}, ...lines(detail))] : []),
        button("Yes", "yes"),
        ...(always ? [button(always, "always")] : []),
        button("No", "no"), reply);
    } else {
      box.replaceChildren(
        ...(question.plan ? [make("div", { className: "said" }, ...draw(question.plan))] : []),
        make("p", {}, make("strong", { textContent: question.question })),
        ...(question.choices ?? []).map(choice => button(choice, choice)),
        ...(question.only ? [] : [reply]));
    }
    if (view.now != "chat") {
      view("chat");
    }
    box.hidden = false;
    answering = end;
    (box.querySelector("button:not(.code button)") ?? reply).focus();
  }));
  queue = mine.catch(() => {});
  return mine;
}

// ---- writing ----

const ui = {
  show: text => add(make("div", { className: "said" }, ...draw(text))),
  models: () => view("models"),
  efforts: () => view("efforts"),
  accounts: () => view("settings", "accounts"),
  chats: () => view("chats"),
  folder: pick,
  mode: show,
  fresh() {
    part = null;
    $("todo").hidden = true;
    begin();
    show();
  },
};

async function send(text) {
  if (!text.trim()) {
    return;
  }
  add(make("div", { className: "mine", textContent: text }));
  chat.scrollTop = chat.scrollHeight;
  try {
    const more = await typed(text, agent, ui);
    if (more) {
      await agent.send(more, [], text);
    }
  } catch (e) {
    add(make("p", { className: "error", textContent: e.message }));
  }
  show();
}

$("write").addEventListener("submit", event => {
  event.preventDefault();
  const text = words.value;
  if (agent.running && !text.trim()) {
    agent.stop();
    return;
  }
  words.value = "";
  suggest();
  view("chat");
  send(text);
});

let picked = 0;
function suggest() {
  const start = /^\/([\w:.-]*)$/.exec(words.value)?.[1];
  const found = start === undefined ? [] : known(agent).filter(([name]) => name.toLowerCase().startsWith(start.toLowerCase())).slice(0, 40);
  picked = Math.min(picked, Math.max(0, found.length - 1));
  $("suggest").hidden = !found.length;
  $("suggest").replaceChildren(...found.map(([name, about], i) => {
    const button = make("button", { type: "button", tabIndex: -1 }, `/${name}`, make("span", { textContent: about }));
    button.setAttribute("aria-current", i == picked);
    button.addEventListener("click", () => {
      words.value = `/${name} `;
      suggest();
      words.focus();
    });
    return make("li", {}, button);
  }));
  $("suggest").querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}
words.addEventListener("input", () => {
  picked = 0;
  suggest();
});
words.addEventListener("keydown", event => {
  if (event.isComposing) {
    return;
  }
  if (!$("suggest").hidden) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const now = $("suggest").querySelector('[aria-current="true"]');
    if (step) {
      event.preventDefault();
      picked = (picked + step + $("suggest").children.length) % $("suggest").children.length;
      suggest();
      return;
    }
    if (event.key == "Tab" && !event.shiftKey) {
      event.preventDefault();
      now.click();
      return;
    }
    if (event.key == "Enter" && !event.shiftKey && now.firstChild.data != words.value) {
      event.preventDefault();
      words.value = now.firstChild.data;
      $("write").requestSubmit();
      return;
    }
  }
  if (event.key == "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("write").requestSubmit();
  }
});
addEventListener("keydown", event => {
  if (event.key == "Escape") {
    if (view.now != "chat") {
      view("chat");
    } else if (agent.running) {
      agent.stop();
    }
  } else if (event.key == "Tab" && event.shiftKey && document.activeElement == words) {
    event.preventDefault();
    typed("/mode", agent, ui);
  }
});

// ---- the folder ----

/** Files and skills of a folder can steer the agent, so the person says once that they trust it. */
async function pick(path) {
  try {
    const wanted = path || (await host.pick());
    if (!wanted) {
      return;
    }
    if (agent.running) {
      ui.show("It is working. Stop it first.");
      return;
    }
    const at = await host.work(wanted);
    if (!settings.trusted?.includes(at)) {
      const said = await ask({ kind: "question", question: `Do you trust what is in ${at}? Aide reads the files there, and follows instructions and skills it holds.`, choices: ["Yes, work here", "No"], only: true });
      if (said != "Yes, work here") {
        host.rest();
        await agent.refresh();
        show();
        return;
      }
      settings.trusted = [...(settings.trusted ?? []), at].slice(-100);
    }
    settings.folder = at;
    await host.save();
    await agent.refresh();
    ui.show(`Working in \`${at}\`.`);
  } catch (e) {
    add(make("p", { className: "error", textContent: e.message }));
  }
  show();
}

// ---- settings and models ----

const TITLES = { settings: "Settings", models: "Models", efforts: "Effort", chats: "Old chats" };
function heading() {
  const first = shown(agent).find(part => part.who == "you")?.text;
  $("title").textContent = TITLES[view.now] ?? (first ? first.replace(/\s+/g, " ").slice(0, 80) : "Aide");
}

function view(name, tab) {
  view.now = name;
  if (name == "settings") {
    pickTab(tab ?? (settings.accounts?.length ? view.tab ?? "look" : "accounts"));
  }
  chat.hidden = name != "chat";
  for (const page of Object.keys(TITLES)) {
    $(page).hidden = name != page;
  }
  $("back").hidden = name == "chat";
  $("setup").setAttribute("aria-expanded", name == "settings");
  $("foot").hidden = name != "chat";
  show();
  const first = { chat: words, models: $("find"), chats: $("findchat"), efforts: $("effortlist").querySelector('[aria-current="true"]'), settings: view.tab == "accounts" ? $("provider") : $("tabs").querySelector('[aria-selected="true"]') }[name];
  first?.focus();
}

function pickTab(name) {
  view.tab = name;
  for (const tab of $("tabs").children) {
    const on = tab.dataset.tab == name;
    tab.setAttribute("aria-selected", on);
    tab.tabIndex = on ? 0 : -1;
    $(`tab-${tab.dataset.tab}`).hidden = !on;
  }
  if ((name == "servers" || name == "hooks") && !agent.running && !agent.known) {
    agent.setup().then(() => agent.join(undefined, false)).then(show, console.error);
  }
}
$("tabs").addEventListener("click", event => {
  const { tab } = event.target.dataset;
  if (tab) {
    pickTab(tab);
    show();
  }
});
$("tabs").addEventListener("keydown", event => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (step) {
    const all = [...$("tabs").children];
    const next = all[(all.findIndex(tab => tab.dataset.tab == view.tab) + step + all.length) % all.length];
    pickTab(next.dataset.tab);
    show();
    next.focus();
  }
});

function fullness() {
  const now = chosen(settings);
  const part = now && agent.used ? Math.round((agent.used / now.model.reads) * 100) : 0;
  $("full").textContent = part ? `${part}% full` : "";
  $("full").title = "How much of what the model can hold this chat uses";
}

// ---- how it looks ----

async function change(key, value) {
  settings.look = { ...lookOf(settings), [key]: value };
  putOn(settings);
  await host.save();
}
const radios = (id, key, all, draw = name => [name]) => {
  $(id).append(make("div", {}, ...Object.entries(all).map(([value, name]) => {
    const input = make("input", { type: "radio", name: key, value });
    input.addEventListener("change", () => change(key, value));
    return make("label", {}, input, ...draw(name, value));
  })));
};
radios("modes", "mode", LIGHTS);
radios("fonts", "font", FONTS);
radios("spaces", "space", SPACES);
radios("themes", "theme", THEMES, (name, value) => {
  const swatch = make("span", { className: "swatch" });
  swatch.dataset.theme = value;
  return [swatch, name];
});
$("size").addEventListener("input", () => {
  $("sizeis").textContent = $("size").value;
  change("size", Number($("size").value));
});
$("usual").addEventListener("click", async () => {
  delete settings.look;
  putOn(settings);
  await host.save();
  show();
});
function showLook() {
  const look = lookOf(settings);
  putOn(settings);
  for (const key of ["mode", "font", "space", "theme"]) {
    $("tab-look").querySelector(`input[name="${key}"][value="${look[key]}"]`).checked = true;
  }
  $("size").value = $("sizeis").textContent = look.size;
}

const row = (label, end) => {
  const button = make("button", { type: "button", textContent: "Remove" });
  button.addEventListener("click", async () => {
    await end();
    await host.save();
    show();
  });
  return make("li", {}, typeof label == "string" ? make("span", { textContent: label }) : label, button);
};

function show() {
  const now = chosen(settings);
  heading();
  fullness();
  showLook();
  put("mode", MODES[agent.mode].name);
  $("mode").dataset.mode = agent.mode;
  put("folder", host.disk ? host.disk.root.split(/[\\/]/).at(-1) || host.disk.root : "Choose a folder");
  $("folder").title = host.disk?.root ?? "Aide can work with files there";
  put("model", now ? `${now.model.name}, ${now.account.name}` : "Add an account");
  $("effort").hidden = !levels(now?.model).length;
  put("effort", `Effort: ${effortName(now?.model)}`);
  if (view.now == "efforts") {
    listEfforts();
  }
  if ($("start")) {
    begin();
  }
  if (view.now == "models") {
    listModels();
  }
  if (view.now == "chats") {
    listChats();
  }
  if (view.now != "settings") {
    return;
  }
  const accounts = (settings.accounts ??= []);
  $("accounts").replaceChildren(...accounts.map(one => {
    const name = make("input", { value: one.name, ariaLabel: "Name of this account" });
    name.addEventListener("change", async () => {
      const rest = accounts.filter(other => other != one);
      one.name = name.value.trim() && !rest.some(other => other.name.toLowerCase() == name.value.trim().toLowerCase()) ? name.value.trim() : nameFor(one.provider, rest);
      await host.save();
      show();
    });
    return row(name, () => accounts.splice(accounts.indexOf(one), 1));
  }));
  $("kept").textContent = host.kept;
  const none = text => make("li", { className: "note", textContent: text });
  $("allowed").replaceChildren(...(settings.allowed?.length ? settings.allowed.map(site => row(site, () => { settings.allowed = settings.allowed.filter(s => s != site); })) : [none("None. You can allow a site when Aide asks.")]));
  $("notes").replaceChildren(...(settings.notes?.length ? settings.notes.map(note => row(note, () => { settings.notes = settings.notes.filter(n => n != note); })) : [none("Nothing.")]));
  const servers = serversOf(agent);
  $("servers").replaceChildren(...(servers.length ? servers.map(({ name, state, about, mine, bad }) => {
    const words = make("span", {}, make("strong", { textContent: name }), make("small", { textContent: state }), make("small", { textContent: about, className: bad ? "less" : "" }));
    return mine ? row(words, async () => { await removeServer(host, name); again(); }) : make("li", {}, words);
  }) : [none("None yet.")]));
  $("serverlinelabel").firstChild.data = host.start ? "Address or command " : "Address ";
  $("serverline").placeholder = host.start ? "https://… or npx -y some-server" : "https://…";
  $("hooks").replaceChildren(...(agent.hooks.length ? agent.hooks.map(({ event, matcher, command, from }) => make("li", {}, make("span", {}, make("strong", { textContent: `${event}${matcher ? ` (${matcher})` : ""}` }), make("small", {}, make("code", { textContent: command })), make("small", { textContent: `From ${from}` })))) : [none(host.start ? "None in use." : "Chrome does not let extensions run commands. Hooks work in luno.")]));
  $("hooksagain").hidden = !host.start;
  $("keepchats").checked = !settings.forget;
  listProviders();
}

/** Looks for servers and hooks again. Questions about them are asked in the chat. */
async function again(from = view.tab) {
  if (agent.running) {
    return;
  }
  try {
    await agent.setup();
    await agent.join(undefined, true);
  } catch (e) {
    $("serverproblem").textContent = e.message;
  }
  $("status").textContent = "";
  view("settings", from);
}
$("again").addEventListener("click", () => again());
$("hooksagain").addEventListener("click", () => again());
$("addserver").addEventListener("submit", async event => {
  event.preventDefault();
  $("serverproblem").textContent = "";
  try {
    await addServer(host, { name: $("servername").value, line: $("serverline").value, key: $("serverkey").value });
    $("addserver").reset();
    await again();
  } catch (e) {
    $("serverproblem").textContent = e.message;
  }
});

// ---- old chats ----

$("keepchats").addEventListener("change", async () => {
  settings.forget = !$("keepchats").checked;
  await host.save();
});
$("forgetall").addEventListener("click", async () => {
  const all = await host.chats.list();
  if (all.length && (await ask({ kind: "question", question: `Delete all ${all.length} old chats? This cannot be undone.`, choices: ["Yes, delete them", "No"], only: true })) == "Yes, delete them") {
    for (const { id } of all) {
      await host.chats.remove(id);
    }
  }
  view("settings", "keeps");
});

async function listChats() {
  const wanted = $("findchat").value.trim().toLowerCase();
  const all = await host.chats.list();
  const found = all.filter(({ title, folder }) => `${title} ${folder ?? ""}`.toLowerCase().includes(wanted));
  $("chatlist").replaceChildren(...found.map(({ id, title, time, folder }) => {
    const button = make("button", { type: "button", title }, make("span", { textContent: title }), make("small", { textContent: [when(time), folder?.split(/[\\/]/).at(-1), id == agent.id && "open now"].filter(Boolean).join(", ") }));
    button.addEventListener("click", () => reopen(id));
    return row(button, () => host.chats.remove(id));
  }));
  if (!found.length) {
    $("chatlist").replaceChildren(make("li", { className: "note", textContent: all.length ? "No chat with those words." : settings.forget ? "Chats are not kept. You can change that in Settings, under Privacy." : "None yet. Your chats are kept here, on this computer." }));
  }
}
$("findchat").addEventListener("input", listChats);

async function reopen(id) {
  view("chat");
  if (id == agent.id) {
    return;
  }
  if (agent.running) {
    ui.show("It is working. Stop it first.");
    return;
  }
  try {
    const old = await host.chats.read(id);
    if (old.folder && settings.trusted?.includes(old.folder) && old.folder != host.disk?.root) {
      await host.work(old.folder).catch(() => ui.show(`The folder of that chat, \`${old.folder}\`, cannot be opened now.`));
    }
    agent.open(old);
    await agent.refresh();
    part = null;
    chat.replaceChildren(...shown(agent).flatMap(is => {
      if (is.note) {
        return [make("p", { className: "note", textContent: is.note })];
      }
      if (is.title) {
        const step = make("details", {}, make("summary", {}, make("span", { textContent: is.title })), make("pre", { textContent: "What it gave is not shown for old chats." }));
        step.dataset.state = is.ok ? "yes" : "no";
        return [step];
      }
      return [is.who == "you" ? make("div", { className: "mine", textContent: is.text }) : make("div", { className: "said" }, ...draw(is.text))];
    }));
    chat.scrollTop = chat.scrollHeight;
  } catch (e) {
    add(make("p", { className: "error", textContent: `That chat cannot be opened. ${e.message}` }));
  }
  show();
}

let adding = null;
function listProviders() {
  const wanted = $("provider").value.trim().toLowerCase();
  const all = [...PROVIDERS, { id: "own", name: "My own server", models: [] }];
  const found = adding && nameOf(adding).toLowerCase() == wanted ? [] : all.filter(({ id, name }) => !wanted || name.toLowerCase().includes(wanted) || id.includes(wanted));
  $("providers").replaceChildren(...found.slice(0, 60).map(({ id, name }) => {
    const button = make("button", { type: "button", textContent: name, role: "option" });
    button.addEventListener("click", () => choose(id));
    return button;
  }));
  $("details").hidden = !adding || !!found.length;
}
const nameOf = id => provider(id)?.name ?? "My own server";
const field = (id, label) => {
  const input = make("input", { autocomplete: "off" });
  input.dataset.ask = id;
  return make("label", {}, `${label} `, input);
};
function choose(id) {
  adding = id;
  const one = provider(id);
  $("provider").value = nameOf(id);
  $("asks").replaceChildren(...(one ? asked(id).map(ask => field(ask.id, ask.label)) : [field("base", "Address, such as http://127.0.0.1:11434/v1")]));
  const whole = /^(google|sap)$/.test(one?.sign ?? "");
  $("fileline").hidden = !whole;
  $("keyline").hidden = whole;
  $("page").replaceChildren(...(one?.page ? [make("a", { href: one.page, textContent: `About ${one.name}` })] : []));
  $("problem").textContent = "";
  listProviders();
  $("details").querySelector("label:not([hidden]) :is(input, textarea)").focus();
}
$("provider").addEventListener("input", () => {
  adding = null;
  listProviders();
});
$("add").addEventListener("submit", async event => {
  event.preventDefault();
  if (!adding) {
    $("providers").querySelector("button")?.click();
    return;
  }
  const asks = Object.fromEntries([...$("asks").querySelectorAll("input")].map(input => [input.dataset.ask, input.value]));
  try {
    const one = account({ id: adding, own: $("own").value, key: $("keyfile").value || $("key").value, base: asks.base, asks }, settings.accounts);
    $("problem").textContent = "";
    await look(one).catch(e => {
      throw new Error(`Not added. ${e.message}`);
    });
    settings.accounts.push(one);
    if (sections([one])[0].models.length) {
      settings.choice = { account: one.at, model: sections([one])[0].models[0].id };
    }
    await host.save();
    $("add").reset();
    adding = null;
    view("models");
  } catch (e) {
    $("problem").textContent = e.message;
  }
});

const thousand = n => (n >= 1e6 ? `${Math.round(n / 1e5) / 10}M` : `${Math.round(n / 1000)}k`);
function listModels() {
  const wanted = $("find").value.trim().toLowerCase();
  const now = chosen(settings);
  const parts = sections(settings.accounts ?? []).flatMap(({ account: one, models }) => {
    const found = models.filter(model => !wanted || model.name.toLowerCase().includes(wanted) || model.id.toLowerCase().includes(wanted) || one.name.toLowerCase().includes(wanted));
    return found.length ? [make("h2", { textContent: one.name }), ...found.map(model => {
      const button = make("button", { type: "button", title: model.id }, make("span", { textContent: model.name }), make("small", { textContent: [model.gone && "may be gone", model.free && "free", model.sees && "sees pictures", thousand(model.reads)].filter(Boolean).join(", ") }));
      button.setAttribute("aria-current", now?.account == one && now.model.id == model.id);
      button.addEventListener("click", async () => {
        settings.choice = { account: one.at, model: model.id };
        await host.save();
        view("chat");
      });
      return button;
    })] : [];
  });
  $("modellist").replaceChildren(...(parts.length ? parts : [make("p", { className: "note", textContent: settings.accounts?.length ? "No model of that name." : "Add an account first." })]));
}
$("find").addEventListener("input", listModels);

function listEfforts() {
  $("effortlist").replaceChildren(...effortsOf(chosen(settings).model).map(({ level, name, about, now }) => {
    const button = make("button", { type: "button" }, make("span", { textContent: name }), make("small", { textContent: about }));
    button.setAttribute("aria-current", now);
    button.addEventListener("click", async () => {
      await think(host, level);
      view("chat");
    });
    return button;
  }));
}
$("effort").addEventListener("click", () => view("efforts"));

$("model").addEventListener("click", () => (settings.accounts?.length ? view("models") : view("settings", "accounts")));
$("setup").addEventListener("click", () => view(view.now == "settings" ? "chat" : "settings"));
$("old").addEventListener("click", () => view(view.now == "chats" ? "chat" : "chats"));
$("back").addEventListener("click", () => view("chat"));
$("mode").addEventListener("click", () => typed("/mode", agent, ui));
$("folder").addEventListener("click", () => pick());
$("fresh").addEventListener("click", () => {
  typed("/new", agent, ui);
  view("chat");
});
document.addEventListener("click", event => {
  const link = event.target.closest?.("a[href]");
  if (link) {
    event.preventDefault();
    host.open(link.href);
  }
});

function begin() {
  const start = make("div", { id: "start" }, make("img", { src: host.logo, alt: "" }));
  if (chosen(settings)) {
    const tries = [["page", "Sum up the page I am on"], ["tabs", "Compare my open tabs in a table"], ...(host.disk ? [["folder", "Explain what is in this folder"]] : [])];
    start.append(make("strong", { textContent: "What should we do?" }), make("p", { textContent: "Aide can use your tabs, and files in a folder you choose. It asks before it changes anything." }), ...tries.map(([name, text]) => {
      const button = make("button", { type: "button" }, icon(name), text);
      button.addEventListener("click", () => send(text));
      return button;
    }));
  } else {
    const button = make("button", { type: "button", className: "main", textContent: "Add an account" });
    button.addEventListener("click", () => view("settings", "accounts"));
    start.append(make("strong", { textContent: "Bring your own model" }), make("p", { textContent: "Aide works with a key from OpenCode Zen, NVIDIA or any of the other providers, or with a model on your own computer." }), button);
  }
  chat.replaceChildren(start);
}

changed(() => show());
addEventListener("unload", () => {
  agent.end();
  host.end?.();
});
for (const one of settings.accounts ?? []) {
  look(one).then(show, () => {}); // a server on this computer may be off
}
document.body.inert = false; // until here a press would have been lost
if (settings.folder && settings.trusted?.includes(settings.folder)) {
  await host.work(settings.folder).then(at => at == settings.folder || host.rest(), () => {});
}
agent.setup().catch(console.error);
if (!view.now) {
  view("chat"); // unless the person has opened something meanwhile
}
begin();
globalThis.aide = { agent, host }; // for the tests
