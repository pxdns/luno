//! Content-blocking engine using Adblock-Plus/uBlock filter syntax (network
//! rules + element-hiding). Domain-anchored rules are indexed by host suffix so
//! the common case does not scan the whole list.

use luno_security::Url;
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResourceType {
    Document,
    Subdocument,
    Script,
    Image,
    Stylesheet,
    Font,
    Xhr,
    Media,
    Other,
}

impl ResourceType {
    fn bit(self) -> u16 {
        1 << (self as u16)
    }
    fn from_option(s: &str) -> Option<ResourceType> {
        Some(match s {
            "document" => Self::Document,
            "subdocument" => Self::Subdocument,
            "script" => Self::Script,
            "image" => Self::Image,
            "stylesheet" => Self::Stylesheet,
            "font" => Self::Font,
            "xmlhttprequest" | "xhr" => Self::Xhr,
            "media" => Self::Media,
            "other" => Self::Other,
            _ => return None,
        })
    }
}
const ALL_TYPES: u16 = 0x1ff;

#[derive(Debug, Clone, Copy)]
pub struct Request<'a> {
    pub url: &'a str,
    /// Host of the page that issued the request (None for top-level navigation).
    pub source_host: Option<&'a str>,
    pub kind: ResourceType,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Allow,
    /// Allowed because an `@@` exception matched.
    Exempt(String),
    Block(String),
}
impl Verdict {
    pub fn is_blocked(&self) -> bool {
        matches!(self, Verdict::Block(_))
    }
}

#[derive(Debug, Clone)]
struct NetRule {
    raw: String,
    pattern: Vec<u8>,
    domain_anchor: bool,
    start_anchor: bool,
    end_anchor: bool,
    exception: bool,
    third_party: Option<bool>,
    types: u16,
    inc_domains: Vec<String>,
    exc_domains: Vec<String>,
}

#[derive(Debug, Clone)]
struct Cosmetic {
    domains: Vec<String>,
    exc_domains: Vec<String>,
    selector: String,
    exception: bool,
}

#[derive(Default, Debug)]
pub struct FilterEngine {
    rules: Vec<NetRule>,
    by_host: HashMap<String, Vec<usize>>,
    /// Generic rules indexed by one whole-word token of their pattern.
    by_token: HashMap<String, Vec<usize>>,
    /// Rules with no safe token (e.g. `ads*`, `*track*`): scanned every time.
    generic: Vec<usize>,
    cosmetic: Vec<Cosmetic>,
    pub skipped: usize,
}

