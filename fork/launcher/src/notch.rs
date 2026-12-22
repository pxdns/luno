// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

//! `luno --notch`: where the camera is on the main screen of this Mac, for luno's island. Writes
//! `{"left":663,"width":185,"height":32}` in points from the screen's top left corner, or `null`.

use std::process::ExitCode;

pub fn tell() -> Result<ExitCode, String> {
    println!("{}", json(measure()));
    Ok(ExitCode::SUCCESS)
}

/// The width of the screen, of the menu bar's two parts beside the camera, and the height kept free.
type Screen = (f64, f64, f64, f64);

/// The camera's place is the gap between the two parts of the menu bar.
fn json(screen: Option<Screen>) -> String {
    match screen {
        Some((all, left, right, height))
            if height > 0.0 && left > 0.0 && right > 0.0 && all - left - right > 0.0 =>
        {
            let width = all - left - right;
            format!(r#"{{"left":{left},"width":{width},"height":{height}}}"#)
        }
        _ => "null".into(),
    }
}

#[cfg(target_os = "macos")]
fn measure() -> Option<Screen> {
    let screens = objc2_app_kit::NSScreen::screens(objc2::MainThreadMarker::new()?);
    let main = screens.firstObject()?; // the one with the menu bar
    Some((
        main.frame().size.width,
        main.auxiliaryTopLeftArea().size.width,
        main.auxiliaryTopRightArea().size.width,
        main.safeAreaInsets().top,
    ))
}

#[cfg(not(target_os = "macos"))]
fn measure() -> Option<Screen> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_camera_is_the_gap_in_the_menu_bar() {
        assert_eq!(
            json(Some((1512.0, 663.0, 664.0, 32.0))),
            r#"{"left":663,"width":185,"height":32}"#
        );
        assert_eq!(json(Some((1920.0, 0.0, 0.0, 0.0))), "null");
        assert_eq!(json(None), "null");
    }
}
