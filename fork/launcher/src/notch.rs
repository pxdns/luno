// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

//! `luno --notch`: where the camera is on the main screen of this Mac, for luno's island. Writes
//! `{"screen":1512,"notch":{"left":663,"width":185,"height":32}}` in points from the screen's top
//! left corner, or `{"screen":1920,"notch":null}`.
//!
//! `osascript` asks for it: a program of luno's own that talks to the screen gets an icon in the Dock.

use std::process::ExitCode;

/// The width of the screen, of the menu bar's two parts beside the camera, and their height.
#[cfg(target_os = "macos")]
const ASK: &str = r"ObjC.import('AppKit');
function run() {
  const screen = $.NSScreen.screens.objectAtIndex(0); // the one with the menu bar
  const left = screen.auxiliaryTopLeftArea.size, right = screen.auxiliaryTopRightArea.size;
  return [screen.frame.size.width, left.width, right.width, left.height].join(' ');
}";

pub fn tell() -> Result<ExitCode, String> {
    #[cfg(target_os = "macos")]
    let answer =
        crate::media::script(ASK, &[]).ok_or("macOS did not say how large the screen is")?;
    #[cfg(not(target_os = "macos"))]
    let answer = String::new();
    println!("{}", json(&answer).ok_or("this is not a Mac")?);
    Ok(ExitCode::SUCCESS)
}

/// The camera's place is the gap between the two parts of the menu bar.
fn json(answer: &str) -> Option<String> {
    let sizes: Vec<f64> = answer.split(' ').flat_map(str::parse).collect();
    let &[screen, left, right, height] = sizes.as_slice() else {
        return None;
    };
    let width = screen - left - right;
    let notch = if height > 0.0 && left > 0.0 && right > 0.0 && width > 0.0 {
        format!(r#"{{"left":{left},"width":{width},"height":{height}}}"#)
    } else {
        "null".into()
    };
    Some(format!(r#"{{"screen":{screen},"notch":{notch}}}"#))
}

#[cfg(test)]
mod tests {
    use super::json;

    #[test]
    fn the_camera_is_the_gap_in_the_menu_bar() {
        let about = |answer| json(answer).unwrap();
        assert_eq!(
            about("1512 663 664 32"),
            r#"{"screen":1512,"notch":{"left":663,"width":185,"height":32}}"#
        );
        assert_eq!(about("1920 0 0 0"), r#"{"screen":1920,"notch":null}"#);
        assert_eq!(json(""), None);
    }
}
