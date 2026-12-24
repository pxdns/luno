# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Every change luno makes to Zen's own files. Each old text must be found exactly once."""

SITE = "https://thebrowserluno.vercel.app"
REPO = "https://github.com/pxdns/luno"

C = "chrome/browser/content/browser/"
LICENCE_URLS = [f"{SITE}/legal.html", f"{SITE}/privacy.html", f"{SITE}/terms.html"]

# The colours a new Space starts with, in turn: day, sunset, sea, dusk and night. The theme wheel changes them. Zen's Spaces start grey.
SPACE_COLOURS = """[
        [[92, 172, 246], [176, 214, 250]],
        [[246, 172, 140], [196, 148, 214]],
        [[112, 200, 186], [122, 186, 236]],
        [[158, 146, 236], [214, 170, 230]],
        [[86, 112, 178], [138, 160, 214]],
      ]"""

APP = {
    # Reached only by its address; the "+" button shows the sky without a page.
    # Firefox's own page is never started, so waiting for it would leave the tab white for ever.
    "modules/AboutNewTabRedirector.sys.mjs": [
        ("  get defaultURL() {\n", "  get defaultURL() {\n    return this.getChromeURI().spec;\n    // eslint-disable-next-line no-unreachable\n"),
        ("    if (!this.#addonInitialized) {\n", "    if (this.#addonInitialized === null) {\n"),
    ],
    "chrome/browser/content/browser/blanktab.html": [
        ("content=\"default-src 'none'; style-src chrome:; object-src 'none'\"", "content=\"default-src 'none'; style-src chrome:; img-src chrome:; object-src 'none'\""),
        ("  </head>\n", "    <link rel=\"stylesheet\" href=\"chrome://browser/content/luno/newtab.css\" />\n  </head>\n"),
    ],
    "chrome/browser/content/browser/utilityOverlay.js": [
        ('function openHelpLink(aHelpTopic) {\n', 'function openHelpLink(aHelpTopic) {\n  if (aHelpTopic == "firefox-help") {\n    openTrustedLinkIn("'+REPO+'#readme", "tab");\n    return;\n  }\n'),
    ],
    # ---- names, links and services that belong to Zen ----
    "defaults/preferences/firefox-branding.js": [
        ("https://zen-browser.app/whatsnew?v=%VERSION%", ""),
        ("https://zen-browser.app/welcome/", ""),
        ("https://zen-browser.app/privacy-policy/", f"{SITE}/privacy.html"),
        ("https://zen-browser.app/download/", f"{REPO}/releases/latest"),
        ("https://zen-browser.app/release-notes/latest/", f"{REPO}/releases/latest"),
        ("https://zen-browser.app/whatsnew/", f"{REPO}/releases"),
        ("https://www.zen-browser.app/release-notes/%VERSION%/", f"{REPO}/releases"),
        ("https://zen-browser.app/release-notes/%VERSION%/", f"{REPO}/releases"),
    ],
    "defaults/preferences/firefox.js": [
        ("https://zen-browser.app/*", f"{SITE}/mods/*"),
        ("https://share.zen-browser.app", ""),
    ],
    "modules/zen/share/ZenShareManager.mjs": [
        # Sharing uploads tabs to a server. luno runs none, so the feature stays off without one.
        ("return !gZenWorkspaces.privateWindowOrDisabled;",
         'return !gZenWorkspaces.privateWindowOrDisabled && !!Services.prefs.getStringPref("zen.share.base-url", "");'),
    ],
    "modules/zen/integrations/ZenIntegrationsUI.sys.mjs": [
        ("https://links.zen-browser.app/integration-feedback", f"{REPO}/issues"),
    ],
    "modules/ZenUIMigration.sys.mjs": [
        ("https://docs.zen-browser.app/user-manual/window-sync", f"{SITE}/"),
    ],
    C + "ZenUpdates.mjs": [
        ("""      {
        url: "https://www.zen-browser.app/donate",
        l10nId: "zen-sidebar-notification-donate",
        icon: "chrome://browser/skin/zen-icons/heart-circle-fill.svg",
      },
""", ""),
    ],
    C + "zen-components/ZenMods.mjs": [
        # Zen's Mods store. Mods already in a profile keep working; none are fetched.
        ("    return `https://zen-browser.github.io/theme-store/themes/${modId}/theme.json`",
         "    throw new Error(`luno has no Mods store (${modId})`)"),
    ],
    C + "preferences/preferences.xhtml": [
        # Zen's shop for themes: luno does not use its server.
        ('id="category-zen-marketplace"', 'id="category-zen-marketplace" style="display: none"'),
        ("https://zen-browser.app/mods/", f"{REPO}"),
    ],
    C + "zen-components/windows/zen-settings-window.xhtml": [
        ('  <html:script type="module" src="chrome://browser/content/zen-components/windows/settings/ZenSettingsWindow.mjs"/>\n',
         '  <html:script type="module" src="chrome://browser/content/zen-components/windows/settings/ZenSettingsWindow.mjs"/>\n'
         '  <html:script type="module" src="chrome://browser/content/luno/settings.mjs"/>\n'),
        ("""          <html:div class="zen-settings-group">
            <html:h2 data-l10n-id="zen-settings-window-startup-header"/>
""", """          <html:div class="zen-settings-group">
            <html:h2>Chrome on this computer</html:h2>
            <html:div class="zen-settings-card">
              <html:div id="luno-chrome-choose" class="zen-settings-row" hidden="hidden">
                <html:label class="zen-settings-row-text" for="luno-chrome-profile">
                  <html:span>Keep luno in step with Chrome</html:span>
                  <html:span class="zen-settings-row-description">Brings your bookmarks, history, passwords, cards, extensions and settings, then follows what changes. Stay signed in to Chrome and it keeps syncing with your other devices.</html:span>
                </html:label>
                <html:select id="luno-chrome-profile"/>
                <html:button id="luno-chrome-link" class="zen-settings-button zen-settings-button-primary">Link</html:button>
              </html:div>
              <html:div id="luno-chrome-none" class="zen-settings-row">
                <html:span class="zen-settings-row-text">
                  <html:span>Keep luno in step with Chrome</html:span>
                  <html:span class="zen-settings-row-description">No Chrome profile was found. Install Chrome and sign in there, then open Settings again.</html:span>
                </html:span>
              </html:div>
              <html:div id="luno-chrome-linked" class="zen-settings-row" hidden="hidden">
                <html:span class="zen-settings-row-text">
                  <html:span id="luno-chrome-name"/>
                  <html:span id="luno-chrome-status" class="zen-settings-row-description" role="status"/>
                </html:span>
                <html:button id="luno-chrome-passwords" class="zen-settings-button" hidden="hidden">Open Passwords</html:button>
                <html:button id="luno-chrome-now" class="zen-settings-button">Sync now</html:button>
                <html:button id="luno-chrome-unlink" class="zen-settings-button">Unlink</html:button>
              </html:div>
            </html:div>
          </html:div>

          <html:div class="zen-settings-group">
            <html:h2 data-l10n-id="zen-settings-window-startup-header"/>
"""),
        ("""        <html:section id="zen-settings-pane-appearance" class="zen-settings-pane" role="tabpanel" data-pane="appearance" hidden="hidden">
""", """        <html:section id="zen-settings-pane-appearance" class="zen-settings-pane" role="tabpanel" data-pane="appearance" hidden="hidden">
          <html:div class="zen-settings-group">
            <html:h2>Around the browser</html:h2>
            <html:div class="zen-settings-card">
              <html:div class="zen-settings-row zen-settings-toggle-row">
                <html:label class="zen-settings-row-text" for="luno-island">
                  <html:span>Halo, at the top of the screen</html:span>
                  <html:span class="zen-settings-row-description">What any app is playing, a timer, your calendar, downloads and more, over whatever you are doing. Open it from the menu at any time.</html:span>
                </html:label>
                <html:moz-toggle id="luno-island" class="zen-settings-toggle" data-pref="luno.island.enabled"/>
              </html:div>
              <html:div class="zen-settings-row zen-settings-toggle-row">
                <html:label class="zen-settings-row-text" for="luno-island-volume">
                  <html:span>Volume and brightness in Halo</html:span>
                  <html:span class="zen-settings-row-description">Shows for a moment when they change.</html:span>
                </html:label>
                <html:moz-toggle id="luno-island-volume" class="zen-settings-toggle" data-pref="luno.island.show.volume"/>
              </html:div>
              <html:div class="zen-settings-row zen-settings-toggle-row">
                <html:label class="zen-settings-row-text" for="luno-island-battery">
                  <html:span>Battery in Halo</html:span>
                  <html:span class="zen-settings-row-description">Shows when you plug in or unplug, and when it runs low.</html:span>
                </html:label>
                <html:moz-toggle id="luno-island-battery" class="zen-settings-toggle" data-pref="luno.island.show.battery"/>
              </html:div>
              <html:div class="zen-settings-row zen-settings-toggle-row">
                <html:label class="zen-settings-row-text" for="luno-island-privacy">
                  <html:span>Camera, microphone and screen in Halo</html:span>
                  <html:span class="zen-settings-row-description">Shows a small light while one of them is in use.</html:span>
                </html:label>
                <html:moz-toggle id="luno-island-privacy" class="zen-settings-toggle" data-pref="luno.island.show.privacy"/>
              </html:div>
              <html:div class="zen-settings-row zen-settings-toggle-row">
                <html:label class="zen-settings-row-text" for="luno-tray">
                  <html:span>Keepsake in the menu bar or tray</html:span>
                  <html:span class="zen-settings-row-description">An icon that opens what you copied, over whatever you are doing.</html:span>
                </html:label>
                <html:moz-toggle id="luno-tray" class="zen-settings-toggle" data-pref="luno.tray.enabled"/>
              </html:div>
              <html:div class="zen-settings-row">
                <html:label class="zen-settings-row-text" for="luno-calendar">
                  <html:span>Your calendar in Halo</html:span>
                  <html:span id="luno-calendar-status" class="zen-settings-row-description" role="status">Paste the private address in iCal format from Google Calendar, iCloud or Outlook, or choose an .ics file.</html:span>
                </html:label>
              </html:div>
              <html:div class="zen-settings-row luno-calendar-row">
                <html:input id="luno-calendar" type="url" placeholder="https://…/basic.ics"/>
                <html:button id="luno-calendar-add" class="zen-settings-button">Add</html:button>
                <html:button id="luno-calendar-file" class="zen-settings-button">Choose file…</html:button>
              </html:div>
              <html:div id="luno-calendar-list" class="zen-settings-row" hidden="hidden"/>
              <html:div class="zen-settings-row zen-settings-toggle-row">
                <html:label class="zen-settings-row-text" for="luno-downloads-by-space">
                  <html:span>A download folder for each Space</html:span>
                  <html:span class="zen-settings-row-description">New downloads go into a folder named after the Space you are in, inside your Downloads folder.</html:span>
                </html:label>
                <html:moz-toggle id="luno-downloads-by-space" class="zen-settings-toggle" data-pref="luno.downloads.by-space"/>
              </html:div>
            </html:div>
          </html:div>
          <html:div class="zen-settings-group">
            <html:h2>New tab</html:h2>
            <html:div class="zen-settings-card">
              <html:div class="zen-settings-row">
                <html:label class="zen-settings-row-text" for="luno-newtab-blur">
                  <html:span>Soften the background</html:span>
                  <html:span class="zen-settings-row-description">Blurs the sky, or your own picture. All the way left is sharp.</html:span>
                </html:label>
                <html:input id="luno-newtab-blur" type="range" min="0" max="40" step="1" data-pref="luno.newtab.blur"/>
              </html:div>
              <html:div class="zen-settings-row">
                <html:span class="zen-settings-row-text">
                  <html:span>Your own picture</html:span>
                  <html:span id="luno-picture-status" class="zen-settings-row-description" role="status">Shows a picture of yours instead of the sky.</html:span>
                </html:span>
                <html:button id="luno-picture-choose" class="zen-settings-button">Choose…</html:button>
                <html:button id="luno-picture-remove" class="zen-settings-button" hidden="hidden">Remove</html:button>
              </html:div>
              <html:div class="zen-settings-row zen-settings-toggle-row">
                <html:label class="zen-settings-row-text" for="luno-newtab-bookmarks">
                  <html:span>Bookmarks</html:span>
                  <html:span class="zen-settings-row-description">The first twelve of your bookmarks toolbar.</html:span>
                </html:label>
                <html:moz-toggle id="luno-newtab-bookmarks" class="zen-settings-toggle" data-pref="luno.newtab.bookmarks"/>
              </html:div>
            </html:div>
          </html:div>
          <html:div class="zen-settings-group">
            <html:h2>Fonts</html:h2>
            <html:div class="zen-settings-card">
              <html:div class="zen-settings-row">
                <html:label class="zen-settings-row-text" for="luno-font-interface"><html:span>luno itself</html:span></html:label>
                <html:select id="luno-font-interface"/>
              </html:div>
              <html:div class="zen-settings-row">
                <html:label class="zen-settings-row-text" for="luno-font-terminal"><html:span>The terminal</html:span></html:label>
                <html:select id="luno-font-terminal"/>
              </html:div>
              <html:div class="zen-settings-row">
                <html:label class="zen-settings-row-text" for="luno-font-name">
                  <html:span>Add from Google Fonts</html:span>
                  <html:span class="zen-settings-row-description">Downloaded once and kept on this computer. Google sees your address when you press Add, and not after that.</html:span>
                </html:label>
                <html:input id="luno-font-name" type="text" list="luno-font-names" placeholder="Name of a font" maxlength="60"/>
                <html:datalist id="luno-font-names"/>
                <html:button id="luno-font-google" class="zen-settings-button">Add</html:button>
              </html:div>
              <html:div class="zen-settings-row">
                <html:span class="zen-settings-row-text">
                  <html:span>Add a font file</html:span>
                  <html:span id="luno-font-status" class="zen-settings-row-description" role="status">WOFF2, WOFF, TTF or OTF.</html:span>
                </html:span>
                <html:button id="luno-font-file" class="zen-settings-button">Choose…</html:button>
              </html:div>
              <html:div id="luno-font-list" class="zen-settings-row" hidden="hidden"/>
            </html:div>
          </html:div>
"""),
        ("""        <html:button class="zen-settings-category" data-action="open-mods">
          <html:img src="chrome://browser/skin/zen-icons/paintbrush.svg" alt=""/>
          <html:span data-l10n-id="zen-settings-window-link-mods"/>
        </html:button>
""", ""),
        ("""        <html:button class="zen-settings-category" data-action="open-donate">
          <html:img src="chrome://browser/skin/zen-icons/heart.svg" alt=""/>
          <html:span data-l10n-id="zen-settings-window-link-donate"/>
        </html:button>
""", ""),
    ],
    C + "zen-components/windows/zen-about.xhtml": [
        ('href="https://github.com/zen-browser/desktop"', f'href="{SITE}/legal.html"'),
        ("""          <html:a id="zen-about-donate" href="https://www.zen-browser.app/donate" data-l10n-id="zen-about-donate"/>
""", ""),
        ("https://github.com/zen-browser/desktop/issues", f"{REPO}/issues"),
        ("https://www.zen-browser.app/privacy-policy/", f"{SITE}/privacy.html"),
    ],
    C + "zen-components/windows/zen-about.js": [
        ("""      document.getElementById("zen-about-update").hidden = true;
      return;
""", """      this.lunoCheck();
      return;
"""),
        ("""  stopUpdateChecks() {
""", """  async lunoCheck() {
    const { LunoUpdate } = ChromeUtils.importESModule("resource:///modules/LunoUpdate.sys.mjs");
    const button = document.getElementById("zen-about-update-button");
    button.addEventListener("click", () => this.#buttonAction?.());
    this.#show("checking", { textId: "zen-about-update-checking" });
    try {
      const found = await LunoUpdate.check();
      if (found?.newer) {
        this.#show("available", {
          textId: "zen-about-update-available",
          textArgs: { version: found.version },
          buttonId: "zen-about-update-download-manually",
          action: () => this.openLink(LunoUpdate.downloadPage),
          primary: true,
        });
      } else {
        this.#show("up-to-date", { textId: "zen-about-update-up-to-date" });
      }
    } catch (e) {
      console.warn(e);
      this.#show("failed", {
        textId: "zen-about-update-checking-failed",
        buttonId: "zen-about-update-try-again",
        action: () => this.lunoCheck(),
      });
    }
  }

  stopUpdateChecks() {
"""),
    ],
    # ---- first start ----
    C + "zen-components/ZenWelcome.mjs": [
        ("""      <html:video id="zen-welcome-video" autoplay="" loop="" muted=""
                    disablepictureinpicture="" tabindex="-1"
                    src="chrome://browser/content/zen-videos/welcome-background.mp4"></html:video>
""", """      <html:img id="zen-welcome-video" alt="" draggable="false"
                src="chrome://browser/content/luno/welcome.jpg"></html:img>
"""),
        ("""    video.play().catch(() => {});
""", ""),
        ("""        video.pause();
""", ""),
        ("  async function animateInitialStage() {\n",
         "  async function animateInitialStage() {\n"
         '    await ChromeUtils.importESModule("resource:///modules/LunoIntro.sys.mjs").LunoIntro.play(window);\n'),
        # uBlock Origin is already part of luno.
        ("return _adBlocker === null;", "return true;"),
        ("installed[0] || !found[0]?.sourceURI ? null : found[0]", "null"),
    ],
    "modules/zen/ZenSpaceManager.mjs": [
        ("      theme: nsZenThemePicker.getTheme([]),\n",
         "      theme: this.isPrivateWindow ? nsZenThemePicker.getTheme([]) : this.lunoTheme(),\n"),
        ("      lazy.ZenSpaceLock.markUnlocked(space.uuid);\n      space.locked = true;\n",
         """      const { AppConstants } = ChromeUtils.importESModule("resource://gre/modules/AppConstants.sys.mjs");
      const { LunoSpaces } = ChromeUtils.importESModule("resource:///modules/LunoSpaces.sys.mjs");
      if (AppConstants.platform == "linux" && !(await LunoSpaces.readyToLock(window))) {
        return;
      }
      lazy.ZenSpaceLock.markUnlocked(space.uuid);
      space.locked = true;
"""),
        ("  async createAndSaveWorkspace(\n", f"""  /** Saves or archives the Space whose menu is open. */
  async lunoKeep(archive) {{
    const {{ LunoSpaces }} = ChromeUtils.importESModule("resource:///modules/LunoSpaces.sys.mjs");
    const id = this.#contextMenuData?.workspaceId || this.activeWorkspace;
    try {{
      await (archive ? LunoSpaces.archive(window, id) : LunoSpaces.save(window, id));
    }} catch (e) {{
      Services.prompt.alert(window, "Saved Spaces", e.message);
    }}
  }}

  lunoTheme() {{
    const palettes = {SPACE_COLOURS};
    const palette = palettes[(this.getWorkspaces()?.length ?? 0) % palettes.length];
    return nsZenThemePicker.getTheme(
      palette.map((c, i) => ({{
        c,
        isCustom: false,
        algorithm: "",
        isPrimary: i == 0,
        lightness: Math.round((Math.max(...c) / 255) * 100),
        position: {{ x: 120 + i * 90, y: 130 + i * 70 }},
      }})),
      0.6
    );
  }}

  async createAndSaveWorkspace(
"""),
    ],
    # Linux has no fingerprint or sign-in prompt to ask, so luno asks for a password of its own.
    "modules/zen/ZenSpaceLock.sys.mjs": [
        ('["macosx", "win"].includes(AppConstants.platform)', '["macosx", "win", "linux"].includes(AppConstants.platform)'),
        ("  async #authenticate(aWindow) {\n", """  async #authenticate(aWindow) {
    if (AppConstants.platform == "linux") {
      return ChromeUtils.importESModule("resource:///modules/LunoSpaces.sys.mjs").LunoSpaces.unlock(aWindow);
    }
"""),
    ],
    # ---- luno's own look, start-up and terminal ----
    # ---- icons of folders and Spaces: folders take emoji too, and emoji can take the Space's colour ----
    C + "zen-components/ZenFolders.mjs": [
        ("      onlySvgIcons: true,\n", "      emojiAsSVG: true,\n"),
    ],
    C + "browser.xhtml": [
        ('      <menuitem id="helpSwitchDevice"\n', '      <menuitem id="helpSwitchDevice" hidden="true"\n'),
        ('      <hbox id="PanelUI-zen-emojis-picker-list" />\n',
         '      <hbox id="PanelUI-zen-emojis-picker-list" />\n'
         '      <html:label id="luno-emoji-tint"><html:input type="checkbox"/><html:span>Tint in the colour of the Space</html:span></html:label>\n'),
        ('<link rel="stylesheet" type="text/css" href="chrome://browser/content/zen-styles/zen-media-controls.css" />',
         '<link rel="stylesheet" type="text/css" href="chrome://browser/content/zen-styles/zen-media-controls.css" />\n'
         '<link rel="stylesheet" type="text/css" href="chrome://browser/content/luno/luno.css" />'),
        ('  <menuitem data-l10n-id="tabs-toolbar-new-tab" command="cmd_newNavigatorTab" key="key_newNavigatorTab" image="chrome://browser/skin/zen-icons/plus.svg" />\n',
         '  <menuitem data-l10n-id="tabs-toolbar-new-tab" command="cmd_newNavigatorTab" key="key_newNavigatorTab" image="chrome://browser/skin/zen-icons/plus.svg" />\n'
         '  <menuitem id="luno-new-terminal" label="New Terminal" command="cmd_lunoNewTerminal" key="key_lunoNewTerminal" image="chrome://browser/skin/zen-icons/console.svg" />\n'
         '  <menuitem id="luno-open-aide" label="Aide" tooltiptext="An assistant that can use your tabs and files" command="cmd_lunoAide" key="key_lunoAide" image="chrome://browser/skin/zen-icons/sparkles.svg" />\n'
         '  <menuitem label="Lull" tooltiptext="A few quiet minutes, with soft sound and a slow breath" command="cmd_lunoBreak" image="chrome://browser/skin/zen-icons/selectable/leaf.svg" />\n'
         '  <menuitem label="Keepsake" tooltiptext="What you copied before" command="cmd_lunoClipboard" key="key_lunoClipboard" image="chrome://browser/skin/zen-icons/edit-paste.svg" />\n'
         '  <menuitem label="Halo" tooltiptext="Music, timers, calendar and more at the top of the screen" command="cmd_lunoIsland" key="key_lunoIsland" image="chrome://browser/skin/zen-icons/timer.svg" />\n'),
        ('  <command id="cmd_zenCopyCurrentURL" />\n',
         '  <command id="cmd_zenCopyCurrentURL" />\n  <command id="cmd_lunoNewTerminal" />\n  <command id="cmd_lunoBreak" />\n  <command id="cmd_lunoGalaxy" />\n  <command id="cmd_lunoClipboard" />\n  <command id="cmd_lunoIsland" />\n  <command id="cmd_lunoTour" />\n  <command id="cmd_lunoSaveSpace" />\n  <command id="cmd_lunoArchiveSpace" />\n  <command id="cmd_lunoSavedSpaces" />\n  <command id="cmd_lunoDownloads" />\n  <command id="cmd_lunoAI" />\n  <command id="cmd_lunoAide" />\n  <command id="cmd_lunoAideTerminal" />\n'),
        ('  <menuitem id="context_zenDeleteWorkspace" ',
         '  <menuitem label="Save a Copy" command="cmd_lunoSaveSpace"/>\n  <menuitem label="Archive" command="cmd_lunoArchiveSpace"/>\n'
         '  <menuitem label="Saved Spaces" command="cmd_lunoSavedSpaces"/>\n  <menuitem id="context_zenDeleteWorkspace" '),
        ('    <key id="key_sanitize" ',
         '    <key id="key_lunoNewTerminal" command="cmd_lunoNewTerminal" key="`" modifiers="control"/>\n    <key id="key_lunoClipboard" command="cmd_lunoClipboard" key="p" modifiers="accel,alt"/>\n    <key id="key_lunoIsland" command="cmd_lunoIsland" key="n" modifiers="accel,alt"/>\n    <key id="key_lunoAide" command="cmd_lunoAide" key="a" modifiers="accel,alt"/>\n    <key id="key_sanitize" '),
    ],
    C + "zen-sets.js": [
        ("    cmd_zenCopyCurrentURL: () => gZenCommonActions.copyCurrentURLToClipboard(),",
         "    cmd_zenCopyCurrentURL: () => gZenCommonActions.copyCurrentURLToClipboard(),\n"
         "    cmd_lunoNewTerminal: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.openTerminal(window),\n'
         "    cmd_lunoBreak: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.openBreak(window),\n'
         "    cmd_lunoGalaxy: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.openPage(window, "galaxy"),\n'
         "    cmd_lunoClipboard: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoClipboard.sys.mjs").LunoClipboard.open(),\n'
         "    cmd_lunoIsland: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoIsland.sys.mjs").LunoIsland.toggle(),\n'
         "    cmd_lunoTour: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoTour.sys.mjs").LunoTour.start(window),\n'
         "    cmd_lunoSavedSpaces: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.openPage(window, "spaces"),\n'
         "    cmd_lunoAI: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.openPage(window, "ai"),\n'
         "    cmd_lunoAide: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoAide.sys.mjs").LunoAide.toggle(window),\n'
         "    cmd_lunoAideTerminal: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoAide.sys.mjs").LunoAide.openTerminal(window),\n'
         "    cmd_lunoDownloads: () =>\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.openPage(window, "downloads"),\n'
         "    cmd_lunoSaveSpace: () => gZenWorkspaces.lunoKeep(false),\n"
         "    cmd_lunoArchiveSpace: () => gZenWorkspaces.lunoKeep(true),"),
    ],
    C + "ZenStartup.mjs": [
        ("      this.#initialized.resolve();\n",
         "      this.#initialized.resolve();\n"
         '      ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.windowReady(window);\n'),
    ],
    "modules/ZenUBGlobalActions.sys.mjs": [
        ("""  {
    l10nId: "zen-action-open-private-window",
""", """  {
    l10nId: "luno-action-new-terminal",
    command: "cmd_lunoNewTerminal",
    icon: "chrome://browser/skin/zen-icons/console.svg",
  },
  {
    l10nId: "luno-action-break",
    command: "cmd_lunoBreak",
    icon: "chrome://browser/skin/zen-icons/selectable/leaf.svg",
  },
  {
    l10nId: "luno-action-galaxy",
    command: "cmd_lunoGalaxy",
    icon: "chrome://browser/skin/zen-icons/moon-stars.svg",
  },
  {
    l10nId: "luno-action-clipboard",
    command: "cmd_lunoClipboard",
    icon: "chrome://browser/skin/zen-icons/edit-paste.svg",
  },
  {
    l10nId: "luno-action-island",
    command: "cmd_lunoIsland",
    icon: "chrome://browser/skin/zen-icons/timer.svg",
  },
  {
    l10nId: "luno-action-saved-spaces",
    command: "cmd_lunoSavedSpaces",
    icon: "chrome://browser/skin/zen-icons/library.svg",
  },
  {
    l10nId: "luno-action-downloads",
    command: "cmd_lunoDownloads",
    icon: "chrome://browser/skin/zen-icons/downloads.svg",
  },
  {
    l10nId: "luno-action-aide",
    command: "cmd_lunoAide",
    icon: "chrome://browser/skin/zen-icons/sparkles.svg",
  },
  {
    l10nId: "luno-action-aide-terminal",
    command: "cmd_lunoAideTerminal",
    icon: "chrome://browser/skin/zen-icons/console.svg",
  },
  {
    l10nId: "luno-action-ai",
    command: "cmd_lunoAI",
    icon: "chrome://browser/skin/zen-icons/extension.svg",
  },
  {
    l10nId: "luno-action-tour",
    command: "cmd_lunoTour",
    icon: "chrome://browser/skin/zen-icons/lightbulb.svg",
  },
  {
    l10nId: "zen-action-open-private-window",
"""),
    ],
    # A new profile starts with luno's own first steps, in a full window; an address would open a small one.
    "modules/profiles/SelectableProfileService.sys.mjs": [
        ('      this.launchInstance(profile, ["about:newprofile"]);\n', "      this.launchInstance(profile);\n"),
    ],
    # ---- Chrome's settings in the import wizard (see GRE) ----
    C + "migration/migration-wizard-constants.mjs": [
        ('    ZEN_SPACES: "ZEN_SPACES",\n', '    ZEN_SPACES: "ZEN_SPACES",\n    LUNO_SETTINGS: "LUNO_SETTINGS",\n'),
    ],
    C + "migration/migration-wizard.mjs": [
        ('                <label id="zen-spaces" class="resource-type-label" data-resource-type="ZEN_SPACES">\n',
         """                <label id="luno-settings" class="resource-type-label" data-resource-type="LUNO_SETTINGS">
                  <input type="checkbox"/><span data-l10n-id="luno-migration-settings"></span>
                </label>
                <label id="zen-spaces" class="resource-type-label" data-resource-type="ZEN_SPACES">
"""),
        ('              <div data-resource-type="ZEN_SPACES" class="resource-progress-group">\n',
         """              <div data-resource-type="LUNO_SETTINGS" class="resource-progress-group">
                <span class="progress-icon-parent"><span class="progress-icon" role="img"></span></span>
                <span data-l10n-id="luno-migration-settings"></span>
                <span class="message-text text-deemphasized">&nbsp;</span>
                <a class="support-text text-deemphasized"></a>
              </div>

              <div data-resource-type="ZEN_SPACES" class="resource-progress-group">
"""),
        ("      [MigrationWizardConstants.DISPLAYED_RESOURCE_TYPES.ZEN_SPACES]:\n",
         '      [MigrationWizardConstants.DISPLAYED_RESOURCE_TYPES.LUNO_SETTINGS]:\n        "luno-migration-list-settings",\n'
         "      [MigrationWizardConstants.DISPLAYED_RESOURCE_TYPES.ZEN_SPACES]:\n"),
    ],
    C + "zen-components/windows/settings/ZenSettingsWindow.mjs": [
        ("      element.addEventListener(pref.isToggle ?",
         '      if (element.type == "range") {\n'
         '        element.addEventListener("input", () => Services.prefs.setIntPref(pref.name, element.valueAsNumber));\n'
         "        continue;\n      }\n      element.addEventListener(pref.isToggle ?"),
        ("https://www.zen-browser.app/donate", REPO),
    ],
    # ---- luno:// addresses ----
    C + "urlbar/UrlbarInputBase.mjs": [
        ("function losslessDecodeDisplaySpec(displaySpec) {\n",
         "function losslessDecodeDisplaySpec(displaySpec) {\n  displaySpec = lunoURLs.toDisplay(displaySpec);\n"),
        ("    let displaySpec = uri.displaySpec;\n\n    // If the entire URL is selected",
         "    let displaySpec = lunoURLs.toDisplay(uri.displaySpec);\n\n    // If the entire URL is selected"),
        # This file also runs inside web content processes, which only ever show search text.
        ("const lazy = XPCOMUtils?.declareLazy({\n",
         'const lunoURLs = XPCOMUtils\n  ? ChromeUtils.importESModule("resource:///modules/LunoURLs.sys.mjs")\n'
         "  : { toDisplay: address => address };\nconst lazy = XPCOMUtils?.declareLazy({\n"),
    ],
    "modules/URILoadingHelper.sys.mjs": [
        ("    if (!where || !url) {\n      return;\n    }\n\n    let {\n      allowThirdPartyFixup,",
         "    if (!where || !url) {\n      return;\n    }\n    if (typeof url == \"string\") {\n"
         '      url = ChromeUtils.importESModule("resource:///modules/LunoURLs.sys.mjs").toInternal(url);\n'
         "    }\n\n    let {\n      allowThirdPartyFixup,"),
    ],
}

