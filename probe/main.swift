import UIKit
import WebKit

func say(_ s: String) { print("PROBE \(s)"); fflush(stdout) }

@MainActor final class Tab: NSObject, WKWebExtensionTab {
    let web: WKWebView; weak var win: Win?
    init(_ web: WKWebView) { self.web = web }
    func webView(for context: WKWebExtensionContext) -> WKWebView? { web }
    func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { win }
    func isSelected(for context: WKWebExtensionContext) -> Bool { true }
}
@MainActor final class Win: NSObject, WKWebExtensionWindow {
    var list: [Tab] = []
    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { list }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { list.first }
    func windowType(for context: WKWebExtensionContext) -> WKWebExtension.WindowType { .normal }
}
@MainActor final class Boss: NSObject, WKWebExtensionControllerDelegate {
    let win = Win()
    func webExtensionController(_ c: WKWebExtensionController, openWindowsFor x: WKWebExtensionContext) -> [any WKWebExtensionWindow] { [win] }
    func webExtensionController(_ c: WKWebExtensionController, focusedWindowFor x: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { win }
}

let TEST = """
const tries = {plain:'https://example.com/', doubleclick:'https://securepubads.g.doubleclick.net/tag/js/gpt.js', analytics:'https://www.google-analytics.com/analytics.js'};
const out = {};
for (const [k,u] of Object.entries(tries)) { try { await fetch(u,{mode:'no-cors',cache:'no-store'}); out[k]='loads'; } catch(e) { out[k]='blocked'; } }
out.darkreader = !!document.querySelector('.darkreader');
out.bg = getComputedStyle(document.documentElement).backgroundColor;
return JSON.stringify(out);
"""

@MainActor func run() async {
    say("iOS \(UIDevice.current.systemVersion)")
    let folder = Bundle.main.bundleURL.appendingPathComponent("ext")
    let names = [CommandLine.arguments.last!]
    for name in names {
        say("=== \(name)")
        let boss = Boss(), controller = WKWebExtensionController(configuration: .nonPersistent())
        controller.delegate = boss
        var context: WKWebExtensionContext?
        if name != "none" {
            do {
                let ext = try await WKWebExtension(resourceBaseURL: folder.appendingPathComponent(name))
                say("manifest v\(ext.manifestVersion) \(ext.displayName ?? "?") errors=\(ext.errors.map { $0.localizedDescription })")
                let x = WKWebExtensionContext(for: ext); x.isInspectable = true
                for p in ext.requestedPermissions.union(ext.optionalPermissions) { x.setPermissionStatus(.grantedExplicitly, for: p) }
                for m in ext.allRequestedMatchPatterns { x.setPermissionStatus(.grantedExplicitly, for: m) }
                x.setPermissionStatus(.grantedExplicitly, for: try WKWebExtension.MatchPattern(string: "<all_urls>"))
                try controller.load(x); context = x
                if ext.hasBackgroundContent { do { let t = Date(); try await x.loadBackgroundContent(); say("background ok after \(Int(-t.timeIntervalSinceNow)) s") } catch { say("background FAILED \(error)") } }
            } catch { say("load FAILED \(error)"); continue }
        }
        let config = WKWebViewConfiguration(); config.webExtensionController = controller; config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 700), configuration: config)
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first?.addSubview(web)
        let tab = Tab(web); tab.win = boss.win; boss.win.list = [tab]
        controller.didOpenWindow(boss.win); controller.didOpenTab(tab); controller.didActivateTab(tab, previousActiveTab: nil); controller.didFocusWindow(boss.win)
        try? await Task.sleep(for: .seconds(name == "none" ? 1 : 12))
        for turn in 1...(name.hasPrefix("ubo") ? 6 : 2) {
            web.load(URLRequest(url: URL(string: "https://example.com/?\(turn)")!))
            try? await Task.sleep(for: .seconds(6))
            do { say("page \(turn) \(try await web.callAsyncJavaScript(TEST, contentWorld: .page) ?? "nil")") } catch { say("page FAILED \(error)") }
        }
        if let x = context {
            say("context errors=\(x.errors.map { $0.localizedDescription })")
            if let bar = x.action(for: tab) {
                say("action popup=\(bar.presentsPopup) label=\(bar.label) badge=\(bar.badgeText)")
                if let pop = bar.popupWebView {
                    try? await Task.sleep(for: .seconds(4))
                    say("popup \(String(describing: try? await pop.evaluateJavaScript("document.title+' | '+document.body.innerText.replace(/\\s+/g,' ').slice(0,200)")))")
                    say("api \(String(describing: try? await pop.evaluateJavaScript("JSON.stringify(Object.keys(globalThis.chrome||browser))")))")
                    say("rules \(String(describing: try? await pop.callAsyncJavaScript("const d=(globalThis.browser||chrome).declarativeNetRequest; return JSON.stringify(d ? await d.getEnabledRulesets() : null)", contentWorld: .page)))")
                    say("webRequest \(String(describing: try? await pop.evaluateJavaScript("JSON.stringify(Object.keys((globalThis.chrome||browser).webRequest||{}))")))")
                }
            }
            try? controller.unload(x)
        }
        web.removeFromSuperview()
    }
    say("DONE"); exit(0)
}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ s: UIScene, willConnectTo _: UISceneSession, options _: UIScene.ConnectionOptions) {
        window = UIWindow(windowScene: s as! UIWindowScene); window!.rootViewController = UIViewController(); window!.makeKeyAndVisible()
        Task { @MainActor in await run() }
    }
}
final class App: UIResponder, UIApplicationDelegate {
    func application(_: UIApplication, configurationForConnecting s: UISceneSession, options _: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: s.role); c.delegateClass = Scene.self; return c
    }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(App.self))
