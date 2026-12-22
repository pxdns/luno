// Turns the scroll position into numbers the stylesheet animates with. Without this script the
// page is simply a page: every picture and every word is there.
const root = document.documentElement;
const scenes = [...document.querySelectorAll("[data-scene]")];
const late = document.querySelector(".late");
const spaces = document.querySelector(".spaces");
const mac = document.querySelector(".mac");
const onMac = [...mac.querySelectorAll(".screen img")];
const inside = document.querySelector(".inside");
const layers = [...inside.querySelectorAll(".plate i")];
const labels = [...inside.querySelectorAll("li")];
const pictures = [...spaces.querySelectorAll(".stack img")];
const names = [...spaces.querySelectorAll(".names li")];

const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (v) => v * v * (3 - 2 * v);

/** How far a scene has been scrolled: 0 when it reaches the top, 1 when its end reaches the bottom. */
function progress(scene) {
  const box = scene.getBoundingClientRect(), extra = box.height - innerHeight;
  return extra > 40 ? clamp(-box.top / extra) : clamp((innerHeight - box.top) / (innerHeight + box.height));
}

/** The window leans back, its layers lift off one after another from the top, each with its name, and it closes again. */
function explode() {
  const box = inside.getBoundingClientRect();
  if (!inside.classList.contains("moving") || box.bottom < 0 || box.top > innerHeight) {
    return;
  }
  const p = progress(inside), whole = ease(clamp((p - 0.86) / 0.14));
  const lean = ease(clamp((p - 0.03) / 0.2)) * (1 - whole);
  /** How far layer i has come off the one below it. */
  const off = (i) => ease(clamp((p - 0.14 - (layers.length - 1 - i) * 0.095) / 0.12)) * (1 - whole);
  inside.style.setProperty("--e", lean.toFixed(4));
  let height = 0;
  layers.forEach((corner, i) => {
    height += i && off(i);
    corner.parentElement.style.setProperty("--up", height.toFixed(4));
    corner.parentElement.style.setProperty("--off", off(i).toFixed(4));
  });
  inside.style.setProperty("--rise", (height / (layers.length - 1)).toFixed(4));
  inside.style.setProperty("--turn", (p - 0.5).toFixed(4));
  const list = labels[0].parentElement.getBoundingClientRect(), column = list.width * (innerWidth < 760 ? 0.72 : 0.68);
  const corners = layers.map((i) => i.getBoundingClientRect());
  const start = Math.max(column, ...corners.map((c) => c.left - list.left + (innerWidth < 760 ? 18 : 60)));
  labels.forEach((label, i) => {
    const seen = ease(clamp((off(i) - 0.45) / 0.5)) * (1 - ease(clamp((p - 0.83) / 0.05)));
    label.style.setProperty("--seen", seen.toFixed(4));
    label.style.setProperty("--line", `${Math.max(0, start - 14 - (corners[i].left - list.left)).toFixed(1)}px`);
    label.style.transform = `translate(${start.toFixed(1)}px, calc(${(corners[i].top - list.top).toFixed(1)}px - 0.72em))`;
  });
}

let queued = false;
function draw() {
  queued = false;
  for (const scene of scenes) {
    const box = scene.getBoundingClientRect();
    if (box.bottom > -innerHeight && box.top < innerHeight * 2) {
      const p = scene.classList.contains("hero") ? clamp(-box.top / box.height) : progress(scene);
      scene.style.setProperty("--p", p.toFixed(4));
    }
  }
  /** One picture after another as the scene goes by; returns which one it is at. */
  const turn = (scene, all, quick) => {
    const at = progress(scene) * (all.length - 0.4);
    all.forEach((picture, i) => picture.style.setProperty("--on", i ? ease(clamp((at - i + 0.35) / quick)).toFixed(4) : 1));
    return at;
  };
  const at = turn(spaces, pictures, 0.45);
  turn(mac, onMac, 0.25);
  explode();
  const now = Math.min(names.length - 1, Math.max(0, Math.floor(at + 0.13)));
  names.forEach((name, i) => name.classList.toggle("now", i == now));

  const night = ease(clamp((progress(late) - 0.22) / 0.5));
  root.style.setProperty("--night", night.toFixed(4));
  root.style.setProperty("--page", clamp(scrollY / (root.scrollHeight - innerHeight)).toFixed(4));
  root.classList.toggle("night-now", night > 0.5);
}

// Scrolling glides to a stop, and links glide to their section. People who asked for less motion
// scroll as they always do, and the keyboard, touch and find-in-page work as before.
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  new Lenis({ autoRaf: true, lerp: 0.085, anchors: true });
  inside.classList.add("moving"); // others see the window whole, and the names below it
}

const queue = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
addEventListener("scroll", queue, { passive: true });
addEventListener("resize", queue);
draw();

for (const button of document.querySelectorAll(".line button")) {
  button.hidden = !navigator.clipboard;
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(button.previousElementSibling.textContent);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });
}
