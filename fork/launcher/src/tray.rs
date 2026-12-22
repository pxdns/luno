// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

//! `luno --tray`: luno's icon beside the clock on Linux, by the desktop's own way of asking
//! (StatusNotifierItem, over D-Bus). Prints "X Y", where on the screen it was pressed. Ends with luno.
//! On macOS and Windows the engine does this itself.

#[cfg(all(unix, not(target_os = "macos")))]
pub use linux::serve;

#[cfg(not(all(unix, not(target_os = "macos"))))]
pub fn serve() -> Result<std::process::ExitCode, String> {
    Err("the tray icon comes from the engine on this system".into())
}

#[cfg(all(unix, not(target_os = "macos")))]
mod linux {
    use std::io::BufRead;
    use std::process::ExitCode;
    use zbus::blocking::{Proxy, connection, fdo::DBusProxy};
    use zbus::names::BusName;

    const WATCHER: &str = "org.kde.StatusNotifierWatcher";
    const SIDE: i32 = 64;
    /// Made by fork/brand/make.py: 64 by 64, each point as alpha, red, green, blue.
    const ICON: &[u8] = include_bytes!("tray.argb");

    type Picture = (i32, i32, Vec<u8>);

    struct Icon;

    #[zbus::interface(name = "org.kde.StatusNotifierItem")]
    impl Icon {
        #[zbus(property)]
        fn category(&self) -> &str {
            "ApplicationStatus"
        }
        #[zbus(property)]
        fn id(&self) -> &str {
            "luno"
        }
        #[zbus(property)]
        fn title(&self) -> &str {
            "luno Keepsake"
        }
        #[zbus(property)]
        fn status(&self) -> &str {
            "Active"
        }
        #[zbus(property)]
        fn icon_name(&self) -> &str {
            ""
        }
        #[zbus(property)]
        fn icon_pixmap(&self) -> Vec<Picture> {
            vec![(SIDE, SIDE, ICON.to_vec())]
        }
        #[zbus(property)]
        fn tool_tip(&self) -> (String, Vec<Picture>, String, String) {
            let title = "Keepsake".to_owned();
            (String::new(), vec![], title, "What you copied".to_owned())
        }
        #[zbus(property)]
        fn item_is_menu(&self) -> bool {
            false
        }
        fn activate(&self, x: i32, y: i32) {
            crate::media::say(&format!("{x} {y}"));
        }
        fn secondary_activate(&self, x: i32, y: i32) {
            self.activate(x, y);
        }
        fn context_menu(&self, x: i32, y: i32) {
            self.activate(x, y);
        }
    }

    pub fn serve() -> Result<ExitCode, String> {
        std::thread::spawn(|| {
            // luno holds the other end for as long as it runs, and says "front" once Keepsake is open.
            for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                if line == "front" {
                    let _ = to_front(); // without X11 the desktop decides
                }
            }
            std::process::exit(0);
        });
        show().map_err(|e| format!("no tray icon: {e}"))?;
        Ok(ExitCode::SUCCESS)
    }

    /// Asks the window manager for Keepsake's window as a panel does. A window that asks for itself is held
    /// back while another app is in use, and nobody could type in it.
    fn to_front() -> Result<(), Box<dyn std::error::Error>> {
        use x11rb::connection::Connection;
        use x11rb::protocol::xproto::{AtomEnum, ClientMessageEvent, ConnectionExt, EventMask};
        const PANEL: u32 = 2;
        let (x, screen) = x11rb::connect(None)?;
        let root = x.setup().roots[screen].root;
        let atom = |name: &str| -> Result<u32, Box<dyn std::error::Error>> {
            Ok(x.intern_atom(false, name.as_bytes())?.reply()?.atom)
        };
        let list = x
            .get_property(
                false,
                root,
                atom("_NET_CLIENT_LIST")?,
                AtomEnum::WINDOW,
                0,
                4096,
            )?
            .reply()?;
        let (name, text) = (atom("_NET_WM_NAME")?, atom("UTF8_STRING")?);
        let pid = atom("_NET_WM_PID")?;
        let luno = std::os::unix::process::parent_id();
        for window in list.value32().into_iter().flatten() {
            let owner = x
                .get_property(false, window, pid, AtomEnum::CARDINAL, 0, 1)?
                .reply();
            let title = x.get_property(false, window, name, text, 0, 64)?.reply();
            let (Ok(owner), Ok(title)) = (owner, title) else {
                continue; // closed meanwhile
            };
            if title.value == b"Keepsake"
                && owner.value32().and_then(|mut v| v.next()) == Some(luno)
            {
                let ask = ClientMessageEvent::new(
                    32,
                    window,
                    atom("_NET_ACTIVE_WINDOW")?,
                    [PANEL, 0, 0, 0, 0],
                );
                let to = EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY;
                x.send_event(false, root, to, ask)?.check()?;
            }
        }
        Ok(())
    }

    fn show() -> zbus::Result<()> {
        let name = format!("org.kde.StatusNotifierItem-{}-1", std::process::id());
        let bus = connection::Builder::session()?
            .serve_at("/StatusNotifierItem", Icon)?
            .name(name.as_str())?
            .build()?;
        let register = || {
            // An error only means that this desktop has no tray now; it may get one later.
            if let Ok(watcher) = Proxy::new(&bus, WATCHER, "/StatusNotifierWatcher", WATCHER) {
                let _ = watcher.call_method("RegisterStatusNotifierItem", &(name.as_str(),));
            }
        };
        let changes = DBusProxy::new(&bus)?.receive_name_owner_changed()?;
        register();
        for change in changes {
            let change = change.args()?;
            if matches!(change.name(), BusName::WellKnown(n) if n.as_str() == WATCHER)
                && change.new_owner().is_some()
            {
                register(); // the desktop's panel was started anew
            }
        }
        Ok(())
    }
}
