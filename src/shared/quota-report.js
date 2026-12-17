// Overview's quota report (pure; no host imports, node --test runs it): Antigravity's estimated Google Cloud spend by
// month, day and model, from the agy usage helper's per-day sums (herdr-agy-usage.mjs `days`), priced with costOf.
// Only the "cloud" side counts: turns on the subscription are not billed. Every amount is an estimate.
import { costOf } from "./antigravity-payg.js";

export const REPORT_THRESHOLDS = [80, 100];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tokenTotal = (t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0);

// The cloud tokens of the given days, summed by family.
function cloudTokens(days, dayKeys) {
  const out = {};
  for (const key of dayKeys) {
    for (const [family, t] of Object.entries(days?.[key]?.cloud ?? {})) {
      const into = (out[family] ??= { in: 0, cached: 0, out: 0 });
      into.in += Number(t?.in) || 0; into.cached += Number(t?.cached) || 0; into.out += Number(t?.out) || 0;
    }
  }
  return out;
}

// The given days' spend: { usd (priced models only, 0 when none), models: [{ family, usd (null: no rate), tokens }] },
// priced models by $ (most first), then unpriced ones by tokens. Models with no tokens are left out.
export function periodSpend(days, dayKeys, rates, location) {
  const c = costOf(cloudTokens(days, dayKeys), rates, location);
  const models = Object.entries(c.byFamily)
    .map(([family, f]) => ({ family, usd: f.usd, tokens: tokenTotal(f.tokens) }))
    .filter((m) => m.tokens > 0)
    .sort((a, b) => (a.usd == null) - (b.usd == null) || (a.usd != null ? b.usd - a.usd : b.tokens - a.tokens));
  return { usd: c.usd ?? 0, models };
}

// "2026-12" -> "Dec 2026"; "2026-12-17" -> "17 Dec".
export const monthLabel = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const dayLabel = (day) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

// A month ("YYYY-MM"): a column per calendar day, its total and models, the limit's % (null without a limit) and, for
// the current month only, the month-end pace (spend so far ÷ days elapsed, today included, × days in the month).
export function monthReport(days, month, rates, location, budgetUsd, nowMs) {
  const [y, m] = month.split("-").map(Number);
  const daysIn = new Date(y, m, 0).getDate();
  const keys = Array.from({ length: daysIn }, (_, i) => `${month}-${pad(i + 1)}`);
  const columns = keys.map((day, i) => ({ day, n: i + 1, ...periodSpend(days, [day], rates, location) }));
  const total = periodSpend(days, keys, rates, location);
  const today = dayOf(new Date(nowMs));
  const current = today.startsWith(month);
  const elapsed = current ? Number(today.slice(8, 10)) : null;
  return {
    month, label: monthLabel(month), current, columns, usd: total.usd, models: total.models,
    budgetUsd: budgetUsd ?? null,
    usedPercent: budgetUsd ? (total.usd / budgetUsd) * 100 : null,
    paceUsd: current ? (total.usd / elapsed) * daysIn : null,
  };
}

// One day ("YYYY-MM-DD"): its total and models.
export function dayReport(days, day, rates, location) {
  return { day, label: dayLabel(day), ...periodSpend(days, [day], rates, location) };
}

// The months ("YYYY-MM") with any Google Cloud tokens, newest first.
export function monthsWithSpend(days) {
  const months = new Set();
  for (const [day, sides] of Object.entries(days ?? {})) {
    if (Object.values(sides?.cloud ?? {}).some((t) => tokenTotal(t) > 0)) months.add(day.slice(0, 7));
  }
  return [...months].sort().reverse();
}

// Every model ever used on Google Cloud, by total $ over all days (unpriced last, by tokens): a model's place here is
// its colour, the same in every month and day.
export function modelOrder(days, rates, location) {
  return periodSpend(days, Object.keys(days ?? {}), rates, location).models.map((m) => m.family);
}

// What Quotas shares for the report (shared dock.quotas.agyReport): the helper's days and the rates file's settings.
export function reportShare(usage, settings, location) {
  return { days: usage.days, rates: settings.rates, budgetUsd: settings.budgetUsd ?? null, location: location ?? null, fetchedMs: usage.fetchedMs, problem: settings.problem ?? null };
}
