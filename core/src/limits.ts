// Reads the answer of Anthropic's OAuth usage endpoint, the one Claude
// Code's own /usage asks, into limit windows.

export interface Limit {
  label: string
  percent: number    // 0..1
  resetsAt: number   // ms, 0 when unknown
  scoped: boolean    // a model's own allowance rather than the account's
}

export const USAGE_ENDPOINT = "https://api.anthropic.com/api/oauth/usage"
export const USAGE_HEADERS = { "anthropic-beta": "oauth-2025-04-20", "Accept": "application/json" }

// Every utilization the endpoint answers is a percentage: 0.6 is 0.6%.
function fraction(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? "").replace("%", ""))
  return n >= 0 ? Math.min(1, n / 100) : -1
}

function resetTime(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0
  if (typeof value === "number" || /^\d+$/.test(String(value))) {
    const n = Number(value)
    return n < 1e12 ? n * 1000 : n
  }
  const ms = Date.parse(String(value))
  return Number.isFinite(ms) ? ms : 0
}

function scopedWindow(kind: string): string {
  const k = kind.toLowerCase()
  if (k.includes("month")) return "Monthly"
  if (k.includes("week") || k.includes("day")) return "Weekly"
  if (k.includes("hour") || k.includes("session")) return "Session"
  return ""
}

function plain(value: unknown): string {
  return String(value ?? "").replace(/[^\w .:()\-]/g, "").trim().slice(0, 48)
}

export function parseLimits(payload: unknown): Limit[] {
  const out: Limit[] = []
  if (!payload || typeof payload !== "object") return out
  const p = payload as Record<string, any>
  const flat: [string, string][] = [["five_hour", "Session (5-hour)"], ["seven_day", "Weekly (7-day)"]]
  for (const [key, label] of flat) {
    const bucket = p[key]
    if (!bucket || typeof bucket !== "object") continue
    const percent = fraction(bucket.utilization)
    if (percent >= 0) out.push({ label, percent, resetsAt: resetTime(bucket.resets_at), scoped: false })
  }
  // A model's own allowance only shows up in the limits array.
  const seen = new Set<string>()
  const entries = Array.isArray(p.limits) ? p.limits.slice(0, 32) : []
  for (const entry of entries) {
    const model = entry && typeof entry === "object" && entry.scope && typeof entry.scope === "object" ? entry.scope.model : null
    if (!model || typeof model !== "object") continue
    const name = plain(model.display_name || model.id)
    const kind = plain(entry.kind)
    if (!name || seen.has(name + "|" + kind)) continue
    const percent = fraction(entry.percent)
    if (percent < 0) continue
    seen.add(name + "|" + kind)
    const window = scopedWindow(kind)
    out.push({ label: window ? name + " " + window : name, percent, resetsAt: resetTime(entry.resets_at), scoped: true })
    if (out.length >= 8) break
  }
  return out
}

// "default_claude_max_5x" + "max" -> "Max 5x"
export function planLabel(tier: unknown, subscription: unknown): string {
  const sub = plain(subscription)
  const plan = sub ? sub.charAt(0).toUpperCase() + sub.slice(1) : ""
  const match = /max_(\d+x)/i.exec(String(tier ?? ""))
  return match ? (plan || "Max") + " " + match[1] : plan
}

// A window whose reset has passed has started over.
export function percentAt(limit: Limit | null | undefined, now: number): number {
  if (!limit) return -1
  return limit.resetsAt > 0 && limit.resetsAt <= now ? 0 : limit.percent
}

export function findLimit(limits: Limit[], kind: "session" | "weekly"): Limit | null {
  const pattern = kind === "weekly" ? /week|7-day/i : /session|5-hour/i
  const found = limits.find(l => !l.scoped && pattern.test(l.label))
  return found || (kind === "session" && limits.length > 0 ? limits[0] : null)
}

export function highest(limits: Limit[], now: number): number {
  return limits.reduce((top, l) => Math.max(top, percentAt(l, now)), 0)
}
