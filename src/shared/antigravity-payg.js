// Antigravity billed to a Google Cloud project (Vertex AI, per token): the estimated spend Quotas shows in place of a
// quota (pure; bundled into dock-quotas). The token sums come from herdr-agy-usage.mjs (agy's local transcripts);
// this prices them at Vertex AI's list prices and makes the two rows, today and this month. Every amount is an
// estimate, never a billed amount.

// Standard tier, Global endpoint, USD per 1M tokens, from cloud.google.com/vertex-ai/generative-ai/pricing (read on
// PRICES_AS_OF). Output covers "response and reasoning". Overridden per PC in <app home>/herdr-dock/antigravity.json.
export const PRICES_AS_OF = "2026-12-16";
export const DEFAULT_RATES = {
  "gemini-4-neon": { input: 3, cachedInput: 0.15, output: 15 },
  "gemini-4-hydrogen": { input: 1.5, cachedInput: 0.075, output: 7.5 },
  "gemini-4-carbon": { input: 4, cachedInput: 0.2, output: 20 },
  "gemini-4-argon": { input: 4, cachedInput: 0.2, output: 20 },
};
// Any endpoint but "global" costs this much more.
export const NON_GLOBAL_FACTOR = 1.1;
// The helper runs about once a minute while agy is in the cloud mode: a sum older than this is marked stale.
export const SPEND_STALE_MS = 10 * 60e3;
// Back on the subscription Quotas sums every 10 minutes (only the day and month roll over): stale after two missed sums.
export const SPEND_IDLE_STALE_MS = 25 * 60e3;
// How often Quotas sums the transcripts (herdr-agy-usage.mjs): every minute while agy bills a Google Cloud project and
// has reported since the last sum; else every 10 minutes (on the subscription, or idle: only the day and month roll over).
export const AGY_USAGE_EVERY_MS = 60e3;
export const AGY_USAGE_IDLE_MS = 10 * 60e3;
export function agyUsageEveryMs(reading, usage) {
  const busy = reading?.mode === "cloud" && (!usage || (reading.lastEventMs ?? Infinity) > usage.fetchedMs);
  return busy ? AGY_USAGE_EVERY_MS : AGY_USAGE_IDLE_MS;
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// A rate in USD per 1M tokens: input and output above 0 (a 0 would hide real spend), a cache read 0 or more.
const isRate = (v, min0 = false) => typeof v === "number" && Number.isFinite(v) && (min0 ? v >= 0 : v > 0);
const validRates = (r) => isObj(r) && isRate(r.input) && isRate(r.output) && isRate(r.cachedInput, true);

// "gemini-4-neon-high" -> "gemini-4-neon": the effort levels share one price.
export const familyOf = (model) => String(model ?? "").replace(/-(low|medium|high|xhigh|extra)$/, "");

// antigravity.json's text (null: no file) -> { rates, budgetUsd, problem }. Each family given with three valid rates
// replaces the built-in one; anything else keeps the built-in rates, and `problem` says what was wrong.
export function readRateSettings(text) {
  const out = { rates: DEFAULT_RATES, budgetUsd: null, problem: null };
  if (text == null) return out;
  let d;
  try { d = JSON.parse(String(text).replace(/^﻿/, "")); } catch (e) { return { ...out, problem: `antigravity.json isn't valid JSON (${e.message}); using the built-in rates` }; }
  if (!isObj(d)) return { ...out, problem: "antigravity.json isn't a JSON object; using the built-in rates" };
  const problems = [];
  const rates = { ...DEFAULT_RATES };
  if (isObj(d.rates)) {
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

// Token sums by family ({ [family]: { in, cached, out } }) -> { usd, unpriced, unpricedTokens, tokens, byFamily }. usd: the
// priced families only, or null when none has a rate (never 0 for tokens nobody priced); unpricedTokens: { family: total };
// byFamily: { family: { usd (null: no rate), tokens, rate (null: none), factor } }, for Quotas' line per model.
export function costOf(tok, rates, location) {
  const factor = location && location !== "global" ? NON_GLOBAL_FACTOR : 1;
  const tokens = { in: 0, cached: 0, out: 0 };
  const unpriced = [];
  const unpricedTokens = {};
  const byFamily = {};
  let usd = null;
  for (const [family, t] of Object.entries(tok ?? {})) {
    const n = { in: Number(t?.in) || 0, cached: Number(t?.cached) || 0, out: Number(t?.out) || 0 };
    tokens.in += n.in; tokens.cached += n.cached; tokens.out += n.out;
    const r = rates?.[family];
    if (!r) { unpriced.push(family); unpricedTokens[family] = n.in + n.cached + n.out; byFamily[family] = { usd: null, tokens: n, rate: null, factor }; continue; }
    const cost = ((n.in * r.input + n.cached * r.cachedInput + n.out * r.output) / 1e6) * factor;
    byFamily[family] = { usd: cost, tokens: n, rate: r, factor };
    usd = (usd ?? 0) + cost;
  }
  return { usd, unpriced, unpricedTokens, tokens, byFamily };
}

// The helper's output (its last line) -> the usage, or null (failed, junk, or no sums).
export function parseAgyUsageOutput(stdout) {
  let d;
  try { d = JSON.parse(String(stdout ?? "").trim().split("\n").pop()); } catch { return null; }
  if (!isObj(d) || d.ok !== true) return null;
  const sums = (s) => isObj(s) && isObj(s.today) && isObj(s.month);
  if (!sums(d.cloud) || !sums(d.other) || !isObj(d.days)) return null;
  if (![d.fetchedMs, d.monthStartsMs, d.todayEndsMs, d.monthEndsMs].every(Number.isFinite)) return null;
  return d;
}

// The two rows: today and this month, each { kind: "spend", label, short, usd, tokens, unpriced, other, usedPercent,
// resetsMs, ... }. `other` prices the turns not attributed to the cloud mode. The month has a % only with a budget.
export function spendWindows(usage, settings, location, nowMs) {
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
  if (budget && month.usd != null) month.usedPercent = (month.usd / budget) * 100;
  return [today, month];
}

// Antigravity's reading (parseAgyCache) with this month's estimated Google Cloud spend after its quota windows, while
// on a Google Cloud project or when this month has cloud spend (after switching back to the subscription). spend: that
// part's own age, staleness, location and rates problem; the reading's plan, fetchedMs and stale stay its quota's.
export function withSpend(reading, usage, settings, nowMs) {
  const cloud = reading?.mode === "cloud";
  // Sums from a month that has ended say nothing about this one (the next sum may have failed).
  const used = nowMs < usage?.monthEndsMs && Object.values(usage?.cloud?.month ?? {}).some((t) => (t?.in ?? 0) + (t?.cached ?? 0) + (t?.out ?? 0) > 0);
  if (!cloud && !used) return reading;
  return {
    ...reading,
    windows: [...(reading?.windows ?? []), ...spendWindows(usage, settings, reading?.location ?? null, nowMs)],
    spend: { fetchedMs: usage.fetchedMs, stale: nowMs - usage.fetchedMs > (agyUsageEveryMs(reading, usage) === AGY_USAGE_EVERY_MS ? SPEND_STALE_MS : SPEND_IDLE_STALE_MS), location: reading?.location ?? null, ratesProblem: settings?.problem ?? null },
  };
}
