// src/mods/dock-overview/main.js
import { View, div as div3, svg as svg2, image as image3 } from "gpui-kit";
import { v_flex as v_flex2, h_flex as h_flex3, InputState } from "gpui-base";
import * as fs from "fs/promises";
import { agents, appHome, checking, nextCommand, readTextFile, run, setShared as setShared2, shared as shared2, theme, writeTextFile } from "herdr";

// src/mods/_page.js
import { setShared, shared } from "herdr";

// src/shared/panel.js
var PAGE_KEY = "dock.page.active";

// src/mods/_page.js
function showTerminal() {
  if ((shared(PAGE_KEY) ?? null) !== null) setShared(PAGE_KEY, null);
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
var NON_GLOBAL_FACTOR = 1.1;
var SPEND_STALE_MS = 10 * 6e4;
var SPEND_IDLE_STALE_MS = 25 * 6e4;
var AGY_USAGE_IDLE_MS = 10 * 6e4;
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

// src/shared/quota-report.js
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var pad = (n) => String(n).padStart(2, "0");
var dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
var tokenTotal = (t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0);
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
  const models = Object.entries(c.byFamily).map(([family, f]) => ({ family, usd: f.usd, tokens: tokenTotal(f.tokens) })).filter((m) => m.tokens > 0).sort((a, b) => (a.usd == null) - (b.usd == null) || (a.usd != null ? b.usd - a.usd : b.tokens - a.tokens));
  return { usd: c.usd ?? 0, models };
}
var monthLabel = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
var dayLabel = (day) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
function monthReport(days, month, rates, location, budgetUsd, nowMs) {
  const [y, m] = month.split("-").map(Number);
  const daysIn = new Date(y, m, 0).getDate();
  const keys = Array.from({ length: daysIn }, (_, i) => `${month}-${pad(i + 1)}`);
  const columns2 = keys.map((day, i) => ({ day, n: i + 1, ...periodSpend(days, [day], rates, location) }));
  const total = periodSpend(days, keys, rates, location);
  const today = dayOf(new Date(nowMs));
  const current = today.startsWith(month);
  const elapsed = current ? Number(today.slice(8, 10)) : null;
  return {
    month,
    label: monthLabel(month),
    current,
    columns: columns2,
    usd: total.usd,
    models: total.models,
    budgetUsd: budgetUsd ?? null,
    usedPercent: budgetUsd ? total.usd / budgetUsd * 100 : null,
    paceUsd: current ? total.usd / elapsed * daysIn : null
  };
}
function dayReport(days, day, rates, location) {
  return { day, label: dayLabel(day), ...periodSpend(days, [day], rates, location) };
}
var count = (v) => Math.max(0, Number(v) || 0);
function periodTokens(days, dayKeys) {
  const rows = /* @__PURE__ */ new Map();
  for (const key of dayKeys) {
    for (const plan of ["cloud", "other"]) {
      for (const [family, t] of Object.entries(days?.[key]?.[plan] ?? {})) {
        const r = rows.get(`${plan}\0${family}`) ?? { family, plan, in: 0, cached: 0, out: 0, tokens: 0, share: 0 };
        r.in += count(t?.in);
        r.cached += count(t?.cached);
        r.out += count(t?.out);
        rows.set(`${plan}\0${family}`, r);
      }
    }
  }
  const list = [...rows.values()].map((r) => ({ ...r, tokens: r.in + r.cached + r.out })).filter((r) => r.tokens > 0);
  const sum = (k) => list.reduce((s, r) => s + r[k], 0);
  const total = sum("tokens");
  for (const r of list) r.share = r.tokens / total;
  list.sort((a, b) => b.tokens - a.tokens || a.family.localeCompare(b.family) || (a.plan === "cloud" ? -1 : 1));
  return { in: sum("in"), cached: sum("cached"), out: sum("out"), total, rows: list };
}
function monthsWithUse(days) {
  return [...new Set(Object.keys(days ?? {}).filter((d) => periodTokens(days, [d]).total > 0).map((d) => d.slice(0, 7)))].sort().reverse();
}
function modelOrder(days, rates, location) {
  const keys = Object.keys(days ?? {});
  const cloud = periodSpend(days, keys, rates, location).models.map((m) => m.family);
  const rest = periodTokens(days, keys).rows.filter((r) => r.plan === "other" && !cloud.includes(r.family)).map((r) => r.family);
  return [...cloud, ...new Set(rest)];
}
var REPORT_SHARE_REFRESH_MS = 5 * 6e4;
function parseLimit(input) {
  const m = /^\s*\$?\s*(\d+(?:\.\d+)?)\s*$/.exec(String(input ?? ""));
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}
function withLimit(text, usd) {
  let d = {};
  if (text != null) {
    try {
      d = JSON.parse(String(text).replace(/^\uFEFF/, ""));
    } catch {
      d = null;
    }
    if (d === null || typeof d !== "object" || Array.isArray(d)) return { error: "antigravity.json isn't valid JSON; fix it before setting a limit" };
  }
  return { text: JSON.stringify({ ...d, monthlyBudgetUsd: usd }, null, 2) + "\n" };
}
var limitText = (usd) => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;
function pieSlices(models, colorOf) {
  const priced = (models ?? []).filter((m) => m.usd != null && m.usd > 0);
  const total = priced.reduce((s, m) => s + m.usd, 0);
  return priced.map((m) => ({ family: m.family, share: m.usd / total, color: colorOf(m.family) }));
}
function pieSvg(slices, size, background) {
  const c = size / 2;
  const r = c - 1;
  const f = (n) => n.toFixed(2);
  const at = (turn) => [c + r * Math.cos(turn * 2 * Math.PI - Math.PI / 2), c + r * Math.sin(turn * 2 * Math.PI - Math.PI / 2)];
  const shapes = [];
  if (slices.length === 1) shapes.push(`<circle cx="${f(c)}" cy="${f(c)}" r="${f(r)}" fill="${slices[0].color}"/>`);
  else {
    let from = 0;
    for (const s of slices) {
      const to = from + s.share;
      const [x0, y0] = at(from);
      const [x1, y1] = at(to);
      shapes.push(`<path d="M ${f(c)} ${f(c)} L ${f(x0)} ${f(y0)} A ${f(r)} ${f(r)} 0 ${s.share > 0.5 ? 1 : 0} 1 ${f(x1)} ${f(y1)} Z" fill="${s.color}" stroke="${background}" stroke-width="1"/>`);
      from = to;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${shapes.join("")}</svg>
`;
}
function pieKey(slices, size, background = "") {
  const text = [size, background, ...slices.map((s) => `${s.color}:${s.share.toFixed(3)}`)].join("|");
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
var PIE_REWRITE_MS = 864e5;
var pieNeedsWrite = (writtenMs, nowMs) => writtenMs == null || nowMs - writtenMs > PIE_REWRITE_MS;
async function saveLimitWith(read, write, usd) {
  let error = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = await read();
    const next = withLimit(before, usd);
    if (next.error) return { error: next.error };
    try {
      await write(next.text, before);
      return { error: null };
    } catch (e) {
      error = `Couldn't save: ${String(e?.message ?? e).slice(0, 120)}`;
    }
  }
  return { error };
}

