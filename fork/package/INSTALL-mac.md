# Install luno on your Mac

1. Drag luno into Applications.
2. Open it from Applications. The first time, macOS warns you, because luno has no paid Apple certificate yet. Choose Done.
3. Open System Settings, Privacy & Security, scroll down and choose Open Anyway.

## If macOS still will not open it

Drag luno into Applications first. Then open Terminal, copy this line, paste it and press Enter:

    curl -fsSL https://thebrowserluno.vercel.app/fix/fix.sh | sh

It finds luno on your Mac, asks you, then runs `xattr -cr` on it: that clears the "came from the internet" mark, and touches no other app.
macOS then opens luno without checking it. You can read the script first: https://thebrowserluno.vercel.app/fix/fix.sh

## Is it safe?

Check the file you downloaded with many antivirus programs at once: https://www.virustotal.com
The published fingerprints are at https://github.com/pxdns/luno/releases/latest

Something wrong? https://github.com/pxdns/luno/issues
