#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
# For a Mac that will not open luno. It runs "xattr -cr" on luno.app: that clears the marks macOS put on it, among them "this came
# from the internet", which makes macOS stop apps that have no paid Apple certificate. It touches no other app. Afterwards macOS no longer checks luno before it opens,
# so only use it for a luno that you got from https://github.com/pxdns/luno or its website.
#
#   curl -fsSL https://thebrowserluno.vercel.app/fix/fix.sh | sh
#
#   --yes   do not ask
set -eu

say() { printf '%s\n' "$*"; }
step() { printf '  %s•%s %s\n' "$blue" "$plain" "$*"; }
good() { printf '  %s✓%s %s\n' "$green" "$plain" "$*"; }
stop() { printf '\n  %s✗ %s%s\n\n' "$red" "$*" "$plain" >&2; exit 1; }

look() {
  blue='' green='' red='' gold='' grey='' bold='' plain=''
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
    e=$(printf '\033')
    # Each of these can be read on a white window and on a black one.
    blue="${e}[38;5;33m" green="${e}[38;5;35m" red="${e}[38;5;167m" gold="${e}[38;5;172m" grey="${e}[38;5;244m" bold="${e}[1m" plain="${e}[0m"
  fi
}

# A yes typed by a person. When this script comes through a pipe, the keyboard is /dev/tty.
yes_typed() {
  printf '  %s%s%s %s[y/N]%s ' "$bold$gold" "$1" "$plain" "$grey" "$plain"
  answer=
  if [ -t 0 ]; then read -r answer || true
  elif (: </dev/tty) 2>/dev/null; then read -r answer </dev/tty || true
  else say; stop "There is no keyboard here to answer with. $2"
  fi
  case "$answer" in y | Y | yes | Yes | YES) return 0 ;; *) return 1 ;; esac
}

main() {
  look
  say
  [ "$(uname -s)" = Darwin ] || stop "This is only for a Mac."
  app=
  for place in /Applications/luno.app "$HOME/Applications/luno.app"; do
    if [ -z "$app" ] && [ -e "$place/Contents/MacOS/luno-bin" ]; then app="$place"; fi
  done
  if [ -z "$app" ]; then  # somewhere else on this Mac, but not on a disk that only installs it
    app=$(mdfind 'kMDItemCFBundleIdentifier == "io.github.pxdns.luno"' 2>/dev/null | grep -v '^/Volumes/' | head -1 || true)
  fi
  [ -n "$app" ] && [ -e "$app/Contents/MacOS/luno-bin" ] || stop "No luno was found on this Mac. Drag it into Applications first, then run this again."
  if ! codesign --verify --deep --strict "$app" 2>/dev/null; then
    stop "This copy of luno is damaged or was changed. Get it again at https://thebrowserluno.vercel.app/#get"
  fi
  good "$app is complete."
  if ! xattr -r "$app" 2>/dev/null | grep -q com.apple.quarantine; then
    good "macOS is not holding it back. There is nothing to fix."
    exit 0
  fi
  say
  say "  macOS stops luno because it came from the internet and has no paid Apple certificate."
  say "  This clears that mark from luno (xattr -cr), and touches no other app."
  say "  macOS will then open it without checking it."
  say
  if [ "${1:-}" != --yes ]; then
    yes_typed "Do that?" "Add --yes to go on." || stop "Nothing was changed."
  fi
  xattr -cr "$app" 2>/dev/null || true
  if xattr -r "$app" 2>/dev/null | grep -q com.apple.quarantine; then stop "macOS did not allow it. Use System Settings, Privacy & Security, Open Anyway instead."; fi
  good "Done. Open luno from Applications."
  say
}

main "$@"
