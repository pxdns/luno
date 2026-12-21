//! CSS stylesheet parser, selector matching, specificity and a small cascade.

use luno_dom::{Document, NodeId};

#[derive(Debug, Clone, PartialEq)]
pub enum AttrOp {
    Exists,
    Eq(String),
    Includes(String),
    Prefix(String),
    Suffix(String),
    Substr(String),
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Compound {
    pub tag: Option<String>,
    pub id: Option<String>,
    pub classes: Vec<String>,
    pub attrs: Vec<(String, AttrOp)>,
    pub first_child: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Combinator {
    Descendant,
    Child,
    Adjacent,
    Sibling,
}

/// Selector stored left-to-right: `parts[0]` is the leftmost compound; `combs[i]`
/// joins `parts[i]` and `parts[i+1]`.
#[derive(Debug, Clone, PartialEq)]
pub struct Selector {
    pub parts: Vec<Compound>,
    pub combs: Vec<Combinator>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Declaration {
    pub name: String,
    pub value: String,
    pub important: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Rule {
    pub selectors: Vec<Selector>,
    pub decls: Vec<Declaration>,
}

#[derive(Debug, Clone, Default)]
pub struct Stylesheet {
    pub rules: Vec<Rule>,
}

fn strip_comments(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(p) = rest.find("/*") {
        out.push_str(&rest[..p]);
        match rest[p + 2..].find("*/") {
            Some(e) => rest = &rest[p + 2 + e + 2..],
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

pub fn parse_declarations(s: &str) -> Vec<Declaration> {
    let mut out = Vec::new();
    for d in split_top(s, ';') {
        let Some((n, v)) = d.split_once(':') else {
            continue;
        };
        let name = n.trim().to_ascii_lowercase();
        let mut value = v.trim().to_string();
        let mut important = false;
        if let Some(i) = value.to_ascii_lowercase().rfind("!important")
            && value[i + 10..].trim().is_empty()
        {
            value.truncate(i);
            important = true;
        }
        if !name.is_empty() && !value.trim().is_empty() {
            out.push(Declaration {
                name,
                value: value.trim().to_string(),
                important,
            });
        }
    }
    out
}

/// Split on `sep` outside of parentheses/brackets/strings.
fn split_top(s: &str, sep: char) -> Vec<&str> {
    let (mut out, mut depth, mut start, mut quote) = (Vec::new(), 0i32, 0, None::<char>);
    for (i, c) in s.char_indices() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(c),
            (None, '(' | '[') => depth += 1,
            (None, ')' | ']') => depth -= 1,
            (None, c) if c == sep && depth == 0 => {
                out.push(&s[start..i]);
                start = i + c.len_utf8();
            }
            _ => {}
        }
    }
    out.push(&s[start..]);
    out
}

impl Stylesheet {
    pub fn parse(src: &str) -> Stylesheet {
        let src = strip_comments(src);
        let b = src.as_bytes();
        let mut rules = Vec::new();
        let mut i = 0;
        while i < b.len() {
            let Some(brace) = src[i..].find(['{', ';']).map(|k| i + k) else {
                break;
            };
            let prelude = src[i..brace].trim();
            if b[brace] == b';' {
                i = brace + 1; // @import / @charset
                continue;
            }
            // find matching close brace
            let mut depth = 1;
            let mut j = brace + 1;
            while j < b.len() && depth > 0 {
                match b[j] {
                    b'{' => depth += 1,
                    b'}' => depth -= 1,
                    _ => {}
                }
                j += 1;
            }
            let body = &src[brace + 1..j.saturating_sub(1).max(brace + 1)];
            i = j;
            if let Some(at) = prelude.strip_prefix('@') {
                // Descend into @media / @supports / @layer blocks. Conditions are
                // not evaluated yet, so media rules apply unconditionally.
                let kw = at.split_whitespace().next().unwrap_or("");
                if matches!(kw, "supports" | "layer" | "container") {
                    rules.extend(Stylesheet::parse(body).rules);
                }
                continue;
            }
            let selectors: Vec<Selector> = split_top(prelude, ',')
                .into_iter()
                .filter_map(parse_selector)
                .collect();
            if selectors.is_empty() {
                continue;
            }
            rules.push(Rule {
                selectors,
                decls: parse_declarations(body),
            });
        }
        Stylesheet { rules }
    }
}

pub fn parse_selector(s: &str) -> Option<Selector> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    let mut parts = Vec::new();
    let mut combs = Vec::new();
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    let mut pending: Option<Combinator> = None;
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            if pending.is_none() && !parts.is_empty() {
                pending = Some(Combinator::Descendant);
            }
            i += 1;
            continue;
        }
        if matches!(c, '>' | '+' | '~') {
            if parts.is_empty() {
                return None;
            }
            pending = Some(match c {
                '>' => Combinator::Child,
                '+' => Combinator::Adjacent,
                _ => Combinator::Sibling,
            });
            i += 1;
            continue;
        }
        let (comp, ni) = parse_compound(&chars, i)?;
        if ni == i {
            return None;
        }
        if !parts.is_empty() {
            combs.push(pending.take().unwrap_or(Combinator::Descendant));
        }
        parts.push(comp);
        pending = None;
        i = ni;
    }
    if parts.is_empty() || pending.is_some_and(|p| p != Combinator::Descendant) {
        return None;
    }
    Some(Selector { parts, combs })
}

fn ident(chars: &[char], mut i: usize) -> (String, usize) {
    let s = i;
    while i < chars.len() && (chars[i].is_alphanumeric() || matches!(chars[i], '-' | '_')) {
        i += 1;
    }
    (chars[s..i].iter().collect(), i)
}

fn parse_compound(chars: &[char], mut i: usize) -> Option<(Compound, usize)> {
    let mut c = Compound::default();
    while i < chars.len() && !chars[i].is_whitespace() && !matches!(chars[i], '>' | '+' | '~' | ',')
    {
        match chars[i] {
            '*' => i += 1,
            '#' => {
                let (n, ni) = ident(chars, i + 1);
                if n.is_empty() {
                    return None;
                }
                c.id = Some(n);
                i = ni;
            }
            '.' => {
                let (n, ni) = ident(chars, i + 1);
                if n.is_empty() {
                    return None;
                }
                c.classes.push(n);
                i = ni;
            }
            '[' => {
                let end = chars[i..].iter().position(|&x| x == ']')? + i;
                let inner: String = chars[i + 1..end].iter().collect();
                c.attrs.push(parse_attr(&inner)?);
                i = end + 1;
            }
            ':' => {
                let (n, ni) = ident(chars, i + 1);
                if n == "first-child" {
                    c.first_child = true;
                } else {
                    return None; // unsupported pseudo -> drop whole selector (spec behaviour for invalid)
                }
                i = ni;
            }
            ch if ch.is_alphabetic() => {
                let (n, ni) = ident(chars, i);
                c.tag = Some(n.to_ascii_lowercase());
                i = ni;
            }
            _ => return None,
        }
    }
    Some((c, i))
}

fn parse_attr(inner: &str) -> Option<(String, AttrOp)> {
    let unq = |v: &str| v.trim().trim_matches(['"', '\'']).to_string();
    for (op, ctor) in [
        ("~=", AttrOp::Includes as fn(String) -> AttrOp),
        ("^=", AttrOp::Prefix),
        ("$=", AttrOp::Suffix),
        ("*=", AttrOp::Substr),
        ("=", AttrOp::Eq),
    ] {
        if let Some((n, v)) = inner.split_once(op) {
            return Some((n.trim().to_ascii_lowercase(), ctor(unq(v))));
        }
    }
    let n = inner.trim().to_ascii_lowercase();
    (!n.is_empty()).then_some((n, AttrOp::Exists))
}

impl Selector {
    /// (ids, classes+attrs+pseudo, types)
    pub fn specificity(&self) -> (u32, u32, u32) {
        self.parts.iter().fold((0, 0, 0), |(a, b, c), p| {
            (
                a + p.id.is_some() as u32,
                b + p.classes.len() as u32 + p.attrs.len() as u32 + p.first_child as u32,
                c + p.tag.is_some() as u32,
            )
        })
    }
}

fn prev_element_sibling(doc: &Document, n: NodeId) -> Option<NodeId> {
    let p = doc.parent(n)?;
    let sibs = doc.children(p);
    let pos = sibs.iter().position(|&x| x == n)?;
    sibs[..pos]
        .iter()
        .rev()
        .copied()
        .find(|&x| doc.element(x).is_some())
}

fn compound_matches(doc: &Document, n: NodeId, c: &Compound) -> bool {
    let Some(e) = doc.element(n) else {
        return false;
    };
    if c.tag.as_ref().is_some_and(|t| *t != e.tag) {
        return false;
    }
    if c.id
        .as_deref()
        .is_some_and(|i| doc.attr(n, "id") != Some(i))
    {
        return false;
    }
    if !c.classes.iter().all(|k| {
        doc.attr(n, "class")
            .is_some_and(|v| v.split_whitespace().any(|x| x == k))
    }) {
        return false;
    }
    for (name, op) in &c.attrs {
        let Some(v) = doc.attr(n, name) else {
            return false;
        };
        let ok = match op {
            AttrOp::Exists => true,
            AttrOp::Eq(x) => v == x,
            AttrOp::Includes(x) => v.split_whitespace().any(|t| t == x),
            AttrOp::Prefix(x) => !x.is_empty() && v.starts_with(x.as_str()),
            AttrOp::Suffix(x) => !x.is_empty() && v.ends_with(x.as_str()),
            AttrOp::Substr(x) => !x.is_empty() && v.contains(x.as_str()),
        };
        if !ok {
            return false;
        }
    }
    if c.first_child && prev_element_sibling(doc, n).is_some() {
        return false;
    }
    true
}

pub fn matches(doc: &Document, n: NodeId, sel: &Selector) -> bool {
    fn go(doc: &Document, n: NodeId, sel: &Selector, idx: usize) -> bool {
        if !compound_matches(doc, n, &sel.parts[idx]) {
            return false;
        }
        if idx == 0 {
            return true;
        }
        match sel.combs[idx - 1] {
            Combinator::Child => doc.parent(n).is_some_and(|p| go(doc, p, sel, idx - 1)),
            Combinator::Descendant => {
                let mut cur = doc.parent(n);
                while let Some(p) = cur {
                    if go(doc, p, sel, idx - 1) {
                        return true;
                    }
                    cur = doc.parent(p);
                }
                false
            }
            Combinator::Adjacent => {
                prev_element_sibling(doc, n).is_some_and(|p| go(doc, p, sel, idx - 1))
            }
            Combinator::Sibling => {
                let mut cur = prev_element_sibling(doc, n);
                while let Some(p) = cur {
                    if go(doc, p, sel, idx - 1) {
                        return true;
                    }
                    cur = prev_element_sibling(doc, p);
                }
                false
            }
        }
    }
    go(doc, n, sel, sel.parts.len() - 1)
}

pub fn query_selector_all(doc: &Document, selector: &str) -> Vec<NodeId> {
    let sels: Vec<Selector> = split_top(selector, ',')
        .into_iter()
        .filter_map(parse_selector)
        .collect();
    doc.descendants(0)
        .into_iter()
        .filter(|&n| sels.iter().any(|s| matches(doc, n, s)))
        .collect()
}

pub fn collect_stylesheets(doc: &Document) -> Vec<Stylesheet> {
    doc.elements_by_tag("style")
        .into_iter()
        .map(|s| Stylesheet::parse(&doc.text_content(s)))
        .collect()
}

/// Cascaded (not inherited, not computed-to-used) declarations for an element.
/// Order: normal author rules by specificity/source order, then inline style,
/// with `!important` beating everything non-important.
pub fn cascaded_style(doc: &Document, n: NodeId, sheets: &[Stylesheet]) -> Vec<(String, String)> {
    struct Cand<'a> {
        d: &'a Declaration,
        key: (bool, bool, (u32, u32, u32), usize),
    }
    let inline = doc
        .attr(n, "style")
        .map(parse_declarations)
        .unwrap_or_default();
    let mut cands: Vec<Cand> = Vec::new();
    let mut order = 0;
    for sh in sheets {
        for r in &sh.rules {
            let best = r
                .selectors
                .iter()
                .filter(|s| matches(doc, n, s))
                .map(|s| s.specificity())
                .max();
            if let Some(sp) = best {
                for d in &r.decls {
                    cands.push(Cand {
                        d,
                        key: (d.important, false, sp, order),
                    });
                    order += 1;
                }
            }
        }
    }
    for d in &inline {
        cands.push(Cand {
            d,
            key: (d.important, true, (0, 0, 0), order),
        });
        order += 1;
    }
    cands.sort_by_key(|c| c.key);
    let mut out: Vec<(String, String)> = Vec::new();
    for c in cands {
        out.retain(|(k, _)| *k != c.d.name);
        out.push((c.d.name.clone(), c.d.value.clone()));
    }
    out
}

pub fn style_value<'a>(style: &'a [(String, String)], prop: &str) -> Option<&'a str> {
    style
        .iter()
        .find(|(k, _)| k == prop)
        .map(|(_, v)| v.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(html: &str, sel: &str) -> Vec<String> {
        let d = luno_html::parse(html);
        query_selector_all(&d, sel)
            .into_iter()
            .map(|n| d.text_content(n).trim().to_string())
            .collect()
    }

    #[test]
    fn selectors() {
        let h = r#"<div id=a class="x y"><p class=x>one</p><span>two</span><p>three</p></div><p>four</p>"#;
        assert_eq!(q(h, "p"), ["one", "three", "four"]);
        assert_eq!(q(h, "#a > p"), ["one", "three"]);
        assert_eq!(q(h, "div.x.y p.x"), ["one"]);
        assert_eq!(q(h, "span + p"), ["three"]);
        assert_eq!(q(h, "p ~ p"), ["three"]);
        assert_eq!(q(h, "div p:first-child"), ["one"]);
        assert_eq!(q(h, "div > :first-child"), ["one"]);
        assert_eq!(
            q(h, "p:hover"),
            Vec::<String>::new(),
            "unsupported pseudo drops selector"
        );
        assert_eq!(q(h, "[class~=y] > span"), ["two"]);
        assert_eq!(q(h, "div, span"), ["onetwothree", "two"]);
    }

    #[test]
    fn attribute_operators() {
        let h = r#"<a href="https://a.com/x.pdf">1</a><a href="/y">2</a>"#;
        assert_eq!(q(h, "a[href^=https]"), ["1"]);
        assert_eq!(q(h, "a[href$=\".pdf\"]"), ["1"]);
        assert_eq!(q(h, "a[href*=y]"), ["2"]);
        assert_eq!(q(h, "a[href]").len(), 2);
    }

    #[test]
    fn specificity_order() {
        let sel = |s| parse_selector(s).unwrap().specificity();
        assert_eq!(sel("#a .b c"), (1, 1, 1));
        assert!(sel("#a") > sel(".a.b.c"));
        assert!(sel(".a") > sel("div p span"));
    }

    #[test]
    fn cascade() {
        let d = luno_html::parse(
            "<style>p{color:red} .k{color:blue} #i{color:green} p.z{margin:1px!important}</style>\
             <p id=i class=k style='margin:9px'>x</p><p class='k z' style='color:black'>y</p>",
        );
        let sheets = collect_stylesheets(&d);
        let ps = d.elements_by_tag("p");
        let s0 = cascaded_style(&d, ps[0], &sheets);
        assert_eq!(style_value(&s0, "color"), Some("green"));
        assert_eq!(style_value(&s0, "margin"), Some("9px"));
        let s1 = cascaded_style(&d, ps[1], &sheets);
        assert_eq!(style_value(&s1, "color"), Some("black"));
        assert_eq!(
            style_value(&s1, "margin"),
            Some("1px"),
            "!important beats inline"
        );
    }

    #[test]
    fn robust_parsing() {
        let s = Stylesheet::parse(
            "/* c */ @import 'x'; @media (min-width:1px){a{b:c}} a{color:red;;bad;x:} b{ }}} c{d:e",
        );
        assert!(
            s.rules
                .iter()
                .any(|r| r.decls.iter().any(|d| d.name == "color"))
        );
        Stylesheet::parse("{{{{");
        Stylesheet::parse("a{");
    }
}
