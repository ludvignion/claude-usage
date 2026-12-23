// Reads what Claude Code writes under ~/.claude/projects: one JSONL
// transcript per session, a line per reply with the model and its usage.

import { count } from "./format.ts"

export interface Reply {
  key: string        // message id + request id: one reply, however many lines or copies
  model: string
  time: number
  session: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface Prompt { key: string; time: number; session: string }

export interface Parsed { replies: Reply[]; prompts: Prompt[] }

// What Claude Code puts in a user line that nobody typed.
const MACHINE_PROMPTS = ["<task-notification>", "<local-command-stdout>", "<local-command-stderr>", "<local-command-caveat>", "[Request interrupted"]
const MAX_LINE = 4 * 1024 * 1024

function text(value: unknown, max = 128): string {
  return typeof value === "string" ? value.slice(0, max) : ""
}

function promptText(content: unknown): string | null {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return null
  let out = ""
  for (const block of content) {
    if (!block || typeof block !== "object") continue
    if (block.type === "tool_result") return null
    if (block.type === "text" && typeof block.text === "string") out += block.text
  }
  return out
}

export function parseTranscript(raw: string): Parsed {
  const replies = new Map<string, Reply>()
  const prompts = new Map<string, Prompt>()
  let start = 0
  while (start < raw.length) {
    let end = raw.indexOf("\n", start)
    if (end === -1) end = raw.length
    const length = end - start
    // Only reply and user lines matter; skip the rest without parsing them.
    if (length > 2 && length <= MAX_LINE) {
      const line = raw.slice(start, end)
      const isReply = line.includes('"usage"')
      if (isReply || line.includes('"type":"user"')) {
        let entry: any = null
        try { entry = JSON.parse(line) } catch { entry = null }
        if (entry && typeof entry === "object") {
          const time = Date.parse(text(entry.timestamp, 64))
          const session = text(entry.sessionId) || text(entry.session_id)
          const message = entry.message
          if (Number.isFinite(time) && message && typeof message === "object") {
            if (entry.type === "assistant" && message.usage && typeof message.usage === "object") {
              const model = text(message.model)
              const id = text(message.id)
              if (id && model.toLowerCase().includes("claude")) {
                const u = message.usage
                const reply: Reply = {
                  key: id + "|" + text(entry.requestId), model, time, session,
                  input: count(u.input_tokens), output: count(u.output_tokens),
                  cacheRead: count(u.cache_read_input_tokens), cacheWrite: count(u.cache_creation_input_tokens),
                }
                // A streamed reply is written once per content block; the
                // fullest count is the reply's.
                const seen = replies.get(reply.key)
                if (!seen || reply.output >= seen.output) replies.set(reply.key, reply)
              }
            } else if (entry.type === "user" && entry.isSidechain !== true && entry.isMeta !== true && entry.isCompactSummary !== true) {
              const typed = promptText(message.content)
              const uuid = text(entry.uuid)
              if (uuid && typed !== null && typed.trim() !== "" && !MACHINE_PROMPTS.some(p => typed.trimStart().startsWith(p))) {
                prompts.set(uuid, { key: uuid, time, session })
              }
            }
          }
        }
      }
    }
    start = end + 1
  }
  return { replies: [...replies.values()], prompts: [...prompts.values()] }
}
