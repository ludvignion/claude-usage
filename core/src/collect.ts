// The collector: local token stats out of the transcripts, limits from
// Anthropic, through whatever a host (Node, Tauri) gives it to read with.

import { dayKey } from "./format.ts"
import { parseLimits, planLabel, type Limit } from "./limits.ts"
import { parseTranscript, type Parsed } from "./transcripts.ts"

export interface FileInfo { path: string; size: number; mtime: number }

export interface Credentials {
  accessToken: string
  expiresAt: number
  subscriptionType: string
  rateLimitTier: string
}

export interface UsageResponse { status: number; body: unknown }

// What a host supplies. The token never leaves fetchUsage, which sends it to
// Anthropic's endpoint and nowhere else.
export interface Host {
  listTranscripts(): Promise<FileInfo[]>
  readTranscript(path: string): Promise<string>
  readCredentials(): Promise<Credentials | null>
  fetchUsage(accessToken: string): Promise<UsageResponse>
}

export interface ModelTotals { name: string; input: number; output: number; cacheRead: number; cacheWrite: number; total: number }
export interface Day { date: string; tokens: number }

export interface Usage {
  plan: string
  limits: Limit[]
  limitsFetchedAt: number
  limitsNote: string      // why the limits are missing or old, "" when current
  todayTokens: number
  todayPrompts: number
  todaySessions: number
  todayModels: { name: string; tokens: number }[]
  days: Day[]             // the last seven local days, oldest first
  models: ModelTotals[]   // all time
  updatedAt: number
}

const MAX_FILES = 20000
const MAX_FILE_BYTES = 512 * 1024 * 1024
// Anthropic rate-limits its usage endpoint readily; never ask more often.
const LIMITS_MIN_INTERVAL = 60 * 1000

export class Collector {
  private host: Host
  private files = new Map<string, { size: number; mtime: number; parsed: Parsed }>()
  private limits: Limit[] = []
  private limitsFetchedAt = 0
  private limitsAskedAt = 0
  private limitsNote = ""
  private plan = ""

  constructor(host: Host) { this.host = host }

  async collect(now = Date.now()): Promise<Usage> {
    await Promise.all([this.scan(), this.refreshLimits(now)])
    return this.aggregate(now)
  }

  private async scan(): Promise<void> {
    let listed: FileInfo[] = []
    try { listed = (await this.host.listTranscripts()).slice(0, MAX_FILES) } catch { return }
    const live = new Set<string>()
    for (const file of listed) {
      live.add(file.path)
      const known = this.files.get(file.path)
      if (known && known.size === file.size && known.mtime === file.mtime) continue
      if (file.size > MAX_FILE_BYTES) continue
      try {
        const parsed = parseTranscript(await this.host.readTranscript(file.path))
        this.files.set(file.path, { size: file.size, mtime: file.mtime, parsed })
      } catch { /* unreadable now; try again next time */ }
    }
    for (const path of [...this.files.keys()]) if (!live.has(path)) this.files.delete(path)
  }

  private async refreshLimits(now: number): Promise<void> {
    if (now - this.limitsAskedAt < LIMITS_MIN_INTERVAL) return
    this.limitsAskedAt = now
    let login: Credentials | null = null
    try { login = await this.host.readCredentials() } catch { login = null }
    if (!login || !login.accessToken) {
      this.limitsNote = "Sign in to Claude Code to see your limits."
      return
    }
    this.plan = planLabel(login.rateLimitTier, login.subscriptionType)
    if (login.expiresAt > 0 && login.expiresAt <= now) {
      this.limitsNote = "Limits paused. Run Claude Code to refresh its sign-in."
      return
    }
    try {
      const answer = await this.host.fetchUsage(login.accessToken)
      if (answer.status === 200) {
        const limits = parseLimits(answer.body)
        if (limits.length > 0) {
          this.limits = limits
          this.limitsFetchedAt = now
          this.limitsNote = ""
        } else {
          this.limitsNote = "Anthropic returned no limits."
        }
      } else if (answer.status === 401 || answer.status === 403) {
        this.limitsNote = "Sign-in expired. Run Claude Code to sign in again."
      } else if (answer.status === 429) {
        this.limitsNote = "Anthropic is rate limiting usage checks. Showing the last known limits."
      } else {
        this.limitsNote = "Anthropic's usage endpoint returned status " + Math.floor(Number(answer.status) || 0) + "."
      }
    } catch {
      this.limitsNote = "Couldn't reach Anthropic. Showing the last known limits."
    }
  }

  aggregate(now: number): Usage {
    const today = dayKey(now)
    const dayTokens = new Map<string, number>()
    for (let i = 6; i >= 0; i--) dayTokens.set(dayKey(new Date(now).setDate(new Date(now).getDate() - i)), 0)

    // A resume or fork copies a reply into another transcript; count it once.
    const replies = new Set<string>()
    const prompts = new Set<string>()
    const sessions = new Set<string>()
    const models = new Map<string, ModelTotals>()
    const todayModels = new Map<string, number>()
    let todayTokens = 0

    for (const file of this.files.values()) {
      for (const reply of file.parsed.replies) {
        if (replies.has(reply.key)) continue
        replies.add(reply.key)
        const total = reply.input + reply.output + reply.cacheRead + reply.cacheWrite
        let totals = models.get(reply.model)
        if (!totals) models.set(reply.model, totals = { name: reply.model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 })
        totals.input += reply.input
        totals.output += reply.output
        totals.cacheRead += reply.cacheRead
        totals.cacheWrite += reply.cacheWrite
        totals.total += total
        const day = dayKey(reply.time)
        if (dayTokens.has(day)) dayTokens.set(day, dayTokens.get(day)! + total)
        if (day === today) {
          todayTokens += total
          todayModels.set(reply.model, (todayModels.get(reply.model) || 0) + total)
        }
      }
      for (const prompt of file.parsed.prompts) {
        if (prompts.has(prompt.key) || dayKey(prompt.time) !== today) continue
        prompts.add(prompt.key)
        if (prompt.session) sessions.add(prompt.session)
      }
    }

    return {
      plan: this.plan,
      limits: this.limits,
      limitsFetchedAt: this.limitsFetchedAt,
      limitsNote: this.limitsNote,
      todayTokens,
      todayPrompts: prompts.size,
      todaySessions: sessions.size,
      todayModels: [...todayModels].map(([name, tokens]) => ({ name, tokens })).sort((a, b) => b.tokens - a.tokens).slice(0, 12),
      days: [...dayTokens].map(([date, tokens]) => ({ date, tokens })),
      models: [...models.values()].filter(m => m.total > 0).sort((a, b) => b.total - a.total).slice(0, 12),
      updatedAt: now,
    }
  }
}
