import * as vscode from "vscode"
import { Collector, ago, findLimit, highest, modelName, percent, percentAt, remaining, tokens, type Usage } from "../../core/src/index.ts"
import { nodeHost } from "../../core/src/node-host.ts"

let item: vscode.StatusBarItem | undefined
let timer: ReturnType<typeof setInterval> | undefined
let usage: Usage | undefined
let running = false
const collector = new Collector(nodeHost())

function config() {
  const c = vscode.workspace.getConfiguration("claudeUsage")
  return {
    metric: c.get<string>("barMetric", "session"),
    interval: Math.max(60, c.get<number>("refreshIntervalSec", 300)),
    alignment: c.get<string>("alignment", "right") === "left" ? vscode.StatusBarAlignment.Left : vscode.StatusBarAlignment.Right,
  }
}

// Everything that reaches a tooltip came out of a file or a response.
function md(value: string): string {
  return value.replace(/[\\`*_{}\[\]()#+\-.!|<>~]/g, "\\$&")
}

function meter(fraction: number): string {
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * 10)
  return "▰".repeat(filled) + "▱".repeat(10 - filled)
}

function lines(u: Usage, now: number): { label: string; detail: string }[] {
  const out: { label: string; detail: string }[] = []
  for (const limit of u.limits) {
    const used = percentAt(limit, now)
    out.push({ label: `${limit.label}  ${percent(used)}`, detail: `${meter(used)}  ${remaining(limit.resetsAt, now)}` })
  }
  if (u.limitsNote) out.push({ label: "Limits", detail: u.limitsNote })
  out.push({ label: `Today  ${tokens(u.todayTokens)} tokens`, detail: `${u.todayPrompts} prompts · ${u.todaySessions} sessions` })
  for (const m of u.todayModels) out.push({ label: `  ${modelName(m.name)}`, detail: `${tokens(m.tokens)} today` })
  out.push({ label: "Last 7 days", detail: u.days.map(d => tokens(d.tokens)).join(" · ") })
  for (const m of u.models) {
    out.push({
      label: `${modelName(m.name)}  ${tokens(m.total)} all time`,
      detail: `in ${tokens(m.input)} · out ${tokens(m.output)} · cache read ${tokens(m.cacheRead)} · write ${tokens(m.cacheWrite)}`,
    })
  }
  return out
}

function render(): void {
  if (!item) return
  const now = Date.now()
  const { metric } = config()
  if (!usage) {
    item.text = "$(sparkle) …"
    item.tooltip = "Claude usage: reading…"
    item.show()
    return
  }
  const limit = metric === "tokens" ? null : (metric === "weekly" ? findLimit(usage.limits, "weekly") : null) || findLimit(usage.limits, "session")
  item.text = "$(sparkle) " + (limit ? percent(percentAt(limit, now)) : tokens(usage.todayTokens))
  const top = highest(usage.limits, now)
  item.backgroundColor = top >= 0.9 ? new vscode.ThemeColor("statusBarItem.errorBackground")
    : top >= 0.75 ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined

  const tip = new vscode.MarkdownString("", false)
  tip.isTrusted = false
  tip.supportHtml = false
  tip.appendMarkdown(`**Claude**${usage.plan ? " · " + md(usage.plan) : ""}\n\n`)
  for (const line of lines(usage, now)) tip.appendMarkdown(`${md(line.label)} — ${md(line.detail)}  \n`)
  tip.appendMarkdown(`\n${md(ago(usage.updatedAt, now))} · click for details`)
  item.tooltip = tip
  item.show()
}

async function refresh(): Promise<void> {
  if (running) return
  running = true
  try { usage = await collector.collect() } catch { /* keep the last numbers */ }
  running = false
  render()
}

function schedule(): void {
  if (timer) clearInterval(timer)
  timer = setInterval(refresh, config().interval * 1000)
}

function place(context: vscode.ExtensionContext): void {
  item?.dispose()
  item = vscode.window.createStatusBarItem("claudeUsage.status", config().alignment, 100)
  item.name = "Claude Usage"
  item.command = "claudeUsage.showDetails"
  context.subscriptions.push(item)
  render()
}

export function activate(context: vscode.ExtensionContext): void {
  place(context)
  context.subscriptions.push(
    vscode.commands.registerCommand("claudeUsage.refresh", refresh),
    vscode.commands.registerCommand("claudeUsage.showDetails", async () => {
      await refresh()
      if (!usage) return
      const picked = await vscode.window.showQuickPick(
        [...lines(usage, Date.now()), { label: "$(refresh) Refresh", detail: ago(usage.updatedAt, Date.now()) }],
        { title: "Claude usage" + (usage.plan ? " · " + usage.plan : ""), placeHolder: "Limits, today, the last week and models" })
      if (picked && picked.label.includes("Refresh")) vscode.commands.executeCommand("claudeUsage.showDetails")
    }),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (!event.affectsConfiguration("claudeUsage")) return
      if (event.affectsConfiguration("claudeUsage.alignment")) place(context)
      schedule()
      render()
    }),
    { dispose: () => { if (timer) clearInterval(timer) } },
  )
  schedule()
  refresh()
}

export function deactivate(): void {
  if (timer) clearInterval(timer)
}
