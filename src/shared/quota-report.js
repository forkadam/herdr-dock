// Overview's quota report (pure; no host imports, node --test runs it): Antigravity's estimated Google Cloud spend by
// month, day and model, from the agy usage helper's per-day sums (herdr-agy-usage.mjs `days`), priced with costOf.
// Only the "cloud" side counts for $: turns on the subscription are not billed. Every amount is an estimate. The
// tokens (periodTokens) count both sides.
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

// A token count as the helper wrote it: junk and negatives are 0.
const count = (v) => Math.max(0, Number(v) || 0);

// A period's tokens on both plans: { in, cached, out, total, rows: [{ family, plan: "cloud" | "other", in, cached, out,
// tokens, share (of total) }] }, rows with tokens only, most first (ties: by family, then cloud before other).
export function periodTokens(days, dayKeys) {
  const rows = new Map();
  for (const key of dayKeys) {
    for (const plan of ["cloud", "other"]) {
      for (const [family, t] of Object.entries(days?.[key]?.[plan] ?? {})) {
        const r = rows.get(`${plan}\u0000${family}`) ?? { family, plan, in: 0, cached: 0, out: 0, tokens: 0, share: 0 };
        r.in += count(t?.in); r.cached += count(t?.cached); r.out += count(t?.out);
        rows.set(`${plan}\u0000${family}`, r);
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

// The months ("YYYY-MM") with any tokens on either plan, newest first.
export function monthsWithUse(days) {
  return [...new Set(Object.keys(days ?? {}).filter((d) => periodTokens(days, [d]).total > 0).map((d) => d.slice(0, 7)))].sort().reverse();
}

// The months ("YYYY-MM") with any Google Cloud tokens, newest first.
export function monthsWithSpend(days) {
  const months = new Set();
  for (const [day, sides] of Object.entries(days ?? {})) {
    if (Object.values(sides?.cloud ?? {}).some((t) => tokenTotal(t) > 0)) months.add(day.slice(0, 7));
  }
  return [...months].sort().reverse();
}

// Every model ever used on Google Cloud, by total $ over all days (unpriced last, by tokens), then those used only on
// the subscription, by tokens: a model's place here is its colour, the same in every month and day.
export function modelOrder(days, rates, location) {
  const keys = Object.keys(days ?? {});
  const cloud = periodSpend(days, keys, rates, location).models.map((m) => m.family);
  const rest = periodTokens(days, keys).rows.filter((r) => r.plan === "other" && !cloud.includes(r.family)).map((r) => r.family);
  return [...cloud, ...new Set(rest)];
}

// What Quotas shares for the report (shared dock.quotas.agyReport): the helper's days (both sides, numbers only: $
// prices the Google Cloud side, the tokens count both) and the rates file's settings.
export function reportShare(usage, settings, location) {
  const days = Object.fromEntries(Object.entries(usage.days ?? {}).map(([d, sides]) => [d, { cloud: sides?.cloud ?? {}, other: sides?.other ?? {} }]));
  return { days, rates: settings.rates, budgetUsd: settings.budgetUsd ?? null, location: location ?? null, fetchedMs: usage.fetchedMs, problem: settings.problem ?? null };
}

// A share unchanged but for its time is sent again only this often (every setShared redraws every mod), which keeps
// the report's "stale" check (25 minutes) honest.
export const REPORT_SHARE_REFRESH_MS = 5 * 60e3;

// Whether to send `share` now, given the last one sent (null: none) -> { due, last } (last: what to remember if sent).
export function shareDue(last, share, nowMs) {
  const { fetchedMs, ...rest } = share;
  const text = JSON.stringify(rest);
  const due = !last || last.text !== text || nowMs - last.at >= REPORT_SHARE_REFRESH_MS;
  return { due, last: due ? { text, at: nowMs } : last };
}

// ---- the monthly limit (antigravity.json's monthlyBudgetUsd) and its alerts ----

// What the limit field takes: "300", "$300", " 300.50 " -> the amount; anything else (junk, 0, negative, empty) -> null.
export function parseLimit(input) {
  const m = /^\s*\$?\s*(\d+(?:\.\d+)?)\s*$/.exec(String(input ?? ""));
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

// antigravity.json's text (null: no file) with monthlyBudgetUsd set, every other key kept -> { text }; a file that isn't
// a JSON object -> { error } (left alone: it may hold rates).
export function withLimit(text, usd) {
  let d = {};
  if (text != null) {
    try { d = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { d = null; }
    if (d === null || typeof d !== "object" || Array.isArray(d)) return { error: "antigravity.json isn't valid JSON; fix it before setting a limit" };
  }
  return { text: JSON.stringify({ ...d, monthlyBudgetUsd: usd }, null, 2) + "\n" };
}

// The month's spend against the limit -> { fire: the highest threshold newly crossed (or null), state }. state =
// { month, budgetUsd, fired }: what was already announced; a new month or a changed limit starts again. No limit:
// nothing fires and the state stays.
export function budgetAlerts(state, month, usd, budgetUsd) {
  if (!budgetUsd) return { fire: null, state };
  const same = state?.month === month && state?.budgetUsd === budgetUsd;
  const fired = same ? [...(state.fired ?? [])] : [];
  const pct = (usd / budgetUsd) * 100;
  const crossed = REPORT_THRESHOLDS.filter((t) => pct >= t && !fired.includes(t));
  const next = { month, budgetUsd, fired: [...fired, ...crossed].sort((a, b) => a - b) };
  return { fire: crossed.length ? crossed[crossed.length - 1] : null, state: next };
}

// "$300" for a whole amount, "$250.50" otherwise.
export const limitText = (usd) => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;

// The toast for a threshold: { title, body, level }.
export function alertToast(threshold, usd, budgetUsd) {
  const title = threshold >= 100 ? `Antigravity reached ${limitText(budgetUsd)}` : `Antigravity at ${threshold}% of ${limitText(budgetUsd)}`;
  return { title, body: `Estimated $${usd.toFixed(2)} of ${limitText(budgetUsd)} this month on Google Cloud`, level: threshold >= 100 ? "error" : "warning" };
}

// ---- the pie (an SVG file Overview writes and shows with image(...): the kit draws no arcs) ----

// A period's models -> the pie's slices [{ family, share, color }]: priced models with $ only, shares summing to 1.
export function pieSlices(models, colorOf) {
  const priced = (models ?? []).filter((m) => m.usd != null && m.usd > 0);
  const total = priced.reduce((s, m) => s + m.usd, 0);
  return priced.map((m) => ({ family: m.family, share: m.usd / total, color: colorOf(m.family) }));
}

// The slices as an SVG `size` px square: from 12 o'clock clockwise, a 1 px line in `background` between slices; one
// slice is a full circle, none draws nothing.
export function pieSvg(slices, size, background) {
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
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${shapes.join("")}</svg>\n`;
}

// The pie's file key: 8 hex chars (FNV-1a) over its size, the background between slices, and each slice's colour and
// share to 0.001.
export function pieKey(slices, size, background = "") {
  const text = [size, background, ...slices.map((s) => `${s.color}:${s.share.toFixed(3)}`)].join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// A pie shown for days on end is written again daily, so the helper's 7-day tidy (by file age) never takes one in use.
export const PIE_REWRITE_MS = 86400e3;
export const pieNeedsWrite = (writtenMs, nowMs) => writtenMs == null || nowMs - writtenMs > PIE_REWRITE_MS;

// After a sum: the alert state file's text (null: none) and this month's spend -> { write: the new state's text, or null
// when nothing changed; fire: the threshold to toast, or null }. An unreadable state starts again.
export function alertStep(beforeText, month, usd, budgetUsd) {
  if (!budgetUsd) return { write: null, fire: null }; // no limit: nothing to watch, nothing written
  let state = null;
  try { state = beforeText ? JSON.parse(beforeText) : null; } catch { state = null; }
  const r = budgetAlerts(state ?? { month: null, budgetUsd: null, fired: [] }, month, usd, budgetUsd);
  if (JSON.stringify(r.state) === JSON.stringify(state)) return { write: null, fire: null };
  return { write: JSON.stringify(r.state) + "\n", fire: r.fire };
}

// Saving the limit: read antigravity.json, set it (withLimit), write it with the text read as expected; a write that
// fails (the file changed under us) is read and tried once more. -> { error: null | why }.
export async function saveLimitWith(read, write, usd) {
  let error = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = await read();
    const next = withLimit(before, usd);
    if (next.error) return { error: next.error };
    try { await write(next.text, before); return { error: null }; } catch (e) { error = `Couldn't save: ${String(e?.message ?? e).slice(0, 120)}`; }
  }
  return { error };
}
