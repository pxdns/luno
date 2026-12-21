//! `luno-desktop`: luno in native windows.
//!
//! Three windows share the pages served by a private `luno shell` process:
//! * the browser window,
//! * the Island: a borderless window fused to the top edge of the *screen* (over the notch on a
//!   MacBook, measured from AppKit rather than guessed),
//! * the clipboard history, a popup hanging from the menu-bar / tray icon.
//!
//! The windows only ever load the shell's own loopback origin; pages talk back through a handful
//! of fixed one-line messages (see `message`).
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod geometry;
#[cfg(target_os = "macos")]
mod mac;
mod server;

use geometry::{Notch, Screen, by_tray, parse_size, top_centre};
use server::Server;
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopWindowTarget};
use tao::window::{Window, WindowBuilder};
use tray_icon::menu::{Menu, MenuEvent, MenuItem};
use tray_icon::{Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use wry::{WebContext, WebView, WebViewBuilder};

const ISLAND: &str = "luno Island";
const CLIP: (f64, f64) = (396.0, 520.0);

#[derive(Debug, Clone, PartialEq)]
enum Msg {
    IslandSize(f64, f64),
    IslandToggle,
    ClipToggle,
    ClipHide,
    /// Tray icon clicked; its rectangle in physical pixels.
    Tray(f64, f64, f64, f64),
    Show,
    Quit,
}

/// The complete set of messages a page may send.
fn message(s: &str) -> Option<Msg> {
    match s {
        "island-toggle" => Some(Msg::IslandToggle),
        "clip-toggle" => Some(Msg::ClipToggle),
        "clip-hide" => Some(Msg::ClipHide),
        "show" => Some(Msg::Show),
        _ => parse_size(s).map(|(w, h)| Msg::IslandSize(w, h)),
    }
}

/// A 36 px clipboard glyph, drawn here so there is no image decoder to ship.
fn glyph() -> Vec<u8> {
    let n = 36i32;
    let inside = |x: i32, y: i32, (l, t, r, b, rad): (i32, i32, i32, i32, i32)| {
        let (cx, cy) = (x.clamp(l + rad, r - rad), y.clamp(t + rad, b - rad));
        x >= l && x <= r && y >= t && y <= b && (x - cx).pow(2) + (y - cy).pow(2) <= rad * rad
    };
    (0..n * n)
        .flat_map(|i| {
            let (x, y) = (i % n, i / n);
            let board = inside(x, y, (6, 5, 29, 33, 5)) && !inside(x, y, (9, 8, 26, 30, 3));
            let clip = inside(x, y, (12, 2, 23, 10, 3));
            let text = (12..=23).contains(&x)
                && ((16..=18).contains(&y) || ((22..=24).contains(&y) && x <= 19));
            // Mid grey-white reads on dark and light trays; macOS recolours it (template image).
            [150, 154, 165, if board || clip || text { 255 } else { 0 }]
        })
        .collect()
}

fn tray(proxy: &tao::event_loop::EventLoopProxy<Msg>) -> Result<TrayIcon, String> {
    let menu = Menu::new();
    let items = [
        ("clip", "Clipboard history"),
        ("island", "Show or hide Island"),
        ("show", "Open luno"),
        ("quit", "Quit luno"),
    ];
    for (id, label) in items {
        menu.append(&MenuItem::with_id(id, label, true, None))
            .map_err(|e| e.to_string())?;
    }
    let p = proxy.clone();
    MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |e: MenuEvent| {
        let m = match e.id.0.as_str() {
            "clip" => Msg::ClipToggle,
            "island" => Msg::IslandToggle,
            "show" => Msg::Show,
            "quit" => Msg::Quit,
            _ => return,
        };
        let _ = p.send_event(m);
    })));
    let p = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |e: TrayIconEvent| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            rect,
            ..
        } = e
        {
            let _ = p.send_event(Msg::Tray(
                rect.position.x,
                rect.position.y,
                f64::from(rect.size.width),
                f64::from(rect.size.height),
            ));
        }
    }));
    let icon = Icon::from_rgba(glyph(), 36, 36).map_err(|e| e.to_string())?;
    let b = TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(false)
        .with_tooltip("luno: clipboard history");
    #[cfg(target_os = "macos")]
    let b = b.with_icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let b = b.with_icon(icon);
    b.build().map_err(|e| e.to_string())
}

