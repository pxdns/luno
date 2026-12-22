#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
# Puts luno where only you use it: ~/.local. It needs no administrator.
#   ./install.sh            asks you to agree to the terms first
#   ./install.sh --agree    you have read TERMS.txt and agree
#   ./install.sh --remove   takes luno away again; your bookmarks and settings stay
set -eu
here=$(cd "$(dirname "$0")" && pwd)
to="$HOME/.local/opt/luno"
bin="$HOME/.local/bin/luno"
share="${XDG_DATA_HOME:-$HOME/.local/share}"
app="$share/applications/luno.desktop"
icon="$share/icons/hicolor/128x128/apps/luno.png"

refresh() {
  command -v update-desktop-database >/dev/null && update-desktop-database -q "$share/applications" || true
}

# Never touch a folder or a command of that name that is not this program.
if [ -e "$to" ] && [ ! -e "$to/luno-bin" ]; then
  echo "$to is there already and is not luno. Nothing was changed." >&2
  exit 1
fi
if { [ -e "$bin" ] || [ -L "$bin" ]; } && [ "$(readlink "$bin" || true)" != "$to/luno" ]; then
  echo "$bin is there already and is not luno. Nothing was changed." >&2
  exit 1
fi

case "${1:-}" in
  --remove)
    rm -rf "$to"
    rm -f "$bin" "$app" "$icon"
    refresh
    echo "luno is gone. Your bookmarks and settings are still in your home folder."
    exit 0 ;;
  --agree) ;;
  "")
    cat "$here/TERMS.txt"
    printf '\nDo you agree to these terms? [y/N] '
    read -r answer || answer=
    case "$answer" in
      y | Y | yes | Yes | YES) ;;
      *) echo "Nothing was installed."; exit 1 ;;
    esac ;;
  *) echo "usage: $0 [--agree | --remove]" >&2; exit 2 ;;
esac

if [ "$here" = "$to" ]; then
  echo "This is the installed copy. Unpack the download somewhere else to install it again." >&2
  exit 1
fi
mkdir -p "$to.new" "$(dirname "$bin")" "$(dirname "$app")" "$(dirname "$icon")"
cp -a "$here/." "$to.new/"
rm -rf "$to"
mv "$to.new" "$to"
ln -sfn "$to/luno" "$bin"
cp "$to/icon128.png" "$icon"
sed "s|^Exec=luno|Exec=\"$to/luno\"|" "$to/luno.desktop" >"$app"
refresh

printf '\nluno is installed.\n\n'
cat "$to/START.txt"
if [ -e /etc/apparmor.d/abi/4.0 ] && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ] && [ ! -e /etc/apparmor.d/luno ]; then
  printf '\nThis Ubuntu limits the sandbox that web pages run in, for programs it does not know. Use luno-linux-*.deb here instead.\n'
fi
