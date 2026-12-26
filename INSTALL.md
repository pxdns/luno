# Install luno

Copy the line for your computer, paste it, press Enter. Or download the file yourself from the [table below](#download-it-yourself).

## Mac

Open Terminal and run:

```sh
curl -fsSL https://thebrowserluno.vercel.app/install.sh | sh
```

## Linux

Open a terminal and run:

```sh
curl -fsSL https://thebrowserluno.vercel.app/install.sh | sh
```

No administrator password? Install it only for yourself:

```sh
curl -fsSL https://thebrowserluno.vercel.app/install.sh | sh -s -- --portable
```

## Windows

Open PowerShell and run:

```powershell
irm https://thebrowserluno.vercel.app/install.ps1 | iex
```

## What these lines do

They find the version for your computer, show luno's [terms](https://thebrowserluno.vercel.app/terms.html), load the file from this project's
[releases](https://github.com/pxdns/luno/releases), compare it with the published checksum, and install it. Nothing is installed before you agree.
You can read them first: [install.sh](site/install.sh), [install.ps1](site/install.ps1).

## Your Mac will not open luno

This happens when you downloaded the `.dmg` in a browser. luno has no paid Apple certificate yet, so macOS stops it. Either choose Open Anyway in
System Settings, Privacy & Security, or run:

```sh
curl -fsSL https://thebrowserluno.vercel.app/fix/fix.sh | sh
```

It asks first, then runs `xattr -cr` on luno, which clears the "came from the internet" mark. It touches no other app. macOS then opens luno without checking it, so use it only
for a luno from this page. The script: [fix.sh](site/fix/fix.sh).

## Windows warns about luno

This happens when you downloaded the `.msi` in a browser. Either choose More info, then Run anyway, or run this in PowerShell:

```powershell
irm https://thebrowserluno.vercel.app/fix/fix.ps1 | iex
```

It looks for luno in your Downloads, on the desktop and among your programs, checks that the installer is the published file, asks, and takes the
"came from the internet" mark off it. It changes no setting of Windows. Smart App Control, which some Windows 11 PCs have on, can still refuse apps
without a paid certificate. The script: [fix.ps1](site/fix/fix.ps1).

## Download it yourself

Version 1.0.2:

| Your computer | File | Virus check |
|---|---|---|
| Mac, M chip | [`luno-macos-arm64.dmg`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-macos-arm64.dmg) | [Check](https://www.virustotal.com/gui/file/8b6d5f3896ac62aad2a8c09b97387fd88e8141b7ee49eaa51f6670772a338999) |
| Mac, Intel chip | [`luno-macos-x64.dmg`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-macos-x64.dmg) | [Check](https://www.virustotal.com/gui/file/824c570ed930b158c08a57114a68329bc49845f04b6458e3c3d4b75a66cdfb8a) |
| Windows | [`luno-windows-x64.msi`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-windows-x64.msi) | [Check](https://www.virustotal.com/gui/file/00cb28fc443633634a3d8956a7c06e7bc6a7f13d6bf22b5a267f512d0f01f8ce) |
| Windows on ARM | [`luno-windows-arm64.msi`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-windows-arm64.msi) | [Check](https://www.virustotal.com/gui/file/2801e2005df6499569242626e29c80f6cbe98f43f0212834bc00d2d1692e6efd) |
| Ubuntu, Debian, Mint | [`luno-linux-x64.deb`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-linux-x64.deb) | [Check](https://www.virustotal.com/gui/file/0a0a1bfe9be0092d653118b84c4536c74c0b926aa9dd7836853b962e7be7b2e1) |
| Ubuntu, Debian on ARM | [`luno-linux-arm64.deb`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-linux-arm64.deb) | [Check](https://www.virustotal.com/gui/file/a010179ba16332d86b7a40e94562bd84fc88a52e0bdcd0439d3faf7d9fb61d1a) |
| Other Linux | [`luno-linux-x64.tar.xz`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-linux-x64.tar.xz) | [Check](https://www.virustotal.com/gui/file/c0bc0281c71c973083156dde3e3b9b2c67cb4a5c259e5272541b95148b5aff31) |
| Other Linux on ARM | [`luno-linux-arm64.tar.xz`](https://github.com/pxdns/luno/releases/download/v1.0.2/luno-linux-arm64.tar.xz) | [Check](https://www.virustotal.com/gui/file/3a98e752e42c8c12dd59942eeb89aa607cd501e8e65045a73a0aec60fdc03dbc) |

## Check it for viruses

Each **Check** link opens [VirusTotal](https://www.virustotal.com), which runs a file through many antivirus programs. The link carries the file's own
SHA-256 fingerprint, so what you see there is about exactly this file.

- It says the file was not found? Then nobody has checked it there yet. Choose your downloaded file on [their front page](https://www.virustotal.com/gui/home/upload).
- One or two of the many programs may complain about a new app without a paid certificate. Look at what they name, and
  [tell us](https://github.com/pxdns/luno/issues).

To see that your download is the published file, compare its fingerprint with
[SHA256SUMS](https://github.com/pxdns/luno/releases/latest/download/SHA256SUMS):

```sh
shasum -a 256 luno-*          # Mac
sha256sum luno-*              # Linux
```

```powershell
Get-FileHash luno-*.msi       # Windows
```
