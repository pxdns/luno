# engine/layout

Computed style and layout. Input: a `luno_dom::Document` plus stylesheets. Output: border boxes per element and a paint-ready display list (`Item::Rect | Disc | Text`).

Implemented: user-agent stylesheet, inheritance, `em`/`rem`/`%`/`px`/`pt`, colours (hex, `rgb()`, names), `margin`/`padding`/`border` shorthands, block flow with margin collapsing, inline flow with word and character breaking, `text-align`, `white-space: pre`, inline backgrounds and underline, ordered/unordered lists, simple tables, single-line flexbox (`flex-direction`, `justify-content`, `align-items`, `gap`, `flex-grow`), `inline-block`, form-control and image placeholders, `box-sizing`, `max-width` and auto margins.

Not implemented: floats, positioning, grid, flex-wrap, `calc()`, custom properties, percentage heights, pseudo-elements, media queries, bidi, shaping, real fonts (text uses `MonoMetrics`: 0.6 em per character), image decoding.

`cargo test -p luno-layout`
