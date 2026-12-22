#!/bin/sh
# Installs luno-linux-*.tar.xz as a person would, in a home folder of its own: says No, says Yes, installs again and removes it.
# usage: tests/fork/install_linux.sh dist/luno-linux-x64.tar.xz
set -eu
archive=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
room=$(mktemp -d)
trap 'rm -rf "$room"' EXIT
HOME="$room/a person"; export HOME
unset XDG_DATA_HOME
mkdir "$HOME"
tar -xJf "$archive" -C "$room"
fail() { echo "FAIL: $1"; exit 1; }
app="$HOME/.local/share/applications/luno.desktop"

for answer in n ""; do
  if printf '%s\n' "$answer" | "$room/luno/install.sh" >"$room/said"; then fail "installed after '$answer'"; fi
done
grep -q "NO WARRANTY" "$room/said" || fail "the terms are not shown"
[ -z "$(ls -A "$HOME")" ] || fail "No left something behind"
echo "ok - shows the terms, and installs nothing without a yes"

echo y | "$room/luno/install.sh" >"$room/said"
grep -q "Open luno from your apps" "$room/said" || fail "no instructions"
"$HOME/.local/bin/luno" --version | grep -q luno || fail "it does not start"
grep -qx "Exec=\"$HOME/.local/opt/luno/luno\" %u" "$app" || fail "the app entry does not lead to it"
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$app"; fi
echo "ok - installs after yes, says how to start, and starts"

"$room/luno/install.sh" --agree >/dev/null
[ ! -e "$HOME/.local/opt/luno.new" ] && "$HOME/.local/bin/luno" --version >/dev/null || fail "installing again"
"$HOME/.local/opt/luno/install.sh" --remove >/dev/null
[ -z "$(find "$HOME" -name '*luno*')" ] || fail "removing left: $(find "$HOME" -name '*luno*')"
mkdir -p "$HOME/.local/opt/luno"; echo mine >"$HOME/.local/opt/luno/file"
if "$room/luno/install.sh" --agree >/dev/null 2>&1; then fail "replaced a folder that is not luno"; fi
[ "$(cat "$HOME/.local/opt/luno/file")" = mine ] || fail "touched a folder that is not luno"
echo "ok - installs again, removes itself, and leaves other people's folders alone"