fn screen(w: &Window) -> Option<(Screen, f64)> {
    let m = w
        .primary_monitor()
        .or_else(|| w.available_monitors().next())?;
    let k = m.scale_factor();
    let (p, s) = (
        m.position().to_logical::<f64>(k),
        m.size().to_logical::<f64>(k),
    );
    Some((
        Screen {
            x: p.x,
            y: p.y,
            w: s.width,
            h: s.height,
        },
        k,
    ))
}

/// Where the web views keep their data: with the given `--config`, else the user's own data folder.
/// (WebView2 would otherwise try to write next to the program, which fails once it is installed.)
fn data_dir(args: &[String]) -> Option<std::path::PathBuf> {
    let env = |k| {
        std::env::var_os(k)
            .filter(|v| !v.is_empty())
            .map(std::path::PathBuf::from)
    };
    if let Some(c) = args
        .iter()
        .position(|a| a == "--config")
        .and_then(|i| args.get(i + 1))
    {
        return Some(std::path::Path::new(c).join("webview"));
    }
    if cfg!(windows) {
        return env("LOCALAPPDATA").map(|d| d.join("luno").join("webview"));
    }
    env("XDG_DATA_HOME")
        .or_else(|| env("HOME").map(|h| h.join(".local/share")))
        .map(|d| d.join("luno/webview"))
}

struct Pane {
    view: WebView,
    window: Window,
}

fn pane(
    window: Window,
    server: &Server,
    path: &str,
    transparent: bool,
    web: &mut WebContext,
    proxy: &tao::event_loop::EventLoopProxy<Msg>,
) -> Result<Pane, String> {
    let (origin, p) = (format!("{}/", server.origin), proxy.clone());
    let b = WebViewBuilder::new_with_web_context(web)
        .with_url(format!("{}{path}t={}", server.origin, server.token))
        .with_initialization_script("window.LUNO_NATIVE = true;")
        .with_transparent(transparent)
        .with_accept_first_mouse(true)
        .with_autoplay(true)
        // Only luno's own pages: a link can never turn one of these windows into a web page.
        .with_navigation_handler(move |u| u.starts_with(&origin))
        .with_ipc_handler(move |r| {
            if let Some(m) = message(r.body()) {
                let _ = p.send_event(m);
            }
        });
    #[cfg(not(target_os = "linux"))]
    let view = b.build(&window);
    #[cfg(target_os = "linux")]
    let view = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        b.build_gtk(window.default_vbox().ok_or("no GTK container")?)
    };
    Ok(Pane {
        view: view.map_err(|e| e.to_string())?,
        window,
    })
}

fn floating(
    title: &str,
    size: (f64, f64),
    target: &EventLoopWindowTarget<Msg>,
) -> Result<Window, String> {
    #[allow(unused_mut)]
    let mut b = WindowBuilder::new()
        .with_title(title)
        .with_inner_size(LogicalSize::new(size.0, size.1))
        .with_decorations(false)
        .with_transparent(true)
        .with_always_on_top(true)
        // Clicking the Island must never take the keyboard away from what you are typing in.
        .with_focusable(title != ISLAND)
        .with_visible_on_all_workspaces(true)
        .with_visible(false);
    #[cfg(target_os = "macos")]
    {
        use tao::platform::macos::WindowBuilderExtMacOS;
        b = b.with_has_shadow(false);
    }
    #[cfg(target_os = "linux")]
    {
        use tao::platform::unix::WindowBuilderExtUnix;
        b = b.with_skip_taskbar(true);
    }
    #[cfg(windows)]
    {
        use tao::platform::windows::WindowBuilderExtWindows;
        b = b.with_skip_taskbar(true).with_undecorated_shadow(false);
    }
    b.build(target).map_err(|e| e.to_string())
}

struct App {
    main: Pane,
    island: Pane,
    clip: Pane,
    size: (f64, f64),
    tray: Option<TrayIcon>,
    /// When the popup last closed by losing focus: the click that did it must not reopen it.
    blurred: Option<std::time::Instant>,
    _web: WebContext,
    _server: Server,
}

