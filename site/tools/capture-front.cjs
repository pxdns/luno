// Captures the front page's pictures from the real luno interface. Run through ./scripts/site-shots.
// The Spaces, tabs and pages are examples made for the pictures; everything drawn is luno itself.
const { chromium } = require("playwright");
const fs = require("node:fs"), path = require("node:path");
const url = process.argv[2], out = process.env.OUT;
// A short folder name, because the address bar and search show it.
const pages = "/tmp/pages"; fs.mkdirSync(pages); process.on("exit", () => fs.rmSync(pages, { recursive: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const page = (title, body = "") => { const f = path.join(pages, title.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".html"); fs.writeFileSync(f, `<!doctype html><title>${esc(title)}</title><h1>${esc(title)}</h1>${body}`); return "file://" + f; };
const SPACES = [
  { name: "Home", color: "#2f8f7d", icon: "home", pins: ["Shopping list", "Calendar"], folder: ["Recipes", ["Tomato and lentil soup", "Overnight focaccia"]], tabs: ["Weekend in the hills", "Bike repair guide", "Library renewals"] },
  { name: "Work", color: "#d9622b", icon: "briefcase", pins: ["Team notes", "Release checklist"], folder: ["Specs", ["Tab lifecycle", "Colour tokens"]], tabs: ["Quarterly plan", "Meeting agenda", "Expense policy"] },
  { name: "Study", color: "#3d6fd6", icon: "book", pins: ["Course outline"], folder: ["Essay sources", ["The history of maps", "Longitude, explained"]], tabs: ["Lecture 6 slides", "Essay draft", "Exam timetable", "Referencing guide"] },
  { name: "Play", color: "#8a4fd0", icon: "game", pins: ["Puzzle of the day"], folder: ["Films to watch", ["Festival programme"]], tabs: ["Chess openings", "Guitar tabs", "Campsite map"] },
];
const TEXT = {
  "Quarterly plan": "<p>Finish the settings page first, and test it with five people before anyone writes the guide.</p><p>After that: faster search across every Space, then a tidier import screen.</p><p>Sync between computers waits until both of those are done.</p>",
  "Team notes": "<p>Thursday: the settings page is ready for a first look. Two people found the wallpaper picker without help, one did not.</p><p>We agreed to move it higher up and try again next week.</p><p>The upgrade guide still needs an owner.</p>",
};
(async () => {
  const b = await chromium.launch(), errs = [];
  const ctx = await b.newContext({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: 2, colorScheme: "light", locale: "en-GB" });
  const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(String(e)));
  await p.clock.install({ time: new Date(2026, 4, 14, 10, 24) });
  const op = async (o) => { if (!(await p.evaluate((o) => Luno.op(o), o))) throw new Error("refused: " + JSON.stringify(o)); };
  const st = () => p.evaluate(() => Luno.state());
  const shot = async (name, opt = {}) => { await p.mouse.move(900, 845); await p.clock.runFor(800); await wait(500); await p.screenshot({ path: path.join(out, name + ".png"), ...opt }); };
  await p.goto(url); await p.waitForSelector("#tour"); await p.keyboard.press("Escape");
  await p.evaluate(() => { Appearance.A.mode = "light"; Appearance.A.material = "glass"; Appearance.apply(); });
  const ids = {};
  for (const [i, s] of SPACES.entries()) {
    if (i) await op({ op: "new_space", name: s.name, color: s.color, icon: s.icon }); else { const h = (await st()).spaces[0]; await op({ op: "space_style", space: h.id, color: s.color, icon: s.icon }); }
    const add = async (title) => { await op({ op: "new_tab" }); const t = (await st()).spaces.find((x) => x.name === s.name).tabs.at(-1); await op({ op: "navigate", tab: t.id, url: page(title, TEXT[title]) }); return t.id; };
    const first = (await st()).spaces.find((x) => x.name === s.name).tabs.map((t) => t.id);
    for (const t of s.pins) await op({ op: "pin", tab: await add(t), pinned: true });
    await op({ op: "new_folder", name: s.folder[0] });
    const fid = (await st()).spaces.find((x) => x.name === s.name).folders[0].id;
    for (const t of s.folder[1]) await op({ op: "to_folder", tab: await add(t), folder: fid });
    const last = []; for (const t of s.tabs) last.push(await add(t));
    await op({ op: "sleep", tab: last[1] });
    for (const t of first) await op({ op: "close", tab: t });
    await op({ op: "new_tab" });
    ids[s.name] = (await st()).spaces.find((x) => x.name === s.name);
  }
  for (const s of SPACES) { await op({ op: "switch_space", space: ids[s.name].id }); const k = s.name.toLowerCase(); await shot("space-" + k); await shot("side-" + k, { clip: { x: 8, y: 8, width: 284, height: 424 } }); }
  const tab = async (title) => (await st()).spaces.flatMap((x) => x.tabs).find((t) => t.title === title).id;
  await op({ op: "switch_space", space: ids.Work.id }); await op({ op: "focus", tab: await tab("Team notes") }); await op({ op: "focus", tab: await tab("Quarterly plan") });
  await p.locator("#split").click(); await shot("split", { clip: { x: 294, y: 0, width: 1066, height: 620 } });
  await p.locator("#split").click();
  await p.keyboard.press("Control+k"); await p.fill("#palette-input", "le"); await shot("search", { clip: { x: 340, y: 60, width: 680, height: 480 } }); await p.keyboard.press("Escape");
  console.log("done", errs); await b.close(); if (errs.length) process.exit(1);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
