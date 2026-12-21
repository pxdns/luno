//! Accessibility tree built from DOM + CSS. This is what automation agents read
//! instead of pixels. Node handles (`n<id>`) are stable for a document's lifetime.

use luno_css::{Stylesheet, cascaded_style, collect_stylesheets, style_value};
use luno_dom::{Document, NodeId};

#[derive(Debug, Clone, PartialEq)]
pub struct AxNode {
    pub id: String,
    pub role: String,
    pub name: String,
    pub value: Option<String>,
    pub level: Option<u8>,
    pub href: Option<String>,
    pub checked: Option<bool>,
    pub disabled: bool,
    pub children: Vec<AxNode>,
}

pub fn handle(id: NodeId) -> String {
    format!("n{id}")
}
pub fn parse_handle(h: &str) -> Option<NodeId> {
    h.strip_prefix('n')?.parse().ok()
}

pub fn is_hidden(doc: &Document, n: NodeId, sheets: &[Stylesheet]) -> bool {
    if doc.has_attr(n, "hidden") || doc.attr(n, "aria-hidden") == Some("true") {
        return true;
    }
    if doc.tag(n) == Some("input") && doc.attr(n, "type") == Some("hidden") {
        return true;
    }
    let st = cascaded_style(doc, n, sheets);
    style_value(&st, "display").is_some_and(|v| v.trim() == "none")
        || style_value(&st, "visibility").is_some_and(|v| matches!(v.trim(), "hidden" | "collapse"))
}

pub fn role_of(doc: &Document, n: NodeId) -> Option<String> {
    if let Some(r) = doc
        .attr(n, "role")
        .and_then(|r| r.split_whitespace().next())
    {
        return Some(r.to_string());
    }
    let tag = doc.tag(n)?;
    let r = match tag {
        "a" if doc.has_attr(n, "href") => "link",
        "button" => "button",
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => "heading",
        "img" => "img",
        "nav" => "navigation",
        "main" => "main",
        "header" => "banner",
        "footer" => "contentinfo",
        "aside" => "complementary",
        "form" => "form",
        "ul" | "ol" => "list",
        "li" => "listitem",
        "table" => "table",
        "tr" => "row",
        "td" => "cell",
        "th" => "columnheader",
        "p" => "paragraph",
        "select" => "combobox",
        "option" => "option",
        "textarea" => "textbox",
        "dialog" => "dialog",
        "hr" => "separator",
        "progress" => "progressbar",
        "input" => match doc.attr(n, "type").unwrap_or("text") {
            "checkbox" => "checkbox",
            "radio" => "radio",
            "button" | "submit" | "reset" | "image" => "button",
            "range" => "slider",
            "search" => "searchbox",
            "number" => "spinbutton",
            _ => "textbox",
        },
        "section" if doc.has_attr(n, "aria-label") || doc.has_attr(n, "aria-labelledby") => {
            "region"
        }
        _ => return None,
    };
    Some(r.to_string())
}

fn name_from_content(role: &str) -> bool {
    matches!(
        role,
        "link" | "button" | "heading" | "option" | "cell" | "columnheader" | "listitem"
    )
}

fn accessible_name(doc: &Document, n: NodeId, role: &str) -> String {
    if let Some(l) = doc.attr(n, "aria-label").filter(|s| !s.trim().is_empty()) {
        return l.trim().to_string();
    }
    if let Some(ids) = doc.attr(n, "aria-labelledby") {
        let t: Vec<String> = ids
            .split_whitespace()
            .filter_map(|i| doc.find_by_id(i))
            .map(|t| doc.visible_text(t))
            .collect();
        if !t.is_empty() {
            return t.join(" ");
        }
    }
    // <label for=id> or wrapping <label>
    if matches!(doc.tag(n), Some("input" | "select" | "textarea")) {
        if let Some(id) = doc.attr(n, "id") {
            for l in doc.elements_by_tag("label") {
                if doc.attr(l, "for") == Some(id) {
                    return doc.visible_text(l);
                }
            }
        }
        let mut p = doc.parent(n);
        while let Some(a) = p {
            if doc.tag(a) == Some("label") {
                return doc.visible_text(a);
            }
            p = doc.parent(a);
        }
        if role == "button"
            && let Some(v) = doc.attr(n, "value")
        {
            return v.to_string();
        }
        if let Some(p) = doc.attr(n, "placeholder") {
            return p.to_string();
        }
    }
    if role == "img" {
        return doc.attr(n, "alt").unwrap_or("").to_string();
    }
    if name_from_content(role) {
        let t = doc.visible_text(n);
        if !t.is_empty() {
            return t;
        }
    }
    doc.attr(n, "title").unwrap_or("").to_string()
}