impl App {
    fn new(
        server: Server,
        mut web: WebContext,
        target: &EventLoopWindowTarget<Msg>,
        proxy: &tao::event_loop::EventLoopProxy<Msg>,
    ) -> Result<App, String> {
        let window = WindowBuilder::new()
            .with_title("luno")
            .with_inner_size(LogicalSize::new(1280.0, 820.0))
            .with_min_inner_size(LogicalSize::new(480.0, 360.0))
            .build(target)
            .map_err(|e| e.to_string())?;
        let main = pane(window, &server, "/?", false, &mut web, proxy)?;

        #[cfg(target_os = "macos")]
        let notch: Option<Notch> = mac::notch();
        #[cfg(not(target_os = "macos"))]
        let notch: Option<Notch> = None;
        let size = notch.map_or((92.0, 12.0), |n| (n.w, n.h));
        let q = notch.map_or(String::new(), |n| format!("nw={}&nh={}&", n.w, n.h));
        let island = pane(
            floating(ISLAND, size, target)?,
            &server,
            &format!("/native?view=island&{q}"),
            true,
            &mut web,
            proxy,
        )?;
        let clip = pane(
            floating("luno Clipboard", CLIP, target)?,
            &server,
            "/native?view=clip&",
            true,
            &mut web,
            proxy,
        )?;
        #[cfg(target_os = "macos")]
        for t in [ISLAND, "luno Clipboard"] {
            mac::float_over_menu_bar(t);
        }
        let tray = tray(proxy)
            .map_err(|e| {
                eprintln!("luno-desktop: no tray icon ({e}); use the Island's Clipboard button")
            })
            .ok();
        let app = App {
            main,
            island,
            clip,
            size,
            tray,
            blurred: None,
            _web: web,
            _server: server,
        };
        app.place_island();
        app.island.window.set_visible(true);
        app.place_island(); // some window managers only honour a position once the window is mapped
        Ok(app)
    }

    fn place_island(&self) {
        if let Some((s, _)) = screen(&self.island.window) {
            let (x, y) = top_centre(s, self.size.0);
            self.island
                .window
                .set_inner_size(LogicalSize::new(self.size.0, self.size.1));
            self.island
                .window
                .set_outer_position(LogicalPosition::new(x, y));
        }
    }

    fn toggle_clip(&self, icon: Option<(f64, f64, f64, f64)>) {
        let w = &self.clip.window;
        if w.is_visible() {
            return self.hide_clip();
        }
        if self.blurred.is_some_and(|t| t.elapsed().as_millis() < 300) {
            return;
        }
        if let Some((s, k)) = screen(w) {
            let (x, y) = match icon {
                // KSNI reports an empty rectangle on some desktops: treat that as unknown.
                Some((x, y, iw, ih)) if iw > 0.0 && ih > 0.0 => {
                    by_tray(s, (x / k, y / k, iw / k, ih / k), CLIP.0, CLIP.1)
                }
                _ => {
                    let (x, y) = top_centre(s, CLIP.0);
                    (x, y + self.size.1.min(60.0) + 6.0)
                }
            };
            let pos = LogicalPosition::new(x, y);
            w.set_outer_position(pos);
            show_focused(w);
            w.set_outer_position(pos);
        }
        let _ = self.clip.view.focus();
        let _ = self.clip.view.evaluate_script("Island.nativeShow()");
    }

    fn hide_clip(&self) {
        self.clip.window.set_visible(false);
    }

    fn show_main(&self) {
        self.main.window.set_visible(true);
        self.main.window.set_minimized(false);
        self.main.window.set_focus();
    }
}

/// Shows a window and gives it the keyboard.
#[cfg(not(target_os = "linux"))]
fn show_focused(w: &Window) {
    w.set_visible(true);
    w.set_focus();
}

/// Window managers refuse focus requests that carry no timestamp ("focus stealing prevention"), so
/// ask with the X server's current time: the user has just clicked for this window.
#[cfg(target_os = "linux")]
fn show_focused(w: &Window) {
    use gtk::prelude::*;
    use tao::platform::unix::WindowExtUnix;
    let g = w.gtk_window();
    g.show_all();
    match g
        .window()
        .and_then(|x| x.downcast::<gdkx11::X11Window>().ok())
    {
        Some(x) => g.present_with_time(gdkx11::x11_get_server_time(&x)),
        None => g.present(),
    }
}

