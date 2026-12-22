// Turns the scroll position into numbers the stylesheet animates with. Without this script the
// page is simply a page: every picture and every word is there.
const root = document.documentElement;
const scenes = [...document.querySelectorAll("[data-scene]")];
const late = document.querySelector(".late");
const spaces = document.querySelector(".spaces");
const mac = document.querySelector(".mac");
const onMac = [...mac.querySelectorAll(".screen img")];
const pictures = [...spaces.querySelectorAll(".stack img")];
const names = [...spaces.querySelectorAll(".names li")];

const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (v) => v * v * (3 - 2 * v);

/** How far a scene has been scrolled: 0 when it reaches the top, 1 when its end reaches the bottom. */
function progress(scene) {
  const box = scene.getBoundingClientRect(), extra = box.height - innerHeight;
  return extra > 40 ? clamp(-box.top / extra) : clamp((innerHeight - box.top) / (innerHeight + box.height));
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
}

const queue = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
addEventListener("scroll", queue, { passive: true });
addEventListener("resize", queue);
draw();
