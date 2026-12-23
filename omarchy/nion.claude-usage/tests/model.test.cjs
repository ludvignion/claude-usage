// node tests/model.test.cjs
const fs = require("fs"), path = require("path"), assert = require("assert")
const src = fs.readFileSync(path.join(__dirname, "..", "Model.js"), "utf8").replace(".pragma library", "")
const M = new Function(src + "; return { parse, percentAt, findLimit, highest, compact, remaining, modelName, text }")()

assert.deepStrictEqual(M.parse("not json").limits, [])
assert.strictEqual(M.parse("[1]").ready, false)

const evil = '<img src="https://example.invalid/t">' + "x".repeat(500)
const rec = M.parse(JSON.stringify({
  ready: true, tierLabel: evil, updatedAt: "2026-12-23T08:26:03+00:00",
  limits: [
    { label: "Session (5-hour)", percent: 0.08, resetsAt: "2026-12-23T12:50:00+00:00" },
    { label: "Weekly (7-day)", percent: 7, resetsAt: "bogus" },
    { label: "Fable Weekly", percent: 0.95, title: "Fable Weekly" },
    { label: "bad", percent: "nope" }, null
  ],
  todayTotalTokens: -5, todayTokensByModel: { "claude-fable-5-2": 10, [evil]: 3, zero: 0 },
  recentDays: Array.from({ length: 40 }, (_, i) => ({ date: "2026-12-" + String(i % 28 + 1).padStart(2, "0"), messageCount: i })).concat([{ date: "<b>" }]),
  modelUsage: Object.fromEntries(Array.from({ length: 50 }, (_, i) => ["m" + i, { inputTokens: i + 1, outputTokens: "x" }]))
}))
assert.strictEqual(rec.tier.length, 48)           // bounded; markup stays text for a PlainText sink
assert.strictEqual(rec.limits.length, 3)
assert.strictEqual(rec.limits[1].percent, 1)       // clamped
assert.strictEqual(rec.limits[1].resetsAt, 0)
assert.strictEqual(rec.todayTokens, 0)
assert.strictEqual(rec.todayModels.length, 2)
assert.ok(rec.days.length <= 7)
assert.strictEqual(rec.models.length, 12)
assert.strictEqual(rec.models[0].total, 50)
assert.strictEqual(M.findLimit(rec.limits, "Session").label, "Session (5-hour)")
assert.strictEqual(M.findLimit(rec.limits, "Weekly").label, "Weekly (7-day)")
assert.strictEqual(M.highest(rec.limits, 0), 1)
assert.strictEqual(M.percentAt(rec.limits[0], Date.parse("2026-12-23T13:00:00Z")), 0)  // window reset
assert.deepStrictEqual(M.compact(3076213), { value: 3.1, decimals: 1, unit: "M" })
assert.deepStrictEqual(M.compact(999), { value: 999, decimals: 0, unit: "" })
assert.deepStrictEqual(M.compact(999999), { value: 1, decimals: 1, unit: "M" })
assert.deepStrictEqual(M.compact(123456), { value: 123, decimals: 0, unit: "K" })
assert.deepStrictEqual(M.remaining(26 * 3600e3 + 5 * 60e3, 0), { days: 1, hours: 2, minutes: 5, total: 1565 })
assert.strictEqual(M.modelName("claude-fable-5-2"), "Fable 5.2")
assert.strictEqual(M.modelName("claude-opus-4-20250514"), "Opus 4")
assert.strictEqual(M.modelName("<i>x"), "<i>x")
console.log("ok")
