//! Software rasteriser: turns a `luno_layout::Layout` into pixels and PNG.
//!
//! CPU-only, no GPU, no real fonts: text uses a built-in 5x7 bitmap font
//! scaled with area averaging. That is the seam where the GPU compositor and a
//! glyph rasteriser will land.

mod font;
pub mod png;

use luno_css::collect_stylesheets;
use luno_dom::Document;
use luno_layout::{Color, Item, MonoMetrics, compute, layout_document};

pub struct Canvas {
    pub width: u32,
    pub height: u32,
    /// RGBA, row-major.
    pub pixels: Vec<u8>,
}

impl Canvas {
    pub fn new(width: u32, height: u32, bg: Color) -> Self {
        let mut pixels = Vec::with_capacity((width * height * 4) as usize);
        for _ in 0..width * height {
            pixels.extend_from_slice(&[bg.r, bg.g, bg.b, 255]);
        }
        Canvas {
            width,
            height,
            pixels,
        }
    }

    fn blend(&mut self, x: i64, y: i64, c: Color, coverage: f32) {
        if x < 0 || y < 0 || x >= i64::from(self.width) || y >= i64::from(self.height) {
            return;
        }
        let a = (f32::from(c.a) / 255.0) * coverage.clamp(0.0, 1.0);
        if a <= 0.0 {
            return;
        }
        let i = ((y as u32 * self.width + x as u32) * 4) as usize;
        for (k, v) in [c.r, c.g, c.b].into_iter().enumerate() {
            let dst = f32::from(self.pixels[i + k]);
            self.pixels[i + k] = (dst + (f32::from(v) - dst) * a).round() as u8;
        }
    }

    /// Fills a rectangle with fractional edge coverage.
    pub fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, c: Color) {
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        let (x1, y1) = (x + w, y + h);
        let (ix0, iy0) = (x.floor().max(0.0) as i64, y.floor().max(0.0) as i64);
        let ix1 = (x1.ceil() as i64).min(i64::from(self.width));
        let iy1 = (y1.ceil() as i64).min(i64::from(self.height));
        for py in iy0..iy1 {
            let cy = (y1.min(py as f32 + 1.0) - y.max(py as f32)).clamp(0.0, 1.0);
            for px in ix0..ix1 {
                let cx = (x1.min(px as f32 + 1.0) - x.max(px as f32)).clamp(0.0, 1.0);
                self.blend(px, py, c, cx * cy);
            }
        }
    }

    pub fn fill_disc(&mut self, cx: f32, cy: f32, r: f32, c: Color) {
        let (x0, x1) = ((cx - r - 1.0).floor() as i64, (cx + r + 1.0).ceil() as i64);
        let (y0, y1) = ((cy - r - 1.0).floor() as i64, (cy + r + 1.0).ceil() as i64);
        for py in y0..y1 {
            for px in x0..x1 {
                let d = ((px as f32 + 0.5 - cx).powi(2) + (py as f32 + 0.5 - cy).powi(2)).sqrt();
                self.blend(px, py, c, (r + 0.5 - d).clamp(0.0, 1.0));
            }
        }
    }

    /// Draws text whose em box has its top-left at `(x, y)`.
    #[allow(clippy::too_many_arguments)]
    pub fn draw_text(
        &mut self,
        x: f32,
        y: f32,
        text: &str,
        size: f32,
        bold: bool,
        italic: bool,
        c: Color,
    ) {
        let u = size / 10.0; // one font pixel
        let adv = size * 0.6;
        let top = y + size * 0.1; // 7 rows span 0.1..0.8 em: baseline at 0.8 em
        for (n, ch) in text.chars().enumerate() {
            let g = font::glyph(ch);
            let gx = x + n as f32 * adv;
            for (col, bits) in g.iter().enumerate() {
                for row in 0..9 {
                    if (bits >> row) & 1 == 0 {
                        continue;
                    }
                    let slant = if italic {
                        (6 - row) as f32 * u * 0.2
                    } else {
                        0.0
                    };
                    let px = gx + col as f32 * u + u * 0.5 + slant;
                    let w = if bold { u * 1.6 } else { u };
                    self.fill_rect(px, top + row as f32 * u, w, u, c);
                }
            }
        }
    }

    /// Copies a pixel region (clamped to the canvas). `None` if it is empty.
    pub fn crop(&self, x: f32, y: f32, w: f32, h: f32) -> Option<Canvas> {
        let x0 = x.floor().max(0.0) as u32;
        let y0 = y.floor().max(0.0) as u32;
        let x1 = ((x + w).ceil().max(0.0) as u32).min(self.width);
        let y1 = ((y + h).ceil().max(0.0) as u32).min(self.height);
        if x1 <= x0 || y1 <= y0 {
            return None;
        }
        let mut pixels = Vec::with_capacity(((x1 - x0) * (y1 - y0) * 4) as usize);
        for row in y0..y1 {
            let a = ((row * self.width + x0) * 4) as usize;
            let b = ((row * self.width + x1) * 4) as usize;
            pixels.extend_from_slice(&self.pixels[a..b]);
        }
        Some(Canvas {
            width: x1 - x0,
            height: y1 - y0,
            pixels,
        })
    }

    pub fn to_png(&self) -> Vec<u8> {
        png::encode_rgba(self.width, self.height, &self.pixels)
    }
}

