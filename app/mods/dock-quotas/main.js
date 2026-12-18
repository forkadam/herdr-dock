// src/mods/dock-quotas/main.js
import { View, div as div3, svg as svg3, image as image2 } from "gpui-kit";
import { v_flex as v_flex2, h_flex as h_flex2 } from "gpui-base";
import { theme, shared as shared2, setShared as setShared2, props, checking, home, appHome, readTextFile, writeTextFile, watchFolder, exec, knownAgents, nextCommand, notify, window as window2 } from "herdr";

// src/mods/_feature.js
import { div, svg } from "gpui-kit";
import { v_flex } from "gpui-base";
import { setShared, shared } from "herdr";

// src/mods/_feature-mode.js
function featureMode(sharedMode, focus, myId, region) {
  if (region !== "left") return "full";
  if (sharedMode === "icons") return "icon";
  if (sharedMode === "expanded" && focus != null && focus !== myId) return "collapsed";
  return "full";
}
function isFocused(sharedMode, focus, myId, region) {
  return region === "left" && sharedMode === "expanded" && focus != null && focus === myId;
}

// src/mods/_feature.js
var RAIL_PX = 48;
function iconRail(t, iconPath, title, onClick) {
  return v_flex().size_full().w(RAIL_PX).min_h(0).bg(t.chrome).items_center().pt(8).child(div().id("dock-feature-icon").size(32).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(title).on_click((_e, cx) => {
    cx.stop_propagation();
    onClick();
  }).child(svg(iconPath).size(16)));
}
function requestFocus(myId) {
  setShared("dock.left.focus", myId);
  setShared("dock.left.mode", "expanded");
}
function releaseFocus() {
  setShared("dock.left.focus", null);
}
function focusedNow(myId, region) {
  return isFocused(shared("dock.left.mode"), shared("dock.left.focus"), myId, region);
}
function exitTitle(el, t, id) {
  return el.id(id).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Show all sections").on_click((_e, cx) => {
    cx.stop_propagation();
    releaseFocus();
  });
}

