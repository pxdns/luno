//! HTML tokenizer and a pragmatic tree builder producing a `luno_dom::Document`.
//!
//! This is *not yet* the full WHATWG tree-construction algorithm (no adoption
//! agency, no foster parenting, no template/foreign-content modes). It handles
//! real-world documents well enough to drive the browser shell and automation
//! layer, and is the seam where the spec-complete parser will land.

use luno_dom::{Document, NodeId, VOID_ELEMENTS};

#[derive(Debug, Clone, PartialEq)]
pub enum Token {
    Doctype(String),
    Start {
        tag: String,
        attrs: Vec<(String, String)>,
        self_closing: bool,
    },
    End(String),
    Text(String),
    Comment(String),
}

/// Elements whose content is raw text (no tags, no entities).
const RAW_TEXT: &[&str] = &["script", "style"];
/// Elements whose content is text with entities (RCDATA).
const RCDATA: &[&str] = &["title", "textarea"];

pub fn tokenize(input: &str) -> Vec<Token> {
    let b = input.as_bytes();
    let mut i = 0;
    let mut out = Vec::new();
    let mut text = String::new();
    macro_rules! flush {
        () => {
            if !text.is_empty() {
                out.push(Token::Text(decode_entities(&std::mem::take(&mut text))));
            }
        };
    }
    while i < b.len() {
        if b[i] != b'<' {
            let j = input[i..].find('<').map_or(b.len(), |k| i + k);
            text.push_str(&input[i..j]);
            i = j;
            continue;
        }
        let rest = &input[i..];
        if let Some(r) = rest.strip_prefix("<!--") {
            flush!();
            let end = r.find("-->");
            let body = end.map_or(r, |e| &r[..e]);
            out.push(Token::Comment(body.to_string()));
            i += 4 + end.map_or(r.len(), |e| e + 3);
        } else if rest.len() >= 9 && rest[..9].eq_ignore_ascii_case("<!doctype") {
            flush!();
            let end = rest.find('>').unwrap_or(rest.len());
            let name = rest[9..end]
                .split_whitespace()
                .next()
                .unwrap_or("html")
                .to_ascii_lowercase();
            out.push(Token::Doctype(name));
            i += (end + 1).min(rest.len());
        } else if rest.starts_with("</")
            && rest[2..]
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic())
        {
            flush!();
            let end = rest.find('>').unwrap_or(rest.len());
            let name = rest[2..end]
                .trim()
                .split(|c: char| c.is_whitespace() || c == '/')
                .next()
                .unwrap_or("");
            out.push(Token::End(name.to_ascii_lowercase()));
            i += (end + 1).min(rest.len());
        } else if rest[1..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic())
        {
            flush!();
            let (tok, used) = read_start_tag(rest);
            let raw = if let Token::Start {
                tag,
                self_closing: false,
                ..
            } = &tok
            {
                Some(tag.clone())
            } else {
                None
            };
            out.push(tok);
            i += used;
            if let Some(tag) = raw {
                let is_raw = RAW_TEXT.contains(&tag.as_str());
                if is_raw || RCDATA.contains(&tag.as_str()) {
                    let close = format!("</{tag}");
                    let lower = input[i..].to_ascii_lowercase();
                    let end = lower.find(&close).unwrap_or(lower.len());
                    let body = &input[i..i + end];
                    if !body.is_empty() {
                        out.push(Token::Text(if is_raw {
                            body.to_string()
                        } else {
                            decode_entities(body)
                        }));
                    }
                    i += end;
                }
            }
        } else if rest.starts_with("<!") || rest.starts_with("<?") {
            // bogus comment
            flush!();
            let end = rest.find('>').unwrap_or(rest.len());
            out.push(Token::Comment(rest[2..end].to_string()));
            i += (end + 1).min(rest.len());
        } else {
            text.push('<');
            i += 1;
        }
    }
    flush!();
    out
}

