//! Arena-based DOM. Nodes are addressed by `NodeId`, which doubles as the
//! stable semantic handle exposed to automation (`n<id>`).

pub type NodeId = usize;

#[derive(Debug, Clone, PartialEq)]
pub struct ElementData {
    pub tag: String,
    pub attrs: Vec<(String, String)>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum NodeData {
    Document,
    Doctype(String),
    Element(ElementData),
    Text(String),
    Comment(String),
}

#[derive(Debug, Clone)]
pub struct Node {
    pub data: NodeData,
    pub parent: Option<NodeId>,
    pub children: Vec<NodeId>,
}

#[derive(Debug, Clone)]
pub struct Document {
    nodes: Vec<Node>,
}

impl Default for Document {
    fn default() -> Self {
        Self::new()
    }
}

pub const VOID_ELEMENTS: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track",
    "wbr",
];

impl Document {
    pub fn new() -> Self {
        Document {
            nodes: vec![Node {
                data: NodeData::Document,
                parent: None,
                children: vec![],
            }],
        }
    }
    pub fn root(&self) -> NodeId {
        0
    }
    pub fn len(&self) -> usize {
        self.nodes.len()
    }
    pub fn is_empty(&self) -> bool {
        self.nodes.len() <= 1
    }
    pub fn node(&self, id: NodeId) -> Option<&Node> {
        self.nodes.get(id)
    }
    fn push(&mut self, data: NodeData) -> NodeId {
        self.nodes.push(Node {
            data,
            parent: None,
            children: vec![],
        });
        self.nodes.len() - 1
    }
    pub fn create_element(&mut self, tag: &str) -> NodeId {
        self.push(NodeData::Element(ElementData {
            tag: tag.to_ascii_lowercase(),
            attrs: vec![],
        }))
    }
    pub fn create_text(&mut self, text: &str) -> NodeId {
        self.push(NodeData::Text(text.to_string()))
    }
    pub fn create_comment(&mut self, text: &str) -> NodeId {
        self.push(NodeData::Comment(text.to_string()))
    }
    pub fn create_doctype(&mut self, name: &str) -> NodeId {
        self.push(NodeData::Doctype(name.to_string()))
    }
    /// Appends `child` to `parent`, detaching it from any previous parent.
    /// Refuses to create cycles.
    pub fn append_child(&mut self, parent: NodeId, child: NodeId) -> bool {
        if parent >= self.nodes.len() || child >= self.nodes.len() || child == 0 {
            return false;
        }
        let mut cur = Some(parent);
        while let Some(c) = cur {
            if c == child {
                return false;
            }
            cur = self.nodes[c].parent;
        }
        if let Some(old) = self.nodes[child].parent {
            self.nodes[old].children.retain(|&c| c != child);
        }
        self.nodes[child].parent = Some(parent);
        self.nodes[parent].children.push(child);
        true
    }
    /// Merges adjacent text when appending character data.
    pub fn append_text(&mut self, parent: NodeId, text: &str) {
        if let Some(&last) = self.nodes[parent].children.last()
            && let NodeData::Text(t) = &mut self.nodes[last].data
        {
            t.push_str(text);
            return;
        }
        let t = self.create_text(text);
        self.append_child(parent, t);
    }

    pub fn element(&self, id: NodeId) -> Option<&ElementData> {
        match &self.nodes.get(id)?.data {
            NodeData::Element(e) => Some(e),
            _ => None,
        }
    }
    pub fn tag(&self, id: NodeId) -> Option<&str> {
        self.element(id).map(|e| e.tag.as_str())
    }
    pub fn attr(&self, id: NodeId, name: &str) -> Option<&str> {
        self.element(id)?
            .attrs
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }
    pub fn has_attr(&self, id: NodeId, name: &str) -> bool {
        self.attr(id, name).is_some()
    }
    pub fn set_attr(&mut self, id: NodeId, name: &str, value: &str) {
        if let Some(Node {
            data: NodeData::Element(e),
            ..
        }) = self.nodes.get_mut(id)
        {
            let name = name.to_ascii_lowercase();
            match e.attrs.iter_mut().find(|(k, _)| *k == name) {
                Some(slot) => slot.1 = value.to_string(),
                None => e.attrs.push((name, value.to_string())),
            }
        }
    }
    pub fn remove_attr(&mut self, id: NodeId, name: &str) {
        if let Some(Node {
            data: NodeData::Element(e),
            ..
        }) = self.nodes.get_mut(id)
        {
            e.attrs.retain(|(k, _)| k != name);
        }
    }
    /// Detach a text node child (used to clear a `<textarea>`).
    pub fn remove_child_text(&mut self, id: NodeId) {
        if matches!(self.nodes.get(id).map(|n| &n.data), Some(NodeData::Text(_)))
            && let Some(p) = self.nodes[id].parent.take()
        {
            self.nodes[p].children.retain(|&c| c != id);
        }
    }
    pub fn children(&self, id: NodeId) -> &[NodeId] {
        self.nodes.get(id).map_or(&[], |n| n.children.as_slice())
    }
    pub fn parent(&self, id: NodeId) -> Option<NodeId> {
        self.nodes.get(id)?.parent
    }

