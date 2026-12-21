//! `luno-bench`: deterministic micro/macro benchmarks. Emits JSON consumed by
//! scripts/bench-compare.py. Every metric is "lower is better".
//! Usage: luno-bench [--runs N] [--luno PATH_TO_LUNO_BINARY]

use luno_blocker::{FilterEngine, Request, ResourceType};
use luno_browser::{Browser, command_bar};
use luno_json::Json;
use std::time::Instant;

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[v.len() / 2]
}
fn time_ms<T>(runs: usize, mut f: impl FnMut() -> T) -> f64 {
    median(
        (0..runs)
            .map(|_| {
                let t = Instant::now();
                std::hint::black_box(f());
                t.elapsed().as_secs_f64() * 1e3
            })
            .collect(),
    )
}

fn big_html(items: usize) -> String {
    let mut s = String::from(
        "<!doctype html><html><head><title>Bench</title><style>.row{color:red}#main .row a{color:blue}</style></head><body><main id=main>",
    );
    for i in 0..items {
        s.push_str(&format!(
            "<div class=\"row r{}\"><h3>Item {i}</h3><p>Some <b>text</b> &amp; entities &lt;{i}&gt;</p><a href=\"/item/{i}\">link {i}</a><input name=f{i} value=\"v\"></div>\n",
            i % 7
        ));
    }
    s.push_str("</main></body></html>");
    s
}

fn filter_list(n: usize) -> String {
    let mut s = String::new();
    for i in 0..n {
        match i % 4 {
            0 => s.push_str(&format!("||ads{i}.example{}.com^$third-party\n", i % 50)),
            1 => s.push_str(&format!("||track{i}.net/pixel^\n")),
            2 => s.push_str(&format!("/banners/{i}/*\n")),
            _ => s.push_str(&format!("example.org##.ad-{i}\n")),
        }
    }
    s
}

fn rss_kb() -> Option<f64> {
    let s = std::fs::read_to_string("/proc/self/status").ok()?;
    s.lines()
        .find(|l| l.starts_with("VmRSS:"))?
        .split_whitespace()
        .nth(1)?
        .parse()
        .ok()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let flag = |n: &str| {
        args.iter()
            .position(|a| a == n)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let runs: usize = flag("--runs").and_then(|r| r.parse().ok()).unwrap_or(15);
    let mut out: Vec<(String, &str, f64)> = vec![];
    let mut add = |n: &str, unit: &'static str, v: f64| out.push((n.into(), unit, v));

    let html = big_html(4000);
    add(
        "html_parse_1mb",
        "ms",
        time_ms(runs, || luno_html::parse(&html)),
    );
    let doc = luno_html::parse(&html);
    add(
        "css_query_selector_all",
        "ms",
        time_ms(runs, || luno_css::query_selector_all(&doc, "#main .row a")),
    );
    add(
        "css_collect_and_cascade",
        "ms",
        time_ms(runs, || {
            let sheets = luno_css::collect_stylesheets(&doc);
            doc.elements_by_tag("a")
                .iter()
                .take(500)
                .map(|&n| luno_css::cascaded_style(&doc, n, &sheets).len())
                .sum::<usize>()
        }),
    );
    add(
        "a11y_tree_build",
        "ms",
        time_ms(runs.min(5), || luno_a11y::build(&doc).outline().len()),
    );

    let list = filter_list(50_000);
    add(
        "blocker_compile_50k_rules",
        "ms",
        time_ms(runs.min(5), || FilterEngine::from_list(&list)),
    );
    let engine = FilterEngine::from_list(&list);
    let urls: Vec<String> = (0..2000)
        .map(|i| {
            format!(
                "https://cdn{}.site{}.com/assets/app{i}.js?v=1",
                i % 13,
                i % 29
            )
        })
        .collect();
    add(
        "blocker_check_2k_urls",
        "ms",
        time_ms(runs, || {
            urls.iter()
                .filter(|u| {
                    engine
                        .check(&Request {
                            url: u,
                            source_host: Some("page.org"),
                            kind: ResourceType::Script,
                        })
                        .is_blocked()
                })
                .count()
        }),
    );

    add(
        "browser_create_500_tabs",
        "ms",
        time_ms(runs, || {
            let mut b = Browser::new("bench");
            let s = b.active_space;
            for i in 0..500 {
                b.open_tab(s, &format!("https://site{i}.example/")).unwrap();
            }
            b
        }),
    );
    let mut b = Browser::new("bench");
    let s = b.active_space;
    let tabs: Vec<_> = (0..500)
        .map(|i| {
            b.open_tab(s, &format!("https://site{i}.example/page"))
                .unwrap()
        })
        .collect();
    add(
        "browser_switch_tabs_x500",
        "ms",
        time_ms(runs, || tabs.iter().for_each(|&t| b.focus_tab(t).unwrap())),
    );
    add(
        "browser_lifecycle_tick_500",
        "ms",
        time_ms(runs, || b.tick(b.now() + 400)),
    );
    add(
        "command_bar_search_500_tabs",
        "ms",
        time_ms(runs, || command_bar::search(&b, "site4 page", 10)),
    );
    let saved = b.save_workspace();
    add(
        "workspace_save_500_tabs",
        "ms",
        time_ms(runs, || b.save_workspace()),
    );
    add(
        "workspace_restore_500_tabs",
        "ms",
        time_ms(runs, || Browser::restore_workspace(&saved).unwrap()),
    );
    let js = Json::parse(&saved).unwrap();
    add(
        "json_serialize_workspace",
        "ms",
        time_ms(runs, || js.to_string()),
    );

    if let Some(luno) = flag("--luno") {
        add(
            "startup_luno_version",
            "ms",
            time_ms(runs.max(20), || {
                std::process::Command::new(&luno)
                    .arg("version")
                    .output()
                    .map(|o| o.status.success())
                    .unwrap_or(false)
            }),
        );
    }
    if let Some(kb) = rss_kb() {
        add("peak_rss_workload", "kb", kb);
    }

    let arr = out.into_iter().map(|(n, u, v)| {
        Json::obj([
            ("name", n.into()),
            ("unit", u.into()),
            ("value", Json::Num((v * 1000.0).round() / 1000.0)),
        ])
    });
    println!("{}", Json::obj([("benchmarks", Json::arr(arr))]));
}