fn is_sep(c: u8) -> bool {
    !(c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.' | b'%'))
}

/// Match `pat` (supports `*` and `^`) at exactly `pos` in `text`.
fn match_at(pat: &[u8], text: &[u8], pos: usize, end_anchor: bool) -> bool {
    fn go(p: &[u8], t: &[u8], end: bool) -> bool {
        match p.first() {
            None => !end || t.is_empty(),
            Some(b'*') => (0..=t.len()).any(|k| go(&p[1..], &t[k..], end)),
            Some(b'^') => match t.first() {
                None => p.len() == 1, // `^` matches end of address
                Some(&c) if is_sep(c) => go(&p[1..], &t[1..], end),
                _ => false,
            },
            Some(&c) => {
                t.first().is_some_and(|&x| x.eq_ignore_ascii_case(&c)) && go(&p[1..], &t[1..], end)
            }
        }
    }
    go(pat, &text[pos.min(text.len())..], end_anchor)
}

pub fn registrable_domain(host: &str) -> &str {
    // Heuristic (no public-suffix list yet): last two labels, three if the
    // second-level label is a well-known generic SLD such as co.uk / com.au.
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() <= 2 {
        return host;
    }
    let n = labels.len();
    let take = if matches!(
        labels[n - 2],
        "co" | "com" | "org" | "net" | "gov" | "ac" | "edu"
    ) && labels[n - 1].len() == 2
    {
        3
    } else {
        2
    };
    let skip: usize = labels[..n - take].iter().map(|l| l.len() + 1).sum();
    &host[skip..]
}

fn host_matches_domain(host: &str, d: &str) -> bool {
    host == d || host.strip_suffix(d).is_some_and(|p| p.ends_with('.'))
}

impl FilterEngine {
    pub fn from_list(list: &str) -> FilterEngine {
        let mut e = FilterEngine::default();
        for line in list.lines() {
            e.add_line(line);
        }
        e
    }

    pub fn rule_count(&self) -> usize {
        self.rules.len() + self.cosmetic.len()
    }

    pub fn add_line(&mut self, line: &str) {
        let line = line.trim();
        if line.is_empty() || line.starts_with('!') || line.starts_with('[') {
            return;
        }
        if let Some((doms, sel, exc)) = line
            .split_once("#@#")
            .map(|(a, b)| (a, b, true))
            .or_else(|| line.split_once("##").map(|(a, b)| (a, b, false)))
        {
            if sel.is_empty()
                || sel.starts_with("+js(")
                || sel.contains(":-abp-")
                || sel.contains(":has-text(")
            {
                self.skipped += 1;
                return;
            }
            let (mut domains, mut exc_domains) = (vec![], vec![]);
            for d in doms.split(',').filter(|d| !d.is_empty()) {
                match d.strip_prefix('~') {
                    Some(x) => exc_domains.push(x.to_ascii_lowercase()),
                    None => domains.push(d.to_ascii_lowercase()),
                }
            }
            self.cosmetic.push(Cosmetic {
                domains,
                exc_domains,
                selector: sel.to_string(),
                exception: exc,
            });
            return;
        }
        match parse_net(line) {
            Some(r) => self.insert(r),
            None => self.skipped += 1,
        }
    }

    fn insert(&mut self, r: NetRule) {
        let idx = self.rules.len();
        if r.domain_anchor {
            let lit: Vec<u8> = r
                .pattern
                .iter()
                .copied()
                .take_while(|c| !matches!(c, b'^' | b'/' | b'*' | b'?' | b':'))
                .collect();
            if !lit.is_empty() {
                self.by_host
                    .entry(String::from_utf8_lossy(&lit).to_ascii_lowercase())
                    .or_default()
                    .push(idx);
                self.rules.push(r);
                return;
            }
        }
        match index_token(&r) {
            Some(t) => self.by_token.entry(t).or_default().push(idx),
            None => self.generic.push(idx),
        }
        self.rules.push(r);
    }

    fn rule_applies(r: &NetRule, req: &Request, url: &Url, full: &str) -> bool {
        if r.types & req.kind.bit() == 0 {
            return false;
        }
        let third = req
            .source_host
            .is_some_and(|s| registrable_domain(s) != registrable_domain(&url.host));
        if r.third_party.is_some_and(|tp| tp != third) {
            return false;
        }
        if !r.inc_domains.is_empty() || !r.exc_domains.is_empty() {
            let Some(src) = req.source_host else {
                return r.inc_domains.is_empty();
            };
            if r.exc_domains.iter().any(|d| host_matches_domain(src, d)) {
                return false;
            }
            if !r.inc_domains.is_empty()
                && !r.inc_domains.iter().any(|d| host_matches_domain(src, d))
            {
                return false;
            }
        }
        let fb = full.as_bytes();
        if r.domain_anchor {
            // Candidate starts: the host start and after every '.' inside the host.
            let scheme_end = full.find("://").map_or(0, |i| i + 3);
            let host_start = full[scheme_end..]
                .find('@')
                .map_or(scheme_end, |a| scheme_end + a + 1);
            let host_end = host_start + url.host.len().min(full.len() - host_start);
            let mut starts = vec![host_start];
            starts.extend(
                full[host_start..host_end]
                    .char_indices()
                    .filter(|&(_, c)| c == '.')
                    .map(|(i, _)| host_start + i + 1),
            );
            starts
                .into_iter()
                .any(|s| match_at(&r.pattern, fb, s, r.end_anchor))
        } else if r.start_anchor {
            match_at(&r.pattern, fb, 0, r.end_anchor)
        } else {
            (0..=fb.len()).any(|s| match_at(&r.pattern, fb, s, r.end_anchor))
        }
    }

    pub fn check(&self, req: &Request) -> Verdict {
        let Ok(url) = Url::parse(req.url) else {
            return Verdict::Allow;
        };
        if !matches!(url.scheme.as_str(), "http" | "https" | "ws" | "wss") {
            return Verdict::Allow;
        }
        let full = url.to_string();
        let mut candidates: Vec<usize> = Vec::new();
        let lower = full.to_ascii_lowercase();
        let mut seen: Vec<&str> = Vec::new();
        for tok in lower
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|t| t.len() >= 2)
        {
            if !seen.contains(&tok) {
                seen.push(tok);
                if let Some(v) = self.by_token.get(tok) {
                    candidates.extend(v);
                }
            }
        }
        candidates.extend(&self.generic);
        let mut host = url.host.as_str();
        loop {
            if let Some(v) = self.by_host.get(host) {
                candidates.extend(v);
            }
            match host.split_once('.') {
                Some((_, rest)) if rest.contains('.') || self.by_host.contains_key(rest) => {
                    host = rest
                }
                _ => break,
            }
        }
        let mut blocked: Option<&NetRule> = None;
        for &i in &candidates {
            let r = &self.rules[i];
            if !Self::rule_applies(r, req, &url, &full) {
                continue;
            }
            if r.exception {
                return Verdict::Exempt(r.raw.clone());
            }
            blocked.get_or_insert(r);
        }
        blocked.map_or(Verdict::Allow, |r| Verdict::Block(r.raw.clone()))
    }

    /// CSS selectors to hide on a page served from `host`.
    pub fn cosmetic_selectors(&self, host: &str) -> Vec<String> {
        let applies = |c: &Cosmetic| {
            !c.exc_domains.iter().any(|d| host_matches_domain(host, d))
                && (c.domains.is_empty() || c.domains.iter().any(|d| host_matches_domain(host, d)))
        };
        let exceptions: Vec<&str> = self
            .cosmetic
            .iter()
            .filter(|c| c.exception && applies(c))
            .map(|c| c.selector.as_str())
            .collect();
        self.cosmetic
            .iter()
            .filter(|c| !c.exception && applies(c) && !exceptions.contains(&c.selector.as_str()))
            .map(|c| c.selector.clone())
            .collect()
    }
}