NO_KEY = "no-key"
GRE = {
    # Each Space can have a download folder of its own.
    "modules/DownloadIntegration.sys.mjs": [
        ("""        directoryPath = await this.getSystemDownloadsDirectory();
    }
    return directoryPath;
  },

  /**
   * Returns the user screenshots directory asynchronously.
""", """        directoryPath = await this.getSystemDownloadsDirectory();
    }
    return ChromeUtils.importESModule("resource:///modules/LunoDownloads.sys.mjs").LunoDownloads.folder(directoryPath);
  },

  /**
   * Returns the user screenshots directory asynchronously.
"""),
    ],
    "modules/AppConstants.sys.mjs": [
        ('MOZ_APP_NAME: "zen"', 'MOZ_APP_NAME: "luno"'),
        ('MOZ_APP_BASENAME: "Zen"', 'MOZ_APP_BASENAME: "luno"'),
        ('MOZ_APP_DISPLAYNAME_DO_NOT_USE: "Zen"', 'MOZ_APP_DISPLAYNAME_DO_NOT_USE: "luno"'),
        ('MOZ_APP_VERSION: "@ZEN@"', 'MOZ_APP_VERSION: "@LUNO@"'),
        ('MOZ_APP_VERSION_DISPLAY: "@ZEN@"', 'MOZ_APP_VERSION_DISPLAY: "@LUNO@"'),
        # luno has no signed update files; see overlay/modules/LunoUpdate.sys.mjs.
        ("MOZ_UPDATER: true", "MOZ_UPDATER: false"),
    ],
    "moz-src/toolkit/components/search/SearchEngine.sys.mjs": [
        # Search companies pay Mozilla for searches that carry these codes. luno has no such deal.
        ("        return this.#getPartnerCodeFromSap(sapSource)?.code;\n", '        return "";\n'),
        ('    if (param.value == "{partnerCode}") {\n      this.#partnerCodeParameterName',
         '    if (param.name == "form" && String(param.value).startsWith("MOZ")) {\n      return;\n    }\n'
         '    if (param.value == "{partnerCode}") {\n      this.#partnerCodeParameterName'),
    ],
    "moz-src/docshell/base/URIFixup.sys.mjs": [
        ('    uriString = uriString.trim().replace(lazy.newLinesRegex, "");\n\n    if (!uriString) {',
         '    uriString = uriString.trim().replace(lazy.newLinesRegex, "");\n'
         '    uriString = ChromeUtils.importESModule("resource:///modules/LunoURLs.sys.mjs").toInternal(uriString);\n\n'
         "    if (!uriString) {"),
    ],
    "moz-src/browser/components/tabbrowser/Tabbrowser.sys.mjs": [
        ('    uriString = uriString || "about:blank";\n',
         '    uriString = ChromeUtils.importESModule("resource:///modules/LunoURLs.sys.mjs").toInternal(uriString || "about:blank");\n'),
    ],
    "moz-src/browser/components/BrowserGlue.sys.mjs": [
        ("  _beforeUIStartup: function BG__beforeUIStartup() {\n",
         "  _beforeUIStartup: function BG__beforeUIStartup() {\n"
         '    ChromeUtils.importESModule("resource:///modules/LunoStartup.sys.mjs").LunoStartup.register();\n'),
    ],
    # ---- Chrome's settings, and its extensions from the Web Store, in the import wizard ----
    "moz-src/browser/components/migration/MigrationUtils.sys.mjs": [
        ("    ZEN_SPACES: 0x0400,\n", "    ZEN_SPACES: 0x0400,\n    LUNO_SETTINGS: 0x0800,\n"),
        ("        await formAutofillStorage.creditCards.add(card);\n",
         "        const same = await formAutofillStorage.creditCards.getDuplicateRecords(card).next();\n"
         "        if (same.done) {\n          await formAutofillStorage.creditCards.add(card);\n        }\n"),
        # Chrome keeps its newest history in a second file (SQLite's write-ahead log), which can only be read together with
        # the first: both are copied, and the copy is read.
        ("""      let rows = null;
      for (let retryCount = RETRYLIMIT; retryCount; retryCount--) {
""", """      let rows = null;
      let copy = null;
      if (await IOUtils.exists(path + "-wal")) {
        const folder = await IOUtils.createUniqueDirectory(PathUtils.tempDir, "luno-read", 0o700);
        copy = { folder, path: PathUtils.join(folder, "copy") };
        dbOptions = { path: copy.path };
      }
      for (let retryCount = RETRYLIMIT; retryCount; retryCount--) {
"""),
        ("""        let previousExceptionMessage = null;
        try {
""", """        let previousExceptionMessage = null;
        try {
          if (copy) { // in this order: the log may only be newer than what it belongs to
            await IOUtils.copy(path, copy.path);
            await IOUtils.copy(path + "-wal", copy.path + "-wal");
          }
"""),
        ("""          if (ex.name == "NS_ERROR_FILE_CORRUPTED") {
""", """          if (ex.name == "NS_ERROR_FILE_CORRUPTED" && !copy) {
"""),
        ("""      if (!rows) {
        throw new Error(
          "Couldn't get rows""", """      if (copy) {
        await IOUtils.remove(copy.folder, { recursive: true, ignoreAbsent: true });
      }
      if (!rows) {
        throw new Error(
          "Couldn't get rows"""),
    ],
    "moz-src/browser/components/migration/ChromeProfileMigrator.sys.mjs": [
        ("          GetExtensionsResource(aProfile.id, this.constructor.key),\n",
         "          lazy.LunoChromeImport.extensionsResource(profileFolder),\n"
         "          lazy.LunoChromeImport.settingsResource(profileFolder),\n"),
        ("\nChromeUtils.defineESModuleGetters(lazy, {\n",
         "\nChromeUtils.defineLazyGetter(lazy, \"LunoChromeImport\", () =>\n"
         '  ChromeUtils.importESModule("resource:///modules/LunoChromeImport.sys.mjs")\n);\n'
         "ChromeUtils.defineESModuleGetters(lazy, {\n"
         '  LunoChromeCrypto: "resource:///modules/LunoChromeCrypto.sys.mjs",\n'),
        ("""              password: await loginCrypto.decryptData(
                row.getResultByName("password_value"),
                null
              ),
""", """              password: await lazy.LunoChromeCrypto.password(
                loginCrypto,
                row.getResultByName("password_value")
              ),
"""),
        # A password changed in Chrome is changed here too.
        ("          times_used FROM logins WHERE", "          times_used, date_password_modified FROM logins WHERE"),
        ('              timesUsed: row.getResultByName("times_used") + 0,\n',
         '              timesUsed: row.getResultByName("times_used") + 0,\n'
         "              timePasswordChanged: lazy.ChromeMigrationUtils.chromeTimeToDate(\n"
         '                (row.getResultByName("date_password_modified") || row.getResultByName("date_created")) + 0,\n'
         "                fallbackCreationDate\n              ).getTime(),\n"),
        ('            this._GetPasswordsResource(profileFolder),\n',
         '            this._GetPasswordsResource(profileFolder),\n            // passwords kept in the Google account\n            this._GetPasswordsResource(profileFolder, "Login Data For Account"),\n'),
        ('  async _GetPasswordsResource(aProfileFolder) {\n    let loginPath = PathUtils.join(aProfileFolder, "Login Data");\n',
         '  async _GetPasswordsResource(aProfileFolder, aFile = "Login Data") {\n    let loginPath = PathUtils.join(aProfileFolder, aFile);\n'),
        ('          } else {\n            aCallback(false);\n            return;\n          }\n        } catch (ex) {\n          // Handle the user canceling Keychain access or other OSCrypto errors.\n          console.error(ex);\n          aCallback(false);\n          return;\n        }\n\n        let logins = [];\n',
         '          } else {\n            loginCrypto = new lazy.LunoChromeCrypto(_keychainServiceName);\n          }\n        } catch (ex) {\n          // Handle the user canceling Keychain access or other OSCrypto errors.\n          console.error(ex);\n          aCallback(false);\n          return;\n        }\n\n        let logins = [];\n'),
        ('          } else {\n            aCallback(false);\n            return;\n          }\n        } catch (ex) {\n          // Handle the user canceling Keychain access or other OSCrypto errors.\n          console.error(ex);\n          aCallback(false);\n          return;\n        }\n\n        let cards = [];\n',
         '          } else {\n            loginCrypto = new lazy.LunoChromeCrypto(_keychainServiceName);\n          }\n        } catch (ex) {\n          // Handle the user canceling Keychain access or other OSCrypto errors.\n          console.error(ex);\n          aCallback(false);\n          return;\n        }\n\n        let cards = [];\n'),
    ],
    "moz-src/browser/components/migration/ChromeMigrationUtils.sys.mjs": [
        ('    return ["macosx", "win"].includes(AppConstants.platform);\n', '    return ["macosx", "win", "linux"].includes(AppConstants.platform);\n'),
    ],
    "moz-src/zen/library/ZenLibrary.mjs": [
        ("""      {
        image: "chrome://browser/skin/zen-icons/heart-circle-fill.svg",
        l10nId: "library-footer-donate-button",
        command: () => {
          window.openTrustedLinkIn("https://www.zen-browser.app/donate", "tab");
          ZenLibrary.animateProgress(0);
        },
      },
""", ""),
    ],
    "moz-src/zen/library/sections/ZenLibrarySpaceRoutingSection.mjs": [
        ('"zen-browser\\\\.app"', '"example\\\\.com"'),
        ('"zen-browser.app"', '"example.com"'),
    ],
    # Extensions luno converts from the Chrome Web Store: luno has checked Google's signature.
    "modules/addons/XPIInstall.sys.mjs": [
        ("      if (XPIExports.XPIDatabase.mustSign(this.addon.type)) {\n",
         "      if (XPIExports.XPIDatabase.mustSign(this.addon.type) && !XPIExports.XPIDatabase.lunoConverted(this.addon, file)) {\n"),
        ("""      XPIExports.XPIDatabase.mustSign(addon.type) &&
      addon.signedState <= AddonManager.SIGNEDSTATE_MISSING
    ) {
      throw new Error(
        `Refusing to install staged add-on""", """      XPIExports.XPIDatabase.mustSign(addon.type) &&
      !XPIExports.XPIDatabase.lunoConverted(addon) &&
      addon.signedState <= AddonManager.SIGNEDSTATE_MISSING
    ) {
      throw new Error(
        `Refusing to install staged add-on"""),
    ],
    "modules/addons/XPIDatabase.sys.mjs": [
        ("  mustSign(aType) {\n", """  // While installing, aFile is the package: its ID proves nothing, so it must be one luno just made.
  lunoConverted(aAddon, aFile = null) {
    const { LunoChromeExtensions } = ChromeUtils.importESModule(
      "resource:///modules/LunoChromeExtensions.sys.mjs"
    );
    return (
      aAddon.type == "extension" &&
      LunoChromeExtensions.isConverted(aAddon.id) &&
      (!aFile || LunoChromeExtensions.isPrepared(aFile.path))
    );
  },

  mustSign(aType) {
"""),
        ("    if (this.mustSign(aAddon.type) && !aAddon.isCorrectlySigned) {\n",
         "    if (\n      this.mustSign(aAddon.type) &&\n      !aAddon.isCorrectlySigned &&\n      !this.lunoConverted(aAddon)\n    ) {\n"),
        ("        XPIDatabase.mustSign(aNewAddon.type) && !aNewAddon.isCorrectlySigned;\n",
         "        XPIDatabase.mustSign(aNewAddon.type) &&\n        !aNewAddon.isCorrectlySigned &&\n"
         "        !XPIDatabase.lunoConverted(aNewAddon);\n"),
    ],
}

