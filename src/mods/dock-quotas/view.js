// Pure view model for the Quotas feature (no host imports: node --test runs it).
// Usage readings ({ windows: [{ kind, usedPercent, resetsMs }], fetchedMs, stale }) come from the Claude
// status-line cache (src/shared/claude.js) and Codex's session logs (src/shared/codex.js).
import { formatPercent, formatAge, formatReset } from "../../shared/claude.js";
import { paceOf, planLabel } from "../../shared/claude-usage.js";
import { PRICES_AS_OF } from "../../shared/antigravity-payg.js";

// Group order and names. `agent` is the program key in Herdr's agent table (knownAgents), for the icon.
export const PROVIDERS = [
  { id: "claude", title: "Claude", agent: "claude", source: "Claude status line" },
  { id: "codex", title: "Codex", agent: "codex", source: "Codex session logs" },
  // `icon`: Herdr's shipped program icon, used when its agent table has no entry under `agent`.
  { id: "antigravity", title: "Antigravity", agent: "antigravity", icon: "icons/antigravity.svg", source: "Antigravity status line" },
];
const LABELS = { five_hour: "5-hour", weekly: "weekly" };

// Where a reading came from: the claude CLI (what /usage shows) overrides the provider's default source.
const sourceOf = (usage, provider) => (usage.source === "cli" ? "Claude Code (/usage)" : provider.source);
// A model's own weekly limit is "weekly · <model>"; a provider's other bucket (Antigravity's) carries its own label.
const labelOf = (w) => (w.kind === "model" ? `weekly · ${w.label}` : w.kind === "bucket" || w.kind === "spend" ? w.label : LABELS[w.kind] ?? w.kind);
// The strip's short label: 5h, wk, or the model's name.
const SHORT = { five_hour: "5h", weekly: "wk" };
const shortOf = (w) => (w.kind === "model" ? w.label : w.kind === "bucket" || w.kind === "spend" ? w.short ?? w.label : SHORT[w.kind] ?? w.kind);

// A spend window (Antigravity on Google Cloud) has its own age: the spend part's.
const staleOf = (r, w) => Boolean(w.kind === "spend" ? r.spend?.stale : r.stale);
const isReset = (w, nowMs) => Number.isFinite(nowMs) && Number.isFinite(w.resetsMs) && w.resetsMs <= nowMs;

