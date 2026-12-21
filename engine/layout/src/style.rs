//! Computed style: cascade (from `luno-css`) + inheritance + value parsing.

use crate::values::{Color, Length, parse_color, parse_length, split_values};
use luno_css::{Stylesheet, cascaded_style, style_value};
use luno_dom::{Document, NodeData, NodeId};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Display {
    None,
    Block,
    Inline,
    InlineBlock,
    ListItem,
    Flex,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlexDir {
    Row,
    Column,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Justify {
    Start,
    Center,
    End,
    SpaceBetween,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Start,
    Center,
    End,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Style {
    pub display: Display,
    pub color: Color,
    pub background: Color,
    pub font_size: f32,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    /// Line height as a multiple of the font size.
    pub line_height: f32,
    pub text_align: TextAlign,
    pub pre: bool,
    pub margin: [Length; 4],
    pub padding: [f32; 4],
    pub border_width: [f32; 4],
    pub border_color: [Color; 4],
    pub width: Length,
    pub max_width: Length,
    pub min_width: Length,
    pub height: Length,
    pub border_box: bool,
    pub flex_dir: FlexDir,
    pub justify: Justify,
    pub gap: f32,
    pub flex_grow: f32,
    pub align: Align,
    pub list_ordered: bool,
}

impl Style {
    pub fn root() -> Self {
        Style {
            display: Display::Block,
            color: Color::BLACK,
            background: Color::TRANSPARENT,
            font_size: 16.0,
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            line_height: 1.3,
            text_align: TextAlign::Left,
            pre: false,
            margin: [Length::Px(0.0); 4],
            padding: [0.0; 4],
            border_width: [0.0; 4],
            border_color: [Color::BLACK; 4],
            width: Length::Auto,
            max_width: Length::Auto,
            min_width: Length::Auto,
            height: Length::Auto,
            border_box: false,
            flex_dir: FlexDir::Row,
            justify: Justify::Start,
            gap: 0.0,
            flex_grow: 0.0,
            align: Align::Start,
            list_ordered: false,
        }
    }

    /// Inherited properties carry over; everything else resets.
    fn inherit_from(p: &Style) -> Self {
        Style {
            color: p.color,
            font_size: p.font_size,
            bold: p.bold,
            italic: p.italic,
            underline: p.underline,
            strike: p.strike,
            line_height: p.line_height,
            text_align: p.text_align,
            pre: p.pre,
            display: Display::Inline,
            ..Style::root()
        }
    }
}

/// User-agent defaults.
pub const UA_CSS: &str = "
html,body,div,section,article,aside,nav,header,footer,main,address,blockquote,figure,figcaption,
form,fieldset,details,summary,dl,dt,dd,p,pre,h1,h2,h3,h4,h5,h6,ul,ol,li,hr,table,center
  { display:block }
head,script,style,title,meta,link,template,noscript,base,datalist { display:none }
body { margin:8px }
p,blockquote,figure,dl,pre,ul,ol,fieldset { margin-top:1em; margin-bottom:1em }
blockquote,figure { margin-left:40px; margin-right:40px }
h1 { font-size:2em; margin-top:.67em; margin-bottom:.67em; font-weight:bold }
h2 { font-size:1.5em; margin-top:.83em; margin-bottom:.83em; font-weight:bold }
h3 { font-size:1.17em; margin-top:1em; margin-bottom:1em; font-weight:bold }
h4 { font-weight:bold; margin-top:1.33em; margin-bottom:1.33em }
h5 { font-size:.83em; font-weight:bold; margin-top:1.67em; margin-bottom:1.67em }
h6 { font-size:.67em; font-weight:bold; margin-top:2.33em; margin-bottom:2.33em }
b,strong,th { font-weight:bold }
i,em,cite,var,dfn,address { font-style:italic }
u,ins { text-decoration:underline }
s,strike,del { text-decoration:line-through }
a { color:#0645ad; text-decoration:underline }
code,kbd,samp,tt { font-size:.9em; background:#f0f0f0 }
pre { white-space:pre; background:#f6f6f6; padding:8px }
pre code { background:transparent; font-size:1em }
mark { background:#ffee58 }
small { font-size:.83em }
big { font-size:1.17em }
sub,sup { font-size:.83em }
ul,ol { padding-left:40px }
dd { margin-left:40px }
li { display:list-item }
hr { border-top:1px solid #999; height:0; margin-top:8px; margin-bottom:8px }
center { text-align:center }
img,input,button,textarea,select { display:inline-block }
thead,tbody,tfoot,tr { display:block }
td,th { display:block; padding:1px }
th { text-align:center }
button { padding:2px 8px; border:1px solid #767676; background:#efefef }
table { border-spacing:2px }
";

fn font_weight_is_bold(v: &str) -> bool {
    match v {
        "bold" | "bolder" => true,
        n => n.parse::<u32>().is_ok_and(|w| w >= 600),
    }
}

fn four(vals: &[&str], idx: usize) -> usize {
    // CSS 1/2/3/4 value expansion: returns the index into `vals` for side `idx`
    // where sides are top, right, bottom, left.
    match vals.len() {
        1 => 0,
        2 => [0, 1, 0, 1][idx],
        3 => [0, 1, 2, 1][idx],
        _ => idx.min(3),
    }
}

const SIDES: [&str; 4] = ["top", "right", "bottom", "left"];

fn apply(s: &mut Style, name: &str, value: &str, parent_fs: f32, root_fs: f32) {
    let v = value.trim();
    let lower = v.to_ascii_lowercase();
    let len = |x: &str, em: f32| parse_length(x, em, root_fs);
    match name {
        "display" => {
            s.display = match lower.as_str() {
                "none" => Display::None,
                "block" | "flow-root" | "table" | "table-row" | "table-cell" => Display::Block,
                "inline" | "contents" => Display::Inline,
                "inline-block" | "inline-flex" | "inline-table" => Display::InlineBlock,
                "list-item" => Display::ListItem,
                "flex" => Display::Flex,
                "grid" => Display::Block,
                _ => s.display,
            }
        }
        "color" => {
            if let Some(c) = parse_color(v, s.color) {
                s.color = c;
            }
        }
        "background" | "background-color" => {
            for part in split_values(v) {
                if let Some(c) = parse_color(part, s.color) {
                    s.background = c;
                }
            }
        }
        "font-size" => {
            let named = match lower.as_str() {
                "xx-small" => Some(9.0),
                "x-small" => Some(10.0),
                "small" => Some(13.0),
                "medium" => Some(16.0),
                "large" => Some(18.0),
                "x-large" => Some(24.0),
                "xx-large" => Some(32.0),
                "smaller" => Some(parent_fs / 1.2),
                "larger" => Some(parent_fs * 1.2),
                _ => None,
            };
            if let Some(n) = named {
                s.font_size = n;
            } else if let Some(Length::Px(px)) = len(v, parent_fs) {
                s.font_size = px.max(1.0);
            } else if let Some(Length::Percent(p)) = len(v, parent_fs) {
                s.font_size = (parent_fs * p / 100.0).max(1.0);
            }
        }
        "font-weight" => s.bold = font_weight_is_bold(&lower),
        "font-style" => s.italic = lower == "italic" || lower == "oblique",
        "font" => {
            // Only the parts layout uses: style, weight, size[/line-height].
            for part in split_values(v) {
                let (size, lh) = part.split_once('/').unwrap_or((part, ""));
                if part == "italic" {
                    s.italic = true;
                } else if font_weight_is_bold(part) {
                    s.bold = true;
                } else if size.ends_with("px") || size.ends_with("em") || size.ends_with('%') {
                    apply(s, "font-size", size, parent_fs, root_fs);
                    if !lh.is_empty() {
                        apply(s, "line-height", lh, parent_fs, root_fs);
                    }
                }
            }
        }
        "line-height" => {
            if lower == "normal" {
                s.line_height = 1.3;
            } else if let Ok(n) = lower.parse::<f32>() {
                s.line_height = n;
            } else if let Some(Length::Px(px)) = len(v, s.font_size) {
                s.line_height = px / s.font_size;
            } else if let Some(Length::Percent(p)) = len(v, s.font_size) {
                s.line_height = p / 100.0;
            }
        }
        "text-align" => {
            s.text_align = match lower.as_str() {
                "center" => TextAlign::Center,
                "right" | "end" => TextAlign::Right,
                _ => TextAlign::Left,
            }
        }
        "text-decoration" | "text-decoration-line" => {
            s.underline = lower.contains("underline");
            s.strike = lower.contains("line-through");
        }
        "white-space" => s.pre = matches!(lower.as_str(), "pre" | "pre-wrap" | "pre-line"),
        "box-sizing" => s.border_box = lower == "border-box",
        "width" => s.width = len(v, s.font_size).unwrap_or(Length::Auto),
        "min-width" => s.min_width = len(v, s.font_size).unwrap_or(Length::Auto),
        "max-width" => {
            s.max_width = if lower == "none" {
                Length::Auto
            } else {
                len(v, s.font_size).unwrap_or(Length::Auto)
            }
        }
        "height" => s.height = len(v, s.font_size).unwrap_or(Length::Auto),
        "margin" | "padding" | "border-width" => {
            let vals = split_values(v);
            if vals.is_empty() {
                return;
            }
            for i in 0..4 {
                let raw = vals[four(&vals, i)];
                if let Some(l) = len(raw, s.font_size) {
                    match name {
                        "margin" => s.margin[i] = l,
                        "padding" => s.padding[i] = l.resolve(0.0).unwrap_or(0.0).max(0.0),
                        _ => s.border_width[i] = border_px(raw, s.font_size, root_fs),
                    }
                }
            }
        }
        "border-color" => {
            let vals = split_values(v);
            if vals.is_empty() {
                return;
            }
            for i in 0..4 {
                if let Some(c) = parse_color(vals[four(&vals, i)], s.color) {
                    s.border_color[i] = c;
                }
            }
        }
        "border" => {
            for i in 0..4 {
                border_side(s, i, v, root_fs);
            }
        }
        "gap" | "column-gap" | "row-gap" => {
            if let Some(Length::Px(px)) = split_values(v).first().and_then(|x| len(x, s.font_size))
            {
                s.gap = px;
            }
        }
        "flex-direction" => {
            s.flex_dir = if lower.starts_with("column") {
                FlexDir::Column
            } else {
                FlexDir::Row
            }
        }
        "justify-content" => {
            s.justify = match lower.as_str() {
                "center" => Justify::Center,
                "flex-end" | "end" => Justify::End,
                "space-between" => Justify::SpaceBetween,
                _ => Justify::Start,
            }
        }
        "align-items" => {
            s.align = match lower.as_str() {
                "center" => Align::Center,
                "flex-end" | "end" => Align::End,
                _ => Align::Start,
            }
        }
        "flex-grow" => s.flex_grow = lower.parse().unwrap_or(0.0),
        "flex" => {
            s.flex_grow = split_values(&lower)
                .first()
                .and_then(|x| x.parse().ok())
                .unwrap_or(0.0)
        }
        _ => {
            for (i, side) in SIDES.iter().enumerate() {
                if name == format!("margin-{side}") {
                    if let Some(l) = len(v, s.font_size) {
                        s.margin[i] = l;
                    }
                } else if name == format!("padding-{side}") {
                    if let Some(l) = len(v, s.font_size).and_then(|l| l.resolve(0.0)) {
                        s.padding[i] = l.max(0.0);
                    }
                } else if name == format!("border-{side}") {
                    border_side(s, i, v, root_fs);
                } else if name == format!("border-{side}-width") {
                    s.border_width[i] = border_px(v, s.font_size, root_fs);
                } else if name == format!("border-{side}-color")
                    && let Some(c) = parse_color(v, s.color)
                {
                    s.border_color[i] = c;
                }
            }
        }
    }
}

fn border_px(raw: &str, em: f32, rem: f32) -> f32 {
    match raw {
        "thin" => 1.0,
        "medium" => 3.0,
        "thick" => 5.0,
        "none" | "hidden" => 0.0,
        r => parse_length(r, em, rem)
            .and_then(|l| l.resolve(0.0))
            .unwrap_or(0.0)
            .max(0.0),
    }
}

fn border_side(s: &mut Style, i: usize, v: &str, root_fs: f32) {
    let mut width = None;
    let mut color = None;
    let mut hidden = false;
    for part in split_values(v) {
        let lower = part.to_ascii_lowercase();
        match lower.as_str() {
            "none" | "hidden" => hidden = true,
            "solid" | "dashed" | "dotted" | "double" | "groove" | "ridge" | "inset" | "outset" => {
                if width.is_none() {
                    width = Some(3.0);
                }
            }
            "thin" | "medium" | "thick" => width = Some(border_px(&lower, s.font_size, root_fs)),
            _ => {
                if let Some(c) = parse_color(part, s.color) {
                    color = Some(c);
                } else if let Some(Length::Px(px)) = parse_length(part, s.font_size, root_fs) {
                    width = Some(px.max(0.0));
                }
            }
        }
    }
    if hidden {
        s.border_width[i] = 0.0;
        return;
    }
    // `border: 1px solid` takes the width; a bare style keyword gets `medium`.
    if let Some(w) = width {
        s.border_width[i] = w;
    }
    s.border_color[i] = color.unwrap_or(s.color);
}

/// Computes the style of every node. Index = `NodeId`; non-elements get `None`.
pub struct StyleMap {
    pub styles: Vec<Option<Style>>,
    pub root_font_size: f32,
}

impl StyleMap {
    pub fn get(&self, id: NodeId) -> Option<&Style> {
        self.styles.get(id).and_then(|s| s.as_ref())
    }
}

/// Computes styles for the whole document, including the user-agent sheet.
pub fn compute(doc: &Document, author: &[Stylesheet]) -> StyleMap {
    let mut sheets = vec![Stylesheet::parse(UA_CSS)];
    sheets.extend(author.iter().cloned());
    let mut styles: Vec<Option<Style>> = vec![None; doc.len()];
    let root_style = Style::root();
    let root_fs = root_style.font_size;
    walk(doc, doc.root(), &root_style, &sheets, root_fs, &mut styles);
    StyleMap {
        styles,
        root_font_size: root_fs,
    }
}

fn walk(
    doc: &Document,
    id: NodeId,
    parent: &Style,
    sheets: &[Stylesheet],
    root_fs: f32,
    out: &mut Vec<Option<Style>>,
) {
    for &c in doc.children(id) {
        let Some(node) = doc.node(c) else { continue };
        let NodeData::Element(el) = &node.data else {
            continue;
        };
        let mut s = Style::inherit_from(parent);
        let cascaded = cascaded_style(doc, c, sheets);
        // Font size first: `em` in every other property depends on it.
        let mut root_fs_here = root_fs;
        if el.tag == "html" {
            root_fs_here = parent.font_size;
        }
        if let Some(fs) = style_value(&cascaded, "font-size") {
            apply(&mut s, "font-size", fs, parent.font_size, root_fs_here);
        }
        if let Some(f) = style_value(&cascaded, "font") {
            apply(&mut s, "font", f, parent.font_size, root_fs_here);
        }
        for (k, v) in &cascaded {
            if k == "font-size" {
                continue;
            }
            apply(&mut s, k, v, parent.font_size, root_fs_here);
        }
        if doc.has_attr(c, "hidden") {
            s.display = Display::None;
        }
        if el.tag == "ol" {
            s.list_ordered = true;
        }
        let child_parent = s.clone();
        out[c] = Some(s);
        walk(doc, c, &child_parent, sheets, root_fs, out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use luno_css::collect_stylesheets;

    fn styled(html: &str) -> (Document, StyleMap) {
        let doc = luno_html::parse(html);
        let sheets = collect_stylesheets(&doc);
        let map = compute(&doc, &sheets);
        (doc, map)
    }

    #[test]
    fn ua_defaults_and_inheritance() {
        let (doc, m) = styled("<body style='color:red'><h1>T<em>x</em></h1><p>p</p>");
        let h1 = doc.elements_by_tag("h1")[0];
        let em = doc.elements_by_tag("em")[0];
        let s = m.get(h1).unwrap();
        assert_eq!(s.font_size, 32.0);
        assert!(s.bold);
        assert_eq!(s.color, Color::rgb(255, 0, 0));
        let e = m.get(em).unwrap();
        assert_eq!(e.font_size, 32.0, "font size inherits");
        assert!(e.italic && e.bold);
        assert_eq!(e.display, Display::Inline);
    }

    #[test]
    fn author_rules_override_ua_and_em_uses_own_font_size() {
        let (doc, m) = styled("<style>p{font-size:20px;margin:0 0 .5em 1em}</style><p>x</p>");
        let s = m.get(doc.elements_by_tag("p")[0]).unwrap();
        assert_eq!(s.font_size, 20.0);
        assert_eq!(s.margin[0], Length::Px(0.0));
        assert_eq!(s.margin[2], Length::Px(10.0));
        assert_eq!(s.margin[3], Length::Px(20.0));
    }

    #[test]
    fn border_shorthand_and_display_none() {
        let (doc, m) = styled(
            "<div style='border:2px solid #00f'>a</div><div hidden>b</div><script>x</script>",
        );
        let ds = doc.elements_by_tag("div");
        let a = m.get(ds[0]).unwrap();
        assert_eq!(a.border_width, [2.0; 4]);
        assert_eq!(a.border_color[0], Color::rgb(0, 0, 255));
        assert_eq!(m.get(ds[1]).unwrap().display, Display::None);
        assert_eq!(
            m.get(doc.elements_by_tag("script")[0]).unwrap().display,
            Display::None
        );
    }
}
