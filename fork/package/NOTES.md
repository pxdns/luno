New in this version:

- **A security fix; please update.** luno runs extensions from the Chrome Web Store without Mozilla's signature, because it checks Google's instead. It recognised them by their ID alone, so an unsigned extension from somewhere else with such an ID could have been added too, if you agreed to it. That is refused now.
- Extensions you already have keep working.
- **Aide**, an agent beside your tabs (main menu, Aide) or in the terminal with `luno aide`. It works with your own account at an AI provider, or a model on your computer, and sends nothing until you add one and write to it. It can read and use pages, change files and run commands in a folder you choose, and asks first.
- `luno --chrome on` lets luno's extension for Chrome show what other apps play.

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
- Mac, in one line: `curl -fsSL https://thebrowserluno.vercel.app/fix/fix.sh | sh` asks first, then clears the mark on luno that causes the warning.
- Windows: choose More info, then Run anyway. Or in PowerShell: `irm https://thebrowserluno.vercel.app/fix/fix.ps1 | iex`.

`SHA256SUMS` lets you check that a download arrived unchanged.

Every one of these files was installed and opened on its own system before it was published. Not tried yet: Halo at the notch of a real MacBook, and playing films from services that need copy protection.

luno is based on Zen Browser and Mozilla Firefox, and is not made or supported by either. Source code and licences: `fork/NOTICE.md`.
