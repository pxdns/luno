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

Version 1.0.1:

| Your computer | File | Virus check |
|---|---|---|
| Mac, M chip | [`luno-macos-arm64.dmg`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-macos-arm64.dmg) | [Check](https://www.virustotal.com/gui/file/ef19e0d79dee8a8077907babd055167eb4a2771bf61aa9ccefc05e648a4bf9c4) |
| Mac, Intel chip | [`luno-macos-x64.dmg`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-macos-x64.dmg) | [Check](https://www.virustotal.com/gui/file/cb52a409552bcd392e3d698cd8d102a3943fb67061e988a3dc39c825bb5e829b) |
| Windows | [`luno-windows-x64.msi`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-windows-x64.msi) | [Check](https://www.virustotal.com/gui/file/2173066efb0c29cb3654a0069e1bb1027bc73619e46c2266ed2d04c1f205c160) |
| Windows on ARM | [`luno-windows-arm64.msi`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-windows-arm64.msi) | [Check](https://www.virustotal.com/gui/file/36cda1bdca4ff5beb50db1946bc3cce6653e1c3e7881479c892893d905f1acae) |
| Ubuntu, Debian, Mint | [`luno-linux-x64.deb`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-linux-x64.deb) | [Check](https://www.virustotal.com/gui/file/8ddba80dd934eedf8b52c3d4205ab24afa4a627b7376cd3c1fb85a1dbe27ad6d) |
| Ubuntu, Debian on ARM | [`luno-linux-arm64.deb`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-linux-arm64.deb) | [Check](https://www.virustotal.com/gui/file/25011595a39e5487cda1c67b3ddc7295f2e2a4646550777d376d4c818881c56c) |
| Other Linux | [`luno-linux-x64.tar.xz`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-linux-x64.tar.xz) | [Check](https://www.virustotal.com/gui/file/4f057e5dae566a97d566e622438a73a56b344e50c4928bc5ee5d0f6e79bdffcf) |
| Other Linux on ARM | [`luno-linux-arm64.tar.xz`](https://github.com/pxdns/luno/releases/download/v1.0.1/luno-linux-arm64.tar.xz) | [Check](https://www.virustotal.com/gui/file/8b18396c8f89090f05ca6fb3d2ef1fdd6fff469ac73caedd5b7220fac7259bba) |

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
