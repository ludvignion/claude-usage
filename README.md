# Claude Usage

Your Claude Code limits and token usage at a glance, wherever you work:

| Where | What | Folder |
|---|---|---|
| **Omarchy** | A bar widget with a popup card | [`omarchy/nion.claude-usage`](omarchy/nion.claude-usage) |
| **VS Code and Cursor** | A status bar item at the bottom of the editor | [`vscode`](vscode) |
| **macOS and Windows** | A menu bar / system tray app | [`desktop`](desktop) |
| **Any agent** | A skill that reports usage on request | [`skill/claude-usage-report`](skill/claude-usage-report) |

Each shows the 5-hour session limit, the weekly limit and any model's own weekly limit with their reset times, today's tokens, prompts and sessions, the last seven days, and all-time tokens per model.

## Privacy

Everything is read on your machine: the transcripts Claude Code keeps in `~/.claude/projects`, and the limits from Anthropic's usage endpoint, asked with Claude Code's own sign-in. The sign-in token is sent to `api.anthropic.com` and nowhere else. Nothing is collected or sent anywhere else. The skill makes no network requests at all.

## Omarchy

```bash
git clone https://github.com/ludvignion/claude-usage
cp -r claude-usage/omarchy/nion.claude-usage ~/.config/omarchy/plugins/
omarchy bar put nion.claude-usage --section right
```

Left click opens the card, right click refreshes. `omarchy-shell nion.claude-usage toggle` opens it from a keybinding. It reads the record Omarchy's own Agents collector keeps, so it needs Omarchy's shell.

```bash
omarchy bar set nion.claude-usage barMetric Weekly   # Session, Weekly or Tokens
```

## VS Code and Cursor

Download `claude-usage-bar.vsix` from the [releases](https://github.com/ludvignion/claude-usage/releases), or build it with `npm ci && npm run package:vscode`, then:

```bash
code --install-extension claude-usage-bar.vsix     # VS Code
cursor --install-extension claude-usage-bar.vsix   # Cursor
```

The item sits on the right of the status bar, turns yellow at 75% of a limit and red at 90%. Hover for the breakdown, click for the list. Settings are under **Claude Usage** (`claudeUsage.barMetric`, `claudeUsage.refreshIntervalSec`, `claudeUsage.alignment`).

## macOS and Windows

Download the installer for your system from the [releases](https://github.com/ludvignion/claude-usage/releases). The app lives in the menu bar (macOS, with the percentage beside the icon) or the system tray (Windows, with the figures in the tooltip). Click it for the popup; right click for Refresh and Quit.

The builds are not code signed. On macOS, right click the app and choose Open the first time; on Windows, choose More info, then Run anyway.

To build it yourself you need Rust and Node:

```bash
npm ci
npx tauri build --config desktop/src-tauri/tauri.conf.json
```

## Skill

`skill/claude-usage-report` is a `SKILL.md` skill with one bundled script. It reports token usage from the local transcripts only, with no network access and no sign-in, so it has no limits to show. `npm run package:skill` builds `claude-usage-report.zip`.

## Development

```bash
npm ci
npm test            # the shared core and the Omarchy plugin's model
npm run typecheck
npm run usage       # print this machine's usage as JSON
```

`core` holds the collector every front end but Omarchy's shares: it parses the transcripts, counts each reply once, and reads the limits. The VS Code extension and the skill run it in Node; the tray app runs it in its popup, with file and network access done by the native side, which keeps the token to itself.

## Accuracy

Token counts come from the reply lines in the transcripts. Requests that leave no reply line (a compaction, a session title) are not counted, so totals can sit slightly below Omarchy's own Agents panel, which also reads Claude Code's cost records. The limits are Anthropic's own figures.

## Status

The Omarchy plugin and the VS Code extension are tested on Linux. The tray app is built by CI for macOS and Windows but has not yet been run by hand on either.

## License

MIT
