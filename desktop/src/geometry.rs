//! Pure placement maths, in logical pixels.

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Screen {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Width and height of the camera housing ("notch").
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Notch {
    pub w: f64,
    pub h: f64,
}

/// The notch is the gap between the two menu-bar areas beside it. `None` when the screen has none.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn notch_from(screen_w: f64, left_w: f64, right_w: f64, inset_top: f64) -> Option<Notch> {
    let w = screen_w - left_w - right_w;
    (inset_top > 0.0 && left_w > 0.0 && right_w > 0.0 && w > 0.0)
        .then_some(Notch { w, h: inset_top })
}

/// Top-left corner that centres a `w`-wide window on the top edge of the screen.
pub fn top_centre(s: Screen, w: f64) -> (f64, f64) {
    (s.x + ((s.w - w) / 2.0).round(), s.y)
}

/// Places a `w` x `h` popup by a tray icon: below it, or above when the tray is at the bottom,
/// and always inside the screen.
pub fn by_tray(s: Screen, icon: (f64, f64, f64, f64), w: f64, h: f64) -> (f64, f64) {
    let (ix, iy, iw, ih) = icon;
    let x = (ix + iw / 2.0 - w / 2.0).clamp(s.x + 8.0, (s.x + s.w - w - 8.0).max(s.x + 8.0));
    let below = iy + ih + 4.0;
    let y = if below + h <= s.y + s.h {
        below
    } else {
        iy - h - 4.0
    };
    (x, y.max(s.y))
}

/// Parses the page's `size W H` message; rejects nonsense so a page can't cover the screen.
pub fn parse_size(msg: &str) -> Option<(f64, f64)> {
    let mut p = msg.strip_prefix("size ")?.split(' ');
    let (w, h) = (
        p.next()?.parse::<f64>().ok()?,
        p.next()?.parse::<f64>().ok()?,
    );
    (p.next().is_none() && (1.0..=800.0).contains(&w) && (1.0..=700.0).contains(&h))
        .then_some((w, h))
}

#[cfg(test)]
mod tests {
    use super::*;
    const S: Screen = Screen {
        x: 0.0,
        y: 0.0,
        w: 1512.0,
        h: 982.0,
    };

    #[test]
    fn notch_is_the_gap_between_the_menu_bar_areas() {
        assert_eq!(
            notch_from(1512.0, 663.0, 664.0, 32.0),
            Some(Notch { w: 185.0, h: 32.0 })
        );
        assert_eq!(notch_from(1920.0, 0.0, 0.0, 0.0), None);
    }
    #[test]
    fn island_is_centred_on_the_top_edge() {
        assert_eq!(top_centre(S, 212.0), (650.0, 0.0));
        assert_eq!(
            top_centre(
                Screen {
                    x: 1512.0,
                    y: -98.0,
                    w: 1920.0,
                    h: 1080.0
                },
                100.0
            ),
            (2422.0, -98.0)
        );
    }
    #[test]
    fn popup_hangs_from_the_tray_and_stays_on_screen() {
        assert_eq!(
            by_tray(S, (1000.0, 0.0, 24.0, 24.0), 380.0, 480.0),
            (822.0, 28.0)
        );
        assert_eq!(
            by_tray(S, (1490.0, 0.0, 22.0, 24.0), 380.0, 480.0).0,
            1512.0 - 388.0
        );
        // Windows-style taskbar at the bottom
        assert_eq!(
            by_tray(S, (1000.0, 950.0, 24.0, 32.0), 380.0, 480.0).1,
            466.0
        );
    }
    #[test]
    fn size_messages_are_validated() {
        assert_eq!(parse_size("size 428 210.5"), Some((428.0, 210.5)));
        for bad in [
            "size 9999 10",
            "size 1",
            "size a b",
            "size 10 10 10",
            "size NaN 4",
            "close",
        ] {
            assert_eq!(parse_size(bad), None, "{bad}");
        }
    }
}
