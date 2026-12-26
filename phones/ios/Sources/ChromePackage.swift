/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

import CryptoKit
import Foundation
import Security

/// Fetches an extension from the Chrome Web Store, checks Google's package the way luno on
/// computers does, and unpacks it with its manifest adapted to what WebKit understands.
enum ChromePackage {
    struct Problem: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }

    // Google only answers with packages that suit the Chrome version named here.
    static let chromeVersion = "143.0.0.0"
    static let prelude = "luno-background-prelude.js"
    static let maxSize = 200 * 1024 * 1024

    static func id(of url: URL?) -> String? {
        guard let url, let host = url.host() else { return nil }
        let parts = url.path().split(separator: "/").map(String.init)
        let store = host == "chromewebstore.google.com" && parts.first == "detail"
            || host == "chrome.google.com" && parts.starts(with: ["webstore", "detail"])
        return store ? parts.last { $0.wholeMatch(of: /[a-p]{32}/) != nil } : nil
    }

    static func download(_ id: String) async throws -> Data {
        var address = URLComponents(string: "https://clients2.google.com/service/update2/crx")!
        address.queryItems = [.init(name: "response", value: "redirect"), .init(name: "prodversion", value: chromeVersion),
                              .init(name: "acceptformat", value: "crx3"), .init(name: "x", value: "id=\(id)&uc")]
        address.percentEncodedQuery = address.percentEncodedQuery?.replacingOccurrences(of: "x=id=\(id)&uc", with: "x=id%3D\(id)%26uc")
        let (data, answer) = try await URLSession(configuration: .ephemeral).data(from: address.url!)
        let code = (answer as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else { throw Problem("The Chrome Web Store answered \(code).") }
        guard data.count <= maxSize else { throw Problem("The extension is too large.") }
        return data
    }

    /// The (field, bytes) pairs of a protocol buffer that holds only length-delimited fields.
    private static func fields(_ bytes: Data) throws -> [(Int, Data)] {
        var at = bytes.startIndex, found: [(Int, Data)] = []
        func varint() throws -> Int {
            var value = 0
            for shift in stride(from: 0, to: 35, by: 7) {
                guard at < bytes.endIndex else { break }
                let byte = Int(bytes[at]); at += 1
                value |= (byte & 127) << shift
                if byte < 128 { return value }
            }
            throw Problem("The extension's header is damaged.")
        }
        while at < bytes.endIndex {
            let key = try varint(), length = try varint()
            guard key % 8 == 2, length <= bytes.endIndex - at else { throw Problem("The extension's header is damaged.") }
            found.append((key / 8, bytes[at..<at + length])); at += length
        }
        return found
    }

    /// Checks a CRX3 package and returns the ZIP inside it. The extension's ID is the start of the hash
    /// of its developer's public key, so a valid signature by a key with that hash proves the origin.
    static func open(_ data: Data, id: String) throws -> Data {
        let data = Data(data)
        guard data.count > 12, data.prefix(4) == Data("Cr24".utf8), data.number(at: 4, bytes: 4) == 3 else { throw Problem("This is not a Chrome extension.") }
        let length = data.number(at: 8, bytes: 4)
        guard 12 + length <= data.count else { throw Problem("The extension's header is damaged.") }
        let zip = data[(12 + length)...]
        let letters = id.utf8.map { $0 - 97 }
        let wanted = Data(stride(from: 0, to: 32, by: 2).map { letters[$0] * 16 + letters[$0 + 1] })
        let header = try fields(data[12..<12 + length])
        guard let signedData = header.first(where: { $0.0 == 10000 })?.1,
              try fields(signedData).first(where: { $0.0 == 1 })?.1 == wanted else { throw Problem("The package belongs to a different extension.") }
        var signed = Data("CRX3 SignedData\0".utf8)
        withUnsafeBytes(of: UInt32(signedData.count).littleEndian) { signed.append(contentsOf: $0) }
        signed.append(signedData); signed.append(zip)
        for (kind, body) in header where kind == 2 || kind == 3 {
            let proof = try fields(body)
            guard let key = proof.first(where: { $0.0 == 1 })?.1, let signature = proof.first(where: { $0.0 == 2 })?.1,
                  Data(SHA256.hash(data: key).prefix(16)) == wanted else { continue }
            if kind == 3 {
                if let key = try? P256.Signing.PublicKey(derRepresentation: key), let signature = try? P256.Signing.ECDSASignature(derRepresentation: signature),
                   key.isValidSignature(signature, for: signed) { return Data(zip) }
            } else if let bits = key.range(of: Data([0x05, 0x00, 0x03])), bits.upperBound < key.endIndex { // the end of "RSA", then the key itself
                // Its length takes one byte, or as many more as the first one says. Then one byte for "no unused bits".
                let first = Int(key[bits.upperBound])
                let inner = key.dropFirst(bits.upperBound - key.startIndex + (first < 128 ? 0 : first & 127) + 2)
                let kind = [kSecAttrKeyType: kSecAttrKeyTypeRSA, kSecAttrKeyClass: kSecAttrKeyClassPublic] as CFDictionary
                if let key = SecKeyCreateWithData(Data(inner) as CFData, kind, nil),
                   SecKeyVerifySignature(key, .rsaSignatureMessagePKCS1v15SHA256, signed as CFData, Data(signature) as CFData, nil) { return Data(zip) }
            }
        }
        throw Problem("The package's signature is not valid.")
    }

    /// Unpacks the ZIP into `folder` and adapts its manifest.
    static func unpack(_ zip: Data, into folder: URL) throws {
        let files = FileManager.default
        try? files.removeItem(at: folder)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        var names: [String] = []
        for (name, body) in try Zip.entries(zip) where !name.hasSuffix("/") && !name.hasPrefix("_metadata/") {
            guard !name.hasPrefix("/"), !name.split(separator: "/").contains("..") else { throw Problem("The extension's package is damaged.") }
            let file = folder.appending(path: name)
            try files.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try body.write(to: file)
            names.append(name)
        }
        let file = folder.appending(path: "manifest.json")
        guard var manifest = try JSONSerialization.jsonObject(with: Data(contentsOf: file), options: .json5Allowed) as? [String: Any] else { throw Problem("The extension has no manifest.") }
        adapt(&manifest, names: names) { (try? String(contentsOf: folder.appending(path: $0), encoding: .utf8)) ?? "" }
        try JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted, .withoutEscapingSlashes]).write(to: file)
        try preludeSource.write(to: folder.appending(path: prelude), atomically: true, encoding: .utf8)
        // The panel and the settings need the same names as the background.
        try (missing + watch).write(to: folder.appending(path: "luno-names.js"), atomically: true, encoding: .utf8)
        let panel = (manifest["action"] as? [String: Any])?["default_popup"], options = (manifest["options_ui"] as? [String: Any])?["page"] ?? manifest["options_page"]
        for case let page as String in [panel, options] {
            let file = folder.appending(path: String(page.prefix { $0 != "?" && $0 != "#" }))
            guard var text = try? String(contentsOf: file, encoding: .utf8), !text.contains("/luno-names.js"), let head = text.firstRange(of: /<head[^>]*>/.ignoresCase()) else { continue }
            text.insert(contentsOf: "<script src=\"/luno-names.js\"></script>", at: head.upperBound)
            try text.write(to: file, atomically: true, encoding: .utf8)
        }
    }

    /// What each pair of brackets in `pattern` matched, for every match. Extensions hold single lines of several megabytes.
    private static func groups(_ pattern: String, _ text: String) -> [[String]] {
        let all = text as NSString
        return try! NSRegularExpression(pattern: pattern).matches(in: text, range: NSRange(location: 0, length: all.length)).map { found in
            (0..<found.numberOfRanges).map { found.range(at: $0).location == NSNotFound ? "" : all.substring(with: found.range(at: $0)) }
        }
    }

    /// Workers built with webpack fetch their parts with importScripts() when they need them. A page
    /// cannot do that, so its parts are loaded beforehand and the prelude below hands them over.
    private static func webpackParts(_ source: String, _ folder: String, _ names: [String]) -> [String] {
        guard !groups(#"importScripts\(\w+\.p\s*\+\s*\w+\.u\("#, source).isEmpty,
              let end = groups(#"\.u\s*=\s*\(?(\w+)\)?\s*=>\s*(?:""\s*\+\s*)?\1\s*\+\s*"([^"]+\.js)""#, source).first?[2] else { return [] }
        return names.filter { $0.hasPrefix(folder) && $0.hasSuffix(end) && $0.count > folder.count + end.count
            && $0.dropFirst(folder.count).dropLast(end.count).allSatisfy { $0.isLetter || $0.isNumber || $0 == "_" } }.sorted()
    }

    /// Background service workers run as background pages here. Scripts that a worker pulls in with
    /// importScripts() become ordinary scripts in front of it; module workers import for themselves.
    static func adapt(_ manifest: inout [String: Any], names: [String], read: (String) -> String) {
        for name in ["key", "update_url", "minimum_chrome_version"] { manifest[name] = nil }
        guard var background = manifest["background"] as? [String: Any], let named = background["service_worker"] as? String else { return }
        let worker = String(named.drop { $0 == "/" }), module = background["type"] as? String == "module"
        var scripts = [prelude]
        if !module {
            let folder = URL(filePath: "/" + worker).deletingLastPathComponent(), source = read(worker)
            for call in groups(#"\bimportScripts\s*\(([^)]*)\)"#, source) {
                for path in groups(#"["'`]([^"'`$]+)["'`]"#, call[1]) {
                    let one = String(path[1].hasPrefix("/") ? URL(filePath: path[1]).path().dropFirst() : folder.appending(path: path[1]).standardized.path().dropFirst())
                    if !scripts.contains(one) { scripts.append(one) }
                }
            }
            scripts += webpackParts(source, String(worker.prefix(upTo: worker.lastIndex(of: "/").map(worker.index(after:)) ?? worker.startIndex)), names)
        }
        background = ["scripts": scripts + [worker], "persistent": false]
        if module { background["type"] = "module" }
        manifest["background"] = background
    }

    private static let missing = (try? String(contentsOf: Bundle.main.url(forResource: "background", withExtension: "js")!, encoding: .utf8)) ?? ""
    private static let preludeSource = """
        // Added by luno: a few names that exist in service workers but not in background pages.
        globalThis.importScripts ??= () => {
          // The files are loaded already. webpack only notices parts that arrive after it asks for them.
          for (const name of Object.keys(globalThis).filter(key => key.startsWith("webpackChunk"))) {
            const parts = globalThis[name];
            if (Array.isArray(parts) && Object.hasOwn(parts, "push")) {
              for (const part of parts.splice(0)) {
                parts.push(part);
              }
            }
          }
        };
        globalThis.skipWaiting ??= () => Promise.resolve();
        globalThis.clients ??= { claim: async () => {}, matchAll: async () => [], openWindow: url => chrome.tabs.create({ url }) };
        globalThis.registration ??= { scope: chrome.runtime.getURL("") };
        """ + "\n" + missing + watch
    #if TEST
    private static let watch = (try? String(contentsOf: Bundle.main.url(forResource: "trace", withExtension: "js")!, encoding: .utf8)) ?? ""
    #else
    private static let watch = ""
    #endif
}

/// Reads ZIP files: only what extension packages use, plain and deflated entries.
enum Zip {
    static func entries(_ zip: Data) throws -> [(String, Data)] {
        let zip = Data(zip), damaged = ChromePackage.Problem("The extension's package is damaged.")
        guard let end = zip.range(of: Data([0x50, 0x4B, 5, 6]), options: .backwards)?.lowerBound, end + 22 <= zip.count else { throw damaged }
        var at = zip.number(at: end + 16, bytes: 4), found: [(String, Data)] = [], total = 0
        for _ in 0..<zip.number(at: end + 10, bytes: 2) {
            guard at + 46 <= zip.count, zip.number(at: at, bytes: 4) == 0x02014B50 else { throw damaged }
            let method = zip.number(at: at + 10, bytes: 2), packed = zip.number(at: at + 20, bytes: 4), size = zip.number(at: at + 24, bytes: 4)
            let name = zip.number(at: at + 28, bytes: 2), extra = zip.number(at: at + 30, bytes: 2), note = zip.number(at: at + 32, bytes: 2)
            let start = zip.number(at: at + 42, bytes: 4)
            guard at + 46 + name <= zip.count, start + 30 <= zip.count, let path = String(data: zip[at + 46..<at + 46 + name], encoding: .utf8) else { throw damaged }
            let from = start + 30 + zip.number(at: start + 26, bytes: 2) + zip.number(at: start + 28, bytes: 2)
            total += size
            guard from + packed <= zip.count, total <= 2 * ChromePackage.maxSize else { throw damaged }
            let raw = zip[from..<from + packed]
            let body: Data
            switch method {
            case 0: body = Data(raw)
            case 8: body = size == 0 ? Data() : try (Data(raw) as NSData).decompressed(using: .zlib) as Data
            default: throw damaged
            }
            guard body.count == size else { throw damaged }
            found.append((path, body))
            at += 46 + name + extra + note
        }
        return found
    }
}

extension Data {
    /// A little-endian number; 0 outside the data.
    func number(at offset: Int, bytes: Int) -> Int {
        guard offset >= 0, offset + bytes <= count else { return 0 }
        return (0..<bytes).reduce(0) { $0 | Int(self[startIndex + offset + $1]) << (8 * $1) }
    }
}