fn read_start_tag(s: &str) -> (Token, usize) {
    let b = s.as_bytes();
    let mut i = 1;
    let ns = i;
    while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'>' && b[i] != b'/' {
        i += 1;
    }
    let tag = s[ns..i].to_ascii_lowercase();
    let mut attrs: Vec<(String, String)> = Vec::new();
    let mut self_closing = false;
    loop {
        while i < b.len() && (b[i].is_ascii_whitespace() || b[i] == b'/') {
            if b[i] == b'/' && b.get(i + 1) == Some(&b'>') {
                self_closing = true;
            }
            i += 1;
        }
        if i >= b.len() {
            break;
        }
        if b[i] == b'>' {
            i += 1;
            break;
        }
        let ks = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && !matches!(b[i], b'=' | b'>' | b'/') {
            i += 1;
        }
        let key = s[ks..i].to_ascii_lowercase();
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut val = String::new();
        if b.get(i) == Some(&b'=') {
            i += 1;
            while i < b.len() && b[i].is_ascii_whitespace() {
                i += 1;
            }
            match b.get(i) {
                Some(&q @ (b'"' | b'\'')) => {
                    i += 1;
                    let vs = i;
                    while i < b.len() && b[i] != q {
                        i += 1;
                    }
                    val = decode_entities(&s[vs..i]);
                    i = (i + 1).min(b.len());
                }
                _ => {
                    let vs = i;
                    while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'>' {
                        i += 1;
                    }
                    val = decode_entities(&s[vs..i]);
                }
            }
        }
        if !key.is_empty() && !attrs.iter().any(|(k, _)| *k == key) {
            attrs.push((key, val));
        }
    }
    (
        Token::Start {
            tag,
            attrs,
            self_closing,
        },
        i,
    )
}

