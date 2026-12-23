// The Host for Node: VS Code, Cursor, and the command line.

import { execFile } from "node:child_process"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import type { Credentials, FileInfo, Host, UsageResponse } from "./collect.ts"
import { USAGE_ENDPOINT, USAGE_HEADERS } from "./limits.ts"

export function claudeDir(): string {
  return path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"))
}

async function walk(dir: string, out: FileInfo[], depth: number): Promise<void> {
  if (depth > 6) return
  let entries: import("node:fs").Dirent[]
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

function login(raw: string): Credentials | null {
  let data: any
  try { data = JSON.parse(raw) } catch { return null }
  const oauth = data && typeof data === "object" ? data.claudeAiOauth : null
  if (!oauth || typeof oauth !== "object" || typeof oauth.accessToken !== "string") return null
  return {
    accessToken: oauth.accessToken,
    expiresAt: Number(oauth.expiresAt) || 0,
    subscriptionType: String(oauth.subscriptionType || ""),
    rateLimitTier: String(oauth.rateLimitTier || ""),
  }
}

// macOS keeps Claude Code's sign-in in the login keychain rather than a file.
function keychain(): Promise<string> {
  return new Promise(resolve => {
    execFile("/usr/bin/security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"],
      { timeout: 5000 }, (error, stdout) => resolve(error ? "" : String(stdout)))
  })
}

export function nodeHost(): Host {
  const root = claudeDir()
  const projects = path.join(root, "projects")
  return {
    async listTranscripts() {
      const out: FileInfo[] = []
      await walk(projects, out, 0)
      return out
    },
    async readTranscript(file: string) {
      const resolved = path.resolve(file)
      if (!resolved.startsWith(projects + path.sep)) throw new Error("outside the transcripts folder")
      return fs.readFile(resolved, "utf8")
    },
    async readCredentials() {
      try {
        const found = login(await fs.readFile(path.join(root, ".credentials.json"), "utf8"))
        if (found) return found
      } catch { /* no file; macOS has none */ }
      return process.platform === "darwin" ? login(await keychain()) : null
    },
    async fetchUsage(accessToken: string): Promise<UsageResponse> {
      const response = await fetch(USAGE_ENDPOINT, {
        headers: { ...USAGE_HEADERS, Authorization: "Bearer " + accessToken },
        signal: AbortSignal.timeout(10000),
      })
      let body: unknown = null
      if (response.status === 200) {
        const raw = await response.text()
        if (raw.length <= 256 * 1024) { try { body = JSON.parse(raw) } catch { body = null } }
      }
      return { status: response.status, body }
    },
  }
}
