# Aide

An agent that works with your tabs and files, using a model you choose. One agent, three places:

- **in luno**: the main menu, Aide (Ctrl+Alt+A, or Command+Option+A on a Mac)
- **in luno's terminal**: `luno aide`, or "Aide in the Terminal" in the address bar's commands
- **in Chrome**: this folder is the extension

It was written from scratch for luno. It works in the way coding agents such as Claude Code and opencode do, and reads the same
open file layouts (`CLAUDE.md`, `AGENTS.md`, `.claude/skills`, `.claude/commands`, `.claude/agents`), but holds none of their
code and is not made or endorsed by their makers. The list of providers comes from [models.dev](https://models.dev) (MIT).

## What it can do

| | luno | Chrome |
|---|---|---|
| Read tabs, click, type, open and close them | yes | yes; some pages react only to a real mouse, which extensions do not have |
| Read, make and change files in a folder | yes | yes, only in the folder you choose |
| Run commands | yes | no, Chrome does not let extensions do that |
| Skills, commands and `CLAUDE.md` in the folder | yes | yes |
| Those in your home folder, and of installed plugins | yes | no |
| MCP servers | programs and web addresses | web addresses |
| Hooks | yes | no, they are commands |
| Going on with old chats | yes | yes |
| Helpers, plans, to-do list, summing up long chats | yes | yes |

## MCP servers, hooks and old chats

**MCP servers** give Aide more tools. It finds them in `.mcp.json` in your folder, `~/.claude.json`, `opencode.json` and installed
plugins, or you add one in Settings or with `/mcp add NAME ADDRESS-OR-COMMAND`. You are asked before one that Aide found is
started, and again when its setup changes. Only their tools are used, not their prompts and resources. Servers that make you sign in
through a web page, and the older SSE kind, do not work yet; one that takes a key does.

**Hooks** are your own commands that run at set moments, from `.claude/settings.json` in your folder or home folder and from plugins.
You see them and say yes before any runs. Known are `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
`PostToolUseFailure`, `Notification`, `Stop`, `SubagentStop`, `PreCompact` and `SessionEnd`, of the type `command`. They get the same
JSON and give the same answers as in Claude Code, but `transcript_path` is empty. On Windows they run in PowerShell.

**Old chats** are behind the clock, or `/resume`. The last 200 are kept, as plain files on your computer; pictures are left out.
Settings, Privacy turns that off and deletes them.

**Appearance** in Settings has light, dark and black, six themes, fonts, spacing and text size.

It asks before it changes, runs or clicks something. Shift+Tab changes that: **Ask first**, **Accept edits**, or **Plan only**.
Buying, sending, deleting and the like are asked about each time. It never reads or fills in passwords. Pages and files
can hold text that tries to trick a model; Aide marks it as not from you, but no model is safe from that, so read what it asks.

## Accounts

Settings, Accounts: choose a provider and paste its key. You can add the same provider twice; the second is called
"NVIDIA, another account" until you name it, and has a section of its own in the list of models. "My own server" takes any address
that speaks OpenAI's chat format, such as Ollama's `http://127.0.0.1:11434/v1`.

**Effort** sets how hard the model thinks before it answers, from Off to Max: press it under the message box, or type `/effort`.
Only the levels that a model has are shown, and some have none. Models that the provider no longer lists say "may be gone".

GitHub Copilot takes a personal token of yours; whether GitHub accepts it depends on your plan. The ways to sign in to Azure,
Bedrock, Cloudflare, GitLab, SAP, Vertex and watsonx are tested for what is sent, not with real accounts.

## Try it in Chrome

1. Download [aide-for-chrome.zip](https://github.com/pxdns/luno/raw/main/extensions/aide-for-chrome.zip) and unpack it into a folder that you keep.
2. Open `chrome://extensions` and turn on Developer mode.
3. Choose "Load unpacked" and pick that folder.
4. Press Aide's icon, or Alt+Shift+A, and add an account with your key.

It is not in the Chrome Web Store, so Chrome does not update it by itself. For a newer one, unpack the new file over the old folder
and press the round arrow on Aide's card in `chrome://extensions`.

## Work on it

    node --test tests/aide/*.test.mjs                  # the agent, and the extension in Chromium (needs Playwright)
    scripts/test-fork test_aide                        # in the built luno
    node extensions/aide/make-providers.mjs https://models.dev/api.json   # a newer list of providers
    scripts/pack-chrome                                  # extensions/aide-for-chrome.zip, after every change here
