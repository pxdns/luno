//! CORS decision logic (Fetch standard §3.2) as pure functions. luno has no
//! script engine yet, so nothing calls this on live traffic; it exists so the
//! first `fetch()` implementation has a tested policy to use.

fn h<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

fn list(v: &str) -> Vec<String> {
    v.split(',')
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| !t.is_empty())
        .collect()
}

/// Is a cross-origin response readable by `origin`?
pub fn check_response(
    origin: &str,
    resp: &[(String, String)],
    credentials: bool,
) -> Result<(), String> {
    let acao =
        h(resp, "access-control-allow-origin").ok_or("missing Access-Control-Allow-Origin")?;
    if acao == "*" {
        if credentials {
            return Err("Access-Control-Allow-Origin * is not allowed with credentials".into());
        }
    } else if acao != origin {
        return Err(format!(
            "Access-Control-Allow-Origin {acao:?} does not match {origin:?}"
        ));
    }
    if credentials && h(resp, "access-control-allow-credentials") != Some("true") {
        return Err("credentials need Access-Control-Allow-Credentials: true".into());
    }
    Ok(())
}

fn safelisted_header(name: &str, value: &str) -> bool {
    match name.to_ascii_lowercase().as_str() {
        "accept" | "accept-language" | "content-language" => true,
        "content-type" => {
            let m = value
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            matches!(
                m.as_str(),
                "application/x-www-form-urlencoded" | "multipart/form-data" | "text/plain"
            )
        }
        "range" => value.starts_with("bytes=") && !value.contains(','),
        _ => false,
    }
}

/// A "simple" request needs no preflight.
pub fn needs_preflight(method: &str, headers: &[(String, String)]) -> bool {
    !matches!(
        method.to_ascii_uppercase().as_str(),
        "GET" | "HEAD" | "POST"
    ) || headers.iter().any(|(k, v)| !safelisted_header(k, v))
}

/// Validates the answer to an OPTIONS preflight.
pub fn check_preflight(
    origin: &str,
    method: &str,
    headers: &[(String, String)],
    status: u16,
    resp: &[(String, String)],
    credentials: bool,
) -> Result<(), String> {
    if !(200..300).contains(&status) {
        return Err(format!("preflight returned HTTP {status}"));
    }
    check_response(origin, resp, credentials)?;
    let wildcard_ok = !credentials;
    let methods = list(h(resp, "access-control-allow-methods").unwrap_or(""));
    let m = method.to_ascii_lowercase();
    let simple_method = matches!(m.as_str(), "get" | "head" | "post");
    if !simple_method
        && !(methods.contains(&m) || (wildcard_ok && methods.iter().any(|x| x == "*")))
    {
        return Err(format!(
            "method {method} not allowed by Access-Control-Allow-Methods"
        ));
    }
    let allowed = list(h(resp, "access-control-allow-headers").unwrap_or(""));
    for (k, v) in headers.iter().filter(|(k, v)| !safelisted_header(k, v)) {
        let k = k.to_ascii_lowercase();
        if !(allowed.contains(&k)
            || (wildcard_ok && allowed.iter().any(|x| x == "*") && k != "authorization"))
        {
            return Err(format!(
                "header {k} not allowed by Access-Control-Allow-Headers"
            ));
        }
        let _ = v;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn hs(v: &[(&str, &str)]) -> Vec<(String, String)> {
        v.iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    }
    const O: &str = "https://app.example";

    #[test]
    fn response_rules() {
        assert!(check_response(O, &hs(&[("Access-Control-Allow-Origin", "*")]), false).is_ok());
        assert!(check_response(O, &hs(&[("Access-Control-Allow-Origin", O)]), false).is_ok());
        assert!(check_response(O, &hs(&[]), false).is_err());
        assert!(
            check_response(
                O,
                &hs(&[("Access-Control-Allow-Origin", "https://evil.example")]),
                false
            )
            .is_err()
        );
        assert!(check_response(O, &hs(&[("Access-Control-Allow-Origin", "*")]), true).is_err());
        assert!(check_response(O, &hs(&[("Access-Control-Allow-Origin", O)]), true).is_err());
        assert!(
            check_response(
                O,
                &hs(&[
                    ("Access-Control-Allow-Origin", O),
                    ("Access-Control-Allow-Credentials", "true")
                ]),
                true
            )
            .is_ok()
        );
        // null origin string must be matched exactly, not treated as a wildcard
        assert!(
            check_response(
                "null",
                &hs(&[("Access-Control-Allow-Origin", "https://x")]),
                false
            )
            .is_err()
        );
    }

    #[test]
    fn preflight_detection() {
        assert!(!needs_preflight("GET", &hs(&[("Accept", "*/*")])));
        assert!(!needs_preflight(
            "POST",
            &hs(&[("Content-Type", "text/plain; charset=utf-8")])
        ));
        assert!(needs_preflight(
            "POST",
            &hs(&[("Content-Type", "application/json")])
        ));
        assert!(needs_preflight("PUT", &hs(&[])));
        assert!(needs_preflight("GET", &hs(&[("Authorization", "x")])));
        assert!(needs_preflight("GET", &hs(&[("X-Custom", "1")])));
    }

    #[test]
    fn preflight_validation() {
        let ok = hs(&[
            ("Access-Control-Allow-Origin", O),
            ("Access-Control-Allow-Methods", "GET, PUT"),
            ("Access-Control-Allow-Headers", "X-Custom, Content-Type"),
        ]);
        let req = hs(&[("X-Custom", "1"), ("Content-Type", "application/json")]);
        assert!(check_preflight(O, "PUT", &req, 204, &ok, false).is_ok());
        assert!(check_preflight(O, "DELETE", &req, 204, &ok, false).is_err());
        assert!(check_preflight(O, "PUT", &hs(&[("X-Other", "1")]), 204, &ok, false).is_err());
        assert!(check_preflight(O, "PUT", &req, 403, &ok, false).is_err());
        // wildcards work without credentials but never cover Authorization
        let wild = hs(&[
            ("Access-Control-Allow-Origin", "*"),
            ("Access-Control-Allow-Methods", "*"),
            ("Access-Control-Allow-Headers", "*"),
        ]);
        assert!(check_preflight(O, "PUT", &req, 200, &wild, false).is_ok());
        assert!(
            check_preflight(O, "PUT", &hs(&[("Authorization", "x")]), 200, &wild, false).is_err()
        );
    }
}
