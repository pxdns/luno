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

    /// Runs a script in a page, but never waits longer than 15 seconds for its answer.
    private func ask(_ script: String, in web: WKWebView? = nil) async -> String {
        guard let web = web ?? luno.current?.web else { return "no page" }
        return await withCheckedContinuation { answer in
            var open = true
            let end = { (text: String) in if open { open = false; answer.resume(returning: text) } }
            web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { found in
                switch found {
                case .success(let value): end(value as? String ?? "nothing")
                case .failure(let error): end("error: \((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error.localizedDescription)")
                }
            }
            Task { try? await Task.sleep(for: .seconds(15)); end("no answer") }
        }
    }

    private func fetch(_ address: String) async -> String {
        await ask("return await fetch('\(address)', { mode: 'no-cors', cache: 'no-store' }).then(() => 'loads', () => 'blocked')")
    }

    private func open(_ address: String) async {
        luno.openTab(URL(string: address)!, show: true)
        await until("\(address) opens", 90) { await self.ask("return document.readyState") == "complete" }
    }

    private func add(_ id: String, _ name: String) async {
        luno.openTab(URL(string: "https://chromewebstore.google.com/detail/\(id)")!, show: true)
        try? await Task.sleep(for: .seconds(8))
        await picture("store-\(name)")
        luno.perform(NSSelectorFromString("addThis"))
        await until("\(name) is added from the Chrome Web Store", 90) { self.luno.extensions.contexts[id] != nil }
        await until("\(name) starts", 60) { self.luno.extensions.contexts[id]?.webExtension.hasBackgroundContent == true && self.luno.extensions.problems[id] == nil }
    }

    /// Opens an extension's panel, which must show some of these words.
    private func popup(_ id: String, _ name: String, _ words: String) async {
        luno.extensions.press(id)
        await until("\(name)'s panel opens", 90) { self.luno.presentedViewController != nil }
        let web = luno.extensions.contexts[id]?.action(for: luno.current)?.popupWebView
        await until("\(name)'s panel shows \(words)", 60) { await self.ask("return document.body?.innerText ?? ''", in: web).localizedCaseInsensitiveContains(words) }
        Self.say("panel text: " + (await ask("return (document.body?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 200)", in: web)))
        for part in ["lunoSeen", "lunoPanel"] {
            let seen = await ask("const b = globalThis.browser ?? chrome, seen = (await b.storage.local.get('\(part)')).\(part); return seen ? [part_, seen.at, ...seen.lines, 'WAITING:', ...seen.open].join('\\n') : 'nothing'".replacingOccurrences(of: "part_", with: "'\(part)'"), in: web)
            for line in seen.split(separator: "\n") { Self.say("  " + line) }
        }
        Self.say("inside: " + (await ask("const b = globalThis.browser ?? chrome; return JSON.stringify({ tabs: (await b.tabs.query({})).map(t => [t.id, t.active, t.windowId, (t.url ?? '').slice(0, 40)]), current: (await b.tabs.query({ active: true, currentWindow: true })).length })", in: web)))
        Self.say("page: " + (await ask("return document.body?.className + ' ' + navigator.userAgent + ' ' + location.origin", in: web)))
        if id == Extensions.ublock { Self.say("answer: " + (await ask("const b = globalThis.browser ?? chrome; return JSON.stringify(await Promise.race([b.runtime.sendMessage({ what: 'popupPanelData', origin: 'https://example.com', hostname: 'example.com' }).then(r => r ?? 'nothing', e => 'error ' + e), new Promise(r => setTimeout(r, 8000, 'silence'))])).slice(0, 300)", in: web))) }
        Self.say("errors: \(luno.extensions.contexts[id]?.errors.map(\.localizedDescription) ?? [])")
        await picture("panel-\(name)")
        luno.dismiss(animated: false)
        try? await Task.sleep(for: .seconds(1))
    }

    /// Each part starts with a fresh luno: `luno.app ublock`, `dark`, `vault` or `monkey`.
    func run() async {
        let part = CommandLine.arguments.last ?? ""
        Self.say("iOS \(UIDevice.current.systemVersion), part \(part)")
        await until("uBlock Origin Lite is there") { self.luno.extensions.contexts[Extensions.ublock] != nil }
        await until("a new tab shows the sky") { self.luno.current?.empty == true }
        switch part {
        case "ublock": await ublock()
        case "dark":
            let id = "eimadpbcbfnmbkopoojfekhnkhdbieeh"
            await add(id, "Dark Reader")
            await open("https://example.com/?dark")
            await until("Dark Reader darkens the page") { await self.ask("return String(!!document.querySelector('.darkreader'))") == "true" }
            await picture("dark")
            await popup(id, "Dark Reader", "example.com")
        case "vault":
            let id = "nngceckbapebfimnlniiiahkandclblb"
            await add(id, "Bitwarden")
            await popup(id, "Bitwarden", "bitwarden") // its welcome or how to make it the password manager: it picks one
        case "monkey":
            let id = "dhdgffkkebhmkfjojejmpbldmpobfkfo"
            await add(id, "Tampermonkey")
            await popup(id, "Tampermonkey", "script")
            luno.showExtensions(); await picture("extensions"); luno.dismiss(animated: false)
            try? await Task.sleep(for: .seconds(1))
            luno.showTabs(); await picture("tabs"); luno.dismiss(animated: false)
            luno.extensions.remove(id)
            await until("an extension can be removed") { self.luno.extensions.contexts[id] == nil && !self.luno.extensions.list.contains { $0.id == id } }
        default: failed += 1; Self.say("FAIL - there is no part called \(part)")
        }
        Self.say(failed == 0 ? "DONE: all passed" : "DONE: \(failed) failed")
        exit(0)
    }

    private func ublock() async {
        await picture("newtab")
        await until("every sound is there") { Sounds.ready == Sounds.Name.allCases.count }
        await open("https://example.com/")
        await until("ads are blocked", 120) { await self.fetch("https://ib.adnxs.com/robots.txt") == "blocked" }
        await until("trackers are blocked", 30) { await self.fetch("https://bat.bing.com/robots.txt") == "blocked" }
        await until("everything else loads", 60) { await self.fetch("https://example.com/") == "loads" }
        await popup(Extensions.ublock, "uBlock Origin Lite", "example.com")
        await luno.extensions.turn(Extensions.ublock, on: false)
        await open("https://example.com/?off")
        await until("without uBlock Origin Lite the same ad loads", 30) { await self.fetch("https://ib.adnxs.com/robots.txt") == "loads" }
        await luno.extensions.turn(Extensions.ublock, on: true)
        await open("https://example.com/?on")
        await until("turned on again, it blocks again", 120) { await self.fetch("https://ib.adnxs.com/robots.txt") == "blocked" }
    }
}
#endif
