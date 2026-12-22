#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
# version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.
# Installs luno on a Mac or on Linux: finds the version for this computer, shows the terms, checks the download, installs it.
#
#   curl -fsSL https://thebrowserluno.vercel.app/install.sh | sh
#
#   --agree      you have read https://thebrowserluno.vercel.app/terms.html and agree
#   --portable   Linux: only for you, in ~/.local, without an administrator
set -eu

SITE=${LUNO_SITE:-https://thebrowserluno.vercel.app}
FILES=${LUNO_FILES:-https://github.com/pxdns/luno/releases/latest/download}
work=
disk=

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

logo() {
  say
  line 117 '         ▄▄▄▄▄▄▄▄' ''
  line 117 '     ▄▄████████████▄▄' ''
  line 111 '   ▄██████████████████▄' ''
  line 75 '  ▄████████████████████▄' ''
  line 75 ' ▄██████████████████████▄ ' '    ██'
  line 75 ' █████████████▀▀  ▄██████ ' '    ██  ▄▄  ▄▄  ▄▄▄▄▄    ▄▄▄▄'
  line 39 ' ███████████▀ ▄██████████ ' '    ██  ██  ██  ██▀▀██  ██▀▀██'
  line 33 ' ███████▀▀  ▄████████████ ' '    ██  ██  ██  ██  ██  ██  ██'
  line 33 ' ▀████ ▄▄▄███▀▀▀▀██████▀  ' '    ██  ▀█████  ██  ██  ▀████▀'
  line 33 '  ▀███▄ ▀███████████▀▀' ''
  line 27 '   ▀████▄▄  ▀▀▀▀▀▀  ▄▄▀' ''
  line 27 '     ▀▀████████████▀▀' ''
  line 27 '         ▀▀▀▀▀▀▀▀' ''
  say
}

# One line of the logo: its own blue for the pangolin, then the name.
line() {
  if [ -n "$blue" ]; then printf '%s[38;5;%sm%s%s[0;1m%s%s\n' "$e" "$1" "$2" "$e" "$3" "$plain"; else say "$2$3"; fi
}

tidy() {
  if [ -n "$disk" ]; then hdiutil detach "$disk" -quiet 2>/dev/null || true; fi
  if [ -n "$work" ]; then rm -rf "$work"; fi
}

which_file() {
  cpu=$(uname -m)
  case "$(uname -s)" in
    Darwin)
      system=mac kind=dmg
      # A terminal running through Rosetta says Intel on an M chip.
      if [ "$cpu" = arm64 ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then cpu=arm64; else cpu=x64; fi
      name="macos-$cpu"
      what="a Mac with an $([ "$cpu" = arm64 ] && echo M || echo Intel) chip"
      ;;
    Linux)
      system=linux
      case "$cpu" in
        x86_64 | amd64) cpu=x64 ;;
        aarch64 | arm64) cpu=arm64 ;;
        *) stop "luno is made for x64 and ARM64 computers. This one is $cpu." ;;
      esac
      if getconf GNU_LIBC_VERSION >/dev/null 2>&1; then :; else stop "luno needs a Linux with glibc. This one has another C library."; fi
      name="linux-$cpu"
      if [ -z "$portable" ] && command -v dpkg >/dev/null && command -v apt-get >/dev/null; then kind=deb; else kind=tar.xz; fi
      what="$(. /etc/os-release 2>/dev/null && echo "${NAME:-Linux}" || echo Linux), $cpu"
      ;;
    *) stop "This script is for Mac and Linux. For Windows, see $SITE/#get" ;;
  esac
  file="luno-$name.$kind"
}

# Follows a download's size on the disk and draws it as a bar.
download() {
  total=$(curl -fsSLI "$FILES/$file" 2>/dev/null | tr -d '\r' | awk 'tolower($1) == "content-length:" { n = $2 } END { print n + 0 }') || total=0
  : >"$work/$file"
  curl -fsSL --retry 3 "$FILES/$file" -o "$work/$file" &
  job=$!
  if [ -t 1 ] && [ "${total:-0}" -gt 0 ]; then
    while kill -0 "$job" 2>/dev/null; do
      bar; sleep 0.2
    done
  fi
  wait "$job" || { say; stop "The download did not finish. Nothing was installed."; }
  if [ -t 1 ] && [ "${total:-0}" -gt 0 ]; then bar; say; fi
}

bar() {
  have=$(wc -c <"$work/$file" 2>/dev/null || echo 0)
  awk -v a="$have" -v b="$total" -v blue="$blue" -v dim="$grey" -v plain="$plain" 'BEGIN {
    p = a / b; if (p > 1) p = 1
    for (i = 0; i < 30; i++) if (i < p * 30) on = on "━"; else off = off "━"
    printf "\r    %s%s%s%s%s %3d%%  %d of %d MB ", blue, on, plain dim, off, plain, p * 100, a / 1e6, b / 1e6
  }'
}

