The first luno you can download.

| Your computer | Download |
|---|---|
| Mac with an M chip | `luno-macos-arm64.dmg` |
| Mac with an Intel chip | `luno-macos-x64.dmg` |
| Windows | `luno-windows-x64.msi` |
| Windows on ARM | `luno-windows-arm64.msi` |
| Ubuntu, Debian, Mint | `luno-linux-x64.deb` (ARM: `luno-linux-arm64.deb`) |
| Other Linux | `luno-linux-x64.tar.xz` (ARM: `luno-linux-arm64.tar.xz`) |

**The first time you open it.** luno has no paid Apple or Microsoft certificate yet, so both systems warn you.

- Mac: open luno once and close the warning. Then go to System Settings, Privacy & Security, and choose Open Anyway.
- Mac, in one line: `curl -fsSL https://thebrowserluno.vercel.app/fix/fix.sh | sh` asks first, then takes the warning off luno alone.
- Windows: choose More info, then Run anyway.

`SHA256SUMS` lets you check that a download arrived unchanged.

Every one of these files was installed and opened on its own system before it was published. Not tried yet: Halo at the notch of a real MacBook, and playing films from services that need copy protection.

luno is based on Zen Browser and Mozilla Firefox, and is not made or supported by either. Source code and licences: `fork/NOTICE.md`.