// src/mods/dock-overview/view.js
var STATUS_ORDER = ["blocked", "done", "working", "idle"];
var STATUS_TITLE = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
function overviewModel(agents2) {
  const counts = { blocked: 0, done: 0, working: 0, idle: 0 };
  const by = { blocked: [], done: [], working: [], idle: [] };
  for (const a of agents2 ?? []) {
    const s = STATUS_ORDER.includes(a?.status) ? a.status : "idle";
    counts[s]++;
    by[s].push(a);
  }
  const groups = STATUS_ORDER.filter((s) => by[s].length).map((s) => ({
    status: s,
    title: STATUS_TITLE[s],
    agents: by[s].slice().sort((x, y) => (y.seq ?? 0) - (x.seq ?? 0)).map((a) => ({
      address: a.address,
      pane: a.pane,
      program: a.program ?? null,
      title: (a.title ?? "").trim() || a.program?.name || a.address,
      where: [a.space_name, a.tab_name || (Number.isInteger(a.tab_index) ? `tab ${a.tab_index + 1}` : null)].filter(Boolean).join(" \xB7 ")
    }))
  }));
  return { counts, groups };
}

// src/shared/claude.js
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
var isNum = (v) => typeof v === "number" && Number.isFinite(v);
function paceOf(w, nowMs) {
  if (!isNum(w?.durationMs) || !isNum(w?.resetsMs)) return null;
  const elapsed = w.durationMs - (w.resetsMs - nowMs);
  return Math.max(0, Math.min(1, elapsed / w.durationMs));
}
function planLabel(plan) {
  if (typeof plan !== "string" || !plan.trim()) return null;
  const words = plan.replace(/^claude[_-]/i, "").split(/[_\s-]+/).filter(Boolean);
  return words.map((w, i) => i === 0 ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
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
var tokenTotal2 = (t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0);
var costText = (c) => c.usd != null ? `$${c.usd.toFixed(2)}${c.unpriced?.length ? "+" : ""}` : tokenTotal2(c.tokens) ? `${tokensShort(tokenTotal2(c.tokens))} tok` : "$0.00";
function spendRow(usage, w, nowMs, provider) {
  const sp = usage.spend ?? {};
  const value = costText(w);
  const t = w.tokens ?? {};
  const pace = w.usedPercent != null && Number.isFinite(w.startsMs) && w.durationMs > 0 ? Math.max(0, Math.min(1, (nowMs - w.startsMs) / w.durationMs)) : null;
  const parts = [`${provider.title} \xB7 ${w.label}: ${value}${w.budgetUsd ? ` of $${w.budgetUsd} budget` : ""}`];
  if (tokenTotal2(t)) parts.push(`${tokensShort(t.in)} in / ${tokensShort(t.cached)} cached / ${tokensShort(t.out)} out`);
  if (w.unpriced?.length) parts.push(`no rate for ${w.unpriced.map((fam) => `${fam} (${tokensShort(w.unpricedTokens?.[fam] ?? 0)} tok${w.usd != null ? ", not in the $" : ""})`).join(", ")}`);
  parts.push(`estimate at list prices (${sp.location ?? "global"}, ${PRICES_AS_OF})`);
  if (tokenTotal2(w.other?.tokens)) parts.push(`not attributed: ${costText(w.other)}`);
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
  const used = Object.entries(w.byFamily ?? {}).filter(([, f]) => tokenTotal2(f.tokens) > 0);
  used.sort(([, a], [, b]) => (a.usd == null) - (b.usd == null) || (a.usd != null ? b.usd - a.usd : tokenTotal2(b.tokens) - tokenTotal2(a.tokens)));
  return used.map(([family, f]) => {
    const t = f.tokens;
    const value = f.usd != null ? `$${f.usd.toFixed(2)}` : `${tokensShort(tokenTotal2(t))} tok`;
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
var barLevel = (p) => p >= 90 ? "high" : p >= 70 ? "warn" : "ok";
function stripItems(groups) {
  return (groups ?? []).map((g) => ({
    id: g.id,
    title: g.title,
    agent: g.agent,
    icon: g.icon ?? null,
    plan: g.plan ?? null,
    items: g.rows.filter((r) => r.kind !== "section" && r.kind !== "spend-model").map((r) => {
      const level = r.percent == null ? "ok" : barLevel(r.percent);
      return { kind: r.kind ?? null, short: r.short, usage: r.usage, reset: level === "ok" ? null : r.reset ?? null, percent: r.percent, pace: r.pace, level, stale: r.stale, tooltip: r.tooltip };
    })
  }));
}

// src/mods/dock-overview/report-view.js
var pad2 = (n) => String(n).padStart(2, "0");
var dayOf2 = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
var currentMonth = (nowMs) => dayOf2(new Date(nowMs)).slice(0, 7);
var money = (usd) => `$${usd.toFixed(2)}`;
var defaultSel = () => ({ month: null, mode: "month", day: null });
var shortModel = (family) => family.replace(/^gemini-4-/, "");
var tokenText = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
function columnTip(col, tokens) {
  const head = dayLabel(col.day);
  if (col.models.length) {
    const models = col.models.map((x) => `${shortModel(x.family)} ${x.usd != null ? money(x.usd) : `${tokenText(x.tokens)} tok`}`);
    return [head, money(col.usd), ...models, `${tokenText(tokens)} tokens`].join(" \xB7 ");
  }
  return tokens > 0 ? `${head} \xB7 no Google Cloud spend \xB7 ${tokenText(tokens)} tokens` : `${head} \xB7 nothing`;
}
function dayFor(month, days, nowMs) {
  if (month === currentMonth(nowMs)) return dayOf2(new Date(nowMs));
  const inMonth = Object.keys(days ?? {}).filter((d) => d.startsWith(month)).sort();
  const withSpend = inMonth.filter((d) => Object.keys(days[d]?.cloud ?? {}).length);
  if (withSpend.length) return withSpend[withSpend.length - 1];
  const used = inMonth.filter((d) => periodTokens(days, [d]).total > 0);
  if (used.length) return used[used.length - 1];
  const [y, m] = month.split("-").map(Number);
  return `${month}-${pad2(new Date(y, m, 0).getDate())}`;
}
function stepMonth(sel, months, dir, nowMs) {
  const shown = sel.month ?? currentMonth(nowMs);
  const i = months.indexOf(shown);
  if (i < 0) return { month: null, mode: "month", day: null };
  const next = months[i - dir];
  if (next === void 0) return sel;
  return { month: next === currentMonth(nowMs) ? null : next, mode: "month", day: null };
}
var columnSel = (sel, day) => ({ month: sel.month, mode: "day", day });
function otherLines(readings, nowMs) {
  return stripItems(quotaGroups({ claude: readings?.claude ?? null, codex: readings?.codex ?? null }, nowMs)).map((g) => ({ id: g.id, title: g.title, items: g.items, text: g.items.map((i) => `${i.short} ${i.usage}`).join(" \xB7 ") }));
}
function reportView(share, readings, sel, nowMs) {
  const others = otherLines(readings, nowMs);
  if (!share?.days) return { others, agy: null };
  const { days, rates, location, budgetUsd } = share;
  const cur = currentMonth(nowMs);
  const months = [.../* @__PURE__ */ new Set([cur, ...monthsWithUse(days)])].sort().reverse();
  const shown = sel.month ?? cur;
  const month = monthReport(days, shown, rates, location, budgetUsd, nowMs);
  const picked = sel.day && sel.day.startsWith(shown) ? sel.day : null;
  const day = sel.mode === "day" ? dayReport(days, picked ?? dayFor(shown, days, nowMs), rates, location) : null;
  const focus = day ? { label: day.label, usd: day.usd, models: day.models } : { label: month.label, usd: month.usd, models: month.models };
  const limit = budgetUsd ? { usd: budgetUsd, text: `${money(month.usd)} of ${limitText(budgetUsd)}` } : { usd: null, text: "Set a monthly limit" };
  const empty = month.models.length ? null : `No Google Cloud spend in ${monthLabel(shown)}`;
  const used = periodTokens(days, day ? [day.day] : month.columns.map((c) => c.day));
  const tokens = { label: focus.label, ...used, empty: used.total ? null : `No Antigravity tokens in ${focus.label}` };
  const dayTokens = month.columns.map((c) => periodTokens(days, [c.day]).total);
  const [y, m] = shown.split("-").map(Number);
  const from = new Date(y, m - 1, 1).getTime(), to = new Date(y, m, 1).getTime();
  const pace = month.current ? (nowMs - from) / (to - from) : null;
  const at = new Date(share.fetchedMs);
  const asOf = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
  const stale = nowMs - share.fetchedMs > SPEND_IDLE_STALE_MS;
  const i = months.indexOf(shown);
  const canOlder = i >= 0 && i < months.length - 1;
  const canNewer = i > 0;
  return { others, agy: { months, canOlder, canNewer, month, day, focus, order: modelOrder(days, rates, location), limit, pace, empty, tokens, dayTokens, stale, asOf, fetchedMs: share.fetchedMs, problem: share.problem ?? null } };
}
function reportCommand(sel, cmd, months, nowMs) {
  if (cmd === "report-older") return { sel: stepMonth(sel, months, -1, nowMs) };
  if (cmd === "report-newer") return { sel: stepMonth(sel, months, 1, nowMs) };
  if (cmd === "report-month") return { sel: { ...sel, mode: "month", day: null } };
  if (cmd === "report-day") return { sel: { ...sel, mode: "day" } };
  if (cmd === "report-edit-limit") return { edit: true };
  if (cmd === "report-cancel-limit") return { edit: false };
  const limit = /^report-limit-(\d+(?:\.\d+)?)$/.exec(cmd ?? "");
  if (limit) return { limit: limit[1] };
  const col = /^report-col-(\d{1,2})$/.exec(cmd ?? "");
  if (!col) return null;
  const month = sel.month ?? currentMonth(nowMs);
  const [y, m] = month.split("-").map(Number);
  const n = Number(col[1]);
  if (n < 1 || n > new Date(y, m, 0).getDate()) return null;
  return { sel: columnSel(sel, `${month}-${pad2(n)}`) };
}

// src/mods/dock-overview/report.js
import { div as div2, image as image2 } from "gpui-kit";
import { v_flex, h_flex as h_flex2, Input } from "gpui-base";

// src/mods/dock-quotas/draw.js
import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
var WARN = "#d29922";
var HIGH = "#f85149";
var levelColor = (t, level) => ({ ok: t.accent, warn: WARN, high: t.blocked ?? HIGH })[level] ?? t.accent;
function quotaBar(t, r, w = null) {
  const level = barLevel(r.percent ?? 0);
  const pct = Math.max(0, Math.min(100, r.percent ?? 0));
  return div().h(4).relative().rounded(2).bg(t.border).when(w == null, (el) => el.flex_1().min_w(24)).when(w != null, (el) => el.w(w).flex_none()).when(r.percent != null, (bar) => bar.child(div().w(`${pct}%`).h(4).rounded(2).bg(levelColor(t, level)))).when(r.pace != null, (bar) => bar.child(div().absolute().top(-2).left(`${Math.round(r.pace * 100)}%`).w(2).h(8).rounded(1).bg(t.foreground).opacity(0.7)));
}

// src/mods/dock-overview/report.js
var REPORT_NARROW_PX = 680;
var PIE_PX = 140;
var COLUMNS_PX = 120;
var modelColors = (t, order) => {
  const tones = [t.accent, t.done, t.working, t.blocked, t.muted];
  return (family) => tones[Math.max(0, order.indexOf(family)) % tones.length] ?? t.muted;
};
var money2 = (usd) => `$${usd.toFixed(2)}`;
function textButton(t, id, label, on, active = false) {
  return div2().id(id).px(8).py(2).rounded(5).text_size(12).cursor_pointer().text_color(active ? t.foreground : t.dim).when(active, (el) => el.bg(t.border)).hover((st) => st.bg(t.hover)).on_click((_e, cx) => on(cx)).child(label);
}
function stepButton(t, id, label, can, tip, off, on) {
  const el = div2().id(id).px(8).py(2).rounded(5).text_size(14).font_medium();
  return can ? el.cursor_pointer().text_color(t.foreground).hover((st) => st.bg(t.hover)).tooltip(tip).on_click((_e, cx) => on(cx)).child(label) : el.text_color(t.muted).tooltip(off).child(label);
}
function header(t, v, ui) {
  const a = v.agy;
  const shown = a ? a.month.month : null;
  return h_flex2().flex_none().gap(8).items_center().child(div2().text_size(14).font_semibold().child("Quota report")).child(div2().flex_1()).when(Boolean(a), (el) => el.child(stepButton(t, "qr-older", "\u2039", a.canOlder, "Previous month", "No earlier month with Antigravity use", (cx) => ui.on.step(-1, cx))).child(div2().min_w(72).flex().justify_center().text_size(12.5).text_color(t.foreground).child(monthLabel(shown))).child(stepButton(t, "qr-newer", "\u203A", a.canNewer, "Next month", "No later month", (cx) => ui.on.step(1, cx))).child(div2().w(8)).child(textButton(t, "qr-month", "Month", (cx) => ui.on.mode("month", cx), !a.day)).child(textButton(t, "qr-day", "Day", (cx) => ui.on.mode("day", cx), Boolean(a.day))));
}
function otherLines2(t, v) {
  if (!v.others.length) return null;
  return h_flex2().flex_none().gap(20).flex_wrap().children(v.others.map((o) => h_flex2().gap(8).items_center().child(div2().text_size(12).text_color(t.muted).child(o.title)).children(o.items.map((it) => div2().text_size(12).text_color(it.level === "ok" ? t.foreground : levelColor(t, it.level)).child(`${it.short} ${it.usage}`)))));
}
function limitLine(t, a, ui) {
  const m = a.month;
  const editing = ui.editing;
  const limitEl = editing ? h_flex2().gap(6).items_center().child(Input.new(ui.limitInput).w(110).h(26).px(8).rounded(6).border_1().border_color(t.accent).bg(t.background).text_size(12.5).text_color(t.foreground)).child(div2().text_size(11.5).text_color(t.dim).child("Enter to save")).child(textButton(t, "qr-limit-cancel", "Cancel", (cx) => ui.on.cancelLimit(cx))) : div2().id("qr-limit").text_size(13).font_medium().cursor_pointer().text_color(a.limit.usd ? t.foreground : t.accent).hover((st) => st.text_color(t.accent)).tooltip(a.limit.usd ? "Click to change the monthly limit" : "Click to set the monthly limit").on_click((_e, cx) => ui.on.editLimit(cx)).child(a.limit.text);
  const percent = m.usedPercent;
  return v_flex().gap(4).child(h_flex2().gap(12).items_center().child(limitEl).when(!editing && percent != null, (el) => el.child(quotaBar(t, { percent, pace: a.pace }, 180))).when(!editing && percent != null, (el) => el.child(div2().text_size(12).text_color(levelColor(t, barLevel(percent))).child(`${Math.round(percent)}%`))).when(!editing && m.paceUsd != null && m.usd > 0, (el) => el.child(div2().text_size(12).text_color(t.dim).child(`on pace for ${money2(m.paceUsd)}`)))).when(Boolean(ui.limitError), (el) => el.child(div2().text_size(11.5).text_color(t.blocked).child(ui.limitError)));
}
function columns(t, a, ui, colorOf) {
  const cols = a.month.columns;
  const max = Math.max(...cols.map((c) => c.usd), 0);
  const picked = a.day?.day ?? null;
  const axis = (n) => div2().text_size(10.5).text_color(t.dim).child(String(n));
  return v_flex().flex_1().min_w(0).gap(4).child(div2().text_size(11.5).text_color(t.dim).child(max > 0 ? `per day, by model \xB7 tallest ${money2(max)}` : "per day, by model")).child(h_flex2().id("qr-columns").h(COLUMNS_PX).gap(2).items_end().children(cols.map((c) => {
    const h = max > 0 ? Math.round(c.usd / max * (COLUMNS_PX - 4)) : 0;
    const priced = c.models.filter((x) => x.usd != null && x.usd > 0);
    const tip = columnTip(c, a.dayTokens[c.n - 1] ?? 0);
    return v_flex().id(`qr-col-${c.n}`).flex_1().min_w(2).h_full().justify_end().cursor_pointer().rounded(2).when(picked === c.day, (el) => el.bg(t.border)).when(picked != null && picked !== c.day, (el) => el.opacity(0.4)).hover((st) => st.bg(t.hover)).tooltip(tip).on_click((_e, cx) => ui.on.column(c.day, cx)).children([...priced].reverse().map((x) => div2().flex_none().h(Math.max(1, Math.round(x.usd / c.usd * h))).bg(colorOf(x.family))));
  }))).child(h_flex2().h(4).gap(2).children(cols.map((c) => div2().flex_1().min_w(2).flex().justify_center().when(c.usd === 0 && (a.dayTokens[c.n - 1] ?? 0) > 0, (el) => el.child(div2().size(4).rounded(2).bg(t.dim)))))).child(h_flex2().gap(2).children(cols.map((c) => div2().flex_1().min_w(2).when([1, 10, 20, cols.length].includes(c.n), (el) => el.child(axis(c.n))))));
}
function pieAndLegend(t, a, ui, colorOf) {
  const f = a.focus;
  const priced = f.models.filter((x) => x.usd != null && x.usd > 0);
  const total = priced.reduce((s, x) => s + x.usd, 0);
  return v_flex().flex_none().gap(6).child(div2().text_size(11.5).text_color(t.dim).child(`share of ${f.label} \xB7 ${money2(f.usd)}`)).child(h_flex2().gap(14).items_center().child(ui.pieFile ? image2(ui.pieFile).size(PIE_PX) : div2().size(PIE_PX).rounded(PIE_PX / 2).border_1().border_color(t.border).flex().items_center().justify_center().text_size(11).text_color(t.dim).child(priced.length ? "\u2026" : "no $")).child(v_flex().gap(4).children(f.models.map((x) => h_flex2().gap(8).items_center().child(div2().size(8).rounded(4).bg(x.usd != null ? colorOf(x.family) : t.border)).child(div2().w(80).truncate().text_size(12).text_color(t.foreground).child(shortModel(x.family))).child(div2().w(64).flex().justify_end().text_size(12).text_color(t.foreground).child(x.usd != null ? money2(x.usd) : `${tokenText(x.tokens)} tok`)).child(div2().w(36).flex().justify_end().text_size(12).text_color(t.dim).child(x.usd != null && total > 0 ? `${Math.round(x.usd / total * 100)}%` : ""))))));
}
var TOKEN_BAR_PX = 240;
var PLAN = { cloud: "Google Cloud", other: "subscription" };
var percentText = (share) => share > 0 && Math.round(share * 100) === 0 ? "<1%" : `${Math.round(share * 100)}%`;
function tokensBlock(t, a, colorOf) {
  const k = a.tokens;
  const head = h_flex2().id("qr-tokens").gap(8).items_center().child(div2().text_size(11.5).text_color(t.dim).child(`Tokens \xB7 ${k.label}`)).child(div2().flex_1()).when(!k.empty, (el) => el.child(div2().text_size(12).text_color(t.foreground).child(tokenText(k.total))));
  if (k.empty) return v_flex().gap(6).child(head).child(div2().text_size(12).text_color(t.dim).child(k.empty));
  const parts = [["in", t.accent], ["cached", t.muted], ["out", t.done]];
  const bar = h_flex2().flex_none().w(TOKEN_BAR_PX).h(8).rounded(4).overflow_hidden().bg(t.border).children(parts.filter(([key]) => k[key] > 0).map(([key, tone]) => div2().flex_none().h_full().w(Math.max(1, Math.round(k[key] / k.total * TOKEN_BAR_PX))).bg(tone)));
  const legend = h_flex2().gap(10).children(parts.map(([key, tone]) => h_flex2().gap(4).items_center().child(div2().size(6).rounded(3).bg(tone)).child(div2().text_size(12).text_color(t.dim).child(`${key} ${tokenText(k[key])}`))));
  return v_flex().gap(6).child(head).child(h_flex2().gap(12).items_center().flex_wrap().child(bar).child(legend)).child(v_flex().gap(4).children(k.rows.map((r, i) => h_flex2().id(`qr-tok-${i}`).gap(8).items_center().tooltip(`in ${tokenText(r.in)} \xB7 cached ${tokenText(r.cached)} \xB7 out ${tokenText(r.out)}${r.plan === "other" ? " \xB7 counted outside the Google Cloud spans the status line recorded" : ""}`).child(div2().size(8).rounded(4).bg(colorOf(r.family))).child(div2().w(80).truncate().text_size(12).text_color(t.foreground).child(shortModel(r.family))).child(div2().w(96).truncate().text_size(12).text_color(t.dim).child(PLAN[r.plan] ?? r.plan)).child(div2().w(64).flex().justify_end().text_size(12).text_color(t.foreground).child(tokenText(r.tokens))).child(div2().w(36).flex().justify_end().text_size(12).text_color(t.dim).child(percentText(r.share))))));
}
function reportEl(t, v, ui) {
  const a = v.agy;
  const colorOf = a ? modelColors(t, a.order) : null;
  const narrow = (ui.width ?? 1e3) < REPORT_NARROW_PX;
  return v_flex().id("quota-report").flex_none().mx(24).mb(16).p(14).gap(12).rounded(10).bg(t.surface ?? t.chrome).border_1().border_color(t.border).child(header(t, v, ui)).when(v.others.length > 0, (el) => el.child(otherLines2(t, v))).when(Boolean(a), (el) => el.child(h_flex2().gap(8).items_center().child(div2().text_size(12.5).font_medium().text_color(t.muted).child("Antigravity \xB7 Google Cloud $, est. \xB7 tokens on both plans")).when(a.stale, (h) => h.child(div2().text_size(11).text_color(t.working).tooltip("Quotas hasn't summed Antigravity's transcripts for a while; these figures may be behind").child(`stale \xB7 as of ${a.asOf}`))).when(Boolean(a.problem), (h) => h.child(div2().text_size(11).text_color(t.working).tooltip(a.problem).child("rates problem")))).child(limitLine(t, a, ui)).child((narrow ? v_flex().gap(14) : h_flex2().gap(24).items_start()).child(columns(t, a, ui, colorOf)).child(a.empty ? div2().w(PIE_PX * 2).text_size(12).text_color(t.dim).child(a.empty) : pieAndLegend(t, a, ui, colorOf))).child(tokensBlock(t, a, colorOf))).when(!a && !v.others.length, (el) => el.child(div2().text_size(12).text_color(t.dim).child("No quota readings yet. They come from the Quotas panel.")));
}

// src/mods/dock-overview/main.js
var BADGE_KEY = "dock.page.badge.dock-overview";
var REPORT_KEY = "dock.quotas.agyReport";
var READINGS_KEY = "dock.quotas.readings";
var PIE_REL = "herdr-dock/report";
var Overview = class extends View {
  init(_props, cx) {
    this.sel = defaultSel();
    this.width = null;
    this.editing = false;
    this.limitError = null;
    this.pies = /* @__PURE__ */ new Map();
    this.pieWriting = null;
    this.limitInput = InputState.new({ placeholder: "e.g. 300" });
    this.limitInput.on("submit", (_e, cx2) => this.saveLimit(cx2));
    if (checking()) return;
    cx.timer.every(6e4, (cx2) => cx2.notify());
    cx.spawn(async (cx2) => {
      for (; ; ) {
        const c = await nextCommand();
        try {
          const months = reportView(shared2(REPORT_KEY) ?? null, {}, this.sel, Date.now()).agy?.months ?? [];
          const r = reportCommand(this.sel, c, months, Date.now());
          if (r?.sel) this.sel = r.sel;
          if (r?.edit === true) this.openLimit();
          if (r?.edit === false) {
            this.editing = false;
            this.limitError = null;
          }
          if (r?.limit) {
            this.openLimit();
            this.limitInput.set_value(r.limit);
            this.saveLimit(cx2);
          }
        } catch (e) {
          console.log(`dock-overview: command ${c} failed: ${e}`);
        }
        cx2.notify();
      }
    });
  }
  // The limit field, opened with the current limit in it.
  openLimit() {
    const usd = shared2(REPORT_KEY)?.budgetUsd ?? null;
    this.editing = true;
    this.limitError = null;
    this.limitInput.set_value(usd ? String(usd) : "");
  }
  // The limit typed in the field -> antigravity.json's monthlyBudgetUsd (other keys kept). A file changed under us:
  // read again and retry once.
  saveLimit(cx) {
    const usd = parseLimit(this.limitInput.value());
    if (usd == null) {
      this.limitError = "Enter an amount above 0, like 300";
      cx.notify();
      return;
    }
    const path = `${slashPath(appHome())}/herdr-dock/antigravity.json`;
    cx.spawn(async (cx2) => {
      const { error } = await saveLimitWith(() => readTextFile(path).catch(() => null), (text, before) => writeTextFile(path, text, before), usd);
      this.limitError = error;
      if (!error) {
        this.editing = false;
        run("dock-quotas.reload-agy");
      }
      cx2.notify();
    });
  }
  // The pie for the period shown, written once per key this session (under the app home), then shown as an image.
  pieFile(t, v, cx) {
    const a = v.agy;
    if (!a || a.empty) return null;
    const slices = pieSlices(a.focus.models, modelColors(t, a.order));
    if (!slices.length) return null;
    const background = t.surface ?? t.chrome ?? t.background;
    const key = pieKey(slices, PIE_PX, background);
    const rel = `${PIE_REL}/pie-${key}.svg`;
    const written = this.pies.get(key);
    if (pieNeedsWrite(written, Date.now()) && this.pieWriting !== key && !checking()) {
      this.pieWriting = key;
      const svgText = pieSvg(slices, PIE_PX, background);
      cx.spawn(async (cx2) => {
        try {
          const dir = `${slashPath(appHome())}/${PIE_REL}`;
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(`${dir}/pie-${key}.svg`, svgText);
          this.pies.set(key, Date.now());
        } catch (e) {
          console.log(`dock-overview: pie not written: ${e}`);
        } finally {
          if (this.pieWriting === key) this.pieWriting = null;
          cx2.notify();
        }
      });
    }
    return written != null ? rel : null;
  }
  reportUi(t, v, cx) {
    const months = v.agy?.months ?? [];
    return {
      width: this.width,
      editing: this.editing,
      limitInput: this.limitInput,
      limitError: this.limitError,
      pieFile: this.pieFile(t, v, cx),
      on: {
        step: (dir, cx2) => {
          this.sel = stepMonth(this.sel, months, dir, Date.now());
          cx2.notify();
        },
        mode: (mode, cx2) => {
          this.sel = { ...this.sel, mode, day: mode === "month" ? null : this.sel.day };
          cx2.notify();
        },
        column: (day, cx2) => {
          this.sel = columnSel(this.sel, day);
          cx2.notify();
        },
        editLimit: (cx2) => {
          this.openLimit();
          cx2.notify();
        },
        cancelLimit: (cx2) => {
          this.editing = false;
          this.limitError = null;
          cx2.notify();
        }
      }
    };
  }
  render(cx) {
    const t = theme();
    const report = reportView(shared2(REPORT_KEY) ?? null, shared2(READINGS_KEY) ?? {}, this.sel, Date.now());
    let list = [];
    try {
      list = agents();
    } catch {
      list = [];
    }
    const m = overviewModel(list);
    if ((shared2(BADGE_KEY)?.count ?? 0) !== m.counts.blocked) setShared2(BADGE_KEY, { count: m.counts.blocked, tone: "bad" });
    const stat = (s) => v_flex2().flex_1().min_w(0).p(14).gap(4).rounded(10).bg(t.surface ?? t.chrome).border_1().border_color(t.border).child(div3().text_size(12).text_color(t.dim).child(STATUS_TITLE[s])).child(div3().text_size(26).font_semibold().text_color(m.counts[s] && (s === "blocked" || s === "done") ? t[s] : t.foreground).child(String(m.counts[s])));
    const card = (a, s, i) => h_flex3().id(`ov-${s}-${i}`).p(12).gap(10).items_center().rounded(8).bg(t.surface ?? t.chrome).border_1().border_color(s === "blocked" ? t.blocked : t.border).cursor_pointer().hover((st) => st.bg(t.hover)).tooltip("Go to this agent").on_click(() => {
      showTerminal();
      run("pane.focus", { pane: a.pane });
    }).when(Boolean(a.program?.icon), (el) => el.child(a.program.tint ? svg2(a.program.icon).size(18).text_color(t.muted) : image3(a.program.icon).size(18))).child(v_flex2().flex_1().min_w(0).gap(2).child(div3().truncate().text_size(13.5).text_color(t.foreground).child(a.title)).child(div3().truncate().text_size(12).text_color(t.dim).child(a.where))).when(s === "working", (el) => el.child(svg2("mods/workspace-chrome/spinner.svg").size(14).text_color(t.working).spin(900))).when(s === "blocked" || s === "done", (el) => el.child(div3().size(8).rounded(4).bg(t[s])));
    return v_flex2().id("dock-overview").size_full().min_h(0).bg(t.background).text_color(t.foreground).on_size_change((size, cx2) => {
      if (Math.abs((size?.width ?? 0) - (this.width ?? 0)) > 2) {
        this.width = size.width;
        cx2.notify();
      }
    }).child(h_flex3().flex_none().px(24).pt(20).pb(12).items_baseline().gap(10).child(div3().text_size(20).font_semibold().child("Overview")).child(div3().text_size(12.5).text_color(t.dim).child(`${list.length} agent${list.length === 1 ? "" : "s"} across all spaces`))).child(h_flex3().flex_none().px(24).pb(16).gap(12).children(STATUS_ORDER.map(stat))).child(reportEl(t, report, this.reportUi(t, report, cx))).child(v_flex2().id("dock-overview-list").flex_1().min_h(0).overflow_y_scrollbar().px(24).pb(24).gap(16).when(!m.groups.length, (el) => el.child(div3().py(24).text_color(t.dim).child("No agents running. Start one in a tab, and it shows here."))).children(m.groups.map((g) => v_flex2().gap(8).child(div3().text_size(12).font_medium().text_color(t.muted).child(`${g.title} \xB7 ${g.agents.length}`)).children(g.agents.map((a, i) => card(a, g.status, i))))));
  }
};
export {
  Overview as default
};