    /// Pre-order traversal of `id` and its descendants.
    pub fn descendants(&self, id: NodeId) -> Vec<NodeId> {
        let mut out = Vec::new();
        let mut stack = vec![id];
        while let Some(n) = stack.pop() {
            out.push(n);
            stack.extend(self.children(n).iter().rev());
        }
        out
    }
    pub fn find_by_id(&self, dom_id: &str) -> Option<NodeId> {
        self.descendants(0)
            .into_iter()
            .find(|&n| self.attr(n, "id") == Some(dom_id))
    }
    pub fn elements_by_tag(&self, tag: &str) -> Vec<NodeId> {
        self.descendants(0)
            .into_iter()
            .filter(|&n| self.tag(n) == Some(tag))
            .collect()
    }

    /// DOM `textContent`: all descendant text, including script/style.
    pub fn text_content(&self, id: NodeId) -> String {
        let mut s = String::new();
        for n in self.descendants(id) {
            if let NodeData::Text(t) = &self.nodes[n].data {
                s.push_str(t);
            }
        }
        s
    }
    /// Human-visible text: skips script/style/template/head and `hidden` subtrees,
    /// collapses whitespace.
    pub fn visible_text(&self, id: NodeId) -> String {
        let mut out = String::new();
        self.collect_visible(id, &mut out);
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    }
    fn collect_visible(&self, id: NodeId, out: &mut String) {
        match &self.nodes[id].data {
            NodeData::Text(t) => out.push_str(t),
            NodeData::Element(e) => {
                if matches!(
                    e.tag.as_str(),
                    "script" | "style" | "template" | "head" | "noscript"
                ) || self.has_attr(id, "hidden")
                {
                    return;
                }
                let block = !matches!(
                    e.tag.as_str(),
                    "a" | "span" | "b" | "i" | "em" | "strong" | "code" | "small"
                );
                if block {
                    out.push(' ');
                }
                for &c in self.children(id) {
                    self.collect_visible(c, out);
                }
                if block {
                    out.push(' ');
                }
            }
            _ => {
                for &c in self.children(id) {
                    self.collect_visible(c, out);
                }
            }
        }
    }
    pub fn title(&self) -> String {
        self.elements_by_tag("title")
            .first()
            .map(|&t| {
                self.text_content(t)
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .unwrap_or_default()
    }

    pub fn serialize(&self, id: NodeId) -> String {
        let mut s = String::new();
        self.ser(id, &mut s);
        s
    }
    fn ser(&self, id: NodeId, out: &mut String) {
        match &self.nodes[id].data {
            NodeData::Document => {
                for &c in self.children(id) {
                    self.ser(c, out);
                }
            }
            NodeData::Doctype(n) => {
                out.push_str("<!DOCTYPE ");
                out.push_str(n);
                out.push('>');
            }
            NodeData::Comment(c) => {
                out.push_str("<!--");
                out.push_str(c);
                out.push_str("-->");
            }
            NodeData::Text(t) => {
                let raw = self
                    .parent(id)
                    .and_then(|p| self.tag(p))
                    .is_some_and(|t| matches!(t, "script" | "style"));
                if raw {
                    out.push_str(t);
                } else {
                    escape_into(t, out, false);
                }
            }
            NodeData::Element(e) => {
                out.push('<');
                out.push_str(&e.tag);
                for (k, v) in &e.attrs {
                    out.push(' ');
                    out.push_str(k);
                    out.push_str("=\"");
                    escape_into(v, out, true);
                    out.push('"');
                }
                out.push('>');
                if VOID_ELEMENTS.contains(&e.tag.as_str()) {
                    return;
                }
                for &c in self.children(id) {
                    self.ser(c, out);
                }
                out.push_str("</");
                out.push_str(&e.tag);
                out.push('>');
            }
        }
    }
}

fn escape_into(s: &str, out: &mut String, attr: bool) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' if attr => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_and_serialize() {
        let mut d = Document::new();
        let p = d.create_element("P");
        d.append_child(0, p);
        d.set_attr(p, "class", "a\"b");
        d.append_text(p, "hi <");
        d.append_text(p, "there");
        assert_eq!(d.serialize(0), "<p class=\"a&quot;b\">hi &lt;there</p>");
        assert_eq!(d.children(p).len(), 1, "adjacent text merges");
    }

    #[test]
    fn no_cycles() {
        let mut d = Document::new();
        let a = d.create_element("div");
        let b = d.create_element("div");
        assert!(d.append_child(a, b));
        assert!(!d.append_child(b, a));
        assert!(!d.append_child(a, a));
    }

    #[test]
    fn visible_text_skips_script() {
        let mut d = Document::new();
        let div = d.create_element("div");
        d.append_child(0, div);
        let s = d.create_element("script");
        d.append_child(div, s);
        d.append_text(s, "evil()");
        d.append_text(div, "  hello   world ");
        assert_eq!(d.visible_text(0), "hello world");
        assert!(d.text_content(0).contains("evil()"));
    }
}
