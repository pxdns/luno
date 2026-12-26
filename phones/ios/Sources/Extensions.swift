/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import UIKit
import WebKit

/// Everything about extensions. uBlock Origin Lite, by uBlock Origin's own author, comes with luno: Apple
/// gives browsers no way to run the full one. Others are added from the Chrome Web Store.
@MainActor final class Extensions: NSObject, WKWebExtensionControllerDelegate {
    struct One: Codable, Equatable {
        let id: String
        var on = true
        var version = ""
    }

    static let ublock = "ublock-origin-lite"
    let controller: WKWebExtensionController
    private(set) var list: [One] = []
    private(set) var contexts: [String: WKWebExtensionContext] = [:]
    private(set) var problems: [String: String] = [:]
    private unowned let browser: Browser
    private var added = Date.distantPast

    init(_ browser: Browser) {
        self.browser = browser
        // The same number every time, so that extensions find their storage again.
        let settings = WKWebExtensionController.Configuration(identifier: UUID(uuidString: "6C756E6F-0000-4000-8000-657874656E73")!)
        settings.webViewConfiguration.applicationNameForUserAgent = "Chrome/146.0.0.0 " + Browser.kind // these are Chrome's extensions, and some ask which browser they are in
        controller = WKWebExtensionController(configuration: settings)
        super.init()
        WKWebExtension.MatchPattern.registerCustomURLScheme("chrome-extension")
        controller.delegate = self
        list = (try? JSONDecoder().decode([One].self, from: UserDefaults.standard.data(forKey: "extensions") ?? Data())) ?? []
        if !list.contains(where: { $0.id == Self.ublock }) { list.insert(One(id: Self.ublock), at: 0) }
    }

    private func save() {
        UserDefaults.standard.set(try? JSONEncoder().encode(list), forKey: "extensions")
        browser.changed()
    }

    private static func folder(_ id: String) -> URL {
        id == ublock ? Bundle.main.bundleURL.appending(path: "ublock") : URL.applicationSupportDirectory.appending(path: "Extensions/\(id)")
    }

    func start() async {
        for one in list where one.on { await load(one.id) }
        await updateIfDue()
    }

    private func load(_ id: String) async {
        do {
            let found = try await WKWebExtension(resourceBaseURL: Self.folder(id))
            try load(found, id)
        } catch { problems[id] = error.localizedDescription }
        browser.changed()
    }

    private func load(_ found: WKWebExtension, _ id: String) throws {
        let context = WKWebExtensionContext(for: found)
        context.uniqueIdentifier = id
        // Its pages have the address they have in Chrome: some extensions only trust their own panel there.
        if id != Self.ublock, let address = URL(string: "chrome-extension://\(id)/") { context.baseURL = address }
        context.isInspectable = true
        // What it needs was agreed to when it was added. Optional things are asked for when it wants them.
        for permission in found.requestedPermissions { context.setPermissionStatus(.grantedExplicitly, for: permission) }
        for pattern in found.allRequestedMatchPatterns { context.setPermissionStatus(.grantedExplicitly, for: pattern) }
        if id == Self.ublock { context.setPermissionStatus(.grantedExplicitly, for: WKWebExtension.MatchPattern.allURLs()) }
        try controller.load(context)
        contexts[id] = context
        problems[id] = nil
        if let at = list.firstIndex(where: { $0.id == id }) { list[at].version = found.version ?? "" }
        Task { do { try await context.loadBackgroundContent() } catch { problems[id] = error.localizedDescription; browser.changed() } }
    }

    // ---- Adding, updating, removing

    func add(_ id: String) async throws {
        let ready = FileManager.default.temporaryDirectory.appending(path: "luno-\(id)")
        defer { try? FileManager.default.removeItem(at: ready) }
        try await Self.fetch(id, into: ready)
        let found = try await WKWebExtension(resourceBaseURL: ready)
        let name = found.displayName ?? "this extension"
        guard await browser.ask("Add \(name)?", Self.wants(found.requestedPermissions, found.allRequestedMatchPatterns), yes: "Add") else { return }
        try Self.keep(ready, id)
        unload(id)
        list.removeAll { $0.id == id }
        list.append(One(id: id))
        added = Date()
        try load(await WKWebExtension(resourceBaseURL: Self.folder(id)), id)
        Sounds.play(.added)
        save()
    }

    private nonisolated static func fetch(_ id: String, into folder: URL) async throws {
        try ChromePackage.unpack(ChromePackage.open(await ChromePackage.download(id), id: id), into: folder)
    }

    private static func keep(_ ready: URL, _ id: String) throws {
        let home = folder(id)
        try FileManager.default.createDirectory(at: home.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: home)
        try FileManager.default.moveItem(at: ready, to: home)
    }

    private func unload(_ id: String) {
        if let context = contexts.removeValue(forKey: id) { try? controller.unload(context) }
    }

    func turn(_ id: String, on: Bool) async {
        guard let at = list.firstIndex(where: { $0.id == id }), list[at].on != on else { return }
        list[at].on = on
        if on { await load(id) } else { unload(id) }
        save()
    }