check() {
  curl -fsSL --retry 3 "$FILES/SHA256SUMS" -o "$work/SHA256SUMS" || stop "The list of checksums could not be loaded. Nothing was installed."
  want=$(awk -v f="$file" '$2 == f || $2 == "*" f { print $1 }' "$work/SHA256SUMS")
  if command -v sha256sum >/dev/null; then got=$(sha256sum "$work/$file" | cut -d' ' -f1); else got=$(shasum -a 256 "$work/$file" | cut -d' ' -f1); fi
  if [ -z "$want" ] || [ "$want" != "$got" ]; then stop "The download is not the file that was published. Nothing was installed."; fi
}

on_mac() {
  apps=/Applications
  if [ ! -w "$apps" ]; then apps="$HOME/Applications"; mkdir -p "$apps"; fi
  app="$apps/luno.app"
  if [ -e "$app" ] && [ ! -e "$app/Contents/MacOS/luno-bin" ]; then stop "$app is there already and is not luno. Nothing was changed."; fi
  if pgrep -f "^$app/Contents/MacOS/" >/dev/null; then stop "luno is open. Close it, then run this again."; fi
  # The terms were agreed to above; this is the same question, asked by the disk.
  printf 'Y\n' | PAGER=cat hdiutil attach "$work/$file" -nobrowse -readonly -mountpoint "$work/disk" >/dev/null || stop "The disk could not be opened."
  disk="$work/disk"
  codesign --verify --deep --strict "$disk/luno.app" 2>/dev/null || stop "The app on the disk is damaged. Nothing was installed."
  rm -rf "$app.new"
  ditto "$disk/luno.app" "$app.new"
  rm -rf "$app"
  mv "$app.new" "$app"
}

on_linux() {
  if [ "$kind" = deb ]; then
    chmod 755 "$work"
    as=
    if [ "$(id -u)" != 0 ]; then
      command -v sudo >/dev/null || stop "This needs an administrator. To install it only for you, add --portable."
      as="sudo"
      step "Installing needs an administrator, so your computer may ask for your password."
    fi
    # Agreed to above, so the package does not ask again.
    $as env DEBIAN_FRONTEND=noninteractive apt-get install -y -q "$work/$file" >"$work/log" 2>&1 || { tail -15 "$work/log" >&2; stop "The package could not be installed."; }
  else
    tar -xJf "$work/$file" -C "$work"
    [ -x "$work/luno/install.sh" ] || stop "This version of luno cannot be installed this way yet. Get it at $SITE/#get"
    "$work/luno/install.sh" --agree >"$work/log" 2>&1 || { tail -5 "$work/log" >&2; stop "luno could not be installed."; }
  fi
}

next() {
  printf '\n  %sluno is installed.%s\n\n' "$bold$green" "$plain"
  if [ "$system" = mac ]; then
    say "  ${gold}1${plain}  Open luno from Applications."
  elif [ "$kind" = deb ]; then
    say "  ${gold}1${plain}  Open luno from your apps, or type: luno"
  else
    say "  ${gold}1${plain}  Open luno from your apps, or run: ~/.local/bin/luno"
    grep "This Ubuntu limits" "$work/log" | sed 's/^/     /' || true
  fi
  say "  ${gold}2${plain}  The first time, it shows you around, and can bring your things from another browser."
  say "  ${gold}3${plain}  Something wrong? https://github.com/pxdns/luno/issues"
  say
}

main() {
  agree='' portable=''
  for word in "$@"; do
    case "$word" in
      --agree) agree=yes ;;
      --portable) portable=yes ;;
      *) echo "usage: install.sh [--agree] [--portable]" >&2; exit 2 ;;
    esac
  done
  look
  logo
  command -v curl >/dev/null || stop "This needs curl."
  which_file
  good "This computer is $what."
  work=$(mktemp -d)
  trap tidy EXIT
  trap 'exit 130' INT TERM
  if [ -z "$agree" ]; then
    curl -fsSL "$SITE/terms.txt" -o "$work/terms" || stop "The terms could not be loaded. Nothing was installed."
    say
    awk -v head="$bold$blue" -v text="" -v plain="$plain" '{ print "    " ($0 != "" && $0 == toupper($0) ? head : text) $0 plain }' "$work/terms"
    say
    yes_typed "Do you agree to these terms?" "If you agree to $SITE/terms.html, add --agree." || stop "Nothing was installed."
    say
  fi
  step "Loading $file"
  download
  check
  good "It is the file that was published."
  step "Installing"
  "on_$system"
  next
}

# Everything stands in main, so that half a download of this script does nothing.
main "$@"
