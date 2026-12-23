// The popup: collects through the native side and draws the numbers. Every
// value is set as text, never as markup.

import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { Collector, ago, findLimit, highest, modelName, percent, percentAt, remaining, tokens, type Host, type Usage } from "../../core/src/index.ts"

const host: Host = {
  listTranscripts: () => invoke("list_transcripts"),
  readTranscript: path => invoke("read_transcript", { path }),
  readCredentials: () => invoke("read_credentials"),
  // The native side holds the token and adds it itself.
  fetchUsage: () => invoke("fetch_usage"),
}

const collector = new Collector(host)
const app = document.getElementById("app")!
let usage: Usage | null = null
let running = false

function el(tag: string, className = "", text = ""): HTMLElement {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function line(name: string, value: string, className = ""): HTMLElement {
  const row = el("div", "line " + className)
  row.append(el("span", "", name), el("span", "", value))
  return row
}

function section(...children: HTMLElement[]): HTMLElement {
  const node = el("section")
  node.append(...children)
  return node
}

function render(): void {
  const now = Date.now()
  app.replaceChildren()
  if (!usage) {
    app.append(el("div", "dim", "Reading Claude Code's usage…"))
    return
  }
  const u = usage
  app.append(line("Claude", u.plan, "title"))
  if (u.limitsNote) app.append(el("div", "dim small", u.limitsNote))

  if (u.limits.length > 0) {
    const limits = el("section")
    for (const limit of u.limits) {
      const used = percentAt(limit, now)
      const block = el("section", "limit")
      const meter = el("div", "meter")
      const fill = el("div", used >= 0.9 ? "urgent" : used >= 0.75 ? "warning" : "")
      fill.style.width = Math.round(used * 100) + "%"
      meter.append(fill)
      block.append(line(limit.label, percent(used)), meter, el("div", "dim small", remaining(limit.resetsAt, now)))
      limits.append(block)
    }
    app.append(limits)
  }

  app.append(section(
    line("Today", tokens(u.todayTokens) + " tokens"),
    el("div", "dim small", `${u.todayPrompts} prompts · ${u.todaySessions} sessions`),
    ...u.todayModels.map(m => line(modelName(m.name), tokens(m.tokens), "dim")),
  ))

  const peak = Math.max(1, ...u.days.map(d => d.tokens))
  const week = el("div", "week")
  u.days.forEach((day, index) => {
    const cell = el("div", "cell")
    const slot = el("div", "bar-slot")
    const bar = el("div", "bar" + (index === u.days.length - 1 ? " today" : day.tokens > 0 ? "" : " empty"))
    bar.style.height = Math.round(day.tokens / peak * 100) + "%"
    slot.append(bar)
    const [y, m, d] = day.date.split("-").map(Number)
    const letter = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "narrow" })
    cell.append(slot, el("div", "dim small", letter), el("div", "dim small", day.tokens > 0 ? tokens(day.tokens) : " "))
    week.append(cell)
  })
  app.append(section(el("div", "", "Last 7 days"), week))

  if (u.models.length > 0) {
    const all = section(el("div", "", "All time"))
    for (const m of u.models) {
      all.append(
        line(modelName(m.name), tokens(m.total), "dim"),
        el("div", "dim small", `in ${tokens(m.input)} · out ${tokens(m.output)} · cache read ${tokens(m.cacheRead)} · write ${tokens(m.cacheWrite)}`),
      )
    }
    app.append(all)
  }

  const footer = el("div", "line dim small")
  const again = el("button", "", "Refresh")
  again.addEventListener("click", refresh)
  footer.append(el("span", "", ago(u.updatedAt, now)), again)
  app.append(footer)

  const session = findLimit(u.limits, "session")
  const title = session ? percent(percentAt(session, now)) : tokens(u.todayTokens)
  const tip = (session ? `Claude session ${percent(percentAt(session, now))} · ` : "Claude · ") + tokens(u.todayTokens) + " tokens today"
    + (highest(u.limits, now) >= 0.9 ? " · near a limit" : "")
  invoke("set_tray", { title, tooltip: tip })
  invoke("resize_popup", { height: Math.ceil(app.getBoundingClientRect().height) })
}

async function refresh(): Promise<void> {
  if (running) return
  running = true
  try { usage = await collector.collect() } catch { /* keep the last numbers */ }
  running = false
  render()
}

render()
listen("tick", refresh)
refresh()