    func remove(_ id: String) {
        guard id != Self.ublock else { return }
        unload(id)
        list.removeAll { $0.id == id }
        try? FileManager.default.removeItem(at: Self.folder(id))
        Sounds.play(.removed)
        save()
    }

    /// Once a day, fetches newer versions. One that asks for more permissions is left for the user to add again.
    private func updateIfDue() async {
        let last = UserDefaults.standard.double(forKey: "extensions-checked"), now = Date().timeIntervalSince1970
        guard now - last > 24 * 60 * 60 else { return }
        UserDefaults.standard.set(now, forKey: "extensions-checked")
        for one in list where one.id != Self.ublock && one.on {
            let ready = FileManager.default.temporaryDirectory.appending(path: "luno-\(one.id)")
            defer { try? FileManager.default.removeItem(at: ready) }
            guard let old = contexts[one.id]?.webExtension, (try? await Self.fetch(one.id, into: ready)) != nil,
                  let new = try? await WKWebExtension(resourceBaseURL: ready), let version = new.version,
                  version.compare(old.version ?? "", options: .numeric) == .orderedDescending,
                  new.requestedPermissions.isSubset(of: old.requestedPermissions),
                  new.allRequestedMatchPatterns.isSubset(of: old.allRequestedMatchPatterns), (try? Self.keep(ready, one.id)) != nil else { continue }
            unload(one.id)
            await load(one.id)
        }
        save()
    }

    // ---- What the engine asks

    static func wants(_ permissions: Set<WKWebExtension.Permission>, _ places: Set<WKWebExtension.MatchPattern>) -> String {
        var lines = permissions.map(\.rawValue).sorted()
        if places.contains(where: \.matchesAllHosts) { lines.append("read and change what is on every website") } else if !places.isEmpty {
            lines.append("read and change what is on " + places.compactMap(\.host).sorted().joined(separator: ", "))
        }
        return lines.isEmpty ? "It asks for nothing special." : "It wants to use:\n" + lines.joined(separator: "\n")
    }

    func webExtensionController(_: WKWebExtensionController, openWindowsFor _: WKWebExtensionContext) -> [any WKWebExtensionWindow] { [browser] }
    func webExtensionController(_: WKWebExtensionController, focusedWindowFor _: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { browser }

    func webExtensionController(_: WKWebExtensionController, openNewTabUsing wish: WKWebExtension.TabConfiguration, for context: WKWebExtensionContext) async throws -> (any WKWebExtensionTab)? {
        // Many open a page about themselves as soon as they are added. It waits among the tabs.
        browser.openTab(wish.url, show: wish.shouldBeActive && -added.timeIntervalSinceNow > 20, in: ["webkit-extension", "chrome-extension"].contains(wish.url?.scheme) ? context : nil)
    }

    func webExtensionController(_: WKWebExtensionController, openOptionsPageFor context: WKWebExtensionContext) async throws { openOptions(context) }

    func webExtensionController(_: WKWebExtensionController, promptForPermissions wanted: Set<WKWebExtension.Permission>, in _: (any WKWebExtensionTab)?, for context: WKWebExtensionContext) async -> (Set<WKWebExtension.Permission>, Date?) {
        (await allow(context, Self.wants(wanted, [])) ? wanted : [], nil)
    }

    func webExtensionController(_: WKWebExtensionController, promptForPermissionMatchPatterns wanted: Set<WKWebExtension.MatchPattern>, in _: (any WKWebExtensionTab)?, for context: WKWebExtensionContext) async -> (Set<WKWebExtension.MatchPattern>, Date?) {
        (await allow(context, Self.wants([], wanted)) ? wanted : [], nil)
    }

    func webExtensionController(_: WKWebExtensionController, promptForPermissionToAccess wanted: Set<URL>, in _: (any WKWebExtensionTab)?, for context: WKWebExtensionContext) async -> (Set<URL>, Date?) {
        (await allow(context, "It wants to read and change " + Set(wanted.compactMap { $0.host() }).sorted().joined(separator: ", ") + ".") ? wanted : [], nil)
    }

    private func allow(_ context: WKWebExtensionContext, _ text: String) async -> Bool {
        await browser.ask("Allow this for \(context.webExtension.displayName ?? "the extension")?", text, yes: "Allow")
    }

    func webExtensionController(_: WKWebExtensionController, presentActionPopup action: WKWebExtension.Action, for context: WKWebExtensionContext) async throws {
        if let popup = action.popupViewController { browser.showPopup(popup) }
    }

    func webExtensionController(_: WKWebExtensionController, didUpdate _: WKWebExtension.Action, forExtensionContext _: WKWebExtensionContext) { browser.changed() }

    // ---- Used by the list of extensions

    func press(_ id: String) {
        guard let context = contexts[id] else { return }
        Task {
            // The background sleeps when it has nothing to do, and a panel's first question to a sleeping one gets lost.
            try? await context.loadBackgroundContent()
            context.performAction(for: browser.current)
        }
    }

    func openOptions(_ context: WKWebExtensionContext) {
        if let page = context.optionsPageURL { browser.openTab(page, show: true, in: context) }
    }
}