pub fn build(doc: &Document) -> AxNode {
    let sheets = collect_stylesheets(doc);
    build_with(doc, &sheets)
}

pub fn build_with(doc: &Document, sheets: &[Stylesheet]) -> AxNode {
    let mut kids = Vec::new();
    walk(doc, doc.root(), sheets, &mut kids);
    AxNode {
        id: handle(doc.root()),
        role: "document".into(),
        name: doc.title(),
        value: None,
        level: None,
        href: None,
        checked: None,
        disabled: false,
        children: kids,
    }
}

fn walk(doc: &Document, n: NodeId, sheets: &[Stylesheet], out: &mut Vec<AxNode>) {
    use luno_dom::NodeData;
    match &doc.node(n).unwrap().data {
        NodeData::Text(t) => {
            let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
            if !t.is_empty() {
                out.push(AxNode {
                    id: handle(n),
                    role: "text".into(),
                    name: t,
                    value: None,
                    level: None,
                    href: None,
                    checked: None,
                    disabled: false,
                    children: vec![],
                });
            }
        }
        NodeData::Element(e) => {
            if matches!(
                e.tag.as_str(),
                "script" | "style" | "template" | "head" | "noscript" | "meta" | "link"
            ) || is_hidden(doc, n, sheets)
            {
                return;
            }
            let Some(role) = role_of(doc, n) else {
                for &c in doc.children(n) {
                    walk(doc, c, sheets, out);
                }
                return;
            };
            let name = accessible_name(doc, n, &role);
            let mut node = AxNode {
                id: handle(n),
                role: role.clone(),
                name,
                value: None,
                level: e
                    .tag
                    .strip_prefix('h')
                    .and_then(|l| l.parse().ok())
                    .filter(|l| (1..=6).contains(l)),
                href: doc.attr(n, "href").map(String::from),
                checked: matches!(role.as_str(), "checkbox" | "radio")
                    .then(|| doc.has_attr(n, "checked")),
                disabled: doc.has_attr(n, "disabled"),
                children: vec![],
            };
            if matches!(
                role.as_str(),
                "textbox" | "searchbox" | "spinbutton" | "slider" | "combobox"
            ) {
                node.value = doc
                    .attr(n, "value")
                    .map(String::from)
                    .or_else(|| (e.tag == "textarea").then(|| doc.text_content(n)));
            }
            if !name_from_content(&role) && role != "img" {
                for &c in doc.children(n) {
                    walk(doc, c, sheets, &mut node.children);
                }
            }
            out.push(node);
        }
        _ => {
            for &c in doc.children(n) {
                walk(doc, c, sheets, out);
            }
        }
    }
}

impl AxNode {
    pub fn walk<'a>(&'a self, f: &mut impl FnMut(&'a AxNode)) {
        f(self);
        for c in &self.children {
            c.walk(f);
        }
    }

