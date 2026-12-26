#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
#
# Builds luno for the iPhone, on a Mac with Xcode: phones/ios/build.sh [test]
# Makes phones/ios/out/luno-iphone.ipa, unsigned: xtool, AltStore or Sideloadly sign it with your own
# Apple Account when they install it. With "test", makes the app for the simulated iPhone, which tests itself.
set -eu
cd "$(dirname "$0")"
field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]][sys.argv[3]] if len(sys.argv) > 3 else json.load(open(sys.argv[1]))[sys.argv[2]])' "$@"; }
version=$(field ../../fork/upstream.json version)
mkdir -p ../cache out
lite=../cache/ublock-lite.zip
[ -f "$lite" ] || curl -fsSL -o "$lite" "$(field ../upstream.json ublock-lite url)"
echo "$(field ../upstream.json ublock-lite sha256)  $lite" | shasum -a 256 -c - >/dev/null

if [ "${1:-}" = test ]; then sdk=iphonesimulator target=$(uname -m)-apple-ios18.4-simulator more="-D TEST" app=out/test/luno.app
else sdk=iphoneos target=arm64-apple-ios18.4 more="-O" app=out/Payload/luno.app; fi
rm -rf "$app"; mkdir -p "$app"
# shellcheck disable=SC2086
xcrun -sdk $sdk swiftc -swift-version 5 -enable-bare-slash-regex -target "$target" $more Sources/*.swift -module-name luno -o "$app/luno"
sed "s/VERSION/$version/" Info.plist > "$app/Info.plist"
xcrun actool Assets.xcassets --compile "$app" --platform $sdk --minimum-deployment-target 18.4 --app-icon AppIcon --output-partial-info-plist out/icon.plist >/dev/null
/usr/libexec/PlistBuddy -c "Merge out/icon.plist" "$app/Info.plist" >/dev/null
cp ../sounds/*.wav ../engine/background.js ../../LICENSE "$app/"
rm -rf out/lite; unzip -q "$lite" -d out/lite
mv "$(dirname "$(find out/lite -name manifest.json -not -path '*/_*' | awk '{ print length, $0 }' | sort -n | head -1 | cut -d' ' -f2-)")" "$app/ublock"
# On its first start it turns on the list for phones itself, which can take longer than iOS lets it run. So it is on from the beginning.
python3 - "$app/ublock/manifest.json" <<'END'
import json, sys
with open(sys.argv[1]) as f:
    manifest = json.load(f)
lists = [one for one in manifest["declarative_net_request"]["rule_resources"] if one["id"] == "adguard-mobile"]
assert len(lists) == 1
lists[0]["enabled"] = True
with open(sys.argv[1], "w") as f:
    json.dump(manifest, f)
END
if [ "${1:-}" = test ]; then # the test also wants to know what goes wrong inside an extension
  cp trace.js "$app/trace.js"; cp trace.js "$app/ublock/luno-trace.js"
  python3 - "$app/ublock" <<'END'
import json, sys
place = sys.argv[1]
with open(place + "/manifest.json") as f:
    manifest = json.load(f)
manifest["background"]["scripts"].insert(0, "/luno-trace.js")
with open(place + "/manifest.json", "w") as f:
    json.dump(manifest, f)
with open(place + "/popup.html") as f:
    text = f.read()
assert text.count("<head>") == 1
with open(place + "/popup.html", "w") as f:
    f.write(text.replace("<head>", '<head><script src="/luno-trace.js" data-panel></script>'))
END
else
  (cd out && rm -f luno-iphone.ipa && zip -qry luno-iphone.ipa Payload)
  ls -l out/luno-iphone.ipa
fi
