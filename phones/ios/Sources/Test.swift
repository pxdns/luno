/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

#if TEST
import UIKit
import WebKit

/// Uses luno on a simulated iPhone with the real extensions from the real store, and says what it saw.
@MainActor final class Test {
    private let luno: Browser
    private var failed = 0
    init(_ luno: Browser) { self.luno = luno }

    static func say(_ text: String) { print("LUNO " + text); fflush(stdout) }

    private func until(_ what: String, _ seconds: Double = 60, _ true_: () async -> Bool) async {
        let start = Date()
        while -start.timeIntervalSinceNow < seconds {
            if await true_() { Self.say("ok - \(what) (\(Int(-start.timeIntervalSinceNow)) s)"); return }
            try? await Task.sleep(for: .milliseconds(500))
        }
        failed += 1
        Self.say("FAIL - \(what); problems: \(luno.extensions.problems), page: \(luno.current?.web.url?.absoluteString ?? "none")")
        await picture("failed-\(failed)")
    }

    private func picture(_ name: String) async {
        try? await Task.sleep(for: .seconds(2))
        guard let window = luno.view.window else { return }
        let shot = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try? shot.pngData()?.write(to: URL.documentsDirectory.appending(path: name + ".png"))
    }

    private func ask(_ script: String) async -> String { (try? await luno.current?.web.callAsyncJavaScript(script, contentWorld: .page)) as? String ?? "no answer" }

    private func loads(_ address: String) async -> Bool {
        await ask("return await fetch('\(address)', { mode: 'no-cors', cache: 'no-store' }).then(() => 'loads', () => 'blocked')") == "loads"
    }

    private func open(_ address: String) async {
        luno.openTab(URL(string: address)!, show: true)
        await until("\(address) opens") { await self.ask("return document.readyState") == "complete" }
    }

    private func add(_ id: String, _ name: String) async {
        luno.openTab(URL(string: "https://chromewebstore.google.com/detail/\(id)")!, show: true)
        try? await Task.sleep(for: .seconds(8))
        await picture("store-\(name)")
        luno.perform(NSSelectorFromString("addThis"))
        await until("\(name) is added from the Chrome Web Store", 90) { self.luno.extensions.contexts[id] != nil }
        await until("\(name) starts", 60) { self.luno.extensions.contexts[id]?.webExtension.hasBackgroundContent == true && self.luno.extensions.problems[id] == nil }
    }

    private func popup(_ id: String, _ name: String) async {
        luno.extensions.press(id)
        await until("\(name)'s panel opens") { self.luno.presentedViewController != nil }
        try? await Task.sleep(for: .seconds(8))
        await picture("panel-\(name)")
        let words = try? await luno.extensions.contexts[id]?.action(for: luno.current)?.popupWebView?.evaluateJavaScript("document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160)")
        Self.say("\(name)'s panel says: \(words ?? "nothing")")
        luno.dismiss(animated: false)
        try? await Task.sleep(for: .seconds(1))
    }

    func run() async {
        Self.say("iOS \(UIDevice.current.systemVersion)")
        await until("uBlock Origin Lite is there") { self.luno.extensions.contexts[Extensions.ublock] != nil }
        await until("a new tab shows the sky") { self.luno.current?.empty == true }
        await picture("newtab")
        await until("every sound is there") { Sounds.ready == Sounds.Name.allCases.count }
        await open("https://example.com/")
        await until("ads are blocked", 120) { !(await self.loads("https://securepubads.g.doubleclick.net/tag/js/gpt.js")) }
        await until("trackers are blocked", 30) { !(await self.loads("https://www.google-analytics.com/analytics.js")) }
        await until("everything else loads", 20) { await self.loads("https://example.com/") }
        await luno.extensions.turn(Extensions.ublock, on: false)
        await open("https://example.com/?off")
        await until("without uBlock Origin Lite the same ad loads", 30) { await self.loads("https://securepubads.g.doubleclick.net/tag/js/gpt.js") }
        await luno.extensions.turn(Extensions.ublock, on: true)
        await popup(Extensions.ublock, "uBlock Origin Lite")

        let dark = "eimadpbcbfnmbkopoojfekhnkhdbieeh", vault = "nngceckbapebfimnlniiiahkandclblb", monkey = "dhdgffkkebhmkfjojejmpbldmpobfkfo"
        await add(dark, "Dark Reader")
        await open("https://example.com/?dark")
        await until("Dark Reader darkens the page") { await self.ask("return String(!!document.querySelector('.darkreader'))") == "true" }
        await picture("dark")
        await popup(dark, "Dark Reader")
        await add(vault, "Bitwarden")
        await popup(vault, "Bitwarden")
        await add(monkey, "Tampermonkey")
        await popup(monkey, "Tampermonkey")
        luno.showExtensions(); await picture("extensions"); luno.dismiss(animated: false)
        try? await Task.sleep(for: .seconds(1))
        luno.showTabs(); await picture("tabs"); luno.dismiss(animated: false)
        luno.extensions.remove(monkey)
        await until("an extension can be removed") { self.luno.extensions.contexts[monkey] == nil && !self.luno.extensions.list.contains { $0.id == monkey } }
        Self.say(failed == 0 ? "DONE: all passed" : "DONE: \(failed) failed")
        exit(0)
    }
}
#endif
