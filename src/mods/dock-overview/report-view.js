// What Overview's quota report shows (pure; no host imports: node --test runs it). Its inputs: Quotas' shared
// dock.quotas.agyReport (quota-report.js reportShare) and dock.quotas.readings, and the page's selection
// sel = { month: "YYYY-MM" or null (follow the current month), mode: "month" | "day", day: "YYYY-MM-DD" or null
// (today in the current month, else the month's last day with spend) }. Beside the $, the focus period's tokens on
// both plans (quota-report.js periodTokens).
import { dayLabel, dayReport, limitText, modelOrder, monthLabel, monthReport, monthsWithUse, periodTokens } from "../../shared/quota-report.js";
import { quotaGroups, stripItems } from "../dock-quotas/view.js";
import { SPEND_IDLE_STALE_MS } from "../../shared/antigravity-payg.js";

const pad = (n) => String(n).padStart(2, "0");
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const currentMonth = (nowMs) => dayOf(new Date(nowMs)).slice(0, 7);
const money = (usd) => `$${usd.toFixed(2)}`;

export const defaultSel = () => ({ month: null, mode: "month", day: null });

// "gemini-4-neon" -> "neon"; any other name as it is. A token count, short: 1.9M, 162k, 40.
export const shortModel = (family) => family.replace(/^gemini-4-/, "");
export const tokenText = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

// A day column's tooltip: its $ and each model's (an unpriced one's tokens), then its tokens on both plans; a day with
// tokens but no Google Cloud spend says so.
export function columnTip(col, tokens) {
  const head = dayLabel(col.day);
  if (col.models.length) {
    const models = col.models.map((x) => `${shortModel(x.family)} ${x.usd != null ? money(x.usd) : `${tokenText(x.tokens)} tok`}`);
    return [head, money(col.usd), ...models, `${tokenText(tokens)} tokens`].join(" · ");
  }
  return tokens > 0 ? `${head} · no Google Cloud spend · ${tokenText(tokens)} tokens` : `${head} · nothing`;
}

// The day Day mode shows when none was picked: today in the current month, else the month's last day with spend, else
// its last day with any tokens (a month on the subscription only), else its last day.
function dayFor(month, days, nowMs) {
  if (month === currentMonth(nowMs)) return dayOf(new Date(nowMs));
  const inMonth = Object.keys(days ?? {}).filter((d) => d.startsWith(month)).sort();
  const withSpend = inMonth.filter((d) => Object.keys(days[d]?.cloud ?? {}).length);
  if (withSpend.length) return withSpend[withSpend.length - 1];
  const used = inMonth.filter((d) => periodTokens(days, [d]).total > 0);
  if (used.length) return used[used.length - 1];
  const [y, m] = month.split("-").map(Number);
  return `${month}-${pad(new Date(y, m, 0).getDate())}`;
}

// ‹ (dir -1, older) or › (dir 1, newer) among `months` (newest first); the whole month. Landing on the current month
// follows it again; nothing that way: sel unchanged. A picked month no longer in the list (it left the 13 months):
// back to the current month.
export function stepMonth(sel, months, dir, nowMs) {
  const shown = sel.month ?? currentMonth(nowMs);
  const i = months.indexOf(shown);
  if (i < 0) return { month: null, mode: "month", day: null };
  const next = months[i - dir];
  if (next === undefined) return sel;
  return { month: next === currentMonth(nowMs) ? null : next, mode: "month", day: null };
}

// A day column clicked: that day, in Day mode.
export const columnSel = (sel, day) => ({ month: sel.month, mode: "day", day });

// Claude and Codex: one line each, their windows' short labels and %.
function otherLines(readings, nowMs) {
  return stripItems(quotaGroups({ claude: readings?.claude ?? null, codex: readings?.codex ?? null }, nowMs))
    .map((g) => ({ id: g.id, title: g.title, items: g.items, text: g.items.map((i) => `${i.short} ${i.usage}`).join(" · ") }));
}

// -> { others, agy: null (no share) | { months, canOlder, canNewer (a month that way), month, day, focus: { label, usd, models }, order, limit: { usd, text },
// pace (0..1 or null), empty, tokens: { label, in, cached, out, total, rows, empty }, dayTokens (each column's tokens,
// both plans), stale, asOf ("HH:MM" of the sums), fetchedMs, problem } }.
// months: those with any Antigravity use (either plan), newest first, the current month always in.
export function reportView(share, readings, sel, nowMs) {
  const others = otherLines(readings, nowMs);
  if (!share?.days) return { others, agy: null };
  const { days, rates, location, budgetUsd } = share;
  const cur = currentMonth(nowMs);
  const months = [...new Set([cur, ...monthsWithUse(days)])].sort().reverse();
  const shown = sel.month ?? cur;
  const month = monthReport(days, shown, rates, location, budgetUsd, nowMs);
  // A picked day outside the month shown (the followed month moved on) gives way to that month's own day.
  const picked = sel.day && sel.day.startsWith(shown) ? sel.day : null;
  const day = sel.mode === "day" ? dayReport(days, picked ?? dayFor(shown, days, nowMs), rates, location) : null;
  const focus = day ? { label: day.label, usd: day.usd, models: day.models } : { label: month.label, usd: month.usd, models: month.models };
  const limit = budgetUsd ? { usd: budgetUsd, text: `${money(month.usd)} of ${limitText(budgetUsd)}` } : { usd: null, text: "Set a monthly limit" };
  const empty = month.models.length ? null : `No Google Cloud spend in ${monthLabel(shown)}`;
  const used = periodTokens(days, day ? [day.day] : month.columns.map((c) => c.day));
  const tokens = { label: focus.label, ...used, empty: used.total ? null : `No Antigravity tokens in ${focus.label}` };
  const dayTokens = month.columns.map((c) => periodTokens(days, [c.day]).total);
  // The limit bar's pace tick: how much of the current month has passed (local time); none for another month.
  const [y, m] = shown.split("-").map(Number);
  const from = new Date(y, m - 1, 1).getTime(), to = new Date(y, m, 1).getTime();
  const pace = month.current ? (nowMs - from) / (to - from) : null;
  // Quotas sums at least every 10 minutes while it has Google Cloud spend to show: older sums are stale (as Quotas
  // marks its own rows), and the report says from when.
  const at = new Date(share.fetchedMs);
  const asOf = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const stale = nowMs - share.fetchedMs > SPEND_IDLE_STALE_MS;
  const i = months.indexOf(shown);
  const canOlder = i >= 0 && i < months.length - 1;
  const canNewer = i > 0;
  return { others, agy: { months, canOlder, canNewer, month, day, focus, order: modelOrder(days, rates, location), limit, pace, empty, tokens, dayTokens, stale, asOf, fetchedMs: share.fetchedMs, problem: share.problem ?? null } };
}

// Overview's report commands (herdr-app do dock-overview.<name>; keys.json can bind them) -> { sel } (the new
// selection), { edit: true | false } (open or close the limit field), or null (not one of them): report-older,
// report-newer, report-month, report-day, report-col-<day of the month shown>, report-edit-limit, report-cancel-limit,
// and report-limit-<amount> -> { limit: "<amount>" } (fill the limit field with it and save, as Enter does).
export function reportCommand(sel, cmd, months, nowMs) {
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
  return { sel: columnSel(sel, `${month}-${pad(n)}`) };
}