# API keys are issued to Zen. Patterns, because the values change.
# The Windows release leaves the unused ones out.
KEYS = ["MOZ_GOOGLE_LOCATION_SERVICE_API_KEY", "MOZ_GOOGLE_CALENDAR_API_KEY",
        "MOZ_GOOGLE_SAFEBROWSING_API_KEY", "MOZ_MOZILLA_API_KEY"]

# Text for every language. These need no translation, or must not name the wrong product.
STRINGS = {
    "branding/brand.ftl": """# luno

-brand-shorter-name = luno
-brand-short-name = luno
-brand-full-name = luno
-brand-product-name = luno
-vendor-short-name = luno contributors
trademarkInfo = { " " }
""",
    "zen-welcome-title-line2": "luno",
    "-zen-engine-name": "Zen Browser and Firefox",
}

PREFS = """
// ---- luno ----
pref("luno.updates.check", true);
pref("luno.updates.last-check", 0);
pref("luno.chrome-extensions.last-check", 0);
pref("zen.theme.accent-color", "#5cacf6");
pref("zen.theme.content-element-separation", 10);
pref("zen.theme.border-radius", 16);
// The island at the top of the screen, and what it may show.
pref("luno.island.enabled", true);
pref("luno.tray.enabled", true);
pref("luno.island.show.volume", true);
pref("luno.emoji.tint", true);
pref("luno.island.show.battery", true);
pref("luno.island.show.privacy", true);
pref("luno.calendar.addresses", "[]");
pref("luno.downloads.by-space", false);
pref("luno.ai.enabled", false);
// Clipboard history: luno://clipboard.
pref("luno.clipboard.enabled", false);
// How soft the sky behind luno is, in pixels.
pref("luno.newtab.blur", 6);
// Separate people, or separate lives: each profile has its own history, passwords and Spaces.
pref("browser.profiles.enabled", true);
// The new tab's sky in dark mode: bright, dimmed or night.
pref("luno.newtab.dark-sky", "night");
// Calm: nothing in the browser asks for attention by itself.
pref("browser.promo.pin.enabled", false);
pref("browser.promo.relay.enabled", false);
pref("browser.promo.focus.enabled", false);
pref("browser.preferences.defaultPerformanceSettings.promo", false);
pref("browser.tabs.hoverPreview.enabled", false);
pref("browser.contentblocking.report.monitor.enabled", false);
pref("browser.contentblocking.report.vpn.enabled", false);
pref("browser.contentblocking.report.proxy.enabled", false);
pref("signon.firefoxRelay.feature", "disabled");
pref("identity.fxaccounts.toolbar.pxiToolbarEnabled", false);
pref("app.feedback.baseURL", "https://github.com/pxdns/luno/issues");
pref("browser.newtabpage.activity-stream.default.sites", "https://www.youtube.com/,https://www.wikipedia.org/,https://github.com/,https://www.reddit.com/");
pref("zen.updates.show-update-notification", false);
pref("zen.live-folders.github.skip-new-pr-ui-check", true);
// The on-device AI runtime is left out of the package.
pref("browser.ml.enable", false);
pref("browser.ml.chat.enabled", false);
"""

