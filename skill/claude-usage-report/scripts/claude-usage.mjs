// skill/src/claude-usage.ts
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

// core/src/format.ts
function count(value) {
  const n = typeof value === "number" ? value : NaN;
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), 1e15);
}
function compact(n) {
  const units = ["", "K", "M", "B", "T"];
  let value = count(n);
  let index = 0;
  while (value >= 999.5 && index < units.length - 1) {
    value /= 1e3;
    index++;
  }
  const decimals = index > 0 && value < 99.95 ? 1 : 0;
  return { value: decimals ? Math.round(value * 10) / 10 : Math.round(value), decimals, unit: units[index] };
}
function tokens(n, locale) {
  const c = compact(n);
  return c.value.toLocaleString(locale, { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals }) + c.unit;
}
function modelName(id) {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(String(id || ""));
  if (!match) return String(id || "").replace(/[^\w .:\-]/g, "").slice(0, 48);
  return match[1].charAt(0).toUpperCase() + match[1].slice(1) + " " + match[2] + (match[3] ? "." + match[3] : "");
}
function dayKey(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

// core/src/limits.ts
function fraction(value) {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? "").replace("%", ""));
  return n >= 0 ? Math.min(1, n / 100) : -1;
}
function resetTime(value) {
  if (value === null || value === void 0 || value === "") return 0;
  if (typeof value === "number" || /^\d+$/.test(String(value))) {
    const n = Number(value);
    return n < 1e12 ? n * 1e3 : n;
  }
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : 0;
}
function scopedWindow(kind) {
  const k = kind.toLowerCase();
  if (k.includes("month")) return "Monthly";
  if (k.includes("week") || k.includes("day")) return "Weekly";
  if (k.includes("hour") || k.includes("session")) return "Session";
  return "";
}
function plain(value) {
  return String(value ?? "").replace(/[^\w .:()\-]/g, "").trim().slice(0, 48);
}
function parseLimits(payload) {
  const out = [];
  if (!payload || typeof payload !== "object") return out;
  const p = payload;
  const flat = [["five_hour", "Session (5-hour)"], ["seven_day", "Weekly (7-day)"]];
  for (const [key, label] of flat) {
    const bucket = p[key];
    if (!bucket || typeof bucket !== "object") continue;
    const percent = fraction(bucket.utilization);
    if (percent >= 0) out.push({ label, percent, resetsAt: resetTime(bucket.resets_at), scoped: false });
  }
  const seen = /* @__PURE__ */ new Set();
  const entries = Array.isArray(p.limits) ? p.limits.slice(0, 32) : [];
  for (const entry of entries) {
    const model = entry && typeof entry === "object" && entry.scope && typeof entry.scope === "object" ? entry.scope.model : null;
    if (!model || typeof model !== "object") continue;
    const name = plain(model.display_name || model.id);
    const kind = plain(entry.kind);
    if (!name || seen.has(name + "|" + kind)) continue;
    const percent = fraction(entry.percent);
    if (percent < 0) continue;
    seen.add(name + "|" + kind);
    const window = scopedWindow(kind);
    out.push({ label: window ? name + " " + window : name, percent, resetsAt: resetTime(entry.resets_at), scoped: true });
    if (out.length >= 8) break;
  }
  return out;
}
function planLabel(tier, subscription) {
  const sub = plain(subscription);
  const plan = sub ? sub.charAt(0).toUpperCase() + sub.slice(1) : "";
  const match = /max_(\d+x)/i.exec(String(tier ?? ""));
  return match ? (plan || "Max") + " " + match[1] : plan;
}

