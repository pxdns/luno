use crate::style::{Align, Display, FlexDir, Justify, Style, StyleMap, TextAlign};
use crate::values::{Color, Length};
use luno_dom::{Document, NodeData, NodeId};

/// Text measurement seam. The rasteriser's built-in font uses [`MonoMetrics`].
pub trait Metrics {
    fn text_width(&self, text: &str, size: f32, bold: bool) -> f32;
}

/// Fixed advance of 0.6 em per character.
pub struct MonoMetrics;
impl Metrics for MonoMetrics {
    fn text_width(&self, text: &str, size: f32, _bold: bool) -> f32 {
        text.chars().count() as f32 * size * 0.6
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Item {
    Rect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        color: Color,
    },
    Disc {
        cx: f32,
        cy: f32,
        r: f32,
        color: Color,
    },
    Text {
        x: f32,
        y: f32,
        text: String,
        size: f32,
        bold: bool,
        italic: bool,
        color: Color,
    },
}

impl Item {
    fn translate(&mut self, dx: f32, dy: f32) {
        match self {
            Item::Rect { x, y, .. } | Item::Text { x, y, .. } => {
                *x += dx;
                *y += dy;
            }
            Item::Disc { cx, cy, .. } => {
                *cx += dx;
                *cy += dy;
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct BoxInfo {
    pub node: NodeId,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl BoxInfo {
    fn translate(&mut self, dx: f32, dy: f32) {
        self.x += dx;
        self.y += dy;
    }
}

#[derive(Debug, Clone)]
pub struct Layout {
    pub items: Vec<Item>,
    pub boxes: Vec<BoxInfo>,
    pub width: f32,
    pub height: f32,
    /// Colour painted behind everything (root/body background).
    pub canvas: Color,
}

impl Layout {
    /// Border box of an element, if it generated a block-level or atomic box.
    pub fn box_of(&self, node: NodeId) -> Option<&BoxInfo> {
        self.boxes.iter().find(|b| b.node == node)
    }
}

struct Atomic {
    w: f32,
    h: f32,
    /// Distance from the top to the baseline.
    base: f32,
    items: Vec<Item>,
    boxes: Vec<BoxInfo>,
    ml: f32,
    mr: f32,
}

enum Piece {
    Word { text: String, owner: NodeId },
    Space { owner: NodeId },
    Br,
    Open(NodeId),
    Close(NodeId),
    Atomic(Box<Atomic>),
}

struct Frag {
    x: f32,
    w: f32,
    kind: FragKind,
}
enum FragKind {
    Word { text: String, owner: NodeId },
    Atomic(Box<Atomic>),
}

struct Ctx<'a> {
    doc: &'a Document,
    st: &'a StyleMap,
    m: &'a dyn Metrics,
    vw: f32,
    items: Vec<Item>,
    boxes: Vec<BoxInfo>,
    base: Option<f32>,
}

const ASCENT: f32 = 0.8;

fn sum_h(v: &[f32; 4]) -> f32 {
    v[1] + v[3]
}

pub fn layout_document(doc: &Document, st: &StyleMap, m: &dyn Metrics, viewport_w: f32) -> Layout {
    let mut cx = Ctx {
        doc,
        st,
        m,
        vw: viewport_w,
        items: Vec::new(),
        boxes: Vec::new(),
        base: None,
    };
    let html = doc.elements_by_tag("html").first().copied();
    let body = doc.elements_by_tag("body").first().copied();
    let mut canvas = Color::WHITE;
    for n in [body, html].into_iter().flatten() {
        if let Some(s) = st.get(n)
            && s.background.a > 0
        {
            canvas = s.background;
        }
    }
    let mut height = 0.0;
    if let Some(root) = html.or(body) {
        let (h, mb, _) = cx.block(root, 0.0, 0.0, viewport_w, None, true);
        height = h + mb;
    }
    Layout {
        items: cx.items,
        boxes: cx.boxes,
        width: viewport_w,
        height,
        canvas,
    }
}

enum Run {
    Block(NodeId),
    Inline(Vec<NodeId>),
}

impl<'a> Ctx<'a> {
    fn style(&self, id: NodeId) -> Option<&'a Style> {
        let st: &'a StyleMap = self.st;
        st.get(id)
    }

    fn is_block(&self, id: NodeId) -> bool {
        self.style(id).is_some_and(|s| {
            matches!(
                s.display,
                Display::Block | Display::ListItem | Display::Flex
            )
        })
    }

    fn visible_children(&self, id: NodeId) -> Vec<NodeId> {
        self.doc
            .children(id)
            .iter()
            .copied()
            .filter(|&c| match self.doc.node(c).map(|n| &n.data) {
                Some(NodeData::Text(_)) => true,
                Some(NodeData::Element(_)) => {
                    self.style(c).is_some_and(|s| s.display != Display::None)
                }
                _ => false,
            })
            .collect()
    }

    fn runs(&self, id: NodeId, pre: bool) -> Vec<Run> {
        let mut out: Vec<Run> = Vec::new();
        let mut cur: Vec<NodeId> = Vec::new();
        let flush = |cur: &mut Vec<NodeId>, out: &mut Vec<Run>| {
            if cur.is_empty() {
                return;
            }
            let blank = !pre
                && cur
                    .iter()
                    .all(|&n| match self.doc.node(n).map(|x| &x.data) {
                        Some(NodeData::Text(t)) => t.trim().is_empty(),
                        _ => false,
                    });
            if !blank {
                out.push(Run::Inline(std::mem::take(cur)));
            } else {
                cur.clear();
            }
        };
        for c in self.visible_children(id) {
            let is_text = matches!(self.doc.node(c).map(|n| &n.data), Some(NodeData::Text(_)));
            if !is_text && self.is_block(c) {
                flush(&mut cur, &mut out);
                out.push(Run::Block(c));
            } else {
                cur.push(c);
            }
        }
        flush(&mut cur, &mut out);
        out
    }

    fn tag(&self, id: NodeId) -> &str {
        self.doc.tag(id).unwrap_or("")
    }

    fn margins(&self, s: &Style, cw: f32) -> (f32, f32) {
        (
            s.margin[0].resolve(cw).unwrap_or(0.0),
            s.margin[2].resolve(cw).unwrap_or(0.0),
        )
    }

    /// Top margin after collapsing through first children.
    fn leading_margin(&self, id: NodeId, cw: f32) -> f32 {
        let Some(s) = self.style(id) else { return 0.0 };
        let mt = self.margins(s, cw).0.max(0.0);
        if s.padding[0] > 0.0 || s.border_width[0] > 0.0 || !self.plain_block(id) {
            return mt;
        }
        match self.runs(id, s.pre).first() {
            Some(Run::Block(c)) => mt.max(self.leading_margin(*c, cw)),
            _ => mt,
        }
    }

    fn plain_block(&self, id: NodeId) -> bool {
        self.style(id).is_some_and(|s| s.display != Display::Flex) && self.tag(id) != "table"
    }

    /// Lays out a block box whose border-box top-left is `(x_in, y)` inside a
    /// containing block `avail` wide. Returns `(border-box height, bottom
    /// margin passing out, border-box width)`.
    fn block(
        &mut self,
        id: NodeId,
        x_in: f32,
        y: f32,
        avail: f32,
        forced_bw: Option<f32>,
        root: bool,
    ) -> (f32, f32, f32) {
        let Some(s) = self.style(id) else {
            return (0.0, 0.0, 0.0);
        };
        let extras_h = sum_h(&s.padding) + sum_h(&s.border_width);
        let extras_v = s.padding[0] + s.padding[2] + s.border_width[0] + s.border_width[2];
        let adj = |v: f32| {
            if s.border_box {
                (v - extras_h).max(0.0)
            } else {
                v
            }
        };
        let ml_l = s.margin[3];
        let mr_l = s.margin[1];
        let ml0 = ml_l.resolve(avail).unwrap_or(0.0);
        let mr0 = mr_l.resolve(avail).unwrap_or(0.0);

        let mut cw = if let Some(bw) = forced_bw {
            (bw - extras_h).max(0.0)
        } else if let Some(w) = s.width.resolve(avail) {
            adj(w)
        } else {
            (avail - ml0 - mr0 - extras_h).max(0.0)
        };
        if let Some(mx) = s.max_width.resolve(avail) {
            cw = cw.min(adj(mx));
        }
        if let Some(mn) = s.min_width.resolve(avail) {
            cw = cw.max(adj(mn));
        }
        let (ml, mr) = if forced_bw.is_some() {
            (0.0, 0.0)
        } else {
            let free = avail - cw - extras_h;
            let auto_l = ml_l == Length::Auto;
            let auto_r = mr_l == Length::Auto;
            match (auto_l, auto_r) {
                (true, true) => ((free / 2.0).max(0.0), (free / 2.0).max(0.0)),
                (true, false) => ((free - mr0).max(0.0), mr0),
                _ => (ml0, mr0),
            }
        };
        let _ = mr;
        let bx = x_in + ml;
        let bw = cw + extras_h;
        let content_x = bx + s.border_width[3] + s.padding[3];
        let content_top = y + s.border_width[0] + s.padding[0];

        let bg_idx = self.items.len();
        self.items.push(Item::Rect {
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            color: Color::TRANSPARENT,
        });
        let box_idx = self.boxes.len();
        self.boxes.push(BoxInfo {
            node: id,
            x: bx,
            y,
            w: bw,
            h: 0.0,
        });

        let top_pass = !root && s.padding[0] == 0.0 && s.border_width[0] == 0.0;
        let bot_pass =
            !root && s.padding[2] == 0.0 && s.border_width[2] == 0.0 && s.height == Length::Auto;
        let own_mb = self.margins(s, avail).1.max(0.0);

        let mut content_h;
        let mut mb_out = own_mb;
        if self.tag(id) == "table" {
            content_h = self.table(id, content_x, content_top, cw);
        } else if s.display == Display::Flex {
            content_h = self.flex(id, content_x, content_top, cw);
        } else {
            let runs = self.runs(id, s.pre);
            let mut cursor = content_top;
            let mut pending = 0.0f32;
            for (i, run) in runs.iter().enumerate() {
                match run {
                    Run::Block(c) => {
                        let Some(cs) = self.style(*c) else { continue };
                        let lead = if i == 0 && top_pass {
                            0.0
                        } else {
                            self.leading_margin(*c, cw)
                        };
                        pending = pending.max(lead);
                        let cy = cursor + pending;
                        let child_edges =
                            cs.padding[0] + cs.padding[2] + cs.border_width[0] + cs.border_width[2];
                        let (h, mb, _) = self.block(*c, content_x, cy, cw, None, false);
                        if h == 0.0 && child_edges == 0.0 && cs.height == Length::Auto {
                            pending = pending.max(mb);
                        } else {
                            cursor = cy + h;
                            pending = mb;
                        }
                    }
                    Run::Inline(nodes) => {
                        cursor += pending;
                        pending = 0.0;
                        let h = self.inline(id, nodes, content_x, cursor, cw);
                        cursor += h;
                    }
                }
            }
            if bot_pass && s.height == Length::Auto {
                mb_out = own_mb.max(pending);
                content_h = cursor - content_top;
            } else {
                content_h = cursor + pending - content_top;
            }
            // An element with no children but with generated content below.
            if runs.is_empty() {
                content_h = 0.0;
                if bot_pass {
                    mb_out = own_mb;
                }
            }
        }
        if let Some(h) = s.height.resolve(0.0) {
            content_h = if s.border_box {
                (h - extras_v).max(0.0)
            } else {
                h
            };
        }
        let bh = content_h + extras_v;

        if s.background.a > 0 {
            self.items[bg_idx] = Item::Rect {
                x: bx,
                y,
                w: bw,
                h: bh,
                color: s.background,
            };
        }
        self.boxes[box_idx].h = bh;
        let bwid = s.border_width;
        let bcol = s.border_color;
        let edges = [
            (bx, y, bw, bwid[0], bcol[0]),
            (bx + bw - bwid[1], y, bwid[1], bh, bcol[1]),
            (bx, y + bh - bwid[2], bw, bwid[2], bcol[2]),
            (bx, y, bwid[3], bh, bcol[3]),
        ];
        for (ex, ey, ew, eh, color) in edges {
            if ew > 0.0 && eh > 0.0 && color.a > 0 {
                self.items.push(Item::Rect {
                    x: ex,
                    y: ey,
                    w: ew,
                    h: eh,
                    color,
                });
            }
        }
        if s.display == Display::ListItem {
            self.marker(id, s, content_x, content_top);
        }
        (bh, mb_out, bw)
    }

    fn marker(&mut self, id: NodeId, s: &Style, content_x: f32, content_top: f32) {
        let parent_ordered = self
            .doc
            .parent(id)
            .and_then(|p| self.style(p))
            .is_some_and(|p| p.list_ordered);
        let lh = s.font_size * s.line_height;
        let top = content_top + (lh - s.font_size) / 2.0;
        if parent_ordered {
            let p = self.doc.parent(id).unwrap_or(0);
            let start: i64 = self
                .doc
                .attr(p, "start")
                .and_then(|v| v.parse().ok())
                .unwrap_or(1);
            let n = self
                .doc
                .children(p)
                .iter()
                .take_while(|&&c| c != id)
                .filter(|&&c| {
                    self.style(c)
                        .is_some_and(|x| x.display == Display::ListItem)
                })
                .count() as i64;
            let label = format!("{}.", start + n);
            let w = self.m.text_width(&label, s.font_size, false);
            self.items.push(Item::Text {
                x: content_x - w - s.font_size * 0.4,
                y: top,
                text: label,
                size: s.font_size,
                bold: false,
                italic: false,
                color: s.color,
            });
        } else {
            let r = s.font_size * 0.16;
            self.items.push(Item::Disc {
                cx: content_x - s.font_size * 0.9,
                cy: top + s.font_size * 0.5,
                r,
                color: s.color,
            });
        }
    }

    // ---- inline formatting -------------------------------------------------

    fn collect(&mut self, nodes: &[NodeId], avail: f32, out: &mut Vec<Piece>) {
        for &n in nodes {
            match self.doc.node(n).map(|x| &x.data) {
                Some(NodeData::Text(t)) => {
                    let owner = self.doc.parent(n).unwrap_or(0);
                    let pre = self.style(owner).is_some_and(|s| s.pre);
                    push_text(t, owner, pre, out);
                }
                Some(NodeData::Element(el)) => {
                    let tag = el.tag.as_str();
                    if tag == "br" {
                        out.push(Piece::Br);
                        continue;
                    }
                    let Some(s) = self.style(n) else { continue };
                    if let Some(a) = self.replaced(n, tag, s, avail) {
                        match a {
                            Some(a) => out.push(Piece::Atomic(Box::new(a))),
                            None => {
                                // Broken image without dimensions: alt text inline.
                                if let Some(alt) = self.doc.attr(n, "alt") {
                                    push_text(alt, n, false, out);
                                }
                            }
                        }
                        continue;
                    }
                    if s.display == Display::InlineBlock || s.display == Display::Flex {
                        let a = self.inline_block(n, s, avail);
                        out.push(Piece::Atomic(Box::new(a)));
                        continue;
                    }
                    out.push(Piece::Open(n));
                    let kids = self.visible_children(n);
                    self.collect(&kids, avail, out);
                    out.push(Piece::Close(n));
                }
                _ => {}
            }
        }
    }

    fn inline_block(&mut self, n: NodeId, s: &Style, avail: f32) -> Atomic {
        let max_c = self.max_content(n);
        let extras = sum_h(&s.padding) + sum_h(&s.border_width);
        let ml = s.margin[3].resolve(avail).unwrap_or(0.0);
        let mr = s.margin[1].resolve(avail).unwrap_or(0.0);
        let room = (avail - ml - mr).max(1.0);
        let bw = match s.width.resolve(avail) {
            Some(w) => {
                if s.border_box {
                    w
                } else {
                    w + extras
                }
            }
            None => (max_c + extras).min(room),
        };
        let mut scratch = Ctx {
            doc: self.doc,
            st: self.st,
            m: self.m,
            vw: self.vw,
            items: Vec::new(),
            boxes: Vec::new(),
            base: None,
        };
        let (h, _mb, w) = scratch.block(n, 0.0, 0.0, room, Some(bw.min(room)), true);
        let base = scratch.base.unwrap_or(h - s.padding[2] - s.border_width[2]);
        Atomic {
            w,
            h,
            base,
            items: scratch.items,
            boxes: scratch.boxes,
            ml,
            mr,
        }
    }

    /// `Some(Some(atomic))` for replaced elements with a size,
    /// `Some(None)` for an unsized broken image, `None` if not replaced.
    fn replaced(&self, n: NodeId, tag: &str, s: &Style, avail: f32) -> Option<Option<Atomic>> {
        let fs = s.font_size;
        let attr_px = |name: &str| -> Option<f32> {
            self.doc
                .attr(n, name)
                .and_then(|v| v.trim_end_matches("px").trim().parse::<f32>().ok())
        };
        let mut items: Vec<Item> = Vec::new();
        let (w, h, base);
        match tag {
            "img" => {
                let cw = s.width.resolve(avail).or_else(|| attr_px("width"));
                let ch = s.height.resolve(0.0).or_else(|| attr_px("height"));
                let (bw, bh) = match (cw, ch) {
                    (Some(a), Some(b)) => (a, b),
                    (Some(a), None) => (a, a * 0.75),
                    (None, Some(b)) => (b * 4.0 / 3.0, b),
                    (None, None) => return Some(None),
                };
                w = bw.min(avail.max(1.0));
                h = if bw > w { bh * w / bw } else { bh };
                base = h;
                items.push(Item::Rect {
                    x: 0.0,
                    y: 0.0,
                    w,
                    h,
                    color: Color::rgb(0xcc, 0xcc, 0xcc),
                });
                items.push(Item::Rect {
                    x: 1.0,
                    y: 1.0,
                    w: (w - 2.0).max(0.0),
                    h: (h - 2.0).max(0.0),
                    color: Color::rgb(0xee, 0xee, 0xee),
                });
                let label = self
                    .doc
                    .attr(n, "alt")
                    .filter(|a| !a.is_empty())
                    .or_else(|| self.doc.attr(n, "src"))
                    .unwrap_or("image");
                let max_chars = ((w - 8.0) / (fs * 0.6)).floor().max(0.0) as usize;
                let text: String = label.chars().take(max_chars).collect();
                items.push(Item::Text {
                    x: 4.0,
                    y: 4.0,
                    text,
                    size: fs,
                    bold: false,
                    italic: true,
                    color: Color::rgb(0x66, 0x66, 0x66),
                });
            }
            "input" => {
                let ty = self
                    .doc
                    .attr(n, "type")
                    .unwrap_or("text")
                    .to_ascii_lowercase();
                match ty.as_str() {
                    "hidden" => return Some(None),
                    "checkbox" | "radio" => {
                        w = 13.0;
                        h = 13.0;
                        base = 12.0;
                        let border = Color::rgb(0x76, 0x76, 0x76);
                        items.push(Item::Rect {
                            x: 0.0,
                            y: 0.0,
                            w,
                            h,
                            color: border,
                        });
                        items.push(Item::Rect {
                            x: 1.0,
                            y: 1.0,
                            w: 11.0,
                            h: 11.0,
                            color: Color::WHITE,
                        });
                        if self.doc.has_attr(n, "checked") {
                            items.push(Item::Rect {
                                x: 3.0,
                                y: 3.0,
                                w: 7.0,
                                h: 7.0,
                                color: Color::rgb(0x1a, 0x73, 0xe8),
                            });
                        }
                    }
                    "submit" | "button" | "reset" => {
                        let default = match ty.as_str() {
                            "reset" => "Reset",
                            "submit" => "Submit",
                            _ => "",
                        };
                        let label = self.doc.attr(n, "value").unwrap_or(default);
                        let tw = self.m.text_width(label, fs, false);
                        w = tw + 18.0;
                        h = fs * 1.2 + 8.0;
                        base = h / 2.0 + fs * 0.3;
                        items.push(Item::Rect {
                            x: 0.0,
                            y: 0.0,
                            w,
                            h,
                            color: Color::rgb(0x76, 0x76, 0x76),
                        });
                        items.push(Item::Rect {
                            x: 1.0,
                            y: 1.0,
                            w: w - 2.0,
                            h: h - 2.0,
                            color: Color::rgb(0xef, 0xef, 0xef),
                        });
                        items.push(Item::Text {
                            x: 9.0,
                            y: (h - fs) / 2.0,
                            text: label.to_string(),
                            size: fs,
                            bold: false,
                            italic: false,
                            color: s.color,
                        });
                    }
                    _ => {
                        let cols: f32 = self
                            .doc
                            .attr(n, "size")
                            .and_then(|v| v.parse().ok())
                            .unwrap_or(20.0);
                        w = s.width.resolve(avail).unwrap_or(cols * fs * 0.6 + 8.0);
                        h = fs * 1.2 + 8.0;
                        base = h / 2.0 + fs * 0.3;
                        control_box(&mut items, w, h);
                        let value = self.doc.attr(n, "value").filter(|v| !v.is_empty());
                        let (text, color) = match (value, self.doc.attr(n, "placeholder")) {
                            (Some(v), _) => (
                                if ty == "password" {
                                    "\u{2022}".repeat(v.chars().count())
                                } else {
                                    v.to_string()
                                },
                                s.color,
                            ),
                            (None, Some(p)) => (p.to_string(), Color::rgb(0x75, 0x75, 0x75)),
                            _ => (String::new(), s.color),
                        };
                        let max_chars = ((w - 8.0) / (fs * 0.6)).floor().max(0.0) as usize;
                        let text: String = text.chars().take(max_chars).collect();
                        if !text.is_empty() {
                            items.push(Item::Text {
                                x: 4.0,
                                y: (h - fs) / 2.0,
                                text,
                                size: fs,
                                bold: false,
                                italic: false,
                                color,
                            });
                        }
                    }
                }
                return Some(Some(Atomic {
                    w,
                    h,
                    base,
                    items,
                    boxes: Vec::new(),
                    ml: 2.0,
                    mr: 2.0,
                }));
            }
            "textarea" => {
                let cols: f32 = self
                    .doc
                    .attr(n, "cols")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(20.0);
                let rows: f32 = self
                    .doc
                    .attr(n, "rows")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(2.0);
                w = s.width.resolve(avail).unwrap_or(cols * fs * 0.6 + 8.0);
                h = rows * fs * s.line_height + 8.0;
                base = h - 4.0;
                control_box(&mut items, w, h);
                let text = self.doc.text_content(n);
                for (i, line) in text.lines().take(rows as usize).enumerate() {
                    items.push(Item::Text {
                        x: 4.0,
                        y: 4.0 + i as f32 * fs * s.line_height,
                        text: line.to_string(),
                        size: fs,
                        bold: false,
                        italic: false,
                        color: s.color,
                    });
                }
            }
            "select" => {
                let opts = self.doc.elements_by_tag("option");
                let mine: Vec<NodeId> = opts
                    .into_iter()
                    .filter(|&o| {
                        self.doc.parent(o) == Some(n)
                            || self.doc.parent(o).and_then(|p| self.doc.parent(p)) == Some(n)
                    })
                    .collect();
                let shown = mine
                    .iter()
                    .find(|&&o| self.doc.has_attr(o, "selected"))
                    .or(mine.first())
                    .map(|&o| self.doc.text_content(o))
                    .unwrap_or_default();
                let longest = mine
                    .iter()
                    .map(|&o| self.doc.text_content(o).chars().count())
                    .max()
                    .unwrap_or(4) as f32;
                w = longest * fs * 0.6 + 30.0;
                h = fs * 1.2 + 8.0;
                base = h / 2.0 + fs * 0.3;
                control_box(&mut items, w, h);
                items.push(Item::Text {
                    x: 4.0,
                    y: (h - fs) / 2.0,
                    text: shown,
                    size: fs,
                    bold: false,
                    italic: false,
                    color: s.color,
                });
                items.push(Item::Text {
                    x: w - fs * 0.6 - 6.0,
                    y: (h - fs) / 2.0,
                    text: "v".into(),
                    size: fs,
                    bold: true,
                    italic: false,
                    color: Color::rgb(0x55, 0x55, 0x55),
                });
            }
            _ => return None,
        }
        Some(Some(Atomic {
            w,
            h,
            base,
            items,
            boxes: Vec::new(),
            ml: 2.0,
            mr: 2.0,
        }))
    }

    /// Lays out an inline run in `[x, x+cw)` starting at `top`; returns height.
    fn inline(&mut self, block: NodeId, nodes: &[NodeId], x: f32, top: f32, cw: f32) -> f32 {
        let Some(bs) = self.style(block) else {
            return 0.0;
        };
        let mut pieces = Vec::new();
        self.collect(nodes, cw, &mut pieces);

        let mut y = top;
        let mut line: Vec<Frag> = Vec::new();
        let mut spans: Vec<(NodeId, f32, f32)> = Vec::new();
        let mut cur_x = 0.0f32;
        let mut pending_space: Option<f32> = None;
        let mut pending_left = 0.0f32;
        let mut stack: Vec<NodeId> = Vec::new();

        macro_rules! finish {
            () => {{
                let lh = self.finish_line(bs, x, y, cw, &mut line, &mut spans, cur_x);
                y += lh;
                cur_x = 0.0;
                pending_space = None;
            }};
        }

        for p in pieces {
            match p {
                Piece::Br => {
                    finish!();
                }
                Piece::Space { owner } => {
                    let sz = self.style(owner).map_or(16.0, |s| s.font_size);
                    if !line.is_empty() && pending_space.is_none() {
                        pending_space = Some(self.m.text_width(" ", sz, false));
                    }
                }
                Piece::Open(n) => {
                    if let Some(s) = self.style(n) {
                        pending_left += s.margin[3].resolve(cw).unwrap_or(0.0)
                            + s.padding[3]
                            + s.border_width[3];
                    }
                    stack.push(n);
                }
                Piece::Close(n) => {
                    if let Some(s) = self.style(n) {
                        cur_x += s.margin[1].resolve(cw).unwrap_or(0.0)
                            + s.padding[1]
                            + s.border_width[1];
                    }
                    if let Some(pos) = stack.iter().rposition(|&e| e == n) {
                        stack.remove(pos);
                    }
                }
                Piece::Word { text, owner } => {
                    let Some(os) = self.style(owner) else {
                        continue;
                    };
                    let mut rest = text;
                    while !rest.is_empty() {
                        let ww = self.m.text_width(&rest, os.font_size, os.bold);
                        let sp = if line.is_empty() {
                            0.0
                        } else {
                            pending_space.unwrap_or(0.0)
                        };
                        let fits = cur_x + sp + pending_left + ww <= cw + 0.01;
                        if !fits && !line.is_empty() && !os.pre {
                            finish!();
                            continue;
                        }
                        let (piece, remainder) = if !fits && line.is_empty() && !os.pre {
                            // Single word wider than the line: break by characters.
                            let adv = self.m.text_width("m", os.font_size, os.bold).max(0.1);
                            let n = (((cw - pending_left) / adv).floor() as usize).max(1);
                            let cut: String = rest.chars().take(n).collect();
                            let tail: String = rest.chars().skip(n).collect();
                            (cut, tail)
                        } else {
                            (rest.clone(), String::new())
                        };
                        let pw = self.m.text_width(&piece, os.font_size, os.bold);
                        cur_x += sp + pending_left;
                        pending_left = 0.0;
                        pending_space = None;
                        for &e in &stack {
                            extend_span(&mut spans, e, cur_x, cur_x + pw);
                        }
                        line.push(Frag {
                            x: cur_x,
                            w: pw,
                            kind: FragKind::Word { text: piece, owner },
                        });
                        cur_x += pw;
                        rest = remainder;
                        if !rest.is_empty() {
                            finish!();
                        }
                    }
                }
                Piece::Atomic(a) => {
                    let sp = if line.is_empty() {
                        0.0
                    } else {
                        pending_space.unwrap_or(0.0)
                    };
                    let need = sp + pending_left + a.ml + a.w + a.mr;
                    if cur_x + need > cw + 0.01 && !line.is_empty() {
                        finish!();
                    }
                    let sp = if line.is_empty() {
                        0.0
                    } else {
                        pending_space.unwrap_or(0.0)
                    };
                    cur_x += sp + pending_left + a.ml;
                    pending_left = 0.0;
                    pending_space = None;
                    for &e in &stack {
                        extend_span(&mut spans, e, cur_x, cur_x + a.w);
                    }
                    let w = a.w;
                    let mr = a.mr;
                    line.push(Frag {
                        x: cur_x,
                        w,
                        kind: FragKind::Atomic(a),
                    });
                    cur_x += w + mr;
                }
            }
        }
        if !line.is_empty() {
            y += self.finish_line(bs, x, y, cw, &mut line, &mut spans, cur_x);
        }
        y - top
    }

    #[allow(clippy::too_many_arguments)]
    fn finish_line(
        &mut self,
        bs: &Style,
        x: f32,
        y: f32,
        cw: f32,
        line: &mut Vec<Frag>,
        spans: &mut Vec<(NodeId, f32, f32)>,
        end_x: f32,
    ) -> f32 {
        // Strut from the block's own font, then each fragment's contribution.
        let strut_lh = bs.font_size * bs.line_height;
        let mut above = (strut_lh - bs.font_size) / 2.0 + bs.font_size * ASCENT;
        let mut below = strut_lh - above;
        for f in line.iter() {
            match &f.kind {
                FragKind::Word { owner, .. } => {
                    if let Some(os) = self.style(*owner) {
                        let lh = os.font_size * os.line_height;
                        let b = (lh - os.font_size) / 2.0 + os.font_size * ASCENT;
                        above = above.max(b);
                        below = below.max(lh - b);
                    }
                }
                FragKind::Atomic(a) => {
                    above = above.max(a.base);
                    below = below.max(a.h - a.base);
                }
            }
        }
        let lh = above + below;
        let line_w = line.last().map_or(0.0, |f| f.x + f.w).max(end_x.min(cw));
        let free = (cw - line_w).max(0.0);
        let shift = match bs.text_align {
            TextAlign::Left => 0.0,
            TextAlign::Center => free / 2.0,
            TextAlign::Right => free,
        };
        let baseline = y + above;
        if self.base.is_none() {
            self.base = Some(baseline - 0.0);
        }
        for (e, x0, x1) in spans.iter() {
            let Some(es) = self.style(*e) else { continue };
            let size = es.font_size;
            let top = baseline - size * ASCENT - size * 0.1;
            let pad_t = es.padding[0];
            let pad_b = es.padding[2];
            if es.background.a > 0 {
                self.items.push(Item::Rect {
                    x: x + shift + x0 - es.padding[3],
                    y: top - pad_t,
                    w: x1 - x0 + es.padding[3] + es.padding[1],
                    h: size * 1.2 + pad_t + pad_b,
                    color: es.background,
                });
            }
        }
        for f in line.drain(..) {
            match f.kind {
                FragKind::Word { text, owner } => {
                    let Some(os) = self.style(owner) else {
                        continue;
                    };
                    let tx = x + shift + f.x;
                    let ty = baseline - os.font_size * ASCENT;
                    if os.underline {
                        self.items.push(Item::Rect {
                            x: tx,
                            y: baseline + os.font_size * 0.1,
                            w: f.w,
                            h: (os.font_size / 14.0).max(1.0),
                            color: os.color,
                        });
                    }
                    if os.strike {
                        self.items.push(Item::Rect {
                            x: tx,
                            y: baseline - os.font_size * 0.3,
                            w: f.w,
                            h: (os.font_size / 14.0).max(1.0),
                            color: os.color,
                        });
                    }
                    self.items.push(Item::Text {
                        x: tx,
                        y: ty,
                        text,
                        size: os.font_size,
                        bold: os.bold,
                        italic: os.italic,
                        color: os.color,
                    });
                }
                FragKind::Atomic(a) => {
                    let ax = x + shift + f.x;
                    let ay = baseline - a.base;
                    for mut it in a.items {
                        it.translate(ax, ay);
                        self.items.push(it);
                    }
                    for mut b in a.boxes {
                        b.translate(ax, ay);
                        self.boxes.push(b);
                    }
                }
            }
        }
        spans.clear();
        lh
    }

    // ---- intrinsic sizes ---------------------------------------------------

    /// Max-content width of an element's content box (no padding/border).
    fn max_content(&self, id: NodeId) -> f32 {
        let Some(s) = self.style(id) else { return 0.0 };
        if let Some(w) = s.width.resolve(0.0)
            && matches!(s.width, Length::Px(_))
        {
            return if s.border_box {
                (w - sum_h(&s.padding) - sum_h(&s.border_width)).max(0.0)
            } else {
                w
            };
        }
        let mut best = 0.0f32;
        let mut runs_w = 0.0f32;
        for run in self.runs(id, s.pre) {
            match run {
                Run::Block(c) => {
                    best = best.max(self.outer_max_content(c));
                }
                Run::Inline(nodes) => {
                    let mut line = 0.0f32;
                    self.inline_width(&nodes, &mut line, &mut runs_w);
                    runs_w = runs_w.max(line);
                    best = best.max(runs_w);
                }
            }
        }
        if s.display == Display::Flex && s.flex_dir == FlexDir::Row {
            let kids: Vec<NodeId> = self.visible_children(id);
            let total: f32 = kids.iter().map(|&k| self.outer_max_content(k)).sum::<f32>()
                + s.gap * kids.len().saturating_sub(1) as f32;
            best = best.max(total);
        }
        if self.tag(id) == "table" {
            let (cols, _) = self.table_grid(id);
            let total: f32 = cols.iter().sum::<f32>() + 2.0 * (cols.len() as f32 + 1.0);
            best = best.max(total);
        }
        best
    }

    fn outer_max_content(&self, id: NodeId) -> f32 {
        let Some(s) = self.style(id) else { return 0.0 };
        if matches!(self.doc.node(id).map(|n| &n.data), Some(NodeData::Text(_))) {
            return 0.0;
        }
        self.max_content(id)
            + sum_h(&s.padding)
            + sum_h(&s.border_width)
            + s.margin[3].resolve(0.0).unwrap_or(0.0)
            + s.margin[1].resolve(0.0).unwrap_or(0.0)
    }

    fn inline_width(&self, nodes: &[NodeId], line: &mut f32, best: &mut f32) {
        for &n in nodes {
            match self.doc.node(n).map(|x| &x.data) {
                Some(NodeData::Text(t)) => {
                    let owner = self.doc.parent(n).unwrap_or(0);
                    if let Some(os) = self.style(owner) {
                        for (i, seg) in t.split('\n').enumerate() {
                            if i > 0 && os.pre {
                                *best = best.max(*line);
                                *line = 0.0;
                            }
                            let txt: String = if os.pre {
                                seg.to_string()
                            } else {
                                seg.split_whitespace().collect::<Vec<_>>().join(" ")
                            };
                            *line += self.m.text_width(&txt, os.font_size, os.bold);
                            if !os.pre && seg.ends_with(char::is_whitespace) {
                                *line += self.m.text_width(" ", os.font_size, false);
                            }
                        }
                    }
                }
                Some(NodeData::Element(el)) => {
                    if el.tag == "br" {
                        *best = best.max(*line);
                        *line = 0.0;
                        continue;
                    }
                    let Some(s) = self.style(n) else { continue };
                    if let Some(Some(a)) = self.replaced(n, &el.tag, s, 10_000.0) {
                        *line += a.w + a.ml + a.mr;
                    } else if s.display == Display::InlineBlock {
                        *line += self.outer_max_content(n);
                    } else {
                        *line +=
                            s.padding[3] + s.padding[1] + s.border_width[1] + s.border_width[3];
                        let kids = self.visible_children(n);
                        self.inline_width(&kids, line, best);
                    }
                }
                _ => {}
            }
        }
        *best = best.max(*line);
    }

    // ---- flexbox -----------------------------------------------------------

    fn flex(&mut self, id: NodeId, x: f32, top: f32, cw: f32) -> f32 {
        let Some(s) = self.style(id) else { return 0.0 };
        let kids: Vec<NodeId> = self
            .visible_children(id)
            .into_iter()
            .filter(|&k| match self.doc.node(k).map(|n| &n.data) {
                Some(NodeData::Text(t)) => !t.trim().is_empty(),
                _ => true,
            })
            .collect();
        if kids.is_empty() {
            return 0.0;
        }
        if s.flex_dir == FlexDir::Column {
            let mut y = top;
            for (i, &k) in kids.iter().enumerate() {
                if i > 0 {
                    y += s.gap;
                }
                let h = self.flex_item(k, x, y, cw, None);
                y += h.0;
            }
            return y - top;
        }
        // Row: base sizes, grow, then place.
        let n = kids.len() as f32;
        let mut bases: Vec<f32> = kids
            .iter()
            .map(|&k| match self.style(k) {
                Some(ks) => {
                    let ext = sum_h(&ks.padding) + sum_h(&ks.border_width);
                    let m = ks.margin[3].resolve(cw).unwrap_or(0.0)
                        + ks.margin[1].resolve(cw).unwrap_or(0.0);
                    let c = match ks.width.resolve(cw) {
                        Some(w) if !ks.border_box => w + ext,
                        Some(w) => w,
                        None => self.max_content(k) + ext,
                    };
                    c + m
                }
                None => self
                    .m
                    .text_width(self.doc.text_content(k).trim(), s.font_size, false),
            })
            .collect();
        let gap_total = s.gap * (n - 1.0);
        let total: f32 = bases.iter().sum::<f32>() + gap_total;
        let grow_sum: f32 = kids
            .iter()
            .map(|&k| self.style(k).map_or(0.0, |x| x.flex_grow))
            .sum();
        let free = cw - total;
        if free > 0.0 && grow_sum > 0.0 {
            for (b, &k) in bases.iter_mut().zip(&kids) {
                let g = self.style(k).map_or(0.0, |x| x.flex_grow);
                *b += free * g / grow_sum;
            }
        } else if free < 0.0 {
            // Shrink proportionally to base size.
            let sum: f32 = bases.iter().sum();
            if sum > 0.0 {
                for b in &mut bases {
                    *b = (*b + free * (*b / sum)).max(0.0);
                }
            }
        }
        let used: f32 = bases.iter().sum::<f32>() + gap_total;
        let leftover = (cw - used).max(0.0);
        let (mut cx, between) = match s.justify {
            Justify::Start => (0.0, 0.0),
            Justify::Center => (leftover / 2.0, 0.0),
            Justify::End => (leftover, 0.0),
            Justify::SpaceBetween => (0.0, if n > 1.0 { leftover / (n - 1.0) } else { 0.0 }),
        };
        // Lay out into scratch to learn heights, then align and commit.
        let mut placed: Vec<(Vec<Item>, Vec<BoxInfo>, f32)> = Vec::new();
        for (i, &k) in kids.iter().enumerate() {
            let mut scratch = Ctx {
                doc: self.doc,
                st: self.st,
                m: self.m,
                vw: self.vw,
                items: Vec::new(),
                boxes: Vec::new(),
                base: None,
            };
            let w = bases[i];
            let (h, _) = scratch.flex_item(k, 0.0, 0.0, w, Some(w));
            placed.push((scratch.items, scratch.boxes, h));
        }
        let row_h = placed.iter().map(|p| p.2).fold(0.0, f32::max);
        for (i, (items, boxes, h)) in placed.into_iter().enumerate() {
            let dy = match s.align {
                Align::Start => 0.0,
                Align::Center => (row_h - h) / 2.0,
                Align::End => row_h - h,
            };
            for mut it in items {
                it.translate(x + cx, top + dy);
                self.items.push(it);
            }
            for mut b in boxes {
                b.translate(x + cx, top + dy);
                self.boxes.push(b);
            }
            cx += bases[i] + s.gap + between;
        }
        row_h
    }

    /// One flex item: blocks lay out as blocks; inline content gets an anonymous block.
    /// Returns (outer height, border-box width).
    fn flex_item(&mut self, k: NodeId, x: f32, y: f32, w: f32, outer_w: Option<f32>) -> (f32, f32) {
        match self.style(k) {
            Some(ks) => {
                let ml = ks.margin[3].resolve(w).unwrap_or(0.0);
                let mr = ks.margin[1].resolve(w).unwrap_or(0.0);
                let mt = ks.margin[0].resolve(w).unwrap_or(0.0);
                let mb = ks.margin[2].resolve(w).unwrap_or(0.0);
                let forced = outer_w.map(|o| (o - ml - mr).max(0.0));
                if self.is_block(k) {
                    let (h, _, bw) = self.block(k, x + ml, y + mt, w, forced, true);
                    (h + mt + mb, bw)
                } else {
                    // Inline-level flex item: blockify.
                    let (h, _, bw) = self.block(
                        k,
                        x + ml,
                        y + mt,
                        w,
                        forced.or(Some((w - ml - mr).max(0.0))),
                        true,
                    );
                    (h + mt + mb, bw)
                }
            }
            None => {
                // Bare text node.
                let Some(NodeData::Text(t)) = self.doc.node(k).map(|n| &n.data) else {
                    return (0.0, 0.0);
                };
                let parent = self.doc.parent(k).unwrap_or(0);
                let h = self.inline(parent, &[k], x, y, w);
                let _ = t;
                (h, w)
            }
        }
    }

    // ---- tables ------------------------------------------------------------

    fn table_rows(&self, id: NodeId) -> Vec<Vec<NodeId>> {
        let mut rows = Vec::new();
        for c in self.visible_children(id) {
            match self.tag(c) {
                "tr" => rows.push(self.visible_children(c)),
                "thead" | "tbody" | "tfoot" => {
                    for r in self.visible_children(c) {
                        if self.tag(r) == "tr" {
                            rows.push(self.visible_children(r));
                        }
                    }
                }
                _ => {}
            }
        }
        rows.into_iter()
            .map(|r| {
                r.into_iter()
                    .filter(|&c| matches!(self.tag(c), "td" | "th"))
                    .collect()
            })
            .collect()
    }

    /// Per-column max-content widths and the row/cell grid.
    fn table_grid(&self, id: NodeId) -> (Vec<f32>, Vec<Vec<NodeId>>) {
        let rows = self.table_rows(id);
        let ncols = rows.iter().map(Vec::len).max().unwrap_or(0);
        let mut cols = vec![0.0f32; ncols];
        for r in &rows {
            for (i, &c) in r.iter().enumerate() {
                if let Some(s) = self.style(c) {
                    let w = self.max_content(c) + sum_h(&s.padding) + sum_h(&s.border_width);
                    cols[i] = cols[i].max(w);
                }
            }
        }
        (cols, rows)
    }

    fn table(&mut self, id: NodeId, x: f32, top: f32, cw: f32) -> f32 {
        let (mut cols, rows) = self.table_grid(id);
        if cols.is_empty() {
            return 0.0;
        }
        let spacing = 2.0;
        let ncols = cols.len() as f32;
        let avail = (cw - spacing * (ncols + 1.0)).max(1.0);
        let sum: f32 = cols.iter().sum();
        let ts = self.style(id);
        let wants_full = ts.is_some_and(|s| s.width != Length::Auto);
        if sum > avail || (wants_full && sum > 0.0) {
            let k = avail / sum;
            for c in &mut cols {
                *c *= k;
            }
        }
        let mut y = top + spacing;
        for r in &rows {
            let mut x_cur = x + spacing;
            let mut row_h = 0.0f32;
            let mut cells: Vec<(Vec<Item>, Vec<BoxInfo>, f32, f32)> = Vec::new();
            for (i, &c) in r.iter().enumerate() {
                let mut scratch = Ctx {
                    doc: self.doc,
                    st: self.st,
                    m: self.m,
                    vw: self.vw,
                    items: Vec::new(),
                    boxes: Vec::new(),
                    base: None,
                };
                let (h, _, _) = scratch.block(c, 0.0, 0.0, cols[i], Some(cols[i]), true);
                row_h = row_h.max(h);
                cells.push((scratch.items, scratch.boxes, h, cols[i]));
            }
            for (items, boxes, _h, w) in cells {
                for mut it in items {
                    it.translate(x_cur, y);
                    self.items.push(it);
                }
                for mut b in boxes {
                    b.translate(x_cur, y);
                    self.boxes.push(b);
                }
                x_cur += w + spacing;
            }
            y += row_h + spacing;
        }
        y - top
    }
}

fn extend_span(spans: &mut Vec<(NodeId, f32, f32)>, e: NodeId, x0: f32, x1: f32) {
    if let Some(s) = spans.iter_mut().find(|s| s.0 == e) {
        s.2 = s.2.max(x1);
    } else {
        spans.push((e, x0, x1));
    }
}

fn push_text(t: &str, owner: NodeId, pre: bool, out: &mut Vec<Piece>) {
    if pre {
        for (i, line) in t.split('\n').enumerate() {
            if i > 0 {
                out.push(Piece::Br);
            }
            if !line.is_empty() {
                out.push(Piece::Word {
                    text: line.replace('\t', "    "),
                    owner,
                });
            }
        }
        return;
    }
    let starts = t.starts_with(char::is_whitespace);
    let ends = t.ends_with(char::is_whitespace);
    let words: Vec<&str> = t.split_whitespace().collect();
    if words.is_empty() {
        if !t.is_empty() {
            out.push(Piece::Space { owner });
        }
        return;
    }
    if starts {
        out.push(Piece::Space { owner });
    }
    for (i, w) in words.iter().enumerate() {
        if i > 0 {
            out.push(Piece::Space { owner });
        }
        out.push(Piece::Word {
            text: (*w).to_string(),
            owner,
        });
    }
    if ends {
        out.push(Piece::Space { owner });
    }
}

fn control_box(items: &mut Vec<Item>, w: f32, h: f32) {
    items.push(Item::Rect {
        x: 0.0,
        y: 0.0,
        w,
        h,
        color: Color::rgb(0x76, 0x76, 0x76),
    });
    items.push(Item::Rect {
        x: 1.0,
        y: 1.0,
        w: w - 2.0,
        h: h - 2.0,
        color: Color::WHITE,
    });
}

#[cfg(test)]
mod tests;
