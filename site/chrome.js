// The page takes the colour of the Space in view, and the line on the news page follows the hand.
// Without this script every picture can still be scrolled to and read.
const strip = document.querySelector(".swipe");
const pick = document.querySelector(".pick");
const names = [...pick.children];
const calm = matchMedia("(prefers-reduced-motion: reduce)");

pick.hidden = false;
const step = () => strip.children[1].offsetLeft - strip.children[0].offsetLeft;
strip.addEventListener("scroll", () => {
  const now = Math.max(0, Math.min(names.length - 1, Math.round(strip.scrollLeft / step())));
  document.body.dataset.space = now;
  names.forEach((name, i) => name.setAttribute("aria-pressed", i == now));
}, { passive: true });
names.forEach((name, i) => name.addEventListener("click", () => strip.scrollTo({ left: i * step(), behavior: calm.matches ? "auto" : "smooth" })));

const wipe = document.querySelector(".wipe"), line = wipe.querySelector("input");
line.hidden = false;
line.addEventListener("input", () => {
  // the middle of the round handle, which stops half its width before either edge
  const at = line.value / 100;
  wipe.style.setProperty("--at", at == 0 || at == 1 ? `${at * 100}%` : `calc(27px + (100% - 54px) * ${at})`);
});
