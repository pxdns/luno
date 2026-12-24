/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The panel: draws what the agent does, and takes what the person says. */

import { account, asked, chosen, look, nameFor, PROVIDERS, provider, sections, levels } from "./accounts.mjs";
import { Agent, MODES } from "./agent.mjs";
import { effortName, effortsOf, think, known, typed } from "./commands.mjs";
import { host as open, changed } from "./host.mjs";
import { draw } from "./words.mjs";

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
      $("send").textContent = event.busy ? "Stop" : "Send";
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
          part.box.before(make("details", {}, make("summary", { textContent: "Thoughts" }), part.thoughts));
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
      const step = make("details", {}, make("summary", { textContent: event.title }), out);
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
      $("model").title = `This chat uses about ${Math.round((event.used / event.reads) * 100)}% of what the model can hold`;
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
      const node = make("button", { type: "button", textContent: label });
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
        make("p", {}, make("strong", { textContent: `${title}?` }), make("br"), `${site == "your files" ? "In" : "On"} ${site}.${heavy ? " This one is asked about every time." : ""}`),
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
    box.hidden = false;
    answering = end;
    (box.querySelector("button") ?? reply).focus();
  }));
  queue = mine.catch(() => {});
  return mine;
}

// ---- writing ----

const ui = {
  show: text => add(make("div", { className: "said" }, ...draw(text))),
  models: () => view("models"),
  efforts: () => view("efforts"),
  accounts: () => view("settings"),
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
      await agent.send(more);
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

function view(name) {
  view.now = name;
  chat.hidden = name != "chat";
  $("settings").hidden = name != "settings";
  $("models").hidden = name != "models";
  $("efforts").hidden = name != "efforts";
  $("setup").textContent = name == "chat" ? "Settings" : "Done";
  $("setup").setAttribute("aria-expanded", name != "chat");
  $("foot").hidden = name != "chat";
  show();
  if (name == "models") {
    $("find").focus();
  } else if (name == "efforts") {
    $("effortlist").querySelector('[aria-current="true"]')?.focus();
  } else if (name == "settings") {
    $("provider").focus();
  } else {
    words.focus();
  }
}

const row = (label, end) => {
  const button = make("button", { type: "button", textContent: "Remove" });
  button.addEventListener("click", async () => {
    end();
    await host.save();
    show();
  });
  return make("li", {}, typeof label == "string" ? make("span", { textContent: label }) : label, button);
};

function show() {
  const now = chosen(settings);
  $("mode").textContent = MODES[agent.mode].name;
  $("folder").textContent = host.disk ? host.disk.root.split(/[\\/]/).at(-1) || host.disk.root : "Choose a folder";
  $("folder").title = host.disk?.root ?? "Aide can work with files there";
  $("model").textContent = now ? `${now.model.name}, ${now.account.name}` : "Add an account";
  $("effort").hidden = !levels(now?.model).length;
  $("effort").textContent = `Effort: ${effortName(now?.model)}`;
  if (view.now == "efforts") {
    listEfforts();
  }
  if ($("start")) {
    begin();
  }
  if (view.now == "models") {
    listModels();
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
  listProviders();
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

$("model").addEventListener("click", () => view(settings.accounts?.length ? "models" : "settings"));
$("setup").addEventListener("click", () => view(view.now == "chat" ? "settings" : "chat"));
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
  const start = make("div", { id: "start" });
  if (chosen(settings)) {
    start.append(make("strong", { textContent: "What should we do?" }), make("p", { textContent: "Aide can use your tabs, and files in a folder you choose. It asks before it changes anything." }));
  } else {
    const button = make("button", { type: "button", textContent: "Add an account" });
    button.addEventListener("click", () => view("settings"));
    start.append(make("strong", { textContent: "Bring your own model" }), make("p", { textContent: "Aide works with a key from OpenCode Zen, NVIDIA or any of the other providers, or with a model on your own computer." }), button);
  }
  chat.replaceChildren(start);
}

changed(() => show());
addEventListener("unload", () => {
  agent.clear();
  host.end?.();
});
for (const one of settings.accounts ?? []) {
  look(one).then(show, () => {}); // a server on this computer may be off
}
if (settings.folder && settings.trusted?.includes(settings.folder)) {
  await host.work(settings.folder).then(at => at == settings.folder || host.rest(), () => {});
}
agent.setup().catch(console.error);
view("chat");
begin();
globalThis.aide = { agent, host }; // for the tests
