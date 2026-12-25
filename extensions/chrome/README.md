# luno for Chrome

What luno has, for people who stay with Chrome: Spaces, a new tab, an ad blocker, a player for everything
that is playing, Lull, Keepsake and Aide. It needs Chrome 144 or newer.

## Install

1. Download [`luno-for-chrome.zip`](../luno-for-chrome.zip) and unpack it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Press **Load unpacked** and choose the folder.

Turn off any other ad blocker, and Aide for Chrome if you have it: Aide is in this one.

## What is in it

- **Spaces.** Each Space is a tab group, so your Spaces are where Chrome has your tabs: in the row at the top,
  or down the left with vertical tabs. Press one there and it opens, while the others fold away. The new tab shows
  them on the same side. On the new tab and in the sidebar, scroll right or left to go to the next one. Each has its own colour, icon, kept pages and download folder.
- **The sidebar**, in Chrome's side panel: `Alt+Shift+L`.
- **Blocker.** [uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home) by Raymond Hill, with a panel of our
  own. The lists for single countries are left out to keep the download small.
- **Halo, the player.** Pin the extension (puzzle piece, then the pin) and its button opens the player beside Chrome's
  own media button, which no extension can change or replace. It is on the new tab and in the sidebar too. It shows what plays in any tab, with the page's own next and previous. For other apps too, luno itself has to be
  installed, in a version after 1.0.2, as an extension cannot see other apps. Run once:

  ```
  luno --chrome on
  ```

  `luno --chrome off` ends it.
- **Lull**, **Keepsake** (off until you turn it on; it remembers what you copy on web pages) and **Aide**
  ([more about Aide](../aide/README.md)).

## What Chrome does not allow

- An extension cannot change Chrome's own tab strip, address bar, media button or menus.
- Chrome does not tell extensions whether vertical tabs are on. The new tab finds out by measuring the window; you can
  also choose the side yourself in Settings.
- Incognito windows are left alone.
- A terminal, locked Spaces and Halo at the top of the screen are only in luno.

## For developers

`scripts/pack-chrome` puts the zip together from this folder, Aide, parts of luno itself and the release of uBlock
Origin Lite in `ublock.json`. `tests/aide/luno-chrome.test.mjs` runs it in a real Chromium.

Chrome is a trademark of Google. This extension is not made or approved by Google.