// src/shared/claude.js
var STALE_MS = 12e4;
var KINDS = /* @__PURE__ */ new Set(["five_hour", "weekly"]);
function parseJson(text) {
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
var isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var isNum = (v) => typeof v === "number" && Number.isFinite(v);
function parseStatusline(text, nowMs) {
  const d = parseJson(text);
  if (!isObj(d) || d.provider !== "claude" || d.source !== "claude-statusline") return null;
  if (!isNum(d.fetched_at_unix)) return null;
  const fetchedMs = d.fetched_at_unix * 1e3;
  const sessions = /* @__PURE__ */ new Map();
  if (isObj(d.session_contexts)) {
    for (const [id, s] of Object.entries(d.session_contexts)) {
      if (!isObj(s) || !isNum(s.used_percent)) continue;
      const act = isObj(s.cache) ? s.cache.last_activity_unix : void 0;
      const seenMs = isNum(act) ? act * 1e3 : 0;
      sessions.set(id.toLowerCase(), { usedPercent: s.used_percent, seenMs, stale: nowMs - seenMs > STALE_MS });
    }
  }
  const windows = [];
  if (Array.isArray(d.windows)) {
    for (const w of d.windows) {
      if (!isObj(w) || !KINDS.has(w.kind) || !isNum(w.used_percent)) continue;
      windows.push({
        kind: w.kind,
        usedPercent: w.used_percent,
        resetsMs: isNum(w.resets_at) ? w.resets_at * 1e3 : null
      });
    }
  }
  return { fetchedMs, stale: nowMs - fetchedMs > STALE_MS, sessions, windows };
}
function formatPercent(p) {
  return `${Math.round(p)}% used`;
}
function formatAge(ms) {
  if (ms < 6e4) return "just now";
  const m = Math.floor(ms / 6e4);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
function formatReset(resetsMs, nowMs) {
  const diff = resetsMs - nowMs;
  if (diff <= 0) return "resetting";
  const totalMin = Math.floor(diff / 6e4);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor(totalMin % 1440 / 60);
  const m = totalMin % 60;
  if (d > 0) return `resets in ${d}d ${h}h`;
  if (h > 0) return `resets in ${h}h ${String(m).padStart(2, "0")}m`;
  return `resets in ${m}m`;
}

// src/shared/claude-usage.js
var HOUR = 36e5;
var WEEK = 7 * 24 * HOUR;
var CLI_STALE_MS = 15 * 6e4;
var isNum2 = (v) => typeof v === "number" && Number.isFinite(v);
function window(kind, l, durationMs, label) {
  if (!l || !isNum2(l.utilization)) return null;
  const t = Date.parse(l.resets_at ?? "");
  return { kind, ...label ? { label } : {}, usedPercent: l.utilization, resetsMs: Number.isFinite(t) ? t : null, durationMs };
}
function parseUsageOutput(text, nowMs) {
  let d;
  try {
    d = JSON.parse(String(text ?? "").trim().split("\n").pop());
  } catch {
    return null;
  }
  if (!d?.ok || !d.limits) return null;
  const l = d.limits;
  const windows = [
    window("five_hour", l.five_hour, 5 * HOUR),
    window("weekly", l.seven_day, WEEK),
    window("model", l.seven_day_opus, WEEK, "Opus"),
    window("model", l.seven_day_sonnet, WEEK, "Sonnet"),
    ...Array.isArray(l.model_scoped) ? l.model_scoped.map((m) => window("model", m, WEEK, m.display_name || "model")) : []
  ].filter(Boolean);
  if (!windows.length) return null;
  return { source: "cli", plan: typeof d.plan === "string" && d.plan ? d.plan : null, fetchedMs: nowMs, stale: false, windows };
}
function mergeClaude(cli, statusline, nowMs) {
  if (!cli) return statusline ?? null;
  const fresher = statusline && statusline.fetchedMs > cli.fetchedMs ? statusline : null;
  const merged = cli.windows.map((w) => {
    const s = fresher?.windows.find((x) => x.kind === w.kind && w.kind !== "model");
    return s ? { ...w, usedPercent: s.usedPercent, resetsMs: s.resetsMs ?? w.resetsMs } : w;
  });
  const missing = (statusline?.windows ?? []).filter((x) => (x.kind === "five_hour" || x.kind === "weekly") && !merged.some((w) => w.kind === x.kind));
  const rank = (w) => w.kind === "five_hour" ? 0 : w.kind === "weekly" ? 1 : 2;
  const windows = [...missing, ...merged].sort((a, b) => rank(a) - rank(b));
  const fetchedMs = fresher ? fresher.fetchedMs : cli.fetchedMs;
  return { ...cli, windows, fetchedMs, stale: fresher ? Boolean(fresher.stale) && nowMs - cli.fetchedMs > CLI_STALE_MS : nowMs - cli.fetchedMs > CLI_STALE_MS };
}
function paceOf(w, nowMs) {
  if (!isNum2(w?.durationMs) || !isNum2(w?.resetsMs)) return null;
  const elapsed = w.durationMs - (w.resetsMs - nowMs);
  return Math.max(0, Math.min(1, elapsed / w.durationMs));
}
function planLabel(plan) {
  if (typeof plan !== "string" || !plan.trim()) return null;
  const words = plan.replace(/^claude[_-]/i, "").split(/[_\s-]+/).filter(Boolean);
  return words.map((w, i) => i === 0 ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
}

// src/shared/codex.js
var STALE_MS2 = 12e4;
var pad = (n) => String(n).padStart(2, "0");
var isObj2 = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var isNum3 = (v) => typeof v === "number" && Number.isFinite(v);
function codexSessionDirs(codexHome, nowMs) {
  const out = [];
  for (let d = 0; d <= 7; d++) {
    const t = new Date(nowMs - d * 864e5);
    for (const [y, m, day] of [[t.getFullYear(), t.getMonth() + 1, t.getDate()], [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]]) {
      const dir = `${codexHome}/sessions/${y}/${pad(m)}/${pad(day)}`;
      if (!out.includes(dir)) out.push(dir);
    }
  }
  return out;
}
function windowOf(w, eventMs) {
  if (!isObj2(w) || !isNum3(w.used_percent) || w.used_percent < 0 || w.used_percent > 100) return null;
  let resetsMs = null;
  if (isNum3(w.resets_at)) resetsMs = w.resets_at > 1e12 ? w.resets_at : w.resets_at * 1e3;
  else if (isNum3(w.resets_in_seconds) && isNum3(eventMs)) resetsMs = eventMs + w.resets_in_seconds * 1e3;
  return { usedPercent: w.used_percent, minutes: isNum3(w.window_minutes) ? w.window_minutes : null, resetsMs };
}
function parseCodexUsage(text, nowMs) {
  if (typeof text !== "string") return null;
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes("rate_limits")) continue;
    let ev;
    try {
      ev = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const rl = ev?.payload?.rate_limits ?? ev?.rate_limits;
    if (!isObj2(rl)) continue;
    const eventMs = Date.parse(ev.timestamp);
    const found = [["primary", "five_hour"], ["secondary", "weekly"]].map(([key, kind]) => {
      const w = windowOf(rl[key], eventMs);
      if (!w) return null;
      const byLength = w.minutes === 300 ? "five_hour" : w.minutes === 10080 ? "weekly" : kind;
      return { kind: byLength, usedPercent: w.usedPercent, resetsMs: w.resetsMs };
    }).filter(Boolean);
    if (!found.length) continue;
    if (!isNum3(eventMs)) return { windows: found, fetchedMs: nowMs, stale: true };
    return { windows: found, fetchedMs: eventMs, stale: nowMs - eventMs > STALE_MS2 };
  }
  return null;
}
function pickNewestUsage(readings) {
  let best = null;
  for (const r of readings ?? []) if (r && (!best || r.fetchedMs > best.fetchedMs)) best = r;
  return best;
}

// src/shared/statusline.js
var WRITER_MARK = "herdr-statusline-cache";
var AGY_MARK = "herdr-agy-statusline";
var isObj3 = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function readSettings(text) {
  if (text == null || !String(text).trim()) return { ok: true, settings: {}, command: null };
  let settings;
  try {
    settings = JSON.parse(String(text).replace(/^﻿/, ""));
  } catch (e) {
    return { ok: false, error: `not valid JSON (${e.message})` };
  }
  if (!isObj3(settings)) return { ok: false, error: "the root is not an object" };
  const sl = settings.statusLine;
  const command = isObj3(sl) && typeof sl.command === "string" && sl.command.trim() ? sl.command : null;
  return { ok: true, settings, command };
}
function isSimpleCommand(command) {
  let q = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (q) {
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      continue;
    }
    if ("|&;<>`\n\r".includes(c)) return false;
    if (c === "$" && command[i + 1] === "(") return false;
  }
  return q === null;
}
function scriptPaths(command, home2) {
  const words = String(command).match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const out = [];
  for (let w of words) {
    w = w.replace(/^["']|["']$/g, "");
    if (w.startsWith("-") || !/[\\/]/.test(w)) continue;
    w = w.replace(/^~(?=[\\/])/, home2).replace(/^\$HOME(?=[\\/])/, home2).replace(/^\$\{HOME\}(?=[\\/])/, home2).replace(/^%USERPROFILE%(?=[\\/])/i, home2).replace(/^\$env:USERPROFILE(?=[\\/])/i, home2).replace(/\\/g, "/");
    if (!/^([A-Za-z]:)?\//.test(w)) continue;
    out.push(w);
    if (out.length >= 3) break;
  }
  return out;
}
var writerCommand = (writer) => `node "${String(writer).replace(/\\/g, "/")}"`;
function agyWriterCommand(writer) {
  const w = String(writer).replace(/\\/g, "/");
  if (!/^[A-Za-z]:\//.test(w)) return writerCommand(w);
  if (!/\s/.test(w)) return `node ${w}`;
  return `node -e import("file:///${encodeURI(w).replace(/[?#]/g, encodeURIComponent)}")`;
}
function statuslinePlan(settingsText, writer, scriptTexts = [], mark = WRITER_MARK) {
  const r = readSettings(settingsText);
  if (!r.ok) return { state: "invalid", error: r.error };
  const { settings, command } = r;
  const nl = settingsText && String(settingsText).includes("\r\n") ? "\r\n" : "\n";
  const write = (statusLine) => JSON.stringify({ ...settings, statusLine }, null, 2).replace(/\n/g, nl) + nl;
  const agy = mark === AGY_MARK;
  const ours = agy ? agyWriterCommand(writer) : writerCommand(writer);
  if (agy && command && command.trim() === writerCommand(writer) && ours !== command.trim()) {
    return { state: "missing", stale: true, text: write({ ...settings.statusLine, command: ours }) };
  }
  if (command && (command.includes(mark) || scriptTexts.some((t) => typeof t === "string" && t.includes(mark)))) {
    return { state: "fed" };
  }
  if (!command) {
    const prev = isObj3(settings.statusLine) ? settings.statusLine : {};
    return { state: "missing", text: write({ ...prev, type: "command", command: ours }) };
  }
  if (!isSimpleCommand(command)) return { state: "complex", command };
  return { state: "other", command, text: write({ ...settings.statusLine, command: `${ours} --tee | ${command}` }) };
}

// src/shared/platform.js
function listDirCommand(platform, dir) {
  if (platform === "windows") return { command: "cmd", args: ["/c", "dir", "/b", "/ad", dir.replaceAll("/", "\\")] };
  return { command: "ls", args: ["-1", "-p", dir] };
}
function listFilesByTimeCommand(platform, dir) {
  if (platform === "windows") return { command: "cmd", args: ["/c", "dir", "/b", "/a-d", "/o-d", "/t:w", dir.replaceAll("/", "\\")] };
  return { command: "ls", args: ["-1", "-t", "-p", dir] };
}
function rateLimitLinesCommand(platform, file) {
  if (platform === "windows") return { command: "findstr", args: ["/l", "/c:rate_limits", file.replaceAll("/", "\\")] };
  return { command: "grep", args: ["-F", "rate_limits", file] };
}
function parseFileListing(platform, stdout) {
  const names = String(stdout ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return platform === "windows" ? names : names.filter((n) => !n.endsWith("/"));
}

// src/shared/path.js
function slashPath(p) {
  let s = String(p).replace(/\\/g, "/");
  s = s.replace(/^([a-zA-Z]):/, (_, d) => d.toUpperCase() + ":");
  if (s.length > 1 && !/^[A-Z]:\/$/.test(s)) s = s.replace(/\/+$/, "");
  if (/^[A-Z]:$/.test(s)) s += "/";
  return s === "" ? "/" : s;
}

// src/shared/antigravity-payg.js
var PRICES_AS_OF = "2026-12-16";
var DEFAULT_RATES = {
  "gemini-4-neon": { input: 3, cachedInput: 0.15, output: 15 },
  "gemini-4-hydrogen": { input: 1.5, cachedInput: 0.075, output: 7.5 },
  "gemini-4-carbon": { input: 4, cachedInput: 0.2, output: 20 },
  "gemini-4-argon": { input: 4, cachedInput: 0.2, output: 20 }
};
var NON_GLOBAL_FACTOR = 1.1;
var SPEND_STALE_MS = 10 * 6e4;
var SPEND_IDLE_STALE_MS = 25 * 6e4;
var AGY_USAGE_EVERY_MS = 6e4;
var AGY_USAGE_IDLE_MS = 10 * 6e4;
function agyUsageEveryMs(reading, usage) {
  const busy = reading?.mode === "cloud" && (!usage || (reading.lastEventMs ?? Infinity) > usage.fetchedMs);
  return busy ? AGY_USAGE_EVERY_MS : AGY_USAGE_IDLE_MS;
}
var isObj4 = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var isRate = (v, min0 = false) => typeof v === "number" && Number.isFinite(v) && (min0 ? v >= 0 : v > 0);
var validRates = (r) => isObj4(r) && isRate(r.input) && isRate(r.output) && isRate(r.cachedInput, true);
function readRateSettings(text) {
  const out = { rates: DEFAULT_RATES, budgetUsd: null, problem: null };
  if (text == null) return out;
  let d;
  try {
    d = JSON.parse(String(text).replace(/^﻿/, ""));
  } catch (e) {
    return { ...out, problem: `antigravity.json isn't valid JSON (${e.message}); using the built-in rates` };
  }
  if (!isObj4(d)) return { ...out, problem: "antigravity.json isn't a JSON object; using the built-in rates" };
  const problems = [];
  const rates = { ...DEFAULT_RATES };
  if (isObj4(d.rates)) {
    for (const [family, r] of Object.entries(d.rates)) {
      if (validRates(r)) rates[family] = { input: r.input, cachedInput: r.cachedInput, output: r.output };
      else problems.push(`rates.${family} needs input and output above 0 and cachedInput 0 or more (USD per 1M tokens)`);
    }
  } else if ("rates" in d) problems.push("rates must be an object");
  let budgetUsd = null;
  if (d.monthlyBudgetUsd != null) {
    if (typeof d.monthlyBudgetUsd === "number" && Number.isFinite(d.monthlyBudgetUsd) && d.monthlyBudgetUsd > 0) budgetUsd = d.monthlyBudgetUsd;
    else problems.push("monthlyBudgetUsd must be a number above 0");
  }
  return { rates, budgetUsd, problem: problems.length ? `antigravity.json: ${problems.join("; ")}` : null };
}
function costOf(tok, rates, location) {
  const factor = location && location !== "global" ? NON_GLOBAL_FACTOR : 1;
  const tokens = { in: 0, cached: 0, out: 0 };
  const unpriced = [];
  const unpricedTokens = {};
  const byFamily = {};
  let usd = null;
  for (const [family, t] of Object.entries(tok ?? {})) {
    const n = { in: Number(t?.in) || 0, cached: Number(t?.cached) || 0, out: Number(t?.out) || 0 };
    tokens.in += n.in;
    tokens.cached += n.cached;
    tokens.out += n.out;
    const r = rates?.[family];
    if (!r) {
      unpriced.push(family);
      unpricedTokens[family] = n.in + n.cached + n.out;
      byFamily[family] = { usd: null, tokens: n, rate: null, factor };
      continue;
    }
    const cost = (n.in * r.input + n.cached * r.cachedInput + n.out * r.output) / 1e6 * factor;
    byFamily[family] = { usd: cost, tokens: n, rate: r, factor };
    usd = (usd ?? 0) + cost;
  }
  return { usd, unpriced, unpricedTokens, tokens, byFamily };
}
function parseAgyUsageOutput(stdout) {
  let d;
  try {
    d = JSON.parse(String(stdout ?? "").trim().split("\n").pop());
  } catch {
    return null;
  }
  if (!isObj4(d) || d.ok !== true) return null;
  const sums = (s) => isObj4(s) && isObj4(s.today) && isObj4(s.month);
  if (!sums(d.cloud) || !sums(d.other) || !isObj4(d.days)) return null;
  if (![d.fetchedMs, d.monthStartsMs, d.todayEndsMs, d.monthEndsMs].every(Number.isFinite)) return null;
  return d;
}
function spendWindows(usage, settings, location, nowMs) {
  const rates = settings?.rates ?? DEFAULT_RATES;
  const budget = settings?.budgetUsd ?? null;
  const row = (period, label, short, resetsMs) => {
    const c = costOf(usage.cloud[period], rates, location);
    return { kind: "spend", label, short, ...c, other: costOf(usage.other[period], rates, location), usedPercent: null, resetsMs, durationMs: null };
  };
  const today = row("today", "today", "today", usage.todayEndsMs);
  const month = row("month", "month", "mo", usage.monthEndsMs);
  month.startsMs = usage.monthStartsMs;
  month.durationMs = usage.monthEndsMs - usage.monthStartsMs;
  month.budgetUsd = budget;
  if (budget && month.usd != null) month.usedPercent = month.usd / budget * 100;
  return [today, month];
}
function withSpend(reading, usage, settings, nowMs) {
  const cloud = reading?.mode === "cloud";
  const used = nowMs < usage?.monthEndsMs && Object.values(usage?.cloud?.month ?? {}).some((t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0) > 0);
  if (!cloud && !used) return reading;
  return {
    ...reading,
    windows: [...reading?.windows ?? [], ...spendWindows(usage, settings, reading?.location ?? null, nowMs)],
    spend: { fetchedMs: usage.fetchedMs, stale: nowMs - usage.fetchedMs > (agyUsageEveryMs(reading, usage) === AGY_USAGE_EVERY_MS ? SPEND_STALE_MS : SPEND_IDLE_STALE_MS), location: reading?.location ?? null, ratesProblem: settings?.problem ?? null }
  };
}

// src/mods/dock-quotas/view.js
var PROVIDERS = [
  { id: "claude", title: "Claude", agent: "claude", source: "Claude status line" },
  { id: "codex", title: "Codex", agent: "codex", source: "Codex session logs" },
  // `icon`: Herdr's shipped program icon, used when its agent table has no entry under `agent`.
  { id: "antigravity", title: "Antigravity", agent: "antigravity", icon: "icons/antigravity.svg", source: "Antigravity status line" }
];
var LABELS = { five_hour: "5-hour", weekly: "weekly" };
var sourceOf = (usage, provider) => usage.source === "cli" ? "Claude Code (/usage)" : provider.source;
var labelOf = (w) => w.kind === "model" ? `weekly \xB7 ${w.label}` : w.kind === "bucket" || w.kind === "spend" ? w.label : LABELS[w.kind] ?? w.kind;
var SHORT = { five_hour: "5h", weekly: "wk" };
var shortOf = (w) => w.kind === "model" ? w.label : w.kind === "bucket" || w.kind === "spend" ? w.short ?? w.label : SHORT[w.kind] ?? w.kind;
var staleOf = (r, w) => Boolean(w.kind === "spend" ? r.spend?.stale : r.stale);
var isReset = (w, nowMs) => Number.isFinite(nowMs) && Number.isFinite(w.resetsMs) && w.resetsMs <= nowMs;
function shortReset(resetsMs, nowMs) {
  if (!Number.isFinite(resetsMs) || resetsMs <= nowMs) return null;
  const min = Math.floor((resetsMs - nowMs) / 6e4);
  if (min < 1) return "<1m";
  const d = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60), m = min % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m`;
}
var tokensShort = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
var tokenTotal = (t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0);
var costText = (c) => c.usd != null ? `$${c.usd.toFixed(2)}${c.unpriced?.length ? "+" : ""}` : tokenTotal(c.tokens) ? `${tokensShort(tokenTotal(c.tokens))} tok` : "$0.00";
function spendRow(usage, w, nowMs, provider) {
  const sp = usage.spend ?? {};
  const value = costText(w);
  const t = w.tokens ?? {};
  const pace = w.usedPercent != null && Number.isFinite(w.startsMs) && w.durationMs > 0 ? Math.max(0, Math.min(1, (nowMs - w.startsMs) / w.durationMs)) : null;
  const parts = [`${provider.title} \xB7 ${w.label}: ${value}${w.budgetUsd ? ` of $${w.budgetUsd} budget` : ""}`];
  if (tokenTotal(t)) parts.push(`${tokensShort(t.in)} in / ${tokensShort(t.cached)} cached / ${tokensShort(t.out)} out`);
  if (w.unpriced?.length) parts.push(`no rate for ${w.unpriced.map((fam) => `${fam} (${tokensShort(w.unpricedTokens?.[fam] ?? 0)} tok${w.usd != null ? ", not in the $" : ""})`).join(", ")}`);
  parts.push(`estimate at list prices (${sp.location ?? "global"}, ${PRICES_AS_OF})`);
  if (tokenTotal(w.other?.tokens)) parts.push(`not attributed: ${costText(w.other)}`);
  if (sp.ratesProblem) parts.push(sp.ratesProblem);
  parts.push("source: agy transcripts");
  return {
    kind: "spend",
    label: w.label,
    short: w.short,
    value,
    usage: value,
    detail: formatAge(nowMs - sp.fetchedMs),
    stale: Boolean(sp.stale),
    tooltip: parts.join(" \xB7 "),
    percent: w.usedPercent ?? null,
    pace,
    reset: shortReset(w.resetsMs, nowMs)
  };
}
var rateText = (r) => `$${Number(r.toFixed(3)) === Number(r.toFixed(2)) ? r.toFixed(2) : r.toFixed(3)}/1M`;
var modelShort = (family) => family.replace(/^gemini-4-/, "");
function spendModelRows(usage, w) {
  const sp = usage.spend ?? {};
  const where = sp.location ?? "global";
  const used = Object.entries(w.byFamily ?? {}).filter(([, f]) => tokenTotal(f.tokens) > 0);
  used.sort(([, a], [, b]) => (a.usd == null) - (b.usd == null) || (a.usd != null ? b.usd - a.usd : tokenTotal(b.tokens) - tokenTotal(a.tokens)));
  return used.map(([family, f]) => {
    const t = f.tokens;
    const value = f.usd != null ? `$${f.usd.toFixed(2)}` : `${tokensShort(tokenTotal(t))} tok`;
    const part = (n, kind, rate) => `${tokensShort(n)} ${kind} \xD7 ${rateText(rate)} = $${(n * rate / 1e6 * f.factor).toFixed(2)}`;
    const tooltip = f.rate ? [
      `${family} \xB7 ${w.label}: ${value}`,
      part(t.in, "in", f.rate.input),
      part(t.cached, "cached", f.rate.cachedInput),
      part(t.out, "out", f.rate.output),
      ...f.factor !== 1 ? [`\xD7${f.factor} outside global`] : [],
      `${where}, list prices ${PRICES_AS_OF}`
    ].join(" \xB7 ") : `${family} \xB7 ${w.label}: ${value} \xB7 no rate for it \xB7 ${tokensShort(t.in)} in / ${tokensShort(t.cached)} cached / ${tokensShort(t.out)} out`;
    return {
      kind: "spend-model",
      label: modelShort(family),
      short: null,
      value,
      usage: value,
      detail: "",
      stale: Boolean(sp.stale),
      tooltip,
      percent: null,
      pace: null,
      reset: null
    };
  });
}
function quotaRows(usage, nowMs, provider) {
  const age = formatAge(nowMs - usage.fetchedMs);
  const source = sourceOf(usage, provider);
  return usage.windows.map((w) => {
    if (w.kind === "spend") return spendRow(usage, w, nowMs, provider);
    const label = labelOf(w);
    const short = shortOf(w);
    if (isReset(w, nowMs)) {
      return {
        label,
        value: "reset",
        detail: `reset \xB7 ${age}`,
        stale: Boolean(usage.stale),
        tooltip: `${provider.title} \xB7 ${label}: reset since this reading \xB7 ${age} \xB7 source: ${source}`,
        percent: null,
        pace: null,
        usage: "reset",
        reset: null,
        short
      };
    }
    const pace = paceOf(w, nowMs);
    const detail = w.resetsMs != null ? `${formatReset(w.resetsMs, nowMs)} \xB7 ${age}` : w.usedPercent === 0 ? `not started \xB7 ${age}` : age;
    return {
      label,
      short,
      value: formatPercent(w.usedPercent),
      detail,
      stale: Boolean(usage.stale),
      tooltip: `${provider.title} \xB7 ${label}: ${formatPercent(w.usedPercent)} \xB7 ${detail}${pace == null ? "" : ` \xB7 ${Math.round(pace * 100)}% of the window has passed`} \xB7 source: ${source}`,
      usage: `${Math.round(w.usedPercent)}%`,
      reset: shortReset(w.resetsMs, nowMs),
      percent: w.usedPercent,
      pace
    };
  });
}
function quotaGroups(byId, nowMs) {
  return PROVIDERS.filter((p) => byId?.[p.id]?.windows?.length).map((p) => ({ id: p.id, title: p.title, agent: p.agent, icon: p.icon ?? null, plan: planLabel(byId[p.id].plan), rows: withSections(byId[p.id], withModels(byId[p.id], quotaRows(byId[p.id], nowMs, p))) }));
}
var withModels = (reading, rows) => rows.flatMap((r, i) => r.kind === "spend" ? [r, ...spendModelRows(reading, reading.windows[i])] : [r]);
function withSections(reading, rows) {
  const isSpend = (r) => r.kind === "spend" || r.kind === "spend-model";
  const spend = rows.filter(isSpend);
  const quota = rows.filter((r) => !isSpend(r));
  if (!spend.length || !quota.length) return rows;
  const section = (label, tooltip) => ({ kind: "section", label, short: null, value: "", usage: null, detail: "", stale: false, tooltip, percent: null, pace: null, reset: null });
  return [
    section(planLabel(reading.quotaPlan) ?? "Subscription", "The subscription's quota as last seen while it was in use (agy reports it only then)"),
    ...quota,
    section("Google Cloud", "Estimated spend billed to the Google Cloud project this month"),
    ...spend
  ];
}
function topQuota(byId, nowMs) {
  let best = null;
  for (const prov of PROVIDERS) {
    const r = byId?.[prov.id];
    for (const w of r?.windows ?? []) {
      if (!Number.isFinite(w.usedPercent) || isReset(w, nowMs)) continue;
      const stale = staleOf(r, w);
      if (!best || best.stale && !stale || best.stale === stale && w.usedPercent > best.used) {
        best = { used: w.usedPercent, stale, what: `${prov.title} ${labelOf(w)}`, resetsMs: Number.isFinite(w.resetsMs) ? w.resetsMs : null };
      }
    }
  }
  return best && { p: Math.round(best.used), stale: best.stale, what: best.what, resetsMs: best.resetsMs };
}
function iconBadge(readings, nowMs) {
  let best = null;
  for (const r of readings ?? []) {
    for (const w of r?.windows ?? []) {
      if (!Number.isFinite(w.usedPercent) || isReset(w, nowMs)) continue;
      if (!best || w.usedPercent > best.p) best = { p: w.usedPercent, stale: staleOf(r, w) };
    }
  }
  return best ? { text: `${Math.round(best.p)}%`, stale: best.stale } : null;
}
var barLevel = (p) => p >= 90 ? "high" : p >= 70 ? "warn" : "ok";
function setupNotice(state, { busy = false, error = null } = {}) {
  if (error) return { text: "Claude: set up failed", tip: error, action: "setup" };
  if (busy) return { text: "Claude: setting up\u2026", tip: "Writing ~/.claude/settings.json", action: null };
  switch (state) {
    case "missing":
      return {
        text: "Claude: status line not set up",
        tip: "Claude Code gives its usage limits only to a status line. Set up adds one that prints nothing.",
        action: "setup"
      };
    case "other":
      return {
        text: "Claude: status line doesn't feed Quotas",
        tip: "Set up puts herdr-dock's writer in front of your status line; it prints the same.",
        action: "setup"
      };
    case "complex":
      return {
        text: "Claude: add one line to your status line",
        tip: `Your status line is more than one command, so it's left alone. README: "Where the quota and context numbers come from".`,
        action: null
      };
    case "fed":
      return {
        text: "Claude: waiting for Claude Code's next reply",
        tip: "The status line is set up. The limits arrive with the next reply in any Claude Code session (only on a Claude subscription). Nothing after a reply? Restart Claude Code.",
        action: null
      };
    case "invalid":
      return { text: "Claude: ~/.claude/settings.json isn't valid JSON", tip: "Fix the file; Quotas checks again.", action: null };
    default:
      return null;
  }
}
function agySetupNotice(state, { busy = false, error = null } = {}) {
  if (error) return { text: "Antigravity: set up failed", tip: error, action: "setup" };
  if (busy) return { text: "Antigravity: setting up\u2026", tip: "Writing ~/.gemini/antigravity-cli/settings.json", action: null };
  switch (state) {
    case "missing":
      return {
        text: "Antigravity: status line not set up",
        tip: "agy hands its quota only to a status line. Set up adds one that prints nothing.",
        action: "setup"
      };
    case "other":
      return {
        text: "Antigravity: status line doesn't feed Quotas",
        tip: "Set up puts herdr-dock's writer in front of your status line; it prints the same.",
        action: "setup"
      };
    case "complex":
      return {
        text: "Antigravity: add one line to your status line",
        tip: "Your status line is more than one command, so it's left alone.",
        action: null
      };
    case "fed":
      return {
        text: "Antigravity: waiting for an Antigravity session",
        tip: "The status line is set up. The limits arrive while an agy session runs.",
        action: null
      };
    case "invalid":
      return { text: "Antigravity: ~/.gemini/antigravity-cli/settings.json isn't valid JSON", tip: "Fix the file; Quotas checks again.", action: null };
    default:
      return null;
  }
}
function publishable(reading) {
  if (!reading) return null;
  const { source = null, plan = null, fetchedMs, stale, windows, quotaPlan, mode, spend } = reading;
  const out = { source, plan, fetchedMs, stale: Boolean(stale), windows: (windows ?? []).map((w) => ({ ...w })) };
  if (mode !== void 0) Object.assign(out, { mode, quotaPlan: quotaPlan ?? null });
  if (spend) out.spend = { ...spend };
  return out;
}
function agyCloudNotice({ cloud, hasUsage, error }) {
  if (!cloud || hasUsage) return null;
  if (error) return { text: "Antigravity: couldn't add up the transcripts", tip: `mods/dock-quotas/herdr-agy-usage.mjs: ${error}. Quotas tries again every minute.` };
  return { text: "Antigravity: adding up this month's transcripts\u2026", tip: "agy bills a Google Cloud project: Quotas shows the estimated spend from its transcripts once they are added up." };
}

// src/shared/antigravity.js
var AGY_CACHE_REL = ".gemini/antigravity-cli/statusline-cache/agy-statusline.json";
var AGY_STALE_MS = 15 * 6e4;
var HOUR2 = 36e5;
var ALWAYS = { "gemini-5h": "five_hour", "gemini-weekly": "weekly" };
var NAMED = { "3p-5h": "3p 5h", "3p-weekly": "3p wk" };
var isNum4 = (v) => typeof v === "number" && Number.isFinite(v);
var durationOf = (key) => /5h$/.test(key) ? 5 * HOUR2 : /weekly$/.test(key) ? 7 * 24 * HOUR2 : /daily$/.test(key) ? 24 * HOUR2 : null;
var CLOUD_PLAN = "Google Cloud \xB7 est.";
function parseAgyCache(text, nowMs) {
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    return null;
  }
  if (!d || d.provider !== "antigravity") return null;
  const mode = typeof d.mode === "string" ? d.mode : "quota";
  const location = typeof d.gcp_location === "string" ? d.gcp_location : null;
  const quotaPlan = typeof d.plan === "string" && d.plan ? d.plan : null;
  const lastEventMs = isNum4(d.last_event_unix) ? d.last_event_unix * 1e3 : null;
  const cloudSeen = Boolean(d.sessions && typeof d.sessions === "object" && Object.values(d.sessions).some((v) => isNum4(v?.cloud_from)));
  const windows = [];
  const buckets = d.buckets && typeof d.buckets === "object" ? d.buckets : {};
  const order = (k) => k === "gemini-5h" ? 0 : k === "gemini-weekly" ? 1 : NAMED[k] ? 2 : 3;
  for (const key of Object.keys(buckets).sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
    const b = buckets[key];
    if (!isNum4(b?.remaining_fraction)) continue;
    const usedPercent = Math.max(0, Math.min(100, (1 - b.remaining_fraction) * 100));
    if (!ALWAYS[key] && !NAMED[key] && usedPercent <= 0) continue;
    const t = Date.parse(b.reset_time ?? "");
    const resetsMs = t > 0 ? t : null;
    if (mode === "cloud" && !(resetsMs > nowMs)) continue;
    const w = { kind: ALWAYS[key] ?? "bucket", usedPercent, resetsMs, durationMs: durationOf(key) };
    if (!ALWAYS[key]) Object.assign(w, { label: key, short: NAMED[key] ?? key });
    windows.push(w);
  }
  if (!windows.length && mode !== "cloud" && !cloudSeen) return null;
  const fetchedMs = windows.length && isNum4(d.fetched_at_unix) ? d.fetched_at_unix * 1e3 : lastEventMs ?? (isNum4(d.fetched_at_unix) ? d.fetched_at_unix * 1e3 : null);
  if (fetchedMs == null) return null;
  return {
    source: "agy-statusline",
    plan: mode === "cloud" ? CLOUD_PLAN : quotaPlan,
    quotaPlan,
    fetchedMs,
    stale: nowMs - fetchedMs > AGY_STALE_MS,
    windows,
    mode,
    location,
    lastEventMs,
    cloudSeen
  };
}

// src/shared/quota-report.js
var REPORT_THRESHOLDS = [80, 100];
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var pad2 = (n) => String(n).padStart(2, "0");
var dayOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
var tokenTotal2 = (t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0);
function cloudTokens(days, dayKeys) {
  const out = {};
  for (const key of dayKeys) {
    for (const [family, t] of Object.entries(days?.[key]?.cloud ?? {})) {
      const into = out[family] ??= { in: 0, cached: 0, out: 0 };
      into.in += Number(t?.in) || 0;
      into.cached += Number(t?.cached) || 0;
      into.out += Number(t?.out) || 0;
    }
  }
  return out;
}
function periodSpend(days, dayKeys, rates, location) {
  const c = costOf(cloudTokens(days, dayKeys), rates, location);
  const models = Object.entries(c.byFamily).map(([family, f]) => ({ family, usd: f.usd, tokens: tokenTotal2(f.tokens) })).filter((m) => m.tokens > 0).sort((a, b) => (a.usd == null) - (b.usd == null) || (a.usd != null ? b.usd - a.usd : b.tokens - a.tokens));
  return { usd: c.usd ?? 0, models };
}
var monthLabel = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
function monthReport(days, month, rates, location, budgetUsd, nowMs) {
  const [y, m] = month.split("-").map(Number);
  const daysIn = new Date(y, m, 0).getDate();
  const keys = Array.from({ length: daysIn }, (_, i) => `${month}-${pad2(i + 1)}`);
  const columns = keys.map((day, i) => ({ day, n: i + 1, ...periodSpend(days, [day], rates, location) }));
  const total = periodSpend(days, keys, rates, location);
  const today = dayOf(new Date(nowMs));
  const current = today.startsWith(month);
  const elapsed = current ? Number(today.slice(8, 10)) : null;
  return {
    month,
    label: monthLabel(month),
    current,
    columns,
    usd: total.usd,
    models: total.models,
    budgetUsd: budgetUsd ?? null,
    usedPercent: budgetUsd ? total.usd / budgetUsd * 100 : null,
    paceUsd: current ? total.usd / elapsed * daysIn : null
  };
}
function reportShare(usage, settings, location) {
  const days = Object.fromEntries(Object.entries(usage.days ?? {}).map(([d, sides]) => [d, { cloud: sides?.cloud ?? {}, other: sides?.other ?? {} }]));
  return { days, rates: settings.rates, budgetUsd: settings.budgetUsd ?? null, location: location ?? null, fetchedMs: usage.fetchedMs, problem: settings.problem ?? null };
}
var REPORT_SHARE_REFRESH_MS = 5 * 6e4;
function shareDue(last, share, nowMs) {
  const { fetchedMs, ...rest } = share;
  const text = JSON.stringify(rest);
  const due = !last || last.text !== text || nowMs - last.at >= REPORT_SHARE_REFRESH_MS;
  return { due, last: due ? { text, at: nowMs } : last };
}
function budgetAlerts(state, month, usd, budgetUsd) {
  if (!budgetUsd) return { fire: null, state };
  const same = state?.month === month && state?.budgetUsd === budgetUsd;
  const fired = same ? [...state.fired ?? []] : [];
  const pct = usd / budgetUsd * 100;
  const crossed = REPORT_THRESHOLDS.filter((t) => pct >= t && !fired.includes(t));
  const next = { month, budgetUsd, fired: [...fired, ...crossed].sort((a, b) => a - b) };
  return { fire: crossed.length ? crossed[crossed.length - 1] : null, state: next };
}
var limitText = (usd) => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;
function alertToast(threshold, usd, budgetUsd) {
  const title = threshold >= 100 ? `Antigravity reached ${limitText(budgetUsd)}` : `Antigravity at ${threshold}% of ${limitText(budgetUsd)}`;
  return { title, body: `Estimated $${usd.toFixed(2)} of ${limitText(budgetUsd)} this month on Google Cloud`, level: threshold >= 100 ? "error" : "warning" };
}
function alertStep(beforeText, month, usd, budgetUsd) {
  if (!budgetUsd) return { write: null, fire: null };
  let state = null;
  try {
    state = beforeText ? JSON.parse(beforeText) : null;
  } catch {
    state = null;
  }
  const r = budgetAlerts(state ?? { month: null, budgetUsd: null, fired: [] }, month, usd, budgetUsd);
  if (JSON.stringify(r.state) === JSON.stringify(state)) return { write: null, fire: null };
  return { write: JSON.stringify(r.state) + "\n", fire: r.fire };
}

// src/mods/dock-quotas/draw.js
import { div as div2, svg as svg2, image } from "gpui-kit";
import { h_flex } from "gpui-base";
var WARN = "#d29922";
var HIGH = "#f85149";
var levelColor = (t, level) => ({ ok: t.accent, warn: WARN, high: t.blocked ?? HIGH })[level] ?? t.accent;
function providerFace(t, g, icons, size = 13) {
  const ic = icons?.[g.agent];
  if (ic) return ic.tint ? svg2(ic.icon).size(size).text_color(t.muted) : image(ic.icon).size(size);
  if (g.icon) return image(g.icon).size(size);
  return div2().size(size).flex().items_center().justify_center().text_size(size - 3).font_semibold().text_color(t.dim).child(g.title.slice(0, 1));
}
function quotaBar(t, r, w = null) {
  const level = barLevel(r.percent ?? 0);
  const pct = Math.max(0, Math.min(100, r.percent ?? 0));
  return div2().h(4).relative().rounded(2).bg(t.border).when(w == null, (el) => el.flex_1().min_w(24)).when(w != null, (el) => el.w(w).flex_none()).when(r.percent != null, (bar) => bar.child(div2().w(`${pct}%`).h(4).rounded(2).bg(levelColor(t, level)))).when(r.pace != null, (bar) => bar.child(div2().absolute().top(-2).left(`${Math.round(r.pace * 100)}%`).w(2).h(8).rounded(1).bg(t.foreground).opacity(0.7)));
}
function groupHeaderEl(t, g, i, icons, { id = `quota-group-${i}`, px = 16 } = {}) {
  return h_flex().id(id).px(px).pt(i ? 8 : 2).pb(1).gap(6).flex_none().items_center().child(providerFace(t, g, icons)).child(div2().text_size(11.5).font_medium().text_color(t.muted).child(g.title)).when(Boolean(g.plan), (el) => el.child(div2().px(5).rounded(4).bg(t.border).text_size(10).text_color(t.muted).child(g.plan)));
}
var hasBar = (r) => r.kind !== "spend-model" && !(r.kind === "spend" && r.percent == null);
function quotaRowEl(t, r, id, { px = 16 } = {}) {
  if (r.kind === "section") {
    return div2().id(id).px(px).pt(4).flex_none().truncate().text_size(10.5).text_color(t.dim).tooltip(r.tooltip).child(r.label);
  }
  const level = barLevel(r.percent ?? 0);
  const model = r.kind === "spend-model";
  return h_flex().id(id).px(px).h(24).gap(8).flex_none().items_center().tooltip(r.tooltip).when(r.stale, (el) => el.opacity(0.55)).child(div2().w(92).flex_none().truncate().text_size(12).text_color(model ? t.dim : t.foreground).when(model, (el) => el.pl(12)).child(r.label)).child(hasBar(r) ? quotaBar(t, r) : div2().flex_1().min_w(24)).child(div2().w(r.kind === "spend" || model ? 52 : 34).flex_none().flex().justify_end().text_size(12).text_color(r.percent == null ? t.dim : level === "ok" ? t.muted : levelColor(t, level)).child(r.usage ?? r.value)).child(div2().w(46).flex_none().flex().justify_end().text_size(11).text_color(t.dim).child(r.stale ? "stale" : r.reset ?? ""));
}

// src/mods/dock-quotas/main.js
var REFRESH_MS = 3e4;
var CODEX_ABSENT_MS = 3e5;
var EMPTY_WATCH_MS = 1e3;
var TOP_KEY = "dock.quotas.top";
var READINGS_KEY = "dock.quotas.readings";
var REPORT_KEY = "dock.quotas.agyReport";
var ALERTS_REL = "herdr-dock/agy-budget-alerts.json";
var TOOLS = {
  claude: { dir: ".claude", writer: "herdr-statusline-cache.mjs", mark: WRITER_MARK, args: [], notice: setupNotice },
  agy: { dir: ".gemini/antigravity-cli", writer: "herdr-agy-statusline.mjs", mark: AGY_MARK, args: ["--agy"], notice: agySetupNotice }
};
var CLI_EVERY_MS = 5 * 6e4;
var TOP_REFRESH_MS = 55e3;
var SETUP_CHECK_MS = 6e4;
var Quotas = class extends View {
  init(_props, cx) {
    this.statusline = null;
    this.cli = null;
    this.cliAt = 0;
    this.codex = null;
    this.icons = {};
    this.setups = { claude: { state: null, busy: false, error: null, nextAt: 0 }, agy: { state: null, busy: false, error: null, nextAt: 0 } };
    this.agy = null;
    this.agyBase = null;
    this.agyUsage = null;
    this.agySettings = readRateSettings(null);
    this.agyUsageAt = 0;
    this.agyUsageError = null;
    if (checking()) return;
    cx.spawn(async (cx2) => {
      try {
        for (const a of await knownAgents()) if (a?.key && a.icon) this.icons[a.key] = { icon: a.icon, tint: Boolean(a.tint) };
        cx2.notify();
      } catch (e) {
        console.log(`dock-quotas: agent icons unavailable: ${e}`);
      }
    });
    this.codexNextAt = 0;
    cx.timer.every(REFRESH_MS, (cx2) => {
      this.reload(cx2);
      this.reloadCodex(cx2);
      this.reloadCli(cx2);
      this.reloadAgy(cx2);
    });
    cx.spawn(async (cx2) => {
      for (; ; ) {
        const c = await nextCommand();
        if (c === "reload-agy") this.reloadAgyUsage(cx2, 0);
      }
    });
    this.reloadCli(cx);
    this.reloadAgy(cx);
    cx.spawn(async (cx2) => {
      const dir2 = `${slashPath(home())}/${AGY_CACHE_REL}`.replace(/\/[^/]+$/, "");
      for (; ; ) {
        try {
          const changed = await watchFolder(dir2);
          if (!changed?.length) {
            await cx2.sleep(EMPTY_WATCH_MS);
            continue;
          }
          this.reloadAgy(cx2);
        } catch {
          await cx2.sleep(REFRESH_MS);
        }
      }
    });
    const dir = slashPath(home()) + "/.claude/statusline-cache";
    this.reload(cx);
    this.reloadCodex(cx);
    cx.spawn(async (cx2) => {
      try {
        for (; ; ) {
          const changed = await watchFolder(dir);
          if (!changed?.length) {
            await cx2.sleep(EMPTY_WATCH_MS);
            continue;
          }
          this.reload(cx2);
        }
      } catch (e) {
        console.log(`dock-quotas: watch ended, using the timer: ${e}`);
      }
    });
  }
  // One read at a time; a request meanwhile runs once more after it.
  reload(cx) {
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    cx.spawn(async (cx2) => {
      try {
        do {
          this.again = false;
          const text = await readTextFile(slashPath(home()) + "/.claude/statusline-cache/claude-statusline.json").catch(() => null);
          this.statusline = parseStatusline(text, Date.now());
          if (!this.claude()) this.checkSetup(cx2, "claude");
          this.publishTop();
          cx2.notify();
        } while (this.again);
      } catch (e) {
        console.log(`dock-quotas: read failed: ${e}`);
        this.statusline = null;
        this.cli = null;
        this.cliAt = 0;
        this.publishTop();
        cx2.notify();
      } finally {
        this.reading = false;
      }
    });
  }
  // Asks the claude CLI for your limits (scripts/herdr-claude-usage.mjs, shipped in this mod). No claude, not logged
  // in, or no answer: the last reading stays and goes stale; the status line still works on its own.
  reloadCli(cx) {
    if (this.cliReading || Date.now() - this.cliAt < CLI_EVERY_MS) return;
    this.cliReading = true;
    this.cliAt = Date.now();
    cx.spawn(async (cx2) => {
      try {
        const helper = slashPath(appHome()) + "/mods/dock-quotas/herdr-claude-usage.mjs";
        const r = await exec("node", [helper], { timeout: 4e4 });
        const reading = parseUsageOutput(r.stdout, Date.now());
        if (reading) this.cli = reading;
        else console.log(`dock-quotas: claude usage: ${(r.stdout || r.stderr || "").trim().slice(0, 200)}`);
      } catch (e) {
        console.log(`dock-quotas: claude usage failed: ${e}`);
      } finally {
        this.cliReading = false;
        this.publishTop();
        cx2.notify();
      }
    });
  }
  // The readings for the bottom-bar strip (dock-limits), in shared state, written only when they change (a write
  // re-renders every mod). The strip asks nothing itself, so the claude CLI isn't asked twice.
  publishReadings() {
    const next = { claude: publishable(this.claude()), codex: publishable(this.codex), antigravity: publishable(this.agy) };
    const text = JSON.stringify(next);
    if (text === this.lastPublished) return;
    this.lastPublished = text;
    setShared2(READINGS_KEY, next);
  }
  // What Quotas shows for Claude: the CLI's reading, with a fresher status line's 5-hour and weekly numbers.
  claude() {
    return mergeClaude(this.cli, this.statusline, Date.now());
  }
  reloadCodex(cx) {
    if (this.codexReading || Date.now() < this.codexNextAt) return;
    this.codexReading = true;
    cx.spawn(async (cx2) => {
      try {
        this.codex = await this.readCodex();
      } catch (e) {
        console.log(`dock-quotas: Codex read failed: ${e}`);
        this.codex = null;
      } finally {
        this.codexReading = false;
        this.publishTop();
        cx2.notify();
      }
    });
  }
  // No reading from a tool: is its status line wired to herdr-dock's writer? Reads its settings.json (and the script
  // its command runs, for a line added by hand); no settings folder means the tool isn't used here.
  checkSetup(cx, tool = "claude", force = false) {
    const st = this.setups[tool], def = TOOLS[tool];
    if (st.checking || st.busy || !force && Date.now() < st.nextAt) return;
    st.checking = true;
    cx.spawn(async (cx2) => {
      try {
        const root = slashPath(home());
        const dir = `${root}/${def.dir}`;
        const text = await readTextFile(`${dir}/settings.json`).catch(() => null);
        let state;
        if (text == null) {
          const probe = listDirCommand(window2()?.platform, dir);
          const r = await exec(probe.command, probe.args).catch(() => null);
          state = r && r.code === 0 ? "missing" : "no-claude";
        } else {
          const writer = this.writerPath(tool);
          const first = statuslinePlan(text, writer, [], def.mark);
          state = first.command ? statuslinePlan(text, writer, await Promise.all(scriptPaths(first.command, root).map((p) => readTextFile(p).catch(() => null))), def.mark).state : first.state;
        }
        st.state = state;
      } catch (e) {
        console.log(`dock-quotas: ${tool} status line check failed: ${e}`);
      } finally {
        st.checking = false;
        st.nextAt = Date.now() + SETUP_CHECK_MS;
        cx2.notify();
      }
    });
  }
  writerPath(tool = "claude") {
    return `${slashPath(appHome())}/mods/dock-quotas/${TOOLS[tool].writer}`;
  }
  // Set up: runs the setup script shipped with this mod (it backs up the settings file, then writes it).
  runSetup(cx, tool = "claude") {
    const st = this.setups[tool];
    if (st.busy) return;
    st.busy = true;
    st.error = null;
    cx.notify();
    cx.spawn(async (cx2) => {
      try {
        const script = slashPath(appHome()) + "/mods/dock-quotas/herdr-statusline-setup.mjs";
        const r = await exec("node", [script, ...TOOLS[tool].args, "--writer", this.writerPath(tool)], { timeout: 3e4 });
        if (r.code !== 0) st.error = (r.stderr || r.stdout || `exit ${r.code}`).trim();
        else {
          st.state = "fed";
          console.log(`dock-quotas: ${r.stdout.trim()}`);
        }
      } catch (e) {
        st.error = `couldn't run node: ${e}`;
      } finally {
        st.busy = false;
        this.checkSetup(cx2, tool, true);
        cx2.notify();
      }
    });
  }
  // A tool's self-check line, while it has no reading: what's wrong, and Set up when that fixes it.
  setupRow(t, tool = "claude") {
    const reading = tool === "claude" ? this.claude() : this.agy;
    const n = reading ? null : TOOLS[tool].notice(this.setups[tool].state, this.setups[tool]);
    if (!n) return null;
    return h_flex2().id(`quota-setup-${tool}`).px(16).py(4).gap(8).flex_none().items_center().tooltip(n.tip).child(div3().flex_1().min_w(0).truncate().text_size(12).text_color(this.setups[tool].error ? t.blocked ?? HIGH : t.muted).child(n.text)).when(n.action === "setup", (el) => el.child(h_flex2().id(`quota-setup-run-${tool}`).h(22).px(8).flex_none().items_center().rounded(6).border_1().border_color(t.border).text_size(11.5).text_color(t.foreground).cursor_pointer().hover((st) => st.bg(t.hover)).on_click((_e, cx) => this.runSetup(cx, tool)).child("Set up")));
  }
  // Antigravity's limits, from its status-line cache (herdr-agy-statusline.mjs): fresh while an agy session runs.
  reloadAgy(cx) {
    if (this.agyReading) return;
    this.agyReading = true;
    cx.spawn(async (cx2) => {
      try {
        const text = await readTextFile(`${slashPath(home())}/${AGY_CACHE_REL}`).catch(() => null);
        const reading = parseAgyCache(text, Date.now());
        this.agyBase = reading;
        this.agy = this.agyView(reading);
        if (reading?.mode === "cloud" || reading?.cloudSeen) this.reloadAgyUsage(cx2, agyUsageEveryMs(reading, this.agyUsage));
        if (!reading) this.checkSetup(cx2, "agy");
      } catch (e) {
        console.log(`dock-quotas: Antigravity read failed: ${e}`);
      } finally {
        this.agyReading = false;
        this.publishTop();
        cx2.notify();
      }
    });
  }
  // What Quotas shows for Antigravity: the subscription's quota, then this month's Google Cloud spend when on a Google
  // Cloud project or when this month has some (withSpend decides), once the first sum has arrived.
  agyView(reading) {
    if (!reading || !this.agyUsage) return reading;
    return withSpend(reading, this.agyUsage, this.agySettings, Date.now());
  }
  // Antigravity's tokens this month from its transcripts (herdr-agy-usage.mjs, shipped in this mod), and the rates
  // file. One run at a time, at most every `everyMs`. A failed run keeps the last sums (they go stale).
  reloadAgyUsage(cx, everyMs) {
    if (this.agyUsageRunning) {
      if (everyMs === 0) this.agyRerun = true;
      return;
    }
    if (Date.now() - this.agyUsageAt < everyMs) return;
    this.agyUsageRunning = true;
    this.agyUsageAt = Date.now();
    cx.spawn(async (cx2) => {
      try {
        const root = slashPath(appHome());
        const r = await exec("node", [
          `${root}/mods/dock-quotas/herdr-agy-usage.mjs`,
          "--cache",
          `${root}/herdr-dock/agy-usage-cache.json`,
          "--tidy",
          `${root}/herdr-dock/report`
        ], { timeout: 3e4 });
        const usage = parseAgyUsageOutput(r.stdout);
        this.agyUsageError = usage ? null : (r.stdout || r.stderr || `exit ${r.code}`).trim().slice(0, 200);
        if (usage) this.agyUsage = usage;
        else console.log(`dock-quotas: Antigravity usage: ${(r.stdout || r.stderr || "").trim().slice(0, 200)}`);
        this.agySettings = readRateSettings(await readTextFile(`${root}/herdr-dock/antigravity.json`).catch(() => null));
        if (usage) await this.afterAgyUsage(root, usage);
      } catch (e) {
        console.log(`dock-quotas: Antigravity usage failed: ${e}`);
        this.agyUsageError = String(e).slice(0, 200);
      } finally {
        this.agyUsageRunning = false;
        if (this.agyRerun) {
          this.agyRerun = false;
          this.reloadAgyUsage(cx2, 0);
        }
        if (this.agyBase) this.agy = this.agyView(this.agyBase);
        this.publishTop();
        cx2.notify();
      }
    });
  }
  // After a good sum: share the history for Overview's report (when it changed, else every few minutes: shareDue),
  // then check this month's spend against the limit and toast a threshold crossed for the first time this month. The
  // state is written before the toast, so a failed write never repeats one; that failure is only logged (the sums
  // themselves arrived fine).
  async afterAgyUsage(root, usage) {
    const share = reportShare(usage, this.agySettings, this.agyBase?.location ?? null);
    const due = shareDue(this.lastReport ?? null, share, Date.now());
    if (due.due) {
      this.lastReport = due.last;
      setShared2(REPORT_KEY, share);
    }
    const budget = this.agySettings.budgetUsd;
    if (!budget) return;
    try {
      const path = `${root}/${ALERTS_REL}`;
      const before = await readTextFile(path).catch(() => null);
      const usd = monthReport(share.days, usage.month, share.rates, share.location, budget, usage.fetchedMs).usd;
      const step = alertStep(before, usage.month, usd, budget);
      if (!step.write) return;
      await writeTextFile(path, step.write, before);
      if (step.fire) notify(alertToast(step.fire, usd, budget));
    } catch (e) {
      console.log(`dock-quotas: budget alert state not saved: ${e}`);
    }
  }
  // The highest used % across Claude, Codex and Antigravity, for the bottom bar's warnings: shared dock.quotas.top =
  // { p, stale, what, resetsMs, at } (what: "Antigravity 5-hour"; at: when it was published), or null with no reading.
  // Written when any of p, stale, what or resetsMs changes,
  // and again once `at` is TOP_REFRESH_MS old (the 30 s timer calls this), so a reading that stops being
  // refreshed (this mod unmounted or stuck) ages out of the warnings after 120 s.
  publishTop() {
    this.publishReadings();
    const now = Date.now();
    const top = topQuota({ claude: this.claude(), codex: this.codex, antigravity: this.agy }, now);
    const prev = shared2(TOP_KEY) ?? null;
    if (!top) {
      if (prev !== null) setShared2(TOP_KEY, null);
      return;
    }
    const same = prev && prev.p === top.p && prev.stale === top.stale && prev.what === top.what && prev.resetsMs === top.resetsMs && Number.isFinite(prev.at) && now - prev.at < TOP_REFRESH_MS;
    if (!same) setShared2(TOP_KEY, { ...top, at: now });
  }
  // Codex's latest rate limits: in each of the last 8 days' session folders (newest first), the most
  // recently modified logs; only their "rate_limits" lines are read (logs can be many MB). The newest
  // reading among the first 3 folders that have logs wins, so a long or resumed session in an older
  // folder still counts. No ~/.codex/sessions: nothing, and no look again for 5 minutes.
  async readCodex() {
    const platform = window2()?.platform;
    const now = Date.now();
    const root = slashPath(home()) + "/.codex";
    const probe = listDirCommand(platform, root + "/sessions");
    const has = await exec(probe.command, probe.args).catch(() => null);
    if (!has || has.code !== 0) {
      this.codexNextAt = now + CODEX_ABSENT_MS;
      return null;
    }
    const found = [];
    let folders = 0;
    for (const dir of codexSessionDirs(root, now)) {
      if (folders >= 3) break;
      const ls = listFilesByTimeCommand(platform, dir);
      const r = await exec(ls.command, ls.args).catch(() => null);
      if (!r || r.code !== 0) continue;
      const logs = parseFileListing(platform, r.stdout).filter((n) => /^rollout-.*\.jsonl$/.test(n));
      if (!logs.length) continue;
      folders++;
      for (const name of logs.slice(0, 3)) {
        const g = rateLimitLinesCommand(platform, `${dir}/${name}`);
        const lines = await exec(g.command, g.args).catch(() => null);
        const usage = lines && lines.code === 0 ? parseCodexUsage(lines.stdout, now) : null;
        if (usage) {
          found.push(usage);
          break;
        }
      }
    }
    return pickNewestUsage(found);
  }
  groupHeader(t, g, i) {
    return groupHeaderEl(t, g, i, this.icons);
  }
  // `onTitle` (collapsed): the title takes focus. `exit`: this is the focused feature, so the title brings the other
  // sections back.
  header(t, onTitle, exit = false) {
    const title = div3().text_size(11.5).font_medium().text_color(t.dim).child("Quotas");
    return h_flex2().px(16).h(onTitle ? 31 : 41).pt(onTitle ? 0 : 14).pb(onTitle ? 0 : 5).flex_none().items_center().child(onTitle ? title.id("dock-quotas-title").flex_1().cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Show Quotas").on_click(() => onTitle()) : exit ? exitTitle(title.flex_1(), t, "dock-quotas-title") : title);
  }
  // One line per window (drawn by draw.js, shared with the bottom-bar strip's hover panel).
  row(t, r, i) {
    return quotaRowEl(t, r, `quota-${i}`);
  }
  render(cx) {
    const t = theme();
    const myId = props()?.dockFeature ?? "dock-quotas";
    const face = featureMode(shared2("dock.left.mode"), shared2("dock.left.focus"), myId, props()?.dockRegion);
    if (face === "icon") {
      const b = iconBadge([this.claude(), this.codex, this.agy], Date.now());
      const rail = iconRail(t, "mods/dock-quotas/icon.svg", "Quotas", () => requestFocus(myId));
      if (!b) return rail;
      const p = parseInt(b.text, 10);
      const color = barLevel(p) === "ok" ? t.muted : barLevel(p) === "warn" ? WARN : t.blocked ?? HIGH;
      return rail.child(div3().id("quota-badge").text_size(10).text_color(color).when(b.stale, (el) => el.opacity(0.55)).tooltip(b.stale ? `${p}% used \xB7 stale` : `${p}% used`).child(b.text));
    }
    if (face === "collapsed") {
      return v_flex2().size_full().min_h(0).bg(t.chrome).border_t(1).border_color(t.border).text_size(13).child(this.header(t, () => requestFocus(myId)));
    }
    const groups = quotaGroups({ claude: this.claude(), codex: this.codex, antigravity: this.agy }, Date.now());
    const setup = this.setupRow(t, "claude");
    const agySetup = this.setupRow(t, "agy");
    const cloud = agyCloudNotice({ cloud: this.agyBase?.mode === "cloud", hasUsage: Boolean(this.agyUsage), error: this.agyUsageError });
    const cloudRow = cloud && div3().id("quota-agy-cloud").px(16).py(4).flex_none().truncate().text_size(12).text_color(this.agyUsageError ? t.blocked ?? HIGH : t.muted).tooltip(cloud.tip).child(cloud.text);
    let n = 0;
    return v_flex2().size_full().min_h(0).bg(t.chrome).border_t(1).border_color(t.border).text_size(13).child(this.header(t, null, focusedNow(myId, props()?.dockRegion))).child(v_flex2().id("dock-quotas-list").flex_1().min_h(0).overflow_y_scrollbar().when(Boolean(setup), (el) => el.child(setup)).when(Boolean(agySetup), (el) => el.child(agySetup)).when(Boolean(cloudRow), (el) => el.child(cloudRow)).when(!groups.length && !setup, (el) => el.child(div3().px(16).py(4).text_size(12).text_color(t.dim).tooltip("Claude: arrives after a Claude Code reply. Codex: use it once.").child("no usage recorded yet"))).children(groups.flatMap((g, gi) => [this.groupHeader(t, g, gi), ...g.rows.map((r) => this.row(t, r, n++))])));
  }
};
export {
  Quotas as default
};
