# luno for Chrome

What luno has, for people who stay with Chrome: Spaces, a new tab, an ad blocker, a player for everything
that is playing, Lull, Keepsake and Aide. It needs Chrome 144 or newer.

## Install

1. Download [`luno-for-chrome.zip`](../luno-for-chrome.zip) and unpack it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Press **Load unpacked** and choose the folder.

To update, unpack the new zip over the old folder and press the round arrow on luno's card in `chrome://extensions`.
Without that, Chrome goes on with the old version.

Turn off any other ad blocker, and Aide for Chrome if you have it: Aide is in this one.

## What is in it

- **Spaces.** Chrome's own row of tabs shows one Space at a time. Every other Space is one tab at its end, with its
  name and icon: those before yours on the left, those after it on the right. Press it, and its tabs take the place of
  these. On Linux Chrome also goes through its tabs when you scroll over the row at the top, so there you scroll right or
  left into the next Space. `Alt+Shift+.` and `Alt+Shift+,` do the same everywhere, and vertical tabs work too. It makes
  no tab groups, and your own stay as they are. Each Space has its own colour, icon, kept pages and download folder.
- **The side of the new tab.** Your Spaces, their tabs, the player and the rest are a part of the new tab itself, on the
  same sky. The round button at the top folds them away.
- **One button.** On websites, pin the extension (puzzle piece, then the pin): its button, or `Alt+Shift+L`,
  opens a small window with your Spaces, the player, the blocker, Keepsake, a timer and Lull. Right-click a Space there
  to edit it or to move a tab to it. Only Aide opens beside the page, in Chrome's side panel, as a chat has to stay open while you look at it.
- **New tab.** Your sites and the player on a sky with real clouds, in the colour of the Space. The glass is clear in
  light mode and black in dark mode.
- **Blocker.** [uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home) by Raymond Hill, with a panel of our
  own. The lists for single countries are left out to keep the download small.
- **Halo, the player.** It is behind the button and on the new tab, beside Chrome's own media button, which no
  extension can change or replace. It shows what plays in any tab, with the page's own next and previous.
  For other apps too, luno itself has to be
  installed, in a version after 1.0.2, as an extension cannot see other apps. Run once:

  ```
  luno --chrome on
  ```

  `luno --chrome off` ends it.
- **Lull**, **Keepsake** (off until you turn it on; it remembers what you copy on web pages) and **Aide**
  ([more about Aide](../aide/README.md)).

## What Chrome does not allow

- An extension cannot change how Chrome's own tab strip, address bar, media button or menus look. A theme can colour
  the first two, so there are two that put them on the same sky: [`luno-theme-day.zip`](../luno-theme-day.zip) for light
  mode and [`luno-theme-night.zip`](../luno-theme-night.zip) for dark mode. Load one the same way. Chrome's settings,
  under Appearance, take it off again.
- An extension cannot hide tabs, so the tabs of your other Spaces wait in a minimised window. Leave it open: closing it
  closes them.
- An extension cannot notice scrolling over Chrome's row of tabs. What works there is Chrome's own doing, on Linux.
- Incognito windows are left alone.
- A terminal, locked Spaces and Halo at the top of the screen are only in luno.

## For developers

`scripts/pack-chrome` puts the zip together from this folder, Aide, parts of luno itself and the release of uBlock
Origin Lite in `ublock.json`. `tests/aide/luno-chrome.test.mjs` runs it in a real Chromium.

Chrome is a trademark of Google. This extension is not made or approved by Google.
