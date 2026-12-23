// Prints this machine's Claude Code token usage from its local transcripts.
// It reads files under the Claude config folder and nothing else: no network,
// no sign-in, no environment beyond CLAUDE_CONFIG_DIR.

import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { Collector, type FileInfo, type Host } from "../../core/src/collect.ts"
import { modelName, tokens } from "../../core/src/format.ts"

const projects = path.join(path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")), "projects")

async function walk(dir: string, out: FileInfo[], depth: number): Promise<void> {
  if (depth > 6) return
  let entries
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(full, out, depth + 1)
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      try {
        const stat = await fs.stat(full)
        out.push({ path: full, size: stat.size, mtime: Math.floor(stat.mtimeMs) })
      } catch { /* gone since it was listed */ }
    }
  }
}

const host: Host = {
  async listTranscripts() {
    const out: FileInfo[] = []
    await walk(projects, out, 0)
    return out
  },
  readTranscript: file => fs.readFile(file, "utf8"),
  // Local stats only: this script never reads the sign-in or asks for limits.
  readCredentials: async () => null,
  fetchUsage: async () => ({ status: 0, body: null }),
}

const usage = await new Collector(host).collect()
const report = {
  today: { tokens: usage.todayTokens, prompts: usage.todayPrompts, sessions: usage.todaySessions, models: usage.todayModels },
  last7Days: usage.days,
  allTime: usage.models,
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`Today: ${tokens(usage.todayTokens)} tokens, ${usage.todayPrompts} prompts, ${usage.todaySessions} sessions`)
  for (const m of usage.todayModels) console.log(`  ${modelName(m.name)}: ${tokens(m.tokens)}`)
  console.log("Last 7 days:")
  for (const d of usage.days) console.log(`  ${d.date}: ${tokens(d.tokens)}`)
  console.log("All time:")
  for (const m of usage.models) {
    console.log(`  ${modelName(m.name)}: ${tokens(m.total)} (in ${tokens(m.input)}, out ${tokens(m.output)}, cache read ${tokens(m.cacheRead)}, cache write ${tokens(m.cacheWrite)})`)
  }
}