// core/src/transcripts.ts
var MACHINE_PROMPTS = ["<task-notification>", "<local-command-stdout>", "<local-command-stderr>", "<local-command-caveat>", "[Request interrupted"];
var MAX_LINE = 4 * 1024 * 1024;
function text(value, max = 128) {
  return typeof value === "string" ? value.slice(0, max) : "";
}
function promptText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  let out = "";
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "tool_result") return null;
    if (block.type === "text" && typeof block.text === "string") out += block.text;
  }
  return out;
}
function parseTranscript(raw) {
  const replies = /* @__PURE__ */ new Map();
  const prompts = /* @__PURE__ */ new Map();
  let start = 0;
  while (start < raw.length) {
    let end = raw.indexOf("\n", start);
    if (end === -1) end = raw.length;
    const length = end - start;
    if (length > 2 && length <= MAX_LINE) {
      const line = raw.slice(start, end);
      const isReply = line.includes('"usage"');
      if (isReply || line.includes('"type":"user"')) {
        let entry = null;
        try {
          entry = JSON.parse(line);
        } catch {
          entry = null;
        }
        if (entry && typeof entry === "object") {
          const time = Date.parse(text(entry.timestamp, 64));
          const session = text(entry.sessionId) || text(entry.session_id);
          const message = entry.message;
          if (Number.isFinite(time) && message && typeof message === "object") {
            if (entry.type === "assistant" && message.usage && typeof message.usage === "object") {
              const model = text(message.model);
              const id = text(message.id);
              if (id && model.toLowerCase().includes("claude")) {
                const u = message.usage;
                const reply = {
                  key: id + "|" + text(entry.requestId),
                  model,
                  time,
                  session,
                  input: count(u.input_tokens),
                  output: count(u.output_tokens),
                  cacheRead: count(u.cache_read_input_tokens),
                  cacheWrite: count(u.cache_creation_input_tokens)
                };
                const seen = replies.get(reply.key);
                if (!seen || reply.output >= seen.output) replies.set(reply.key, reply);
              }
            } else if (entry.type === "user" && entry.isSidechain !== true && entry.isMeta !== true && entry.isCompactSummary !== true) {
              const typed = promptText(message.content);
              const uuid = text(entry.uuid);
              if (uuid && typed !== null && typed.trim() !== "" && !MACHINE_PROMPTS.some((p) => typed.trimStart().startsWith(p))) {
                prompts.set(uuid, { key: uuid, time, session });
              }
            }
          }
        }
      }
    }
    start = end + 1;
  }
  return { replies: [...replies.values()], prompts: [...prompts.values()] };
}

