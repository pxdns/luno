/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import UIKit
import WebKit

/// One page. A tab that shows an extension's own page needs that extension's kind of web view.
@MainActor final class Tab: NSObject, WKWebExtensionTab, WKNavigationDelegate, WKUIDelegate {
    let web: WKWebView
    unowned let browser: Browser
    private var watched: [NSKeyValueObservation] = []
    /// Nothing opened yet: the sky shows.
    var empty: Bool { web.url == nil || web.url?.absoluteString == "about:blank" }

    init(_ browser: Browser, _ wish: WKWebViewConfiguration) {
        self.browser = browser
        web = WKWebView(frame: .zero, configuration: wish)
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.isInspectable = true
        let told: (WKWebExtension.TabChangedProperties) -> Void = { [unowned self] what in
            browser.extensions.controller.didChangeTabProperties(what, for: self)
            browser.changed()
        }
        watched = [web.observe(\.url) { _, _ in MainActor.assumeIsolated { told(.URL) } },
                   web.observe(\.title) { _, _ in MainActor.assumeIsolated { told(.title) } },
                   web.observe(\.isLoading) { _, _ in MainActor.assumeIsolated { told(.loading) } },
                   web.observe(\.estimatedProgress) { _, _ in MainActor.assumeIsolated { browser.changed() } }]
    }

    func webView(for _: WKWebExtensionContext) -> WKWebView? { web }
    func window(for _: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { browser }
    func indexInWindow(for _: WKWebExtensionContext) -> Int { browser.tabs.firstIndex(of: self) ?? 0 }
    func isSelected(for _: WKWebExtensionContext) -> Bool { browser.current == self }
    func activate(for _: WKWebExtensionContext) async throws { browser.show(self) }
    func close(for _: WKWebExtensionContext) async throws { browser.close(self) }

    func webView(_: WKWebView, createWebViewWith wish: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        browser.openTab(nil, show: true, like: wish).web
    }
    func webViewDidClose(_: WKWebView) { browser.close(self) }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { web.reload() }

    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) {
        let error = error as NSError
        guard error.code != NSURLErrorCancelled, error.domain == NSURLErrorDomain else { return }
        Sounds.play(.error)
        browser.tell("This page could not be opened", error.localizedDescription)
    }

    // The questions a page can ask.
    func webView(_: WKWebView, runJavaScriptAlertPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo) async { _ = await browser.ask(frame.securityOrigin.host, text, yes: "OK", no: nil) }
    func webView(_: WKWebView, runJavaScriptConfirmPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo) async -> Bool { await browser.ask(frame.securityOrigin.host, text, yes: "OK") }
    func webView(_: WKWebView, runJavaScriptTextInputPanelWithPrompt text: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        await browser.askText(frame.securityOrigin.host, text, defaultText)
    }
}

/// luno's window: a page, and one bar at the bottom where the thumb is.
@MainActor final class Browser: UIViewController, WKWebExtensionWindow, UITextFieldDelegate {
    private(set) var tabs: [Tab] = []
    private(set) var current: Tab?
    private(set) lazy var extensions = Extensions(self)
    private let page = UIView(), home = UIImageView(image: UIImage(named: "sky")), seal = UIImageView(image: UIImage(named: "seal"))
    private let address = UITextField(), progress = UIProgressView(), offer = UIButton(configuration: .filled())
    private let back = UIButton(), forward = UIButton(), count = UILabel()
    private var adding = false
    private var again: (() -> Void)?

    func tabs(for _: WKWebExtensionContext) -> [any WKWebExtensionTab] { tabs }
    func activeTab(for _: WKWebExtensionContext) -> (any WKWebExtensionTab)? { current }
    func windowType(for _: WKWebExtensionContext) -> WKWebExtension.WindowType { .normal }
    func windowState(for _: WKWebExtensionContext) -> WKWebExtension.WindowState { .fullscreen }

