//! CSS value parsing: lengths, colours and the shorthands layout understands.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Color {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl Color {
    pub const BLACK: Color = Color::rgb(0, 0, 0);
    pub const WHITE: Color = Color::rgb(255, 255, 255);
    pub const TRANSPARENT: Color = Color {
        r: 0,
        g: 0,
        b: 0,
        a: 0,
    };
    pub const fn rgb(r: u8, g: u8, b: u8) -> Self {
        Color { r, g, b, a: 255 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Length {
    Auto,
    Px(f32),
    Percent(f32),
}

impl Length {
    /// Resolves against a containing size; `Auto` stays `None`.
    pub fn resolve(self, basis: f32) -> Option<f32> {
        match self {
            Length::Auto => None,
            Length::Px(v) => Some(v),
            Length::Percent(p) => Some(basis * p / 100.0),
        }
    }
}

/// Parses a length. `em` is the element's font size, `rem` the root's.
pub fn parse_length(s: &str, em: f32, rem: f32) -> Option<Length> {
    let s = s.trim();
    if s == "auto" {
        return Some(Length::Auto);
    }
    if s == "0" {
        return Some(Length::Px(0.0));
    }
    let split = s
        .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-' || c == '+'))
        .unwrap_or(s.len());
    let (num, unit) = s.split_at(split);
    let v: f32 = num.parse().ok()?;
    let px = match unit {
        "px" => v,
        "em" => v * em,
        "rem" => v * rem,
        "pt" => v * 4.0 / 3.0,
        "pc" => v * 16.0,
        "in" => v * 96.0,
        "cm" => v * 96.0 / 2.54,
        "mm" => v * 96.0 / 25.4,
        "ex" => v * em * 0.5,
        "ch" => v * em * 0.6,
        "%" => return Some(Length::Percent(v)),
        _ => return None,
    };
    Some(Length::Px(px))
}

const NAMED: &[(&str, (u8, u8, u8))] = &[
    ("black", (0, 0, 0)),
    ("white", (255, 255, 255)),
    ("red", (255, 0, 0)),
    ("green", (0, 128, 0)),
    ("blue", (0, 0, 255)),
    ("yellow", (255, 255, 0)),
    ("orange", (255, 165, 0)),
    ("purple", (128, 0, 128)),
    ("gray", (128, 128, 128)),
    ("grey", (128, 128, 128)),
    ("silver", (192, 192, 192)),
    ("maroon", (128, 0, 0)),
    ("navy", (0, 0, 128)),
    ("teal", (0, 128, 128)),
    ("lime", (0, 255, 0)),
    ("aqua", (0, 255, 255)),
    ("cyan", (0, 255, 255)),
    ("fuchsia", (255, 0, 255)),
    ("magenta", (255, 0, 255)),
    ("olive", (128, 128, 0)),
    ("pink", (255, 192, 203)),
    ("brown", (165, 42, 42)),
    ("gold", (255, 215, 0)),
    ("lightgray", (211, 211, 211)),
    ("lightgrey", (211, 211, 211)),
    ("darkgray", (169, 169, 169)),
    ("darkgrey", (169, 169, 169)),
    ("whitesmoke", (245, 245, 245)),
    ("rebeccapurple", (102, 51, 153)),
    ("crimson", (220, 20, 60)),
    ("tomato", (255, 99, 71)),
    ("coral", (255, 127, 80)),
    ("salmon", (250, 128, 114)),
    ("indigo", (75, 0, 130)),
    ("violet", (238, 130, 238)),
    ("beige", (245, 245, 220)),
    ("ivory", (255, 255, 240)),
    ("khaki", (240, 230, 140)),
    ("steelblue", (70, 130, 180)),
    ("royalblue", (65, 105, 225)),
    ("darkblue", (0, 0, 139)),
    ("darkgreen", (0, 100, 0)),
    ("darkred", (139, 0, 0)),
    ("dimgray", (105, 105, 105)),
    ("dimgrey", (105, 105, 105)),
    ("slategray", (112, 128, 144)),
    ("lightblue", (173, 216, 230)),
    ("lightgreen", (144, 238, 144)),
    ("lightyellow", (255, 255, 224)),
    ("gainsboro", (220, 220, 220)),
];

/// `None` means "not a colour"; `Some(TRANSPARENT)` is a valid colour.
pub fn parse_color(s: &str, current: Color) -> Option<Color> {
    let s = s.trim().to_ascii_lowercase();
    if s == "transparent" {
        return Some(Color::TRANSPARENT);
    }
    if s == "currentcolor" {
        return Some(current);
    }
    if let Some(h) = s.strip_prefix('#') {
        let d: Option<Vec<u8>> = h.chars().map(|c| c.to_digit(16).map(|v| v as u8)).collect();
        let d = d?;
        return match d.len() {
            3 => Some(Color::rgb(d[0] * 17, d[1] * 17, d[2] * 17)),
            4 => Some(Color {
                r: d[0] * 17,
                g: d[1] * 17,
                b: d[2] * 17,
                a: d[3] * 17,
            }),
            6 => Some(Color::rgb(
                d[0] * 16 + d[1],
                d[2] * 16 + d[3],
                d[4] * 16 + d[5],
            )),
            8 => Some(Color {
                r: d[0] * 16 + d[1],
                g: d[2] * 16 + d[3],
                b: d[4] * 16 + d[5],
                a: d[6] * 16 + d[7],
            }),
            _ => None,
        };
    }
    if let Some(args) = s
        .strip_prefix("rgba(")
        .or_else(|| s.strip_prefix("rgb("))
        .and_then(|r| r.strip_suffix(')'))
    {
        let parts: Vec<&str> = args
            .split([',', ' ', '/'])
            .filter(|p| !p.is_empty())
            .collect();
        if parts.len() < 3 {
            return None;
        }
        let chan = |p: &str| -> Option<u8> {
            if let Some(pc) = p.strip_suffix('%') {
                let v: f32 = pc.parse().ok()?;
                Some((v * 2.55).round().clamp(0.0, 255.0) as u8)
            } else {
                let v: f32 = p.parse().ok()?;
                Some(v.round().clamp(0.0, 255.0) as u8)
            }
        };
        let a = match parts.get(3) {
            Some(p) => {
                if let Some(pc) = p.strip_suffix('%') {
                    (pc.parse::<f32>().ok()? * 2.55).round().clamp(0.0, 255.0) as u8
                } else {
                    (p.parse::<f32>().ok()? * 255.0).round().clamp(0.0, 255.0) as u8
                }
            }
            None => 255,
        };
        return Some(Color {
            r: chan(parts[0])?,
            g: chan(parts[1])?,
            b: chan(parts[2])?,
            a,
        });
    }
    NAMED
        .iter()
        .find(|(n, _)| *n == s)
        .map(|(_, (r, g, b))| Color::rgb(*r, *g, *b))
}

/// Splits a value on top-level whitespace (parentheses keep `rgb(1, 2, 3)` whole).
pub fn split_values(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut start: Option<usize> = None;
    for (i, c) in s.char_indices() {
        match c {
            '(' => {
                depth += 1;
                start.get_or_insert(i);
            }
            ')' => depth -= 1,
            c if c.is_whitespace() && depth <= 0 => {
                if let Some(st) = start.take() {
                    out.push(&s[st..i]);
                }
            }
            _ => {
                start.get_or_insert(i);
            }
        }
    }
    if let Some(st) = start {
        out.push(&s[st..]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lengths() {
        assert_eq!(parse_length("12px", 16.0, 16.0), Some(Length::Px(12.0)));
        assert_eq!(parse_length("1.5em", 10.0, 16.0), Some(Length::Px(15.0)));
        assert_eq!(parse_length("2rem", 10.0, 16.0), Some(Length::Px(32.0)));
        assert_eq!(parse_length("50%", 10.0, 16.0), Some(Length::Percent(50.0)));
        assert_eq!(parse_length("0", 10.0, 16.0), Some(Length::Px(0.0)));
        assert_eq!(parse_length("auto", 10.0, 16.0), Some(Length::Auto));
        assert_eq!(parse_length("12furlongs", 10.0, 16.0), None);
    }

    #[test]
    fn colours() {
        let c = Color::BLACK;
        assert_eq!(parse_color("#f00", c), Some(Color::rgb(255, 0, 0)));
        assert_eq!(parse_color("#336699", c), Some(Color::rgb(51, 102, 153)));
        assert_eq!(parse_color("RGB(1, 2, 3)", c), Some(Color::rgb(1, 2, 3)));
        assert_eq!(parse_color("rgba(0,0,0,0.5)", c).map(|c| c.a), Some(128));
        assert_eq!(parse_color("tomato", c), Some(Color::rgb(255, 99, 71)));
        assert_eq!(parse_color("nonsense", c), None);
        assert_eq!(parse_color("#12", c), None);
    }

    #[test]
    fn split_keeps_function_args_together() {
        assert_eq!(
            split_values("1px solid rgb(1, 2, 3)"),
            vec!["1px", "solid", "rgb(1, 2, 3)"]
        );
    }
}