/// Paints a layout's display list onto a canvas `height` tall.
pub fn paint(layout: &luno_layout::Layout, height: u32) -> Canvas {
    let mut cv = Canvas::new(layout.width.ceil() as u32, height, layout.canvas);
    for it in &layout.items {
        match it {
            Item::Rect { x, y, w, h, color } => cv.fill_rect(*x, *y, *w, *h, *color),
            Item::Disc { cx, cy, r, color } => cv.fill_disc(*cx, *cy, *r, *color),
            Item::Text {
                x,
                y,
                text,
                size,
                bold,
                italic,
                color,
            } => {
                cv.draw_text(*x, *y, text, *size, *bold, *italic, *color);
            }
        }
    }
    cv
}

/// Maximum canvas height `render` will produce (pixels).
pub const MAX_HEIGHT: u32 = 16_384;

/// Lays out and paints `doc` at `width` CSS pixels. The canvas is as tall as
/// the content (at least `min_height`, at most [`MAX_HEIGHT`]).
pub fn render(doc: &Document, width: u32, min_height: u32) -> Canvas {
    render_with_layout(doc, width, min_height, MAX_HEIGHT).0
}

/// Like [`render`] with a caller-chosen height cap, also returning the layout
/// (for element boxes).
pub fn render_with_layout(
    doc: &Document,
    width: u32,
    min_height: u32,
    max_height: u32,
) -> (Canvas, luno_layout::Layout) {
    let sheets = collect_stylesheets(doc);
    let styles = compute(doc, &sheets);
    let layout = layout_document(doc, &styles, &MonoMetrics, width as f32);
    let max = max_height.clamp(1, MAX_HEIGHT);
    let h = (layout.height.ceil() as u32).clamp(min_height.max(1).min(max), max);
    (paint(&layout, h), layout)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn px(c: &Canvas, x: u32, y: u32) -> [u8; 3] {
        let i = ((y * c.width + x) * 4) as usize;
        [c.pixels[i], c.pixels[i + 1], c.pixels[i + 2]]
    }

    #[test]
    fn paints_background_and_boxes() {
        let doc = luno_html::parse(
            "<body style='margin:0;background:#ffffff'><div style='background:#ff0000;height:20px;width:30px'></div>",
        );
        let c = render(&doc, 100, 40);
        assert_eq!((c.width, c.height), (100, 40));
        assert_eq!(px(&c, 10, 10), [255, 0, 0]);
        assert_eq!(px(&c, 50, 10), [255, 255, 255]);
        assert_eq!(px(&c, 10, 30), [255, 255, 255]);
    }

    #[test]
    fn text_leaves_ink() {
        let doc = luno_html::parse("<body style='margin:0'>HHHH");
        let c = render(&doc, 100, 30);
        let dark = (0..c.width * c.height)
            .filter(|&i| c.pixels[(i * 4) as usize] < 128)
            .count();
        assert!(dark > 40, "expected glyph pixels, got {dark}");
    }

    #[test]
    fn disc_and_partial_coverage() {
        let mut c = Canvas::new(10, 10, Color::WHITE);
        c.fill_disc(5.0, 5.0, 3.0, Color::BLACK);
        assert_eq!(px(&c, 5, 5), [0, 0, 0]);
        assert_eq!(px(&c, 0, 0), [255, 255, 255]);
        let mut c = Canvas::new(4, 4, Color::WHITE);
        c.fill_rect(0.5, 0.0, 1.0, 1.0, Color::BLACK);
        assert_eq!(px(&c, 0, 0)[0], 128);
    }

    #[test]
    fn crop_follows_element_boxes() {
        let doc = luno_html::parse(
            "<body style='margin:0'><div style='height:10px'></div><div id=t style='height:6px;width:8px;background:#00ff00'></div>",
        );
        let (c, l) = render_with_layout(&doc, 50, 1, 100);
        let b = l.box_of(doc.find_by_id("t").unwrap()).unwrap();
        let cut = c.crop(b.x, b.y, b.w, b.h).unwrap();
        assert_eq!((cut.width, cut.height), (8, 6));
        assert_eq!(&cut.pixels[..3], &[0, 255, 0]);
        assert!(c.crop(500.0, 500.0, 5.0, 5.0).is_none());
    }

    #[test]
    fn height_is_clamped() {
        let doc = luno_html::parse("<body><div style='height:99999px'></div>");
        assert_eq!(render(&doc, 10, 1).height, MAX_HEIGHT);
    }

    #[test]
    fn png_round_trip_header() {
        let doc = luno_html::parse("<p>hi");
        let png = render(&doc, 64, 32).to_png();
        assert_eq!(&png[1..4], b"PNG");
        let w = u32::from_be_bytes(png[16..20].try_into().unwrap());
        assert_eq!(w, 64);
    }
}
