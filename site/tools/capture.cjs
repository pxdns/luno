// Captures real luno UI states for the website. Run through ./scripts/site-shots.
const { chromium } = require("playwright");
const fs = require("node:fs"), path = require("node:path");
const url = process.argv[2], work = process.env.WORK, out = process.env.OUT;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "dark" });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
  const op = (o) => p.evaluate((o) => Luno.op(o), o);
  const st = () => p.evaluate(() => Luno.state());
  const set = (f) => p.evaluate(f);
  const shot = async (name) => { await wait(450); await p.screenshot({ path: path.join(out, name + ".png") }); };
  const f = (n) => "file://" + path.join(work, n);
  await p.goto(url); await p.waitForSelector("#tour"); await p.keyboard.press("Escape"); await wait(500);

  // Home: set mode/material explicitly, open the pages as tabs
  await set(() => { Appearance.A.mode = "dark"; Appearance.A.material = "glass"; Appearance.apply(); Luno.render(); });
  let s = await st(); const home = s.spaces[0];
  // pin two, make a folder
  const tabs = home.tabs.map((t) => t.id);
  await op({ op: "pin", tab: tabs[0] }); await op({ op: "pin", tab: tabs[1] });
  await op({ op: "new_tab" });
  await shot("home-dark-glass");

  // Work (orange briefcase), Research (blue book), Play (violet game)
  const mk = async (name, color, icon, pages) => {
    await op({ op: "new_space", name, color, icon });
    for (const pg of pages) { await op({ op: "new_tab" }); const a = (await st()).spaces.find((x) => x.name === name); const t = a.tabs[a.tabs.length - 1]; await op({ op: "navigate", tab: t.id, url: f(pg) }); }
    return (await st()).spaces.find((x) => x.name === name);
  };
  const work_ = await mk("Work", "#e8702a", "briefcase", ["release.html", "filters.html", "tokens.html"]);
  const res = await mk("Research", "#3d7be0", "book", ["url.html", "lifecycle.html"]);
  const play = await mk("Play", "#a259e6", "game", ["tokens.html"]);

  // Work: reader page, folder, split
  const byTitle = async (space, title) => (await st()).spaces.find((x) => x.id === space).tabs.find((t) => (t.title || "").includes(title));
  await op({ op: "switch_space", space: work_.id });
  await op({ op: "focus", tab: (await byTitle(work_.id, "Release checklist")).id });
  await op({ op: "new_folder", name: "Specs" });
  await op({ op: "to_folder", tab: (await byTitle(work_.id, "Filter list")).id, folder: (await st()).spaces.find((x) => x.id === work_.id).folders[0].id });
  await shot("work-dark-reader");
  await p.locator("#split").click(); await wait(600);
  await shot("work-split");
  await p.locator("#split").click(); await wait(300);

  // Research / Play for the Spaces comparison
  await op({ op: "switch_space", space: res.id }); await op({ op: "focus", tab: (await byTitle(res.id, "Tab lifecycle")).id }); await shot("research-dark");
  await op({ op: "switch_space", space: play.id }); await op({ op: "focus", tab: (await byTitle(play.id, "Design tokens")).id }); await shot("play-dark");

  // Command bar
  await op({ op: "switch_space", space: work_.id });
  await p.keyboard.press("Control+k"); await p.fill("#palette-input", "re"); await wait(500); await shot("command-bar");
  await p.keyboard.press("Escape");

  // Context menu
  await op({ op: "focus", tab: (await byTitle(work_.id, "Release checklist")).id });
  await p.locator("#tabs .tab").nth(1).click({ button: "right" }); await shot("tab-menu");
  await p.keyboard.press("Escape");

  // Light, glass vs solid
  await set(() => { Appearance.A.mode = "light"; Appearance.apply(); Luno.render(); });
  await shot("work-light-glass");
  await set(() => { Appearance.A.material = "solid"; Appearance.apply(); Luno.render(); });
  await shot("work-light-solid");
  await set(() => { Appearance.A.mode = "dark"; Appearance.apply(); Luno.render(); });
  await shot("work-dark-solid");
  await set(() => { Appearance.A.material = "glass"; Appearance.apply(); Luno.render(); });

  // Settings: themes
  await p.keyboard.press("Control+,"); await wait(600); await shot("settings-themes");
  await p.locator("#close-settings").click();

  // Galaxy
  await p.keyboard.press("Control+Shift+G"); await wait(3500); await shot("galaxy");
  await p.keyboard.press("Escape");
  console.log("done", errs);
  await b.close();
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
