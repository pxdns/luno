use super::*;
use crate::{compute, layout_document};
use luno_css::collect_stylesheets;

fn run(html: &str, w: f32) -> (Document, Layout) {
    let doc = luno_html::parse(html);
    let sheets = collect_stylesheets(&doc);
    let st = compute(&doc, &sheets);
    let l = layout_document(&doc, &st, &MonoMetrics, w);
    (doc, l)
}

fn bx(doc: &Document, l: &Layout, tag: &str, nth: usize) -> BoxInfo {
    let id = doc.elements_by_tag(tag)[nth];
    l.box_of(id).unwrap().clone()
}

#[test]
fn block_fills_width_and_stacks() {
    let (d, l) = run(
        "<body style='margin:0'><div style='height:10px'></div><div style='height:20px'></div>",
        400.0,
    );
    let a = bx(&d, &l, "div", 0);
    let b = bx(&d, &l, "div", 1);
    assert_eq!((a.x, a.y, a.w, a.h), (0.0, 0.0, 400.0, 10.0));
    assert_eq!((b.y, b.h), (10.0, 20.0));
    assert_eq!(l.height, 30.0);
}

#[test]
fn sibling_margins_collapse() {
    let (d, l) = run(
        "<body style='margin:0'><div style='margin:20px 0 30px;height:10px'></div><div style='margin:10px 0;height:10px'></div>",
        200.0,
    );
    let a = bx(&d, &l, "div", 0);
    let b = bx(&d, &l, "div", 1);
    assert_eq!(a.y, 20.0);
    // 30 (bottom) and 10 (top) collapse to 30, not 40.
    assert_eq!(b.y - (a.y + a.h), 30.0);
}

#[test]
fn child_margin_collapses_through_parent() {
    let (d, l) = run(
        "<body style='margin:0'><div id=o><p style='margin:24px 0 0;height:5px'>x</p></div>",
        200.0,
    );
    let o = bx(&d, &l, "div", 0);
    let p = bx(&d, &l, "p", 0);
    assert_eq!(o.y, 24.0, "parent moves down by the collapsed margin");
    assert_eq!(p.y, 24.0, "child sits at the parent's top edge");
}

#[test]
fn padding_and_border_stop_collapsing() {
    let (d, l) = run(
        "<body style='margin:0'><div style='padding-top:1px'><p style='margin:24px 0 0;height:5px'>x</p></div>",
        200.0,
    );
    let o = bx(&d, &l, "div", 0);
    let p = bx(&d, &l, "p", 0);
    assert_eq!(o.y, 0.0);
    assert_eq!(p.y, 25.0);
}

#[test]
fn auto_margins_centre_a_max_width_block() {
    let (d, l) = run(
        "<body style='margin:0'><div style='max-width:300px;margin:0 auto;height:4px'></div>",
        1000.0,
    );
    let a = bx(&d, &l, "div", 0);
    assert_eq!((a.x, a.w), (350.0, 300.0));
}

#[test]
fn border_box_and_padding_sizes() {
    let (d, l) = run(
        "<body style='margin:0'><div style='box-sizing:border-box;width:200px;padding:10px;border:2px solid red;height:50px'></div><div style='width:200px;padding:10px'></div>",
        800.0,
    );
    assert_eq!(bx(&d, &l, "div", 0).w, 200.0);
    assert_eq!(bx(&d, &l, "div", 1).w, 220.0);
}

#[test]
fn text_wraps_at_container_width() {
    // 16px font: 9.6px per char. 10 chars per word, 100px wide => 1 word per line.
    let (_, l) = run(
        "<body style='margin:0;width:100px'>aaaaaaaaaa bbbbbbbbbb cccccccccc",
        100.0,
    );
    let lines: Vec<f32> = l
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Text { y, .. } => Some(*y),
            _ => None,
        })
        .collect();
    assert_eq!(lines.len(), 3);
    assert!(lines[0] < lines[1] && lines[1] < lines[2]);
    // line height 16 * 1.3
    assert!((lines[1] - lines[0] - 20.8).abs() < 0.01);
}

#[test]
fn long_word_breaks_instead_of_overflowing() {
    let (_, l) = run(
        "<body style='margin:0'>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        100.0,
    );
    let n = l
        .items
        .iter()
        .filter(|i| matches!(i, Item::Text { .. }))
        .count();
    assert!(
        n >= 3,
        "expected the word split over several lines, got {n}"
    );
    for i in &l.items {
        if let Item::Text { x, text, size, .. } = i {
            assert!(x + text.chars().count() as f32 * size * 0.6 <= 100.01);
        }
    }
}

#[test]
fn text_align_center_and_right() {
    let (_, l) = run("<body style='margin:0;text-align:center'>abcd", 200.0);
    let Item::Text { x, .. } = l
        .items
        .iter()
        .find(|i| matches!(i, Item::Text { .. }))
        .unwrap()
    else {
        unreachable!()
    };
    // width 4*9.6 = 38.4 => (200-38.4)/2
    assert!((x - 80.8).abs() < 0.01);
    let (_, l) = run("<body style='margin:0;text-align:right'>abcd", 200.0);
    let Item::Text { x, .. } = l
        .items
        .iter()
        .find(|i| matches!(i, Item::Text { .. }))
        .unwrap()
    else {
        unreachable!()
    };
    assert!((x - 161.6).abs() < 0.01);
}

#[test]
fn whitespace_collapses_and_pre_preserves() {
    let (_, l) = run("<body style='margin:0'>a    b\n\n  c", 500.0);
    let texts: Vec<&str> = l
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(texts, vec!["a", "b", "c"]);
    let (_, l) = run("<body style='margin:0'><pre>a  b\n  c</pre>", 500.0);
    let texts: Vec<&str> = l
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(texts, vec!["a  b", "  c"]);
}

