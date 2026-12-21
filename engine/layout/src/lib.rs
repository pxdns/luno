//! Layout: computed styles -> positioned boxes and a paint-ready display list.
//!
//! Implemented: block flow with margin collapsing, inline flow with line
//! breaking and `text-align`, lists, `max-width`/auto margins, simple tables,
//! single-line flexbox (row/column, grow, justify, align), inline-blocks, form
//! controls and image placeholders.
//!
//! Not implemented: floats, positioning (`absolute`/`fixed`/`sticky`), grid,
//! flex-wrap, `calc()`, percentage heights, bidi and shaping, real fonts
//! (text uses a fixed-advance metric that the software rasteriser matches),
//! and image decoding.

mod layout;
pub mod style;
pub mod values;

pub use layout::{BoxInfo, Item, Layout, Metrics, MonoMetrics, layout_document};
pub use style::{Style, StyleMap, compute};
pub use values::Color;