    override func viewDidLoad() {
        super.viewDidLoad()
        build()
        extensions.controller.didOpenWindow(self)
        extensions.controller.didFocusWindow(self)
        let kept = (UserDefaults.standard.stringArray(forKey: "tabs") ?? []).compactMap(URL.init(string:))
        Task {
            await extensions.start() // first the ad blocker, then the pages
            for url in kept { openTab(url, show: false) }
            if current == nil { openTab(nil, show: true) }
        }
        Sounds.play(.hello)
    }

    func save() {
        UserDefaults.standard.set(tabs.compactMap { $0.web.url }.filter { $0.scheme?.hasPrefix("http") == true }.map(\.absoluteString), forKey: "tabs")
    }

    // ---- Tabs

    /// Websites and extensions look for these words to learn that the engine is the one of Safari.
    static let kind = "Version/\(UIDevice.current.systemVersion) Mobile/15E148 Safari/604.1"

    @discardableResult func openTab(_ url: URL?, show now: Bool, in context: WKWebExtensionContext? = nil, like wish: WKWebViewConfiguration? = nil) -> Tab {
        let settings = wish ?? context?.webViewConfiguration ?? {
            let new = WKWebViewConfiguration()
            new.webExtensionController = extensions.controller
            new.allowsInlineMediaPlayback = true
            new.applicationNameForUserAgent = Self.kind
            return new
        }()
        let tab = Tab(self, settings)
        tabs.append(tab)
        extensions.controller.didOpenTab(tab)
        if let url { tab.web.load(URLRequest(url: url)) }
        if now || current == nil { show(tab) }
        changed()
        return tab
    }

    func show(_ tab: Tab) {
        let before = current
        current = tab
        page.subviews.forEach { $0.removeFromSuperview() }
        fill(page, with: tab.web)
        extensions.controller.didActivateTab(tab, previousActiveTab: before)
        changed()
    }

    func close(_ tab: Tab) {
        guard let at = tabs.firstIndex(of: tab) else { return }
        tabs.remove(at: at)
        extensions.controller.didCloseTab(tab, windowIsClosing: false)
        tab.web.removeFromSuperview()
        if tab == current {
            current = nil
            if let next = tabs.indices.contains(at) ? tabs[at] : tabs.last { show(next) } else { openTab(nil, show: true) }
        }
        changed()
    }

