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

No administrator password? Install it only for yourself (from version 1.0.1 on):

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

Version 1.0.0:

| Your computer | File | Virus check |
|---|---|---|
| Mac, M chip | [`luno-macos-arm64.dmg`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-macos-arm64.dmg) | [Check](https://www.virustotal.com/gui/file/e2b21123745ff7d04f89a6c32b9054b02390ecc0abf4901cd45f8d7a6ec8ef6c) |
| Mac, Intel chip | [`luno-macos-x64.dmg`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-macos-x64.dmg) | [Check](https://www.virustotal.com/gui/file/9359faee12f2d4b541263c8c7e624a3d7973e20947a8214122e3795d88a34406) |
| Windows | [`luno-windows-x64.msi`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-windows-x64.msi) | [Check](https://www.virustotal.com/gui/file/66aca4e7777bf30d2a84f8fcac2e88e7481ed2d83b8f2de74052013c0861ff6d) |
| Windows on ARM | [`luno-windows-arm64.msi`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-windows-arm64.msi) | [Check](https://www.virustotal.com/gui/file/ae5fe5aa9eaa27e6cc6e010a99bd4e58c8a44f93f4d6fef8cbfbd3128f5d7c6a) |
| Ubuntu, Debian, Mint | [`luno-linux-x64.deb`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-linux-x64.deb) | [Check](https://www.virustotal.com/gui/file/dc75b0d5161fce5b9bbe2ebe21baf629b862c9744603970b77f85fc297e9692d) |
| Ubuntu, Debian on ARM | [`luno-linux-arm64.deb`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-linux-arm64.deb) | [Check](https://www.virustotal.com/gui/file/581bb3133b83d3e78c736cf1cc35dc6eea67d0446354deeb9e92ce896f728dcf) |
| Other Linux | [`luno-linux-x64.tar.xz`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-linux-x64.tar.xz) | [Check](https://www.virustotal.com/gui/file/a050e42c983e363e196331c4be2c9379bd9270f4aaf11e8276dc23db00998f48) |
| Other Linux on ARM | [`luno-linux-arm64.tar.xz`](https://github.com/pxdns/luno/releases/download/v1.0.0/luno-linux-arm64.tar.xz) | [Check](https://www.virustotal.com/gui/file/9fc2fd1c3212595a08ca2b3169f68b7c31739b9299d7be8e1de6ba6f354aa8f4) |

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