// core/src/collect.ts
var MAX_FILES = 2e4;
var MAX_FILE_BYTES = 512 * 1024 * 1024;
var LIMITS_MIN_INTERVAL = 60 * 1e3;
var Collector = class {
  host;
  files = /* @__PURE__ */ new Map();
  limits = [];
  limitsFetchedAt = 0;
  limitsAskedAt = 0;
  limitsNote = "";
  plan = "";
  constructor(host2) {
    this.host = host2;
  }
  async collect(now = Date.now()) {
    await Promise.all([this.scan(), this.refreshLimits(now)]);
    return this.aggregate(now);
  }
  async scan() {
    let listed = [];
    try {
      listed = (await this.host.listTranscripts()).slice(0, MAX_FILES);
    } catch {
      return;
    }
    const live = /* @__PURE__ */ new Set();
    for (const file of listed) {
      live.add(file.path);
      const known = this.files.get(file.path);
      if (known && known.size === file.size && known.mtime === file.mtime) continue;
      if (file.size > MAX_FILE_BYTES) continue;
      try {
        const parsed = parseTranscript(await this.host.readTranscript(file.path));
        this.files.set(file.path, { size: file.size, mtime: file.mtime, parsed });
      } catch {
      }
    }
    for (const path2 of [...this.files.keys()]) if (!live.has(path2)) this.files.delete(path2);
  }
  async refreshLimits(now) {
    if (now - this.limitsAskedAt < LIMITS_MIN_INTERVAL) return;
    this.limitsAskedAt = now;
    let login = null;
    try {
      login = await this.host.readCredentials();
    } catch {
      login = null;
    }
    if (!login || !login.accessToken) {
      this.limitsNote = "Sign in to Claude Code to see your limits.";
      return;
    }
    this.plan = planLabel(login.rateLimitTier, login.subscriptionType);
    if (login.expiresAt > 0 && login.expiresAt <= now) {
      this.limitsNote = "Limits paused. Run Claude Code to refresh its sign-in.";
      return;
    }
    try {
      const answer = await this.host.fetchUsage(login.accessToken);
      if (answer.status === 200) {
        const limits = parseLimits(answer.body);
        if (limits.length > 0) {
          this.limits = limits;
          this.limitsFetchedAt = now;
          this.limitsNote = "";
        } else {
          this.limitsNote = "Anthropic returned no limits.";
        }
      } else if (answer.status === 401 || answer.status === 403) {
        this.limitsNote = "Sign-in expired. Run Claude Code to sign in again.";
      } else if (answer.status === 429) {
        this.limitsNote = "Anthropic is rate limiting usage checks. Showing the last known limits.";
      } else {
        this.limitsNote = "Anthropic's usage endpoint returned status " + Math.floor(Number(answer.status) || 0) + ".";
      }
    } catch {
      this.limitsNote = "Couldn't reach Anthropic. Showing the last known limits.";
    }
  }
  aggregate(now) {
    const today = dayKey(now);
    const dayTokens = /* @__PURE__ */ new Map();
    for (let i = 6; i >= 0; i--) dayTokens.set(dayKey(new Date(now).setDate(new Date(now).getDate() - i)), 0);
    const replies = /* @__PURE__ */ new Set();
    const prompts = /* @__PURE__ */ new Set();
    const sessions = /* @__PURE__ */ new Set();
    const models = /* @__PURE__ */ new Map();
    const todayModels = /* @__PURE__ */ new Map();
    let todayTokens = 0;
    for (const file of this.files.values()) {
      for (const reply of file.parsed.replies) {
        if (replies.has(reply.key)) continue;
        replies.add(reply.key);
        const total = reply.input + reply.output + reply.cacheRead + reply.cacheWrite;
        let totals = models.get(reply.model);
        if (!totals) models.set(reply.model, totals = { name: reply.model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
        totals.input += reply.input;
        totals.output += reply.output;
        totals.cacheRead += reply.cacheRead;
        totals.cacheWrite += reply.cacheWrite;
        totals.total += total;
        const day = dayKey(reply.time);
        if (dayTokens.has(day)) dayTokens.set(day, dayTokens.get(day) + total);
        if (day === today) {
          todayTokens += total;
          todayModels.set(reply.model, (todayModels.get(reply.model) || 0) + total);
        }
      }
      for (const prompt of file.parsed.prompts) {
        if (prompts.has(prompt.key) || dayKey(prompt.time) !== today) continue;
        prompts.add(prompt.key);
        if (prompt.session) sessions.add(prompt.session);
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
      todayModels: [...todayModels].map(([name, tokens2]) => ({ name, tokens: tokens2 })).sort((a, b) => b.tokens - a.tokens).slice(0, 12),
      days: [...dayTokens].map(([date, tokens2]) => ({ date, tokens: tokens2 })),
      models: [...models.values()].filter((m) => m.total > 0).sort((a, b) => b.total - a.total).slice(0, 12),
      updatedAt: now
    };
  }
};

// skill/src/claude-usage.ts
var projects = path.join(path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")), "projects");
async function walk(dir, out, depth) {
  if (depth > 6) return;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out, depth + 1);
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      try {
        const stat2 = await fs.stat(full);
        out.push({ path: full, size: stat2.size, mtime: Math.floor(stat2.mtimeMs) });
      } catch {
      }
    }
  }
}
var host = {
  async listTranscripts() {
    const out = [];
    await walk(projects, out, 0);
    return out;
  },
  readTranscript: (file) => fs.readFile(file, "utf8"),
  // Local stats only: this script never reads the sign-in or asks for limits.
  readCredentials: async () => null,
  fetchUsage: async () => ({ status: 0, body: null })
};
var usage = await new Collector(host).collect();
var report = {
  today: { tokens: usage.todayTokens, prompts: usage.todayPrompts, sessions: usage.todaySessions, models: usage.todayModels },
  last7Days: usage.days,
  allTime: usage.models
};
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Today: ${tokens(usage.todayTokens)} tokens, ${usage.todayPrompts} prompts, ${usage.todaySessions} sessions`);
  for (const m of usage.todayModels) console.log(`  ${modelName(m.name)}: ${tokens(m.tokens)}`);
  console.log("Last 7 days:");
  for (const d of usage.days) console.log(`  ${d.date}: ${tokens(d.tokens)}`);
  console.log("All time:");
  for (const m of usage.models) {
    console.log(`  ${modelName(m.name)}: ${tokens(m.total)} (in ${tokens(m.input)}, out ${tokens(m.output)}, cache read ${tokens(m.cacheRead)}, cache write ${tokens(m.cacheWrite)})`);
  }
}
