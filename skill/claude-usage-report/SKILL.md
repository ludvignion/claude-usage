---
name: Claude usage report
description: Report how many tokens Claude Code has used on this machine, today, over the last seven days and all time per model, from its local transcripts. Use when the user asks about their Claude Code usage, token consumption, how much a session or day cost in tokens, or which model they use most.
summary: Token usage for Claude Code from its local transcripts, by day and by model, with no network access.
version: "1.0"
tags: [claude-code, usage, tokens, reporting]
keywords: [claude code usage, token usage, usage report, tokens per model]
use_cases:
  - See how many tokens Claude Code used today
  - Compare usage across the last seven days
  - Find which model accounts for most of the tokens
---

# Claude usage report

Reports Claude Code's token usage on this machine by reading the transcripts it keeps locally.

## Requires

- Node.js 18 or later
- Claude Code has been used on this machine (it writes the transcripts this reads)

## How to use

Run the bundled script:

```bash
node scripts/claude-usage.mjs          # a readable report
node scripts/claude-usage.mjs --json   # the same as JSON
```

Then answer the user's question from its output. Give the figure they asked for first, and add the breakdown only when it helps.

## What it reports

- **Today**: tokens, prompts typed and sessions, and tokens per model.
- **Last 7 days**: tokens per local calendar day.
- **All time**: per model, split into input, output, cache read and cache write tokens.

## How to read the numbers

- A token total is input + output + cache read + cache write. Cache reads usually dominate; say so when a total looks surprisingly large.
- Only replies from Claude models are counted. A reply that a resumed or forked session copied is counted once.
- These are token counts, not costs and not plan limits. The script does not know the user's plan, limits or prices; do not estimate them unless the user gives prices.
- Requests that leave no reply line in a transcript (a compaction, a session title) are not counted, so totals can be slightly under what the account was charged.

## What it touches

The script reads `.jsonl` files under `~/.claude/projects` (or `CLAUDE_CONFIG_DIR/projects` when that is set) and prints to the terminal. It makes no network requests, does not read the sign-in, and writes nothing.
