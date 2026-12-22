{
  // Choosing a Space swaps the picture and gives the whole page that Space's colour.
  const pick = document.getElementById("pick"), view = document.getElementById("view"), tabs = [...pick.children];
  const go = (b, focus) => {
    const s = b.dataset.s;
    for (const t of tabs) { t.setAttribute("aria-selected", String(t === b)); t.tabIndex = t === b ? 0 : -1; }
    for (const i of view.children) i.hidden = i.dataset.s !== s;
    view.setAttribute("aria-labelledby", b.id); document.body.dataset.space = s;
    if (focus) b.focus();
  };
  pick.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) go(b); });
  pick.addEventListener("keydown", (e) => {
    const i = tabs.indexOf(document.activeElement), n = tabs.length;
    const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); go(tabs[to], true); }
  });
  const said = document.getElementById("copied"), cmds = document.getElementById("cmds");
  document.getElementById("copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(cmds.textContent); said.textContent = "Copied."; }
    catch { getSelection().selectAllChildren(cmds); said.textContent = "Couldn't copy, so the commands are selected for you."; }
  });
}