pub fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(p) = rest.find('&') {
        out.push_str(&rest[..p]);
        rest = &rest[p..];
        let semi = rest[1..].find(';').filter(|&k| k <= 10).map(|k| k + 1);
        let decoded = semi.and_then(|k| {
            let name = &rest[1..k];
            let ch = if let Some(num) = name.strip_prefix('#') {
                let cp = match num.strip_prefix(['x', 'X']) {
                    Some(h) => u32::from_str_radix(h, 16).ok(),
                    None => num.parse().ok(),
                }?;
                char::from_u32(cp)
                    .filter(|&c| c != '\0')
                    .unwrap_or('\u{FFFD}')
            } else {
                match name {
                    "amp" => '&',
                    "lt" => '<',
                    "gt" => '>',
                    "quot" => '"',
                    "apos" => '\'',
                    "nbsp" => '\u{a0}',
                    "copy" => '©',
                    "reg" => '®',
                    "hellip" => '…',
                    "mdash" => '—',
                    "ndash" => '–',
                    "laquo" => '«',
                    "raquo" => '»',
                    "euro" => '€',
                    _ => return None,
                }
            };
            Some((ch, k + 1))
        });
        match decoded {
            Some((c, used)) => {
                out.push(c);
                rest = &rest[used..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

const HEAD_ONLY: &[&str] = &["title", "meta", "link", "style", "base"];
const P_CLOSERS: &[&str] = &[
    "address",
    "article",
    "aside",
    "blockquote",
    "div",
    "dl",
    "fieldset",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hr",
    "main",
    "nav",
    "ol",
    "p",
    "pre",
    "section",
    "table",
    "ul",
];

struct Builder {
    doc: Document,
    stack: Vec<NodeId>,
    html: Option<NodeId>,
    head: Option<NodeId>,
    body: Option<NodeId>,
}

impl Builder {
    fn current(&self) -> NodeId {
        *self.stack.last().unwrap()
    }
    fn tag_of(&self, id: NodeId) -> &str {
        self.doc.tag(id).unwrap_or("")
    }
    fn ensure_html(&mut self) -> NodeId {
        if let Some(h) = self.html {
            return h;
        }
        let h = self.doc.create_element("html");
        self.doc.append_child(0, h);
        self.html = Some(h);
        self.stack = vec![0, h];
        h
    }
    fn ensure_head(&mut self) -> NodeId {
        let html = self.ensure_html();
        if let Some(h) = self.head {
            return h;
        }
        let h = self.doc.create_element("head");
        self.doc.append_child(html, h);
        self.head = Some(h);
        h
    }
    fn ensure_body(&mut self) -> NodeId {
        self.ensure_head();
        if let Some(b) = self.body {
            return b;
        }
        let html = self.html.unwrap();
        let b = self.doc.create_element("body");
        self.doc.append_child(html, b);
        self.body = Some(b);
        // leave head, enter body
        self.stack = vec![0, html, b];
        b
    }
    fn in_scope(&self, tag: &str) -> bool {
        self.stack.iter().any(|&n| self.tag_of(n) == tag)
    }
    fn pop_to(&mut self, tag: &str) {
        while let Some(&n) = self.stack.last() {
            if n == 0 {
                break;
            }
            self.stack.pop();
            if self.tag_of(n) == tag {
                break;
            }
        }
    }

    fn start(&mut self, tag: &str, attrs: Vec<(String, String)>, self_closing: bool) {
        match tag {
            "html" => {
                let h = self.ensure_html();
                for (k, v) in attrs {
                    if self.doc.attr(h, &k).is_none() {
                        self.doc.set_attr(h, &k, &v);
                    }
                }
                return;
            }
            "head" => {
                if self.head.is_none() {
                    let h = self.ensure_head();
                    for (k, v) in attrs {
                        self.doc.set_attr(h, &k, &v);
                    }
                    self.stack = vec![0, self.html.unwrap(), h];
                }
                return;
            }
            "body" => {
                let b = self.ensure_body();
                for (k, v) in attrs {
                    if self.doc.attr(b, &k).is_none() {
                        self.doc.set_attr(b, &k, &v);
                    }
                }
                return;
            }
            _ => {}
        }
        if self.body.is_none() {
            if HEAD_ONLY.contains(&tag)
                || (tag == "script" && self.head.is_some_and(|h| self.stack.contains(&h)))
            {
                let h = self.ensure_head();
                if !self.stack.contains(&h) {
                    self.stack = vec![0, self.html.unwrap(), h];
                }
            } else {
                self.ensure_body();
            }
        }
        // Implied end tags.
        if P_CLOSERS.contains(&tag) && self.in_scope("p") && self.tag_of(self.current()) == "p" {
            self.stack.pop();
        }
        match tag {
            "li" => self.close_while_in_list(&["li"], &["ul", "ol"]),
            "dt" | "dd" => self.close_while_in_list(&["dt", "dd"], &["dl"]),
            "tr" => {
                self.close_while_in_list(&["tr", "td", "th"], &["table", "tbody", "thead", "tfoot"])
            }
            "td" | "th" => self.close_while_in_list(&["td", "th"], &["tr"]),
            "option" => self.close_while_in_list(&["option"], &["select", "optgroup"]),
            _ => {}
        }
        let el = self.doc.create_element(tag);
        for (k, v) in attrs {
            self.doc.set_attr(el, &k, &v);
        }
        let parent = self.current();
        self.doc.append_child(parent, el);
        if !VOID_ELEMENTS.contains(&tag) && !self_closing {
            self.stack.push(el);
        }
    }

    /// Pop elements in `closers` (scanning up to a `barrier`) so a sibling can start.
    fn close_while_in_list(&mut self, closers: &[&str], barriers: &[&str]) {
        let mut idx = None;
        for (i, &n) in self.stack.iter().enumerate().rev() {
            let t = self.tag_of(n);
            if barriers.contains(&t) {
                break;
            }
            if closers.contains(&t) {
                idx = Some(i);
                break;
            }
        }
        if let Some(i) = idx {
            self.stack.truncate(i);
        }
    }

    fn end(&mut self, tag: &str) {
        match tag {
            "html" | "head" | "body" => {
                // keep them open so trailing content still lands in <body>
                if tag == "head" && self.body.is_none() {
                    self.stack = vec![0, self.html.unwrap_or(0)];
                    if self.html.is_none() {
                        self.stack = vec![0];
                    }
                }
            }
            _ if self.in_scope(tag) => self.pop_to(tag),
            _ => {}
        }
    }

    fn text(&mut self, t: &str) {
        if self.body.is_none() {
            let in_head = self.head.is_some_and(|h| self.stack.contains(&h));
            if t.trim().is_empty() {
                return;
            }
            if !in_head || !matches!(self.tag_of(self.current()), "title" | "style" | "script") {
                self.ensure_body();
            }
        }
        let cur = self.current();
        if cur == 0 {
            if t.trim().is_empty() {
                return;
            }
            self.ensure_body();
        }
        let cur = self.current();
        self.doc.append_text(cur, t);
    }
}

pub fn parse(input: &str) -> Document {
    let mut b = Builder {
        doc: Document::new(),
        stack: vec![0],
        html: None,
        head: None,
        body: None,
    };
    for tok in tokenize(input) {
        match tok {
            Token::Doctype(n) => {
                if b.html.is_none() {
                    let d = b.doc.create_doctype(&n);
                    b.doc.append_child(0, d);
                }
            }
            Token::Comment(c) => {
                let cur = b.current();
                let n = b.doc.create_comment(&c);
                b.doc.append_child(cur, n);
            }
            Token::Start {
                tag,
                attrs,
                self_closing,
            } => b.start(&tag, attrs, self_closing),
            Token::End(tag) => b.end(&tag),
            Token::Text(t) => b.text(&t),
        }
    }
    b.ensure_body();
    b.doc
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ser(s: &str) -> String {
        let d = parse(s);
        d.serialize(0)
    }

    #[test]
    fn builds_html_head_body() {
        assert_eq!(
            ser("<!doctype html><title>T</title><p>hi"),
            "<!DOCTYPE html><html><head><title>T</title></head><body><p>hi</p></body></html>"
        );
    }

    #[test]
    fn implied_p_and_li_closing() {
        assert_eq!(
            ser("<p>a<p>b<div>c</div>"),
            "<html><head></head><body><p>a</p><p>b</p><div>c</div></body></html>"
        );
        assert_eq!(
            ser("<ul><li>a<li>b</ul>"),
            "<html><head></head><body><ul><li>a</li><li>b</li></ul></body></html>"
        );
    }

    #[test]
    fn attributes_and_entities() {
        let d = parse(r#"<a href='/x?a=1&amp;b=2' data-x=y DISABLED>1 &lt; 2 &#x41;&bogus;</a>"#);
        let a = d.elements_by_tag("a")[0];
        assert_eq!(d.attr(a, "href"), Some("/x?a=1&b=2"));
        assert_eq!(d.attr(a, "data-x"), Some("y"));
        assert_eq!(d.attr(a, "disabled"), Some(""));
        assert_eq!(d.text_content(a), "1 < 2 A&bogus;");
    }

    #[test]
    fn script_is_raw_text() {
        let d = parse("<script>if (a<b && c>d) {}</script><p>x");
        let s = d.elements_by_tag("script")[0];
        assert_eq!(d.text_content(s), "if (a<b && c>d) {}");
        assert_eq!(d.elements_by_tag("p").len(), 1);
    }

    #[test]
    fn void_elements_and_stray_end_tags() {
        assert_eq!(
            ser("<p>a<br>b</span></p>"),
            "<html><head></head><body><p>a<br>b</p></body></html>"
        );
    }

    #[test]
    fn comments_and_unclosed_constructs_do_not_panic() {
        for s in [
            "<!-- x",
            "<a href=\"x",
            "<",
            "<<<>>>",
            "</",
            "<!doctype",
            "&",
            "<p a=",
            "<div/",
            "<title>x",
        ] {
            let _ = parse(s);
        }
        assert_eq!(parse("<!-- hi --><p>x").elements_by_tag("p").len(), 1);
    }

    #[test]
    fn table_rows() {
        let d = parse("<table><tr><td>1<td>2<tr><td>3</table>");
        assert_eq!(d.elements_by_tag("tr").len(), 2);
        assert_eq!(d.elements_by_tag("td").len(), 3);
    }
}
