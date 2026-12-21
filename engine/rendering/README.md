# engine/rendering

CPU rasteriser: paints a `luno_layout::Layout` into an RGBA canvas and encodes PNG (Sub filter, LZ77 + fixed-Huffman DEFLATE, no dependencies).

Text uses a built-in 5x7 bitmap font (with 9-row descender glyphs) scaled by area coverage. It is a stand-in until a real glyph rasteriser exists. No images, no GPU.

`luno render page.html out.png --width 1024` and the MCP `browser_screenshot` tool use it.

`cargo test -p luno-rendering`
