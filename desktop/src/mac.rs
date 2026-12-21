//! macOS: real notch size, and lifting a window above the menu bar. Only safe AppKit bindings.

use crate::geometry::{Notch, notch_from};
use objc2::MainThreadMarker;
use objc2_app_kit::{NSApplication, NSScreen, NSWindowCollectionBehavior};

/// Size of the notch on the primary screen, or `None` if that Mac or display has none.
pub fn notch() -> Option<Notch> {
    let screens = NSScreen::screens(MainThreadMarker::new()?);
    let s = screens.firstObject()?;
    notch_from(
        s.frame().size.width,
        s.auxiliaryTopLeftArea().size.width,
        s.auxiliaryTopRightArea().size.width,
        s.safeAreaInsets().top,
    )
}

/// Puts the window titled `title` over the menu bar, on every desktop and beside full-screen apps.
pub fn float_over_menu_bar(title: &str) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    for w in NSApplication::sharedApplication(mtm).windows().iter() {
        if w.title().to_string() == title {
            w.setLevel(26); // one above NSStatusWindowLevel (25), so it covers the menu bar
            w.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::Stationary
                    | NSWindowCollectionBehavior::FullScreenAuxiliary
                    | NSWindowCollectionBehavior::IgnoresCycle,
            );
        }
    }
}