/// Longest alphanumeric run in the pattern that is bounded on both sides by a
/// literal (non-`*`) character, so it must appear in the URL as a *whole* token.
/// Anything that could match a partial word returns `None` (full-scan fallback).
fn index_token(r: &NetRule) -> Option<String> {
    let p = &r.pattern;
    let mut best: Option<&[u8]> = None;
    let mut i = 0;
    while i < p.len() {
        if !p[i].is_ascii_alphanumeric() {
            i += 1;
            continue;
        }
        let start = i;
        while i < p.len() && p[i].is_ascii_alphanumeric() {
            i += 1;
        }
        let before_ok = if start == 0 {
            r.start_anchor || r.domain_anchor
        } else {
            p[start - 1] != b'*'
        };
        let after_ok = if i == p.len() {
            r.end_anchor
        } else {
            p[i] != b'*'
        };
        if before_ok && after_ok && i - start >= 2 && best.is_none_or(|b| i - start > b.len()) {
            best = Some(&p[start..i]);
        }
    }
    best.map(|b| String::from_utf8_lossy(b).into_owned())
}

fn parse_net(line: &str) -> Option<NetRule> {
    let raw = line.to_string();
    let (exception, mut body) = match line.strip_prefix("@@") {
        Some(b) => (true, b),
        None => (false, line),
    };
    let mut opts = "";
    if let Some(i) = body.rfind('$') {
        // `$` inside a regex-ish pattern is unsupported; options are after the last `$`.
        if !body[i..].contains('/') {
            opts = &body[i + 1..];
            body = &body[..i];
        }
    }
    if body.starts_with('/') && body.ends_with('/') && body.len() > 1 {
        return None; // regex rules unsupported (would require a regex engine)
    }
    let (mut third_party, mut types, mut neg_types) = (None, 0u16, 0u16);
    let (mut inc, mut exc) = (vec![], vec![]);
    for o in opts.split(',').filter(|o| !o.is_empty()) {
        let (neg, name) = match o.strip_prefix('~') {
            Some(n) => (true, n),
            None => (false, o),
        };
        match name {
            "third-party" | "3p" => third_party = Some(!neg),
            "first-party" | "1p" => third_party = Some(neg),
            "important" | "match-case" => {}
            _ if name.starts_with("domain=") => {
                for d in name[7..].split('|') {
                    match d.strip_prefix('~') {
                        Some(x) => exc.push(x.to_ascii_lowercase()),
                        None => inc.push(d.to_ascii_lowercase()),
                    }
                }
            }
            _ => {
                let t = ResourceType::from_option(name)?; // unknown option => whole rule invalid
                if neg {
                    neg_types |= t.bit()
                } else {
                    types |= t.bit()
                }
            }
        }
    }
    let types = (if types == 0 { ALL_TYPES } else { types }) & !neg_types;
    let (domain_anchor, rest) = match body.strip_prefix("||") {
        Some(r) => (true, r),
        None => (false, body),
    };
    let (start_anchor, rest) = match (domain_anchor, rest.strip_prefix('|')) {
        (false, Some(r)) => (true, r),
        _ => (false, rest),
    };
    let (end_anchor, rest) = match rest.strip_suffix('|') {
        Some(r) => (true, r),
        None => (false, rest),
    };
    if rest.is_empty() && !domain_anchor {
        return None; // would match everything
    }
    Some(NetRule {
        raw,
        pattern: rest.to_ascii_lowercase().into_bytes(),
        domain_anchor,
        start_anchor,
        end_anchor,
        exception,
        third_party,
        types,
        inc_domains: inc,
        exc_domains: exc,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req<'a>(url: &'a str, src: Option<&'a str>, kind: ResourceType) -> Request<'a> {
        Request {
            url,
            source_host: src,
            kind,
        }
    }
    const LIST: &str = "! comment\n\
        ||ads.example.com^\n\
        ||tracker.net^$third-party\n\
        /banner/*/img^\n\
        |https://exact.com/x|\n\
        ||cdn.site.com/lib.js$script,domain=a.com|~b.a.com\n\
        @@||ads.example.com/allowed^\n\
        ||video.com^$~media\n\
        ##.ad-banner\n\
        news.com##.promo\n\
        news.com#@#.ad-banner\n\
        ||weird.com^$unknownopt\n";

    #[test]
    fn domain_anchor_and_exception() {
        let e = FilterEngine::from_list(LIST);
        let doc = ResourceType::Script;
        assert!(
            e.check(&req("https://ads.example.com/x.js", Some("a.org"), doc))
                .is_blocked()
        );
        assert!(
            e.check(&req("https://sub.ads.example.com/x.js", Some("a.org"), doc))
                .is_blocked()
        );
        assert!(
            !e.check(&req("https://notads.example.com/x.js", Some("a.org"), doc))
                .is_blocked()
        );
        assert!(
            !e.check(&req(
                "https://ads.example.com.evil.org/",
                Some("a.org"),
                doc
            ))
            .is_blocked()
        );
        assert!(matches!(
            e.check(&req("https://ads.example.com/allowed/1", None, doc)),
            Verdict::Exempt(_)
        ));
    }

    #[test]
    fn third_party_option() {
        let e = FilterEngine::from_list(LIST);
        let k = ResourceType::Image;
        assert!(
            e.check(&req("https://tracker.net/p.gif", Some("site.com"), k))
                .is_blocked()
        );
        assert!(
            !e.check(&req(
                "https://tracker.net/p.gif",
                Some("www.tracker.net"),
                k
            ))
            .is_blocked()
        );
        assert!(
            !e.check(&req("https://tracker.net/p.gif", None, k))
                .is_blocked()
        );
    }

    #[test]
    fn wildcard_separator_and_anchors() {
        let e = FilterEngine::from_list(LIST);
        let k = ResourceType::Image;
        assert!(
            e.check(&req("https://x.com/banner/728/img?a", None, k))
                .is_blocked()
        );
        assert!(
            !e.check(&req("https://x.com/banner/728/imgs", None, k))
                .is_blocked()
        );
        assert!(e.check(&req("https://exact.com/x", None, k)).is_blocked());
        assert!(!e.check(&req("https://exact.com/x?y", None, k)).is_blocked());
    }

    #[test]
    fn type_and_domain_options() {
        let e = FilterEngine::from_list(LIST);
        let u = "https://cdn.site.com/lib.js";
        assert!(
            e.check(&req(u, Some("a.com"), ResourceType::Script))
                .is_blocked()
        );
        assert!(
            !e.check(&req(u, Some("a.com"), ResourceType::Image))
                .is_blocked()
        );
        assert!(
            !e.check(&req(u, Some("b.a.com"), ResourceType::Script))
                .is_blocked()
        );
        assert!(
            !e.check(&req(u, Some("other.com"), ResourceType::Script))
                .is_blocked()
        );
        assert!(
            e.check(&req("https://video.com/a", None, ResourceType::Script))
                .is_blocked()
        );
        assert!(
            !e.check(&req("https://video.com/a", None, ResourceType::Media))
                .is_blocked()
        );
    }

    #[test]
    fn unsupported_rules_are_skipped_not_misapplied() {
        let e = FilterEngine::from_list(LIST);
        assert!(e.skipped >= 1);
        assert!(
            !e.check(&req("https://weird.com/", None, ResourceType::Other))
                .is_blocked()
        );
        let e = FilterEngine::from_list("/ad[0-9]+/\n$third-party\n|\n");
        assert_eq!(
            e.rule_count(),
            0,
            "regex and empty-pattern rules must not become match-all"
        );
    }

    #[test]
    fn cosmetic_filters() {
        let e = FilterEngine::from_list(LIST);
        assert_eq!(e.cosmetic_selectors("other.org"), [".ad-banner"]);
        assert_eq!(
            e.cosmetic_selectors("www.news.com"),
            [".promo"],
            "exception removes generic rule"
        );
    }

    #[test]
    fn token_index_never_misses_partial_word_patterns() {
        // These patterns can match inside a longer word, so they must not be token-indexed.
        let e = FilterEngine::from_list("ads*\n*track*\n/ads.js\n/banner\n");
        let k = ResourceType::Script;
        assert!(
            e.check(&req("https://x.com/adserver/x", None, k))
                .is_blocked(),
            "ads* matches prefix of word"
        );
        assert!(
            e.check(&req("https://x.com/mytracker/x", None, k))
                .is_blocked(),
            "*track* matches inside word"
        );
        assert!(
            e.check(&req("https://x.com/ads.json", None, k))
                .is_blocked(),
            "/ads.js matches prefix of ads.json"
        );
        assert!(
            e.check(&req("https://x.com/banner123", None, k))
                .is_blocked()
        );
        assert!(
            !e.check(&req("https://x.com/clean/page", None, k))
                .is_blocked()
        );
        // and a properly bounded token is still found when URL has it among other tokens
        let e = FilterEngine::from_list("/pixel/track^");
        assert!(
            e.check(&req("https://a.com/x/pixel/track?id=3", None, k))
                .is_blocked()
        );
    }

    #[test]
    fn non_web_schemes_pass() {
        let e = FilterEngine::from_list("||a.com^");
        assert_eq!(
            e.check(&req("data:text/html,a.com", None, ResourceType::Other)),
            Verdict::Allow
        );
        assert_eq!(
            e.check(&req("garbage", None, ResourceType::Other)),
            Verdict::Allow
        );
    }

    #[test]
    fn registrable() {
        assert_eq!(registrable_domain("a.b.example.com"), "example.com");
        assert_eq!(registrable_domain("a.b.example.co.uk"), "example.co.uk");
        assert_eq!(registrable_domain("example.com"), "example.com");
    }
}