    /// Compact YAML-ish outline designed to be cheap for LLM agents to read.
    pub fn outline(&self) -> String {
        let mut s = String::new();
        self.outline_into(0, &mut s);
        s
    }
    fn outline_into(&self, depth: usize, out: &mut String) {
        for _ in 0..depth {
            out.push_str("  ");
        }
        out.push_str("- ");
        out.push_str(&self.role);
        if let Some(l) = self.level {
            out.push_str(&format!(" h{l}"));
        }
        if !self.name.is_empty() {
            out.push_str(&format!(" {:?}", self.name));
        }
        out.push_str(&format!(" [{}]", self.id));
        if let Some(h) = &self.href {
            out.push_str(&format!(" href={h:?}"));
        }
        if let Some(v) = &self.value {
            out.push_str(&format!(" value={v:?}"));
        }
        if let Some(c) = self.checked {
            out.push_str(if c { " checked" } else { " unchecked" });
        }
        if self.disabled {
            out.push_str(" disabled");
        }
        out.push('\n');
        for c in &self.children {
            c.outline_into(depth + 1, out);
        }
    }
}

#[derive(Debug, Default, Clone)]
pub struct Query<'a> {
    pub role: Option<&'a str>,
    pub name_contains: Option<&'a str>,
    pub text_contains: Option<&'a str>,
}

/// Find interactive/semantic elements by role and accessible name (case-insensitive).
pub fn find(tree: &AxNode, q: &Query) -> Vec<AxNode> {
    let mut out = Vec::new();
    tree.walk(&mut |n| {
        if n.id == tree.id {
            return;
        }
        let role_ok = q.role.is_none_or(|r| n.role == r);
        let name_ok = q
            .name_contains
            .is_none_or(|s| n.name.to_lowercase().contains(&s.to_lowercase()));
        let text_ok = q
            .text_contains
            .is_none_or(|s| n.name.to_lowercase().contains(&s.to_lowercase()));
        if role_ok
            && name_ok
            && text_ok
            && (q.role.is_some() || q.name_contains.is_some() || q.text_contains.is_some())
        {
            let mut leaf = n.clone();
            leaf.children.clear();
            out.push(leaf);
        }
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"<!doctype html><title>Shop</title>
      <style>.gone{display:none}</style>
      <header><nav aria-label="Main"><a href="/home">Home</a><a href="/cart" class="gone">Cart</a></nav></header>
      <main><h1>Welcome</h1><p>Hello <b>world</b></p>
      <form><label for=q>Search</label><input id=q type=search value="shoes">
      <label><input type=checkbox checked> Remember me</label>
      <button disabled>Go</button><input type=hidden name=csrf value=x>
      <img src=a.png alt="Logo"><div aria-hidden="true">secret</div>
      <script>alert(1)</script></form></main>"#;

    #[test]
    fn builds_semantic_tree() {
        let t = build(&luno_html::parse(PAGE));
        let o = t.outline();
        assert!(o.contains("heading h1 \"Welcome\""), "{o}");
        assert!(
            o.contains("link \"Home\"") && o.contains("href=\"/home\""),
            "{o}"
        );
        assert!(o.contains("navigation \"Main\""));
        assert!(
            o.contains("searchbox \"Search\"") && o.contains("value=\"shoes\""),
            "{o}"
        );
        assert!(o.contains("checkbox \"Remember me\"") && o.contains("checked"));
        assert!(o.contains("button \"Go\"") && o.contains("disabled"));
        assert!(o.contains("img \"Logo\""));
        assert_eq!(t.name, "Shop");
    }

    #[test]
    fn hidden_content_is_excluded() {
        let o = build(&luno_html::parse(PAGE)).outline();
        for bad in ["Cart", "secret", "alert", "csrf"] {
            assert!(!o.contains(bad), "{bad} leaked into tree:\n{o}");
        }
    }

    #[test]
    fn find_by_role_and_name() {
        let t = build(&luno_html::parse(PAGE));
        let hits = find(
            &t,
            &Query {
                role: Some("link"),
                name_contains: Some("home"),
                ..Default::default()
            },
        );
        assert_eq!(hits.len(), 1);
        assert!(parse_handle(&hits[0].id).is_some());
        assert!(
            find(&t, &Query::default()).is_empty(),
            "empty query matches nothing"
        );
    }
}