/// Wayland does not let an app choose where its windows go, so the Island could not sit at the top
/// of the screen. Under Wayland, restart on XWayland when it is available.
#[cfg(target_os = "linux")]
fn prefer_x11() {
    use std::os::unix::process::CommandExt;
    let set = |k| std::env::var_os(k).is_some_and(|v: std::ffi::OsString| !v.is_empty());
    if set("WAYLAND_DISPLAY")
        && set("DISPLAY")
        && !set("GDK_BACKEND")
        && let Ok(exe) = std::env::current_exe()
    {
        let e = std::process::Command::new(exe)
            .args(std::env::args_os().skip(1))
            .env("GDK_BACKEND", "x11")
            .exec();
        eprintln!("luno-desktop: could not switch to XWayland: {e}");
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args
        .first()
        .is_some_and(|a| a == "--version" || a == "version")
    {
        return println!("luno-desktop {}", env!("CARGO_PKG_VERSION"));
    }
    #[cfg(target_os = "linux")]
    prefer_x11();
    let mut server = match Server::start(&args) {
        Ok(s) => Some(s),
        Err(e) => {
            eprintln!("luno-desktop: {e}");
            std::process::exit(1);
        }
    };
    let data = data_dir(&args);
    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let mut app: Option<App> = None;
    event_loop.run(move |event, target, flow| {
        *flow = ControlFlow::Wait;
        if let Event::NewEvents(StartCause::Init) = event {
            let Some(s) = server.take() else { return };
            match App::new(s, WebContext::new(data.clone()), target, &proxy) {
                Ok(a) => app = Some(a),
                Err(e) => {
                    eprintln!("luno-desktop: {e}");
                    *flow = ControlFlow::ExitWithCode(1);
                }
            }
            return;
        }
        let Some(a) = app.as_mut() else { return };
        match event {
            Event::UserEvent(m) => match m {
                Msg::IslandSize(w, h) => {
                    a.size = (w, h);
                    a.place_island();
                }
                Msg::IslandToggle => {
                    let show = !a.island.window.is_visible();
                    a.island.window.set_visible(show);
                    if show {
                        a.place_island();
                    }
                }
                Msg::ClipToggle => a.toggle_clip(None),
                Msg::Tray(x, y, w, h) => a.toggle_clip(Some((x, y, w, h))),
                Msg::ClipHide => a.hide_clip(),
                Msg::Show => a.show_main(),
                Msg::Quit => {
                    app = None; // drops the server, which stops `luno shell`
                    *flow = ControlFlow::Exit;
                }
            },
            Event::WindowEvent {
                window_id, event, ..
            } => match event {
                WindowEvent::CloseRequested if window_id == a.main.window.id() => {
                    // With a tray icon the Island and clipboard keep running, as on macOS.
                    if a.tray.is_some() {
                        a.main.window.set_visible(false);
                    } else {
                        app = None;
                        *flow = ControlFlow::Exit;
                    }
                }
                WindowEvent::Focused(false)
                    if window_id == a.clip.window.id() && a.clip.window.is_visible() =>
                {
                    a.hide_clip();
                    a.blurred = Some(std::time::Instant::now());
                }
                WindowEvent::ScaleFactorChanged { .. } if window_id == a.island.window.id() => {
                    a.place_island()
                }
                _ => {}
            },
            #[cfg(target_os = "macos")]
            Event::Reopen { .. } => a.show_main(),
            Event::LoopDestroyed => app = None,
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pages_can_only_send_known_messages() {
        assert_eq!(message("clip-toggle"), Some(Msg::ClipToggle));
        assert_eq!(message("size 200 40"), Some(Msg::IslandSize(200.0, 40.0)));
        for bad in ["quit", "", "size 5000 5000", "eval x"] {
            assert_eq!(message(bad), None, "{bad}");
        }
    }
    #[test]
    fn glyph_is_a_36px_rgba_image() {
        let g = glyph();
        assert_eq!(g.len(), 36 * 36 * 4);
        let lit = g.chunks(4).filter(|p| p[3] > 0).count();
        assert!((200..900).contains(&lit), "{lit}");
    }
}
