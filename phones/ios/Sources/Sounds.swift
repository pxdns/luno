/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import AVFoundation
import UIKit

/// luno's own sounds, with a touch to go with each. The silent switch silences them, and they never
/// stop music that is playing.
@MainActor enum Sounds {
    enum Name: String, CaseIterable {
        case tap, open = "tab-open", close = "tab-close", space, blocked, added, removed, refresh, error, hello
    }

    private static var players: [Name: AVAudioPlayer] = [:]
    static var on: Bool {
        get { UserDefaults.standard.object(forKey: "sounds") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "sounds") }
    }

    static func play(_ name: Name) {
        switch name {
        case .added: UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .error: UINotificationFeedbackGenerator().notificationOccurred(.error)
        case .hello: break
        default: UIImpactFeedbackGenerator(style: name == .tap ? .soft : .light).impactOccurred()
        }
        guard on else { return }
        if players.isEmpty {
            try? AVAudioSession.sharedInstance().setCategory(.ambient)
            for one in Name.allCases {
                players[one] = Bundle.main.url(forResource: one.rawValue, withExtension: "wav").flatMap { try? AVAudioPlayer(contentsOf: $0) }
                players[one]?.prepareToPlay()
            }
        }
        players[name]?.currentTime = 0
        players[name]?.play()
    }

    static var ready: Int { players.count }
}
