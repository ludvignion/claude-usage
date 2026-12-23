# Claude Usage Bar

Claude Code's limits and token usage in the status bar of VS Code and Cursor.

- The status bar shows your 5-hour session limit (or the weekly limit, or today's tokens), and turns yellow at 75% and red at 90%.
- Hover for every limit with its reset time, today's tokens, the last seven days and the all-time totals per model.
- Click for the same as a list; **Claude Usage: Refresh** asks again.

It reads the transcripts Claude Code keeps in `~/.claude/projects` and asks Anthropic's usage endpoint for the limits with Claude Code's own sign-in. The sign-in token goes to `api.anthropic.com` and nowhere else; nothing is sent anywhere else.

## Settings

| Setting | Default | |
|---|---|---|
| `claudeUsage.barMetric` | `session` | `session`, `weekly` or `tokens` |
| `claudeUsage.refreshIntervalSec` | `300` | 60 to 3600 |
| `claudeUsage.alignment` | `right` | `left` or `right` |
