//! Developer tool: `cargo run -p luno-networking --example fetch -- <url>`
//! Prints status, headers and the first 600 bytes of the body.

fn main() {
    let url = std::env::args().nth(1).expect("usage: fetch <url>");
    let opts = luno_networking::Options::default();
    match luno_networking::get(&url, &opts) {
        Ok(r) => {
            println!("{} {} (final url {})", r.status, r.reason, r.url);
            for (k, v) in &r.headers {
                println!("{k}: {v}");
            }
            let t = r.text();
            println!("\n{}", t.chars().take(600).collect::<String>());
        }
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(1);
        }
    }
}
