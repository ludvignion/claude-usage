// Small display helpers shared by every front end.

export interface Compact { value: number; decimals: number; unit: string }

export function count(value: unknown): number {
  const n = typeof value === "number" ? value : NaN
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.min(Math.floor(n), 1e15)
}

// 3076213 -> { value: 3.1, decimals: 1, unit: "M" }
export function compact(n: number): Compact {
  const units = ["", "K", "M", "B", "T"]
  let value = count(n)
  let index = 0
  while (value >= 999.5 && index < units.length - 1) { value /= 1000; index++ }
  const decimals = index > 0 && value < 99.95 ? 1 : 0
  return { value: decimals ? Math.round(value * 10) / 10 : Math.round(value), decimals, unit: units[index] }
}

export function tokens(n: number, locale?: string): string {
  const c = compact(n)
  return c.value.toLocaleString(locale, { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals }) + c.unit
}

export function percent(fraction: number): string {
  return Math.round(Math.max(0, Math.min(1, fraction)) * 100) + "%"
}

export function remaining(until: number, now: number): string {
  if (!(until > 0)) return ""
  const minutes = Math.max(0, Math.ceil((until - now) / 60000))
  if (minutes <= 0) return "Resets now"
  const d = Math.floor(minutes / 1440), h = Math.floor(minutes % 1440 / 60), m = minutes % 60
  if (d > 0) return `Resets in ${d}d ${h}h`
  if (h > 0) return `Resets in ${h}h ${m}m`
  return `Resets in ${m}m`
}

export function ago(then: number, now: number): string {
  if (!(then > 0)) return "Not updated yet"
  const minutes = Math.max(0, Math.floor((now - then) / 60000))
  if (minutes < 1) return "Updated just now"
  if (minutes < 60) return `Updated ${minutes} min ago`
  return `Updated ${Math.floor(minutes / 60)} h ago`
}

// "claude-fable-5-2" -> "Fable 5.2". Anything else is cut down to plain
// characters, since a model name comes out of a file on disk.
export function modelName(id: string): string {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(String(id || ""))
  if (!match) return String(id || "").replace(/[^\w .:\-]/g, "").slice(0, 48)
  return match[1].charAt(0).toUpperCase() + match[1].slice(1) + " " + match[2] + (match[3] ? "." + match[3] : "")
}

// Local calendar day, YYYY-MM-DD.
export function dayKey(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
}
