"use strict";
// Built-in icon library (24x24, stroke = currentColor) + custom SVG sanitizer.
// Icons are drawn from primitive path data; custom SVG is parsed with DOMParser
// and rebuilt from an allowlist, never inserted as markup.
const NS = "http://www.w3.org/2000/svg";
const ICONS = {
  circle: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z",
  home: "M4 11l8-7 8 7M6 10v9h12v-9M10 19v-5h4v5",
  briefcase: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  book: "M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10",
  code: "M9 8l-4 4 4 4M15 8l4 4-4 4M13 6l-2 12",
  star: "M12 4l2.4 5 5.6.7-4.1 3.9 1 5.5L12 16.4 7.1 19.1l1-5.5L4 9.7 9.6 9z",
  heart: "M12 19s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 7.6a3.8 3.8 0 0 1 7 1.9C19 14.600 12 19 12 19z",
  bolt: "M13 3L6 13h5l-1 8 7-10h-5z",
  globe: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16zM4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16",
  folder: "M4 7a1 1 0 0 1 1-1h4l2 2h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z",
  music: "M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0a2.500 2.500 0 0 1 5 0zM19 16a2.500 2.500 0 1 1-5 0a2.500 2.500 0 0 1 5 0z",
  camera: "M4 8h3l2-2h6l2 2h3v11H4zM12 11a3.500 3.500 0 1 0 0 7a3.500 3.500 0 0 0 0-7z",
  cart: "M3 5h2l2 10h10l2-7H6M9 19v.1M16 19v.1",
  flask: "M10 4h4M11 4v5l-5 9a1.500 1.500 0 0 0 1.300 2h9.400a1.500 1.500 0 0 0 1.300-2l-5-9V4M8 15h8",
  game: "M6 8h12a3 3 0 0 1 3 3v3a3 3 0 0 1-5.300 2H8.300A3 3 0 0 1 3 14v-3a3 3 0 0 1 3-3zM8 11v4M6 13h4M16 12v.1M18 14v.1",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  chat: "M5 5h14v10H10l-4 4v-4H5z",
  cloud: "M7 18a4 4 0 0 1-.5-7.900A5.500 5.500 0 0 1 17 9a4.500 4.500 0 0 1 0 9z",
  leaf: "M5 19C5 10 10 5 19 5c0 9-5 14-14 14zM5 19l7-7",
  moon: "M19 14.500A7.500 7.500 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z",
  sun: "M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M5.600 18.400L7 17M17 7l1.400-1.400",
  terminal: "M4 5h16v14H4zM7.500 9.500l3 2.500-3 2.500M13 15h4",
  shield: "M12 4l7 3v5c0 4-3 7-7 8c-4-1-7-4-7-8V7z",
  bookmark: "M7 4h10v16l-5-4-5 4z",
  pin: "M9 4h6l-1 5 3 3H7l3-3zM12 12v8",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  layers: "M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4",
  search: "M11 5a6 6 0 1 0 0 12a6 6 0 0 0 0-12zM16 16l4 4",
  split: "M4 5h16v14H4zM12 5v14",
  command: "M9 9h6v6H9zM9 9V7a2 2 0 1 0-2 2zM15 9V7a2 2 0 1 1 2 2zM9 15v2a2 2 0 1 1-2-2zM15 15v2a2 2 0 1 0 2-2z",
  gear: "M12 8.500a3.500 3.500 0 1 0 0 7a3.500 3.500 0 0 0 0-7zM10.300 3.500h3.400l.5 2.100 1.500.9 2-.7 1.700 2.900-1.600 1.400v1.800l1.600 1.400-1.700 2.900-2-.7-1.500.9-.5 2.100h-3.400l-.5-2.100-1.500-.9-2 .7-1.700-2.900 1.600-1.400v-1.800L4.600 8.600l1.700-2.900 2 .7 1.500-.9z",
  file: "M7 4h7l4 4v12H7zM14 4v4h4M9.500 13h5M9.500 16h5",
  plus: "M12 5v14M5 12h14",
  x: "M6 6l12 12M18 6L6 18",
  chevron: "M9 6l6 6-6 6",
  chevdown: "M6 9l6 6 6-6",
  back: "M19 12H5M11 6l-6 6 6 6",
  forward: "M5 12h14M13 6l6 6-6 6",
  reload: "M19 12a7 7 0 1 1-2.100-5M19 5v4h-4",
  panel: "M4 5h16v14H4zM9.500 5v14",
  more: "M6 12v.1M12 12v.1M18 12v.1",
  lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3",
  pencil: "M5 19l1-4L16 5l3 3L9 18zM14 7l3 3",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6",
  check: "M5 12.500l4.500 4.500L19 7.500",
  palette: "M12 4a8 8 0 1 0 0 16c1.400 0 2-1 1.500-2s-.5-2 1-2H17a3 3 0 0 0 3-3c0-4-3.600-9-8-9zM8 11v.1M11 8v.1M15 9v.1",
  paw: "M7 11a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM17 11a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM10.500 8a1.800 1.800 0 1 0 0-3.600a1.800 1.800 0 0 0 0 3.600zM13.500 8a1.800 1.800 0 1 0 0-3.600a1.800 1.800 0 0 0 0 3.600zM12 11c-3 0-5 3-5 5a2.500 2.500 0 0 0 3 2c1-.3 1.500-.5 2-.5s1 .2 2 .5a2.500 2.500 0 0 0 3-2c0-2-2-5-5-5z",
  rocket: "M12 3c3 2 5 5 5 9l-2 3H9l-2-3c0-4 2-7 5-9zM12 10v.1M9 15l-2 4 3-1M15 15l2 4-3-1",
  coffee: "M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM16 10h2a2 2 0 0 1 0 5h-2M8 4v2M12 4v2",
  palette2: "M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3",
  lightbulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 11c.6.5 1 1.200 1 2h5c0-.8.4-1.500 1-2A6 6 0 0 0 12 3z",
  school: "M3 9l9-4 9 4-9 4zM7 11v5c2 2 8 2 10 0v-5",
  bank: "M4 10l8-5 8 5M6 10v7M10 10v7M14 10v7M18 10v7M4 19h16",
  plane: "M3 11l18-7-7 18-3-8z",
  mapPin: "M12 21s-6-5.500-6-10a6 6 0 1 1 12 0c0 4.500-6 10-6 10zM12 9a2 2 0 1 0 0 4a2 2 0 0 0 0-4z",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  puzzle: "M10 5a2 2 0 1 1 4 0v1h4v4h-1a2 2 0 1 0 0 4h1v4h-4v-1a2 2 0 1 0-4 0v1H6v-4h1a2 2 0 1 0 0-4H6V6h4z",
  info: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16zM12 11v5M12 8v.1",
  archive: "M4 6h16v4H4zM6 10v9h12v-9M10 14h4",
  copy: "M8 8h11v11H8zM5 15V5h10",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  undo: "M9 7L4 12l5 5M4 12h10a6 6 0 0 1 0 12",
  sparkle: "M12 4c.7 5 3 7.300 8 8c-5 .7-7.300 3-8 8c-.7-5-3-7.300-8-8c5-.7 7.300-3 8-8z",
};
const ICON_NAMES = Object.keys(ICONS);
// legacy names that the browser model uses for Spaces
const ICON_ALIAS = { house: "home" };