#[test]
fn br_ends_a_line_and_blocks_split_inline_runs() {
    let (_, l) = run(
        "<body style='margin:0'>one<br>two<div style='height:3px'></div>three",
        500.0,
    );
    let ys: Vec<f32> = l
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Text { y, .. } => Some(*y),
            _ => None,
        })
        .collect();
    assert_eq!(ys.len(), 3);
    assert!(ys[0] < ys[1] && ys[1] < ys[2]);
}

#[test]
fn display_none_generates_nothing() {
    let (d, l) = run(
        "<body style='margin:0'><div style='display:none'>hidden</div><p style='margin:0'>shown</p>",
        300.0,
    );
    assert!(l.box_of(d.elements_by_tag("div")[0]).is_none());
    let texts = l
        .items
        .iter()
        .filter(|i| matches!(i, Item::Text { .. }))
        .count();
    assert_eq!(texts, 1);
}

#[test]
fn lists_get_markers() {
    let (_, l) = run(
        "<body style='margin:0'><ul><li>a</li><li>b</li></ul><ol start=3><li>c</li></ol>",
        300.0,
    );
    assert_eq!(
        l.items
            .iter()
            .filter(|i| matches!(i, Item::Disc { .. }))
            .count(),
        2
    );
    assert!(
        l.items
            .iter()
            .any(|i| matches!(i, Item::Text { text, .. } if text == "3."))
    );
}

#[test]
fn background_and_border_items_are_emitted() {
    let (_, l) = run(
        "<body style='margin:0'><div style='background:#ff0000;border:2px solid #0000ff;height:10px;width:50px'></div>",
        300.0,
    );
    assert!(l.items.iter().any(|i| matches!(i, Item::Rect { w, h, color, .. } if *w == 54.0 && *h == 14.0 && *color == Color::rgb(255, 0, 0))));
    assert_eq!(
        l.items
            .iter()
            .filter(|i| matches!(i, Item::Rect { color, .. } if *color == Color::rgb(0, 0, 255)))
            .count(),
        4
    );
}

#[test]
fn canvas_takes_body_background() {
    let (_, l) = run("<body style='background:#112233'>x", 300.0);
    assert_eq!(l.canvas, Color::rgb(0x11, 0x22, 0x33));
}

#[test]
fn flex_row_distributes_space() {
    let (d, l) = run(
        "<body style='margin:0'><div style='display:flex;justify-content:space-between'><div style='width:50px;height:10px'></div><div style='width:50px;height:20px'></div></div>",
        300.0,
    );
    let a = bx(&d, &l, "div", 1);
    let b = bx(&d, &l, "div", 2);
    assert_eq!(a.x, 0.0);
    assert_eq!(b.x, 250.0);
    assert_eq!(
        bx(&d, &l, "div", 0).h,
        20.0,
        "row height is the tallest item"
    );
}

#[test]
fn flex_grow_fills_remaining_space() {
    let (d, l) = run(
        "<body style='margin:0'><div style='display:flex'><div style='width:100px;height:5px'></div><div style='flex:1;height:5px'></div></div>",
        400.0,
    );
    let b = bx(&d, &l, "div", 2);
    assert_eq!((b.x, b.w), (100.0, 300.0));
}

#[test]
fn table_columns_share_width() {
    let (d, l) = run(
        "<body style='margin:0'><table><tr><td>aa</td><td>bbbbbb</td></tr><tr><td>cccc</td><td>d</td></tr></table>",
        600.0,
    );
    let c0 = bx(&d, &l, "td", 0);
    let c2 = bx(&d, &l, "td", 2);
    assert_eq!(c0.x, c2.x, "cells in a column align");
    assert_eq!(c0.w, c2.w, "and share a width");
    assert!(bx(&d, &l, "td", 1).x > c0.x + c0.w);
    assert!(c2.y > c0.y);
}

#[test]
fn inline_block_button_sits_on_the_line() {
    let (d, l) = run("<body style='margin:0'>go <button>Run</button> now", 600.0);
    let b = bx(&d, &l, "button", 0);
    assert!(b.w > 3.0 * 9.6, "button wider than its label");
    let ys: Vec<f32> = l
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Text { y, text, .. } if text != "Run" => Some(*y),
            _ => None,
        })
        .collect();
    assert_eq!(ys.len(), 2);
    assert_eq!(ys[0], ys[1], "text before and after share the line");
}

#[test]
fn image_without_size_falls_back_to_alt_text() {
    let (_, l) = run("<body style='margin:0'><img src=x.png alt='a cat'>", 300.0);
    let t: Vec<&str> = l
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(t, vec!["a", "cat"]);
}

#[test]
fn sized_image_is_a_placeholder_box() {
    let (_, l) = run(
        "<body style='margin:0'><img src=x.png width=120 height=80 alt='logo'>",
        300.0,
    );
    assert!(
        l.items
            .iter()
            .any(|i| matches!(i, Item::Rect { w, h, .. } if *w == 120.0 && *h == 80.0))
    );
}

#[test]
fn inline_background_wraps_words() {
    let (_, l) = run("<body style='margin:0'>a <mark>hi there</mark>", 500.0);
    assert!(
        l.items.iter().any(
            |i| matches!(i, Item::Rect { color, .. } if *color == Color::rgb(0xff, 0xee, 0x58))
        )
    );
}

#[test]
fn deep_nesting_does_not_overflow_the_stack() {
    let mut s = String::from("<body style='margin:0'>");
    for _ in 0..200 {
        s.push_str("<div>");
    }
    s.push('x');
    let (_, l) = run(&s, 300.0);
    assert!(l.height > 0.0);
}
