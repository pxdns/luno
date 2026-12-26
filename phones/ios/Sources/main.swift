/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import UIKit

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var browser: Browser? { window?.rootViewController as? Browser }

    func scene(_ scene: UIScene, willConnectTo _: UISceneSession, options: UIScene.ConnectionOptions) {
        window = UIWindow(windowScene: scene as! UIWindowScene)
        window!.rootViewController = Browser()
        window!.makeKeyAndVisible()
        if !options.urlContexts.isEmpty { self.scene(scene, openURLContexts: options.urlContexts) }
        #if TEST
        Task { @MainActor in await Test(browser!).run() }
        #endif
    }
    func scene(_: UIScene, openURLContexts found: Set<UIOpenURLContext>) {
        for one in found { browser?.openTab(one.url, show: true) }
    }
    func sceneDidEnterBackground(_: UIScene) { browser?.save() }
}

final class App: UIResponder, UIApplicationDelegate {
    func application(_: UIApplication, configurationForConnecting session: UISceneSession, options _: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let found = UISceneConfiguration(name: nil, sessionRole: session.role)
        found.delegateClass = Scene.self
        return found
    }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(App.self))