// The time left before a reset, short, for a one-line row: "38m", "2h 04m", "5d 5h", "<1m"; null when unknown or past.
export function shortReset(resetsMs, nowMs) {
  if (!Number.isFinite(resetsMs) || resetsMs <= nowMs) return null;
  const min = Math.floor((resetsMs - nowMs) / 60e3);
  if (min < 1) return "<1m";
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m`;
}

// A token count, short: 950, 12k, 1.2M.
const tokensShort = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const tokenTotal = (t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0);
// What a cost reads as: dollars ("+" when some tokens have no rate); tokens when none has a rate; $0.00 for nothing.
const costText = (c) => (c.usd != null ? `$${c.usd.toFixed(2)}${c.unpriced?.length ? "+" : ""}` : tokenTotal(c.tokens) ? `${tokensShort(tokenTotal(c.tokens))} tok` : "$0.00");

// Antigravity's estimated spend on a Google Cloud project (antigravity-payg.js spendWindows): today and this month,
// in dollars; with a monthly budget, the month has a bar and a pace tick.
function spendRow(usage, w, nowMs, provider) {
  const sp = usage.spend ?? {};
  const value = costText(w);
  const t = w.tokens ?? {};
  const pace = w.usedPercent != null && Number.isFinite(w.startsMs) && w.durationMs > 0 ? Math.max(0, Math.min(1, (nowMs - w.startsMs) / w.durationMs)) : null;
  const parts = [`${provider.title} · ${w.label}: ${value}${w.budgetUsd ? ` of $${w.budgetUsd} budget` : ""}`];
  if (tokenTotal(t)) parts.push(`${tokensShort(t.in)} in / ${tokensShort(t.cached)} cached / ${tokensShort(t.out)} out`);
  if (w.unpriced?.length) parts.push(`no rate for ${w.unpriced.map((fam) => `${fam} (${tokensShort(w.unpricedTokens?.[fam] ?? 0)} tok${w.usd != null ? ", not in the $" : ""})`).join(", ")}`);
  parts.push(`estimate at list prices (${sp.location ?? "global"}, ${PRICES_AS_OF})`);
  if (tokenTotal(w.other?.tokens)) parts.push(`not attributed: ${costText(w.other)}`);
  if (sp.ratesProblem) parts.push(sp.ratesProblem);
  parts.push("source: agy transcripts");
  return { kind: "spend", label: w.label, short: w.short, value, usage: value, detail: formatAge(nowMs - sp.fetchedMs), stale: Boolean(sp.stale),
    tooltip: parts.join(" · "), percent: w.usedPercent ?? null, pace, reset: shortReset(w.resetsMs, nowMs) };
}

// A rate in $ per 1M tokens, its unit written: two decimals, three when it needs them ($0.075/1M).
const rateText = (r) => `$${Number(r.toFixed(3)) === Number(r.toFixed(2)) ? r.toFixed(2) : r.toFixed(3)}/1M`;
// An exact token count with thousands separators (162410 -> "162,410"); no toLocaleString, Herdr's runtime may lack it.
const tokensExact = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
// A model as its line reads: "gemini-4-neon" -> "neon"; any other name as it is.
const modelShort = (family) => family.replace(/^gemini-4-/, "");

// A spend total's models used on Google Cloud in its period (antigravity-payg.js costOf byFamily), one line each, most
// expensive first, then the unpriced ones by tokens: { kind: "spend-model", label, value, tooltip, ... } with the price
// in the tooltip (exact count × rate per 1M = dollars per kind of token, each with the location's factor).
function spendModelRows(usage, w) {
  const sp = usage.spend ?? {};
  const where = sp.location ?? "global";
  const used = Object.entries(w.byFamily ?? {}).filter(([, f]) => tokenTotal(f.tokens) > 0);
  used.sort(([, a], [, b]) => (a.usd == null) - (b.usd == null) || (a.usd != null ? b.usd - a.usd : tokenTotal(b.tokens) - tokenTotal(a.tokens)));
  return used.map(([family, f]) => {
    const t = f.tokens;
    const value = f.usd != null ? `$${f.usd.toFixed(2)}` : `${tokensShort(tokenTotal(t))} tok`;
    const part = (n, kind, rate) => `${tokensExact(n)} ${kind} × ${rateText(rate)} = $${((n * rate) / 1e6 * f.factor).toFixed(2)}`;
    const tooltip = f.rate
      ? [`${family} · ${w.label}: ${value}`, part(t.in, "in", f.rate.input), part(t.cached, "cached", f.rate.cachedInput), part(t.out, "out", f.rate.output),
        ...(f.factor !== 1 ? [`×${f.factor} outside global`] : []), `${where}, list prices ${PRICES_AS_OF}`].join(" · ")
      : `${family} · ${w.label}: ${value} · no rate for it · ${tokensShort(t.in)} in / ${tokensShort(t.cached)} cached / ${tokensShort(t.out)} out`;
    return { kind: "spend-model", label: modelShort(family), short: null, value, usage: value, detail: "", stale: Boolean(sp.stale),
      tooltip, percent: null, pace: null, reset: null };
  });
}

// One provider's reading -> rows { label, value, detail, stale, tooltip, percent, pace, usage, reset }. A row is drawn
// on one line (label, bar, usage, reset); `detail` (reset and age, in full) goes in the tooltip. `pace` (0..1, or null): how
// much of the window's time has passed, drawn as a tick on the bar (a bar past it is being used up too fast).
export function quotaRows(usage, nowMs, provider) {
  const age = formatAge(nowMs - usage.fetchedMs);
  const source = sourceOf(usage, provider);
  return usage.windows.map((w) => {
    if (w.kind === "spend") return spendRow(usage, w, nowMs, provider);
    const label = labelOf(w);
    const short = shortOf(w);
    // Past its reset time, an old reading's % no longer applies.
    if (isReset(w, nowMs)) {
      return { label, value: "reset", detail: `reset · ${age}`, stale: Boolean(usage.stale),
        tooltip: `${provider.title} · ${label}: reset since this reading · ${age} · source: ${source}`, percent: null, pace: null, usage: "reset", reset: null, short };
    }
    const pace = paceOf(w, nowMs);
    // No reset time and nothing used: the window hasn't started (Antigravity's 3p buckets before a 3p model is used).
    const detail = w.resetsMs != null ? `${formatReset(w.resetsMs, nowMs)} · ${age}` : w.usedPercent === 0 ? `not started · ${age}` : age;
    return {
      label,
      short,
      value: formatPercent(w.usedPercent),
      detail,
      stale: Boolean(usage.stale),
      tooltip: `${provider.title} · ${label}: ${formatPercent(w.usedPercent)} · ${detail}${pace == null ? "" : ` · ${Math.round(pace * 100)}% of the window has passed`} · source: ${source}`,
      usage: `${Math.round(w.usedPercent)}%`,
      reset: shortReset(w.resetsMs, nowMs),
      percent: w.usedPercent,
      pace,
    };
  });
}

// { [providerId]: reading | null } -> [{ id, title, agent, rows }] in PROVIDERS order, leaving out providers
// with nothing recorded.
export function quotaGroups(byId, nowMs) {
  return PROVIDERS
    .filter((p) => byId?.[p.id]?.windows?.length)
    .map((p) => ({ id: p.id, title: p.title, agent: p.agent, icon: p.icon ?? null, plan: planLabel(byId[p.id].plan), rows: withSections(byId[p.id], withModels(byId[p.id], quotaRows(byId[p.id], nowMs, p))) }));
}

// Each spend total followed by its line per model (quotaRows gives one row per window, in order).
const withModels = (reading, rows) => rows.flatMap((r, i) => (r.kind === "spend" ? [r, ...spendModelRows(reading, reading.windows[i])] : [r]));

// Antigravity with both plans used this month: a section line over the subscription's quota (named by its plan) and
// one over the Google Cloud spend. One part only: no section lines.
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
    ...spend,
  ];
}

// The bottom bar's quota warning: the highest finite used % across providers (rounded), fresh windows first, leaving
// out windows past their reset, with which limit it is ("Antigravity 5-hour") and when it resets (null when unknown). Null: no reading.
export function topQuota(byId, nowMs) {
  let best = null;
  for (const prov of PROVIDERS) {
    const r = byId?.[prov.id];
    for (const w of r?.windows ?? []) {
      if (!Number.isFinite(w.usedPercent) || isReset(w, nowMs)) continue;
      const stale = staleOf(r, w);
      // A fresh window wins over a stale one (the warning skips a stale top: an old reading mustn't hide a live one).
      if (!best || (best.stale && !stale) || (best.stale === stale && w.usedPercent > best.used)) {
        best = { used: w.usedPercent, stale, what: `${prov.title} ${labelOf(w)}`, resetsMs: Number.isFinite(w.resetsMs) ? w.resetsMs : null };
      }
    }
  }
  return best && { p: Math.round(best.used), stale: best.stale, what: best.what, resetsMs: best.resetsMs };
}

// Icon-rail badge: the highest finite used % (rounded) across readings, leaving out windows past their reset,
// stale when the reading it came from is. Null: nothing to show.
export function iconBadge(readings, nowMs) {
  let best = null;
  for (const r of readings ?? []) {
    for (const w of r?.windows ?? []) {
      if (!Number.isFinite(w.usedPercent) || isReset(w, nowMs)) continue;
      if (!best || w.usedPercent > best.p) best = { p: w.usedPercent, stale: staleOf(r, w) };
    }
  }
  return best ? { text: `${Math.round(best.p)}%`, stale: best.stale } : null;
}

export const barLevel = (p) => (p >= 90 ? "high" : p >= 70 ? "warn" : "ok");

// The Claude status-line self-check, shown while there's no Claude reading. state: statuslinePlan's state, or
// "no-claude" (no ~/.claude) / null (not checked yet). -> { text, tip, action } or null (nothing to say).
// "fed" with no reading: set up, waiting for Claude Code to run its status line (after its next reply).
// action: "setup" when the Set up button can fix it.
export function setupNotice(state, { busy = false, error = null } = {}) {
  if (error) return { text: "Claude: set up failed", tip: error, action: "setup" };
  if (busy) return { text: "Claude: setting up…", tip: "Writing ~/.claude/settings.json", action: null };
  switch (state) {
    case "missing": return { text: "Claude: status line not set up",
      tip: "Claude Code gives its usage limits only to a status line. Set up adds one that prints nothing.", action: "setup" };
    case "other": return { text: "Claude: status line doesn't feed Quotas",
      tip: "Set up puts herdr-dock's writer in front of your status line; it prints the same.", action: "setup" };
    case "complex": return { text: "Claude: add one line to your status line",
      tip: "Your status line is more than one command, so it's left alone. README: \"Where the quota and context numbers come from\".", action: null };
    case "fed": return { text: "Claude: waiting for Claude Code's next reply",
      tip: "The status line is set up. The limits arrive with the next reply in any Claude Code session (only on a Claude subscription). Nothing after a reply? Restart Claude Code.", action: null };
    case "invalid": return { text: "Claude: ~/.claude/settings.json isn't valid JSON", tip: "Fix the file; Quotas checks again.", action: null };
    default: return null;
  }
}

// The same self-check for Antigravity's status line (its agy CLI hands it the quota buckets). "no-claude" here means
// no ~/.gemini/antigravity-cli: Antigravity isn't used, nothing to say.
export function agySetupNotice(state, { busy = false, error = null } = {}) {
  if (error) return { text: "Antigravity: set up failed", tip: error, action: "setup" };
  if (busy) return { text: "Antigravity: setting up…", tip: "Writing ~/.gemini/antigravity-cli/settings.json", action: null };
  switch (state) {
    case "missing": return { text: "Antigravity: status line not set up",
      tip: "agy hands its quota only to a status line. Set up adds one that prints nothing.", action: "setup" };
    case "other": return { text: "Antigravity: status line doesn't feed Quotas",
      tip: "Set up puts herdr-dock's writer in front of your status line; it prints the same.", action: "setup" };
    case "complex": return { text: "Antigravity: add one line to your status line",
      tip: "Your status line is more than one command, so it's left alone.", action: null };
    case "fed": return { text: "Antigravity: waiting for an Antigravity session",
      tip: "The status line is set up. The limits arrive while an agy session runs.", action: null };
    case "invalid": return { text: "Antigravity: ~/.gemini/antigravity-cli/settings.json isn't valid JSON", tip: "Fix the file; Quotas checks again.", action: null };
    default: return null;
  }
}

// ---- The bottom-bar strip (dock-limits) ----

// A reading as plain JSON for shared state (dock.quotas.readings): what Quotas shows, without its session map.
export function publishable(reading) {
  if (!reading) return null;
  const { source = null, plan = null, fetchedMs, stale, windows, quotaPlan, mode, spend } = reading;
  const out = { source, plan, fetchedMs, stale: Boolean(stale), windows: (windows ?? []).map((w) => ({ ...w })) };
  // Antigravity: the plan in use, the subscription's name, the spend part's age (the strip draws the same rows).
  if (mode !== undefined) Object.assign(out, { mode, quotaPlan: quotaPlan ?? null });
  if (spend) out.spend = { ...spend };
  return out;
}

// quotaGroups -> the strip's items per provider: [{ id, title, agent, plan, items: [{ short, usage, reset, percent,
// pace, level, stale, tooltip }] }]. The time to reset shows only from amber up (it's when it matters).
export function stripItems(groups) {
  return (groups ?? []).map((g) => ({
    id: g.id, title: g.title, agent: g.agent, icon: g.icon ?? null, plan: g.plan ?? null,
    items: g.rows.filter((r) => r.kind !== "section" && r.kind !== "spend-model").map((r) => {
      const level = r.percent == null ? "ok" : barLevel(r.percent);
      return { kind: r.kind ?? null, short: r.short, usage: r.usage, reset: level === "ok" ? null : r.reset ?? null, percent: r.percent, pace: r.pace, level, stale: r.stale, tooltip: r.tooltip };
    }),
  }));
}

// Antigravity on a Google Cloud project before its first sum (herdr-agy-usage.mjs): a line saying why the group isn't
// there yet, or that the sum failed. -> { text, tip } or null.
export function agyCloudNotice({ cloud, hasUsage, error }) {
  if (!cloud || hasUsage) return null;
  if (error) return { text: "Antigravity: couldn't add up the transcripts", tip: `mods/dock-quotas/herdr-agy-usage.mjs: ${error}. Quotas tries again every minute.` };
  return { text: "Antigravity: adding up this month's transcripts…", tip: "agy bills a Google Cloud project: Quotas shows the estimated spend from its transcripts once they are added up." };
}
