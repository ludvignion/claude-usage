.pragma library

// Pure helpers that turn Omarchy's Claude usage record
// (~/.local/state/omarchy/agents/usage/claude.json) into what the widget
// draws. The record is a file on disk: everything read from it is bounded
// and coerced here, and drawn as plain text.

var MAX_LIMITS = 6
var MAX_MODELS = 12
var MAX_DAYS = 7
var MAX_TEXT = 48

function text(value) {
  if (typeof value !== "string") return ""
  return value.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, MAX_TEXT)
}

function count(value) {
  var n = Number(value)
  if (!isFinite(n) || n < 0) return 0
  return Math.min(Math.floor(n), 1e15)
}

function time(value) {
  var ms = typeof value === "number" ? value : Date.parse(String(value || ""))
  return isFinite(ms) && ms > 0 && ms < 8.64e15 ? ms : 0
}

function empty() {
  return {
    ready: false, tier: "", status: "", stale: false, updatedAt: 0, limits: [],
    todayTokens: 0, todayPrompts: 0, todaySessions: 0, todayModels: [], days: [], models: []
  }
}

function parse(raw) {
  var out = empty()
  var record
  try { record = JSON.parse(raw) } catch (e) { return out }
  if (!record || typeof record !== "object" || Array.isArray(record)) return out

  out.ready = record.ready === true
  out.tier = text(record.tierLabel)
  out.status = text(record.usageStatusText)
  out.stale = record.limitsStale === true
  out.updatedAt = time(record.updatedAt)

  var limits = Array.isArray(record.limits) ? record.limits : []
  for (var i = 0; i < limits.length && out.limits.length < MAX_LIMITS; i++) {
    var entry = limits[i]
    if (!entry || typeof entry !== "object") continue
    var percent = Number(entry.percent)
    if (!isFinite(percent) || percent < 0) continue
    out.limits.push({
      label: text(entry.label),
      percent: Math.min(percent, 1),
      resetsAt: time(entry.resetsAt),
      scoped: typeof entry.title === "string" && entry.title !== ""
    })
  }

  out.todayTokens = count(record.todayTotalTokens)
  out.todayPrompts = count(record.todayPrompts)
  out.todaySessions = count(record.todaySessions)

  var today = record.todayTokensByModel
  if (today && typeof today === "object" && !Array.isArray(today)) {
    for (var name in today) {
      var tokens = count(today[name])
      if (tokens > 0) out.todayModels.push({ name: text(name), tokens: tokens })
    }
    out.todayModels.sort(function(a, b) { return b.tokens - a.tokens })
    out.todayModels = out.todayModels.slice(0, MAX_MODELS)
  }

  var days = Array.isArray(record.recentDays) ? record.recentDays.slice(-MAX_DAYS) : []
  for (var d = 0; d < days.length; d++) {
    var day = days[d]
    if (!day || typeof day !== "object") continue
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day.date || ""))
    if (!match) continue
    // messageCount holds the day's tokens in the record Omarchy writes.
    out.days.push({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), tokens: count(day.messageCount) })
  }

  var usage = record.modelUsage
  if (usage && typeof usage === "object" && !Array.isArray(usage)) {
    for (var model in usage) {
      var u = usage[model]
      if (!u || typeof u !== "object") continue
      var row = {
        name: text(model),
        input: count(u.inputTokens),
        output: count(u.outputTokens),
        cacheRead: count(u.cacheReadInputTokens),
        cacheWrite: count(u.cacheCreationInputTokens)
      }
      row.total = row.input + row.output + row.cacheRead + row.cacheWrite
      if (row.total > 0) out.models.push(row)
    }
    out.models.sort(function(a, b) { return b.total - a.total })
    out.models = out.models.slice(0, MAX_MODELS)
  }
  return out
}

// A window whose reset has passed has started over.
function percentAt(limit, now) {
  if (!limit) return -1
  return limit.resetsAt > 0 && limit.resetsAt <= now ? 0 : limit.percent
}

function findLimit(limits, kind) {
  var pattern = kind === "Weekly" ? /week|7-day/i : /session|5-hour/i
  for (var i = 0; i < limits.length; i++) {
    if (!limits[i].scoped && pattern.test(limits[i].label)) return limits[i]
  }
  return kind === "Weekly" ? null : (limits.length > 0 ? limits[0] : null)
}

function highest(limits, now) {
  var top = 0
  for (var i = 0; i < limits.length; i++) top = Math.max(top, percentAt(limits[i], now))
  return top
}

// 3076213 -> { value: 3.1, decimals: 1, unit: "M" }
function compact(n) {
  n = count(n)
  var units = ["", "K", "M", "B", "T"]
  var index = 0
  var value = n
  while (value >= 999.5 && index < units.length - 1) { value /= 1000; index++ }
  var decimals = index > 0 && value < 99.95 ? 1 : 0
  return { value: decimals ? Math.round(value * 10) / 10 : Math.round(value), decimals: decimals, unit: units[index] }
}

function remaining(until, now) {
  var minutes = Math.max(0, Math.ceil((until - now) / 60000))
  return { days: Math.floor(minutes / 1440), hours: Math.floor(minutes % 1440 / 60), minutes: minutes % 60, total: minutes }
}

// "claude-fable-5-2" -> "Fable 5.2"
function modelName(id) {
  var match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(String(id || ""))
  if (!match) return text(id)
  return match[1].charAt(0).toUpperCase() + match[1].slice(1) + " " + match[2] + (match[3] ? "." + match[3] : "")
}
