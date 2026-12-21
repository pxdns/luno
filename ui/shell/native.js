// The small part of shell.js that island.js needs, for the pages luno-desktop shows in their own
// native windows (/native?view=island and /native?view=clip).
const $ = (id) => document.getElementById(id);
let S = null;
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids) if (k !== "" && k != null) e.append(k);
  return e;
}
function toast(m) { const t = $("toast"); t.textContent = m; t.className = "show"; clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = ""), 3200); }
function render() { Island.sync(); }
async function api(op) {
  const j = await (await fetch("/api/do", { method: "POST", headers: { "content-type": "application/json", "x-luno": "1" }, body: JSON.stringify(op) })).json();
  if (j.error) { toast(j.error); return false; }
  S = j; render(); return true;
}
async function refresh() { try { S = await (await fetch("/api/state")).json(); } catch { return; } render(); }
window.Luno = { el, state: () => S, op: api, render, toast };
document.addEventListener("DOMContentLoaded", () => {
  refresh();
  if (new URLSearchParams(location.search).get("view") === "island") setInterval(refresh, 2000); // download progress
});