function svgEl(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
function builtinIcon(name, size = 16) {
  const d = ICONS[ICON_ALIAS[name] || name] || ICONS.circle;
  const s = svgEl("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" });
  s.append(svgEl("path", { d }));
  return s;
}

// ---- custom SVG: allowlist rebuild, monochrome (everything paints with currentColor) ----
const SVG_TAGS = new Set(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);
const SVG_ATTRS = new Set(["d", "cx", "cy", "r", "rx", "ry", "x", "y", "width", "height", "x1", "y1", "x2", "y2", "points", "transform", "opacity", "fill-rule", "clip-rule", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill", "stroke"]);
const SAFE_NUM = /^[\s\d.,eE+\-MmLlHhVvCcSsQqTtAaZz()a-z]*$/;
const MAX_SVG = 8 * 1024, MAX_NODES = 200;

// Returns { ok:true, spec } (a JSON-able tree) or { ok:false, error }.
function sanitizeSvg(text) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Empty SVG" };
  if (text.length > MAX_SVG) return { ok: false, error: "SVG larger than 8 KB" };
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (doc.querySelector("parsererror") || root.localName !== "svg") return { ok: false, error: "Not valid SVG" };
  let nodes = 0;
  const walk = (n) => {
    if (++nodes > MAX_NODES) throw new Error("Too many shapes");
    if (!SVG_TAGS.has(n.localName)) throw new Error(`<${n.localName}> is not allowed (shapes only: path, circle, rect, …)`);
    const attrs = {};
    for (const a of n.attributes) {
      const k = a.name, v = a.value;
      if (k === "viewBox" && n.localName === "svg") { if (!/^[\d.\s,\-]+$/.test(v)) throw new Error("Bad viewBox"); attrs.viewBox = v; continue; }
      if (!SVG_ATTRS.has(k)) continue;           // unknown attributes are dropped
      if (k === "fill" || k === "stroke") { attrs[k] = /^none$/i.test(v) ? "none" : "currentColor"; continue; }
      if (!SAFE_NUM.test(v)) throw new Error(`Unsafe value in ${k}`);
      attrs[k] = v;
    }
    const kids = [];
    for (const c of n.children) kids.push(walk(c));
    return { t: n.localName, a: attrs, k: kids };
  };
  try {
    const tree = walk(root);
    if (!tree.a.viewBox) tree.a.viewBox = "0 0 24 24";
    return { ok: true, spec: tree };
  } catch (e) { return { ok: false, error: e.message }; }
}
function buildSpec(spec, top = true) {
  const e = svgEl(spec.t, spec.a);
  for (const k of spec.k) e.append(buildSpec(k, false));
  return e;
}
function customIcon(spec, size = 16) {
  const s = buildSpec(spec);
  s.setAttribute("width", size); s.setAttribute("height", size);
  if (!spec.k.some((k) => k.a.fill === "none" || k.a.stroke)) s.setAttribute("fill", "currentColor");
  s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
  return s;
}
// ref: "name" (built-in) | "custom:<id>"
function iconNode(ref, size, customs) {
  if (typeof ref === "string" && ref.startsWith("custom:")) {
    const c = (customs || []).find((x) => "custom:" + x.id === ref);
    if (c && c.spec) return customIcon(c.spec, size);
    return builtinIcon("circle", size);
  }
  return builtinIcon(ref, size);
}

// Icons that make sense for a Space (the rest of the set is UI glyphs).
const SPACE_ICONS = ["home", "briefcase", "book", "school", "code", "rocket", "flask", "lightbulb", "star", "heart", "bolt", "globe", "mapPin", "plane", "music", "camera", "game", "coffee", "cart", "bank", "mail", "chat", "cloud", "leaf", "moon", "sun", "paw", "palette", "shield", "bookmark", "grid", "layers", "circle"];