    static func url(for typed: String) -> URL? {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        if text.wholeMatch(of: /(https?|webkit-extension|chrome-extension):\/\/\S+/.ignoresCase()) != nil { return URL(string: text) }
        if text.wholeMatch(of: /([\w-]+\.)+[a-z]{2,}([:\/?#]\S*)?/.ignoresCase()) != nil { return URL(string: "https://" + text) }
        var search = URLComponents(string: "https://duckduckgo.com/")!
        search.queryItems = [.init(name: "q", value: text)]
        search.percentEncodedQuery = search.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return search.url
    }

    func go(_ typed: String) {
        guard let url = Self.url(for: typed) else { return }
        current?.web.load(URLRequest(url: url))
        address.resignFirstResponder()
    }

    func textFieldShouldReturn(_ field: UITextField) -> Bool { go(field.text ?? ""); return true }
    func textFieldDidBeginEditing(_ field: UITextField) {
        field.text = current?.web.url?.absoluteString
        DispatchQueue.main.async { field.selectAll(nil) }
    }
    func textFieldDidEndEditing(_: UITextField) { changed() }

    // ---- Questions

    func ask(_ title: String, _ text: String, yes: String, no: String? = "Cancel") async -> Bool {
        await withCheckedContinuation { answer in
            let box = UIAlertController(title: title, message: text, preferredStyle: .alert)
            if let no { box.addAction(.init(title: no, style: .cancel) { _ in answer.resume(returning: false) }) }
            let action = UIAlertAction(title: yes, style: .default) { _ in answer.resume(returning: true) }
            box.addAction(action); box.preferredAction = action
            top.present(box, animated: true)
            #if TEST
            Test.say("asks: \(title) \(text.replacingOccurrences(of: "\n", with: ", "))")
            Task { try? await Task.sleep(for: .seconds(3)); box.dismiss(animated: false); answer.resume(returning: true) }
            #endif
        }
    }

    func askText(_ title: String, _ text: String, _ start: String?) async -> String? {
        await withCheckedContinuation { answer in
            let box = UIAlertController(title: title, message: text, preferredStyle: .alert)
            box.addTextField { $0.text = start }
            box.addAction(.init(title: "Cancel", style: .cancel) { _ in answer.resume(returning: nil) })
            box.addAction(.init(title: "OK", style: .default) { [unowned box] _ in answer.resume(returning: box.textFields?.first?.text ?? "") })
            top.present(box, animated: true)
        }
    }

    func tell(_ title: String, _ text: String) { Task { _ = await ask(title, text, yes: "OK", no: nil) } }

    private var top: UIViewController {
        var found: UIViewController = self
        while let next = found.presentedViewController, !next.isBeingDismissed { found = next }
        return found
    }

    func showPopup(_ popup: UIViewController) {
        popup.modalPresentationStyle = .pageSheet
        popup.sheetPresentationController?.detents = [.medium(), .large()]
        popup.sheetPresentationController?.prefersGrabberVisible = true
        if presentedViewController != nil { dismiss(animated: true) { self.present(popup, animated: true) } } else { present(popup, animated: true) }
    }

    @objc private func addThis() {
        guard let id = ChromePackage.id(of: current?.web.url), !adding else { return }
        adding = true; changed()
        Task {
            do { try await extensions.add(id) } catch { Sounds.play(.error); tell("The extension could not be added", error.localizedDescription) }
            adding = false; changed()
        }
    }

    // ---- Lists

    @objc func showExtensions() {
        list("Extensions") { [unowned self] in
            extensions.list.map { one in
                let found = extensions.contexts[one.id], action = found?.action(for: current)
                let about = extensions.problems[one.id] ?? (!one.on ? "Off" : one.id == Extensions.ublock ? "Built in. Blocks ads and trackers" : "From the Chrome Web Store")
                return .init(title: found?.webExtension.displayName ?? (one.id == Extensions.ublock ? "uBlock Origin Lite" : one.id), about: about,
                             icon: found?.webExtension.icon(for: .init(width: 32, height: 32)) ?? UIImage(systemName: "puzzlepiece.extension"), more: { self.showExtension(one.id) }) {
                    if found != nil, action?.presentsPopup == true { self.extensions.press(one.id) } else { self.showExtension(one.id) }
                }
            } + [.init(title: "Chrome Web Store", about: "Find more extensions", icon: UIImage(systemName: "plus")) {
                self.dismiss(animated: true); self.openTab(URL(string: "https://chromewebstore.google.com/category/extensions")!, show: true)
            }, .init(title: "Sounds", about: Sounds.on ? "On" : "Off", icon: UIImage(systemName: Sounds.on ? "speaker.wave.2" : "speaker.slash")) { Sounds.on.toggle(); Sounds.play(.tap); self.changed() }]
        }
    }

    private func showExtension(_ id: String) {
        guard let one = extensions.list.first(where: { $0.id == id }) else { return }
        let found = extensions.contexts[id]
        let box = UIAlertController(title: found?.webExtension.displayName ?? "Extension", message: one.version.isEmpty ? nil : "Version \(one.version)", preferredStyle: .alert)
        box.addAction(.init(title: one.on ? "Turn off" : "Turn on", style: .default) { _ in Task { await self.extensions.turn(id, on: !one.on) } })
        if let found, found.optionsPageURL != nil { box.addAction(.init(title: "Settings", style: .default) { _ in self.dismiss(animated: true); self.extensions.openOptions(found) }) }
        if id != Extensions.ublock { box.addAction(.init(title: "Remove", style: .destructive) { _ in self.extensions.remove(id) }) }
        box.addAction(.init(title: "Cancel", style: .cancel))
        top.present(box, animated: true)
    }

    @objc func showTabs() {
        list("Tabs") { [unowned self] in
            tabs.map { tab in
                .init(title: tab.empty ? "New tab" : tab.web.title.flatMap { $0.isEmpty ? nil : $0 } ?? tab.web.url?.host() ?? "Page", about: tab.web.url?.host() ?? "", icon: UIImage(systemName: tab == current ? "circle.inset.filled" : "circle"),
                      moreIcon: "xmark", more: { Sounds.play(.close); self.close(tab) }) { self.dismiss(animated: true); Sounds.play(.space); self.show(tab) }
            } + [.init(title: "New tab", about: "", icon: UIImage(systemName: "plus")) { self.dismiss(animated: true); Sounds.play(.open); self.openTab(nil, show: true) }]
        }
    }

    private func list(_ title: String, _ rows: @escaping () -> [Rows.Row]) {
        Sounds.play(.tap)
        let list = Rows(title, rows)
        again = { [weak list] in list?.tableView.reloadData() }
        let sheet = UINavigationController(rootViewController: list)
        sheet.sheetPresentationController?.detents = [.medium(), .large()]
        sheet.sheetPresentationController?.prefersGrabberVisible = true
        present(sheet, animated: true)
    }

    // ---- Drawing

    func changed() {
        guard isViewLoaded, let tab = current else { return }
        home.isHidden = !tab.empty
        if !address.isEditing { address.text = tab.empty ? nil : tab.web.url?.host()?.replacing(/^www\./, with: "") ?? tab.web.title }
        progress.progress = Float(tab.web.estimatedProgress)
        progress.isHidden = !tab.web.isLoading
        back.isEnabled = tab.web.canGoBack
        forward.isEnabled = tab.web.canGoForward
        count.text = "\(tabs.count)"
        let id = ChromePackage.id(of: tab.web.url)
        offer.isHidden = id == nil || extensions.list.contains { $0.id == id }
        offer.configuration?.showsActivityIndicator = adding
        offer.isEnabled = !adding
        again?()
        save()
    }

    private func fill(_ parent: UIView, with view: UIView) {
        view.frame = parent.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        parent.addSubview(view)
    }

    private func button(_ button: UIButton, _ icon: String, _ name: String, _ action: Selector) -> UIButton {
        button.setImage(UIImage(systemName: icon, withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .medium)), for: .normal)
        button.accessibilityLabel = name
        button.tintColor = UIColor(named: "ink")
        button.addTarget(self, action: action, for: .touchUpInside)
        button.heightAnchor.constraint(equalToConstant: 48).isActive = true
        return button
    }

    @objc private func goBack() { Sounds.play(.tap); current?.web.goBack() }
    @objc private func goForward() { Sounds.play(.tap); current?.web.goForward() }
    @objc private func reload() { Sounds.play(.refresh); current?.web.reload() }

    private func build() {
        view.backgroundColor = UIColor(named: "paper")
        home.contentMode = .scaleAspectFill; home.clipsToBounds = true; home.isUserInteractionEnabled = true
        home.addGestureRecognizer(UITapGestureRecognizer(target: address, action: #selector(UIResponder.resignFirstResponder)))
        seal.translatesAutoresizingMaskIntoConstraints = false; seal.accessibilityLabel = "luno"
        home.addSubview(seal)
        address.placeholder = "Search or type an address"; address.delegate = self; address.returnKeyType = .go; address.keyboardType = .webSearch
        address.autocapitalizationType = .none; address.autocorrectionType = .no; address.clearButtonMode = .whileEditing; address.textAlignment = .center
        address.font = .preferredFont(forTextStyle: .body); address.textColor = UIColor(named: "ink"); address.backgroundColor = UIColor(named: "card")
        address.layer.cornerRadius = 24; address.layer.cornerCurve = .continuous
        address.heightAnchor.constraint(equalToConstant: 48).isActive = true
        offer.configuration?.title = "Add to luno"; offer.configuration?.cornerStyle = .capsule; offer.configuration?.imagePadding = 8
        offer.configuration?.baseBackgroundColor = UIColor(named: "ink"); offer.configuration?.baseForegroundColor = UIColor(named: "paper")
        offer.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
        offer.addTarget(self, action: #selector(addThis), for: .touchUpInside)
        progress.progressTintColor = UIColor(named: "sky-color"); progress.trackTintColor = .clear
        let stack = button(UIButton(), "square.on.square", "Tabs", #selector(showTabs))
        count.font = .systemFont(ofSize: 11, weight: .bold); count.textColor = UIColor(named: "ink"); count.isAccessibilityElement = false
        count.translatesAutoresizingMaskIntoConstraints = false; stack.addSubview(count)
        let bar = UIStackView(arrangedSubviews: [button(back, "chevron.left", "Back", #selector(goBack)), button(forward, "chevron.right", "Forward", #selector(goForward)),
                                                 button(UIButton(), "arrow.clockwise", "Reload", #selector(reload)), button(UIButton(), "puzzlepiece.extension", "Extensions", #selector(showExtensions)), stack])
        bar.distribution = .fillEqually
        let bottom = UIStackView(arrangedSubviews: [offer, address, bar])
        bottom.axis = .vertical; bottom.spacing = 6
        for part in [page, home, progress, bottom] { part.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(part) }
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            page.topAnchor.constraint(equalTo: safe.topAnchor), page.leadingAnchor.constraint(equalTo: view.leadingAnchor), page.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            page.bottomAnchor.constraint(equalTo: progress.topAnchor),
            home.topAnchor.constraint(equalTo: view.topAnchor), home.leadingAnchor.constraint(equalTo: view.leadingAnchor), home.trailingAnchor.constraint(equalTo: view.trailingAnchor), home.bottomAnchor.constraint(equalTo: page.bottomAnchor),
            seal.centerXAnchor.constraint(equalTo: home.centerXAnchor), seal.centerYAnchor.constraint(equalTo: home.centerYAnchor), seal.widthAnchor.constraint(equalToConstant: 120), seal.heightAnchor.constraint(equalToConstant: 120),
            progress.leadingAnchor.constraint(equalTo: view.leadingAnchor), progress.trailingAnchor.constraint(equalTo: view.trailingAnchor), progress.bottomAnchor.constraint(equalTo: bottom.topAnchor, constant: -8),
            bottom.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 12), bottom.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -12),
            bottom.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            count.centerXAnchor.constraint(equalTo: stack.centerXAnchor, constant: 2.5), count.centerYAnchor.constraint(equalTo: stack.centerYAnchor, constant: 2.5),
        ])
    }
}

/// A plain list in a sheet.
@MainActor final class Rows: UITableViewController {
    struct Row {
        let title: String, about: String
        var icon: UIImage?
        var moreIcon = "gearshape"
        var more: (() -> Void)?
        let tapped: () -> Void
    }
    private let rows: () -> [Row]

    init(_ title: String, _ rows: @escaping () -> [Row]) { self.rows = rows; super.init(style: .insetGrouped); self.title = title }
    required init?(coder _: NSCoder) { nil }

    override func tableView(_: UITableView, numberOfRowsInSection _: Int) -> Int { rows().count }
    override func tableView(_: UITableView, cellForRowAt at: IndexPath) -> UITableViewCell {
        let row = rows()[at.row], cell = UITableViewCell()
        var text = UIListContentConfiguration.subtitleCell()
        text.text = row.title; text.secondaryText = row.about.isEmpty ? nil : row.about
        text.image = row.icon; text.imageProperties.maximumSize = CGSize(width: 32, height: 32); text.imageProperties.reservedLayoutSize = CGSize(width: 32, height: 32)
        text.textProperties.numberOfLines = 1; text.secondaryTextProperties.numberOfLines = 2; text.secondaryTextProperties.color = .secondaryLabel
        cell.contentConfiguration = text
        if let more = row.more {
            let button = UIButton(frame: CGRect(x: 0, y: 0, width: 48, height: 48), primaryAction: UIAction { _ in more() })
            button.setImage(UIImage(systemName: row.moreIcon), for: .normal)
            button.accessibilityLabel = (row.moreIcon == "xmark" ? "Close " : "Settings of ") + row.title
            cell.accessoryView = button
        }
        return cell
    }
    override func tableView(_ table: UITableView, didSelectRowAt at: IndexPath) {
        table.deselectRow(at: at, animated: true)
        rows()[at.row].tapped()
    }
}