# Text compiled into the engine: (old, new, padding). The new text must not be longer.
BINARY = [
    (b"https://zen-browser.app/about/", b"https://github.com/pxdns/luno", b"\0"),
    (b"Maybe try to reinstall Zen?", b"Please reinstall luno.", b" "),
    (b"Running Zen as root", b"Running it as root", b" "),  # not in the Windows program
]

# Not needed at run time, or belongs to a service luno does not use.
REMOVE = ["updater", "updater.exe", "updater.ini", "updater.app", "update-settings.ini", "icons/updater.png", "pingsender",
          "pingsender.exe", "precomplete", "removed-files", "libonnxruntime.so", "libonnxruntime.dylib", "libmozinference.so", "libmozinference.dylib", "mozinference.dll",
          "onnxruntime.dll", "application.ini",
          # Windows: Mozilla's own installer, update service and background tasks.
          "maintenanceservice.exe", "maintenanceservice_installer.exe", "default-browser-agent.exe", "uninstall",
          "private_browsing.exe", "firefox.VisualElementsManifest.xml", "private_browsing.VisualElementsManifest.xml",
          "browser/VisualElements",
          # macOS: the same, and Zen's own signing profile.
          "../Library", "../embedded.provisionprofile", "../_CodeSignature", "Assets.car"]
