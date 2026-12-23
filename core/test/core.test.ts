import assert from "node:assert/strict"
import { test } from "node:test"
import { Collector, compact, findLimit, modelName, parseLimits, parseTranscript, percentAt, planLabel, remaining, type Host } from "../src/index.ts"

const now = new Date(2026, 11, 23, 10, 0, 0).getTime()
const iso = (ms: number) => new Date(ms).toISOString()

function reply(id: string, request: string, model: string, time: number, usage: object, extra: object = {}) {
  return JSON.stringify({ type: "assistant", requestId: request, timestamp: iso(time), sessionId: "s1", message: { id, model, usage }, ...extra })
}
function prompt(uuid: string, time: number, content: unknown, extra: object = {}) {
  return JSON.stringify({ type: "user", uuid, timestamp: iso(time), sessionId: "s1", message: { role: "user", content }, ...extra })
}

test("transcripts: replies count once, prompts are the ones typed", () => {
  const raw = [
    reply("m1", "r1", "claude-fable-5-2", now, { input_tokens: 2, output_tokens: 1, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 }),
    reply("m1", "r1", "claude-fable-5-2", now, { input_tokens: 2, output_tokens: 100, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 }),
    reply("m2", "r2", "glm-4.6", now, { input_tokens: 999, output_tokens: 999 }),
    reply("m3", "r3", "claude-haiku-5-5", now, { input_tokens: "12", output_tokens: -4 }),
    prompt("u1", now, "hello"),
    prompt("u1", now, "hello"),
    prompt("u2", now, [{ type: "tool_result", content: "x" }]),
    prompt("u3", now, "<task-notification>done"),
    prompt("u4", now, "side", { isSidechain: true }),
    prompt("u5", now, [{ type: "text", text: "typed" }]),
    "not json", "", '{"usage": broken',
  ].join("\n")
  const parsed = parseTranscript(raw)
  assert.equal(parsed.replies.length, 2)
  assert.equal(parsed.replies[0].output, 100)
  assert.deepEqual([parsed.replies[1].input, parsed.replies[1].output], [0, 0])
  assert.deepEqual(parsed.prompts.map(p => p.key), ["u1", "u5"])
})

test("limits: percentages, scoped windows, hostile input", () => {
  const limits = parseLimits({
    five_hour: { utilization: 11, resets_at: "2026-12-23T12:50:00+00:00" },
    seven_day: { utilization: "250%", resets_at: 1798000000 },
    seven_day_opus: null,
    limits: [
      { kind: "weekly_scoped", percent: 18, resets_at: null, scope: { model: { display_name: "Fable <img src=x>" } } },
      { kind: "weekly_scoped", percent: 18, scope: { model: { display_name: "Fable <img src=x>" } } },
      { kind: "x", percent: "nope", scope: { model: { id: "m" } } },
      null, 5,
    ],
  })
  assert.equal(limits.length, 3)
  assert.equal(limits[0].percent, 0.11)
  assert.equal(limits[1].percent, 1)
  assert.equal(limits[1].resetsAt, 1798000000000)
  assert.equal(limits[2].label, "Fable img srcx Weekly")
  assert.equal(limits[2].scoped, true)
  assert.deepEqual(parseLimits("nope"), [])
  assert.equal(findLimit(limits, "weekly")!.label, "Weekly (7-day)")
  assert.equal(percentAt(limits[0], Date.parse("2026-12-23T13:00:00Z")), 0)
  assert.equal(planLabel("default_claude_max_5x", "max"), "Max 5x")
  assert.equal(planLabel("", "pro"), "Pro")
})

test("format", () => {
  assert.deepEqual(compact(3076213), { value: 3.1, decimals: 1, unit: "M" })
  assert.deepEqual(compact(999999), { value: 1, decimals: 1, unit: "M" })
  assert.equal(remaining(now + 26 * 3600e3 + 5 * 60e3, now), "Resets in 1d 2h")
  assert.equal(modelName("claude-fable-5-2"), "Fable 5.2")
  assert.equal(modelName("<b>evil</b>"), "bevilb")
})

test("collector: aggregates across files, caches unchanged ones, survives no sign-in", async () => {
  const yesterday = now - 24 * 3600e3
  const files: Record<string, string> = {
    "/p/a.jsonl": [
      reply("m1", "r1", "claude-fable-5-2", now, { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 }),
      prompt("u1", now, "hi"),
    ].join("\n"),
    // A resumed session carries the same reply again.
    "/p/b.jsonl": [
      reply("m1", "r1", "claude-fable-5-2", now, { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 }),
      reply("m9", "r9", "claude-haiku-5-5", yesterday, { input_tokens: 5, output_tokens: 5 }),
      prompt("u1", now, "hi"),
      prompt("u0", yesterday, "old"),
    ].join("\n"),
  }
  let reads = 0
  let asked = 0
  const host: Host = {
    listTranscripts: async () => Object.keys(files).map(path => ({ path, size: files[path].length, mtime: 1 })),
    readTranscript: async path => { reads++; return files[path] },
    readCredentials: async () => ({ accessToken: "t", expiresAt: now + 1e6, subscriptionType: "max", rateLimitTier: "default_claude_max_5x" }),
    fetchUsage: async () => { asked++; return { status: 200, body: { five_hour: { utilization: 42, resets_at: iso(now + 3600e3) } } } },
  }
  const collector = new Collector(host)
  const usage = await collector.collect(now)
  assert.equal(usage.todayTokens, 100)
  assert.equal(usage.todayPrompts, 1)
  assert.equal(usage.todaySessions, 1)
  assert.equal(usage.days.length, 7)
  assert.deepEqual(usage.days.slice(-2).map(d => d.tokens), [10, 100])
  assert.deepEqual(usage.models.map(m => [m.name, m.total]), [["claude-fable-5-2", 100], ["claude-haiku-5-5", 10]])
  assert.equal(usage.plan, "Max 5x")
  assert.equal(usage.limits[0].percent, 0.42)

  await collector.collect(now + 1000)
  assert.equal(reads, 2, "unchanged files are not read again")
  assert.equal(asked, 1, "limits are not asked for again within a minute")

  const signedOut = new Collector({ ...host, readCredentials: async () => null })
  const local = await signedOut.collect(now)
  assert.equal(local.limits.length, 0)
  assert.notEqual(local.limitsNote, "")
  assert.equal(local.todayTokens, 100)
})
