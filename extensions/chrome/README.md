# luno for Chrome

What luno has, for people who stay with Chrome: Spaces, a new tab, an ad blocker, a player for everything
that is playing, Lull, Keepsake and Aide. It needs Chrome 144 or newer.

## Install

1. Download [`luno-for-chrome.zip`](../luno-for-chrome.zip) and unpack it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Press **Load unpacked** and choose the folder.

The same with pictures: [luno's help page](https://thebrowserluno.vercel.app/help.html).

To update, unpack the new zip over the old folder and press the round arrow on luno's card in `chrome://extensions`.
Without that, Chrome goes on with the old version.

Turn off any other ad blocker, and Aide for Chrome if you have it: Aide is in this one.

Only want the look of the new tab? There is a [small extension with just that](../chrome-newtab/README.md).

## What is in it

- **Spaces.** Chrome's own row of tabs shows one Space at a time, and only its tabs. Change the Space, and its tabs take
  their place. It makes no tab groups, and your own stay as they are. Each Space has its own colour, icon, kept pages and
  download folder. There are three ways to go from one to the next:
  - **At the top of the new tab**, or over its tabs on the left, move two fingers left or right (or turn the mouse wheel
    with Shift). Below that, and on websites, the same move is still Chrome's own back and forward. The whole page goes along: the
    sky, the word, the name and the tabs. On the left are the Space's tabs, the player and the rest. Press the Space's
    name for the colour wheel. The round button at the top folds the side away.
  - **Over any website**, press `Alt+Shift+S`, or Spaces under luno's button. All Spaces lie side by side: move left and
    right between them, scroll through the tabs, and press one to go there. The slider below sets how wide the tabs are.
    Escape closes it. Chrome lets no extension onto its own pages, such as its settings; there luno's button opens.
  - **luno's button** beside the address bar has the icon and colour of the Space you are in. Pin it (puzzle piece, then
    the pin). It, or `Alt+Shift+L`, opens a small window with your Spaces, the player, the blocker, Keepsake, a timer
    and Lull.

  `Alt+Shift+.` and `Alt+Shift+,` go to the next Space and the one before, anywhere. Right-click a Space to edit it or to
  move a tab to it. Aide opens beside the page, in Chrome's side panel. If you want a shortcut for it, set one at
  `chrome://extensions/shortcuts`.
- **New tab.** Your sites and the player on a sky with real clouds, in the colour of the Space. The glass is clear in
  light mode and black in dark mode.
- **Tabs of glass, tinted glass or brushed metal**, in the colour of the Space: choose in Settings, under Look.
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

- An extension cannot change how Chrome's own tab strip, address bar, media button or menus look. A theme can change the
  look of the first two, but not with each Space. There are four:

  | | Light mode | Dark mode |
  |---|---|---|
  | Glass tabs on the sky | [`luno-theme-day.zip`](../luno-theme-day.zip) | [`luno-theme-night.zip`](../luno-theme-night.zip) |
  | Brushed metal | [`luno-theme-metal-day.zip`](../luno-theme-metal-day.zip) | [`luno-theme-metal-night.zip`](../luno-theme-metal-night.zip) |

  Load one the same way as luno for Chrome. Chrome's settings, under Appearance, take it off again.
- An extension cannot hide tabs, so the tabs of your other Spaces wait in a minimised window. Leave it open: closing it
  closes them.
- An extension cannot draw above the address bar, replace Chrome's row of tabs or notice scrolling over it.
- Incognito windows are left alone.
- A terminal, locked Spaces and Halo at the top of the screen are only in luno.

## For developers

`scripts/pack-chrome` puts the zip together from this folder, Aide, parts of luno itself and the release of uBlock
Origin Lite in `ublock.json`. `tests/aide/luno-chrome.test.mjs` runs it in a real Chromium.

Chrome is a trademark of Google. This extension is not made or approved by Google.
