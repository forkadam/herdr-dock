// src/mods/dock-overview/report-view.js: what Overview's quota report shows (pure), from Quotas' shared
// dock.quotas.agyReport and dock.quotas.readings and the page's selection.
process.env.TZ = "Asia/Taipei";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RATES } from "../src/shared/antigravity-payg.js";
import { columnSel, columnTip, defaultSel, reportCommand, reportView, stepMonth } from "../src/mods/dock-overview/report-view.js";

const NOW = Date.parse("2026-12-17T02:00:00Z"); // 17 Dec, Taipei
const JAN1 = Date.parse("2026-12-31T16:30:00Z"); // 1 Jan 2027, Taipei
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const T = (i, c, o) => ({ in: i, cached: c, out: o });
const DAYS = {
  "2026-12-01": { cloud: { "gemini-4-neon": T(1e6, 0, 0) }, other: {} },
  "2026-12-17": { cloud: { "gemini-4-neon": T(0, 0, 1e6) }, other: {} },
  "2026-11-05": { cloud: { "gemini-4-hydrogen": T(2e6, 0, 0) }, other: {} },
  "2026-11-09": { cloud: { "gemini-4-hydrogen": T(1e6, 0, 0) }, other: {} },
};
const share = (over = {}) => ({ days: DAYS, rates: DEFAULT_RATES, budgetUsd: 300, location: "global", fetchedMs: NOW, problem: null, ...over });
const READINGS = { claude: { source: "cli", plan: "team", fetchedMs: NOW, stale: false, windows: [
  { kind: "five_hour", usedPercent: 42, resetsMs: NOW + 3600e3, durationMs: 5 * 3600e3 },
  { kind: "weekly", usedPercent: 18, resetsMs: NOW + 2 * 86400e3, durationMs: 7 * 86400e3 }] } };

test("defaultSel: follows the current month, whole month", () => {
  assert.deepEqual(defaultSel(), { month: null, mode: "month", day: null });
});

test("reportView: the current month by default, today for Day", () => {
  const v = reportView(share(), READINGS, defaultSel(), NOW);
  assert.equal(v.agy.month.month, "2026-12");
  assert.deepEqual(v.agy.months, ["2026-12", "2026-11"]);
  assert.equal(v.agy.focus.label, "Dec 2026");
  close(v.agy.focus.usd, 18);
  const d = reportView(share(), READINGS, { month: null, mode: "day", day: null }, NOW);
  assert.equal(d.agy.day.day, "2026-12-17");
  assert.equal(d.agy.focus.label, "17 Dec");
  close(d.agy.focus.usd, 15);
});

test("reportView: past midnight on the 31st the followed month moves on; a picked month stays", () => {
  const followed = reportView(share(), READINGS, defaultSel(), JAN1);
  assert.equal(followed.agy.month.month, "2027-01");
  assert.equal(followed.agy.empty, "No Google Cloud spend in Jan 2027");
  assert.deepEqual(followed.agy.months, ["2027-01", "2026-12", "2026-11"]);
  const picked = reportView(share(), READINGS, { month: "2026-12", mode: "month", day: null }, JAN1);
  assert.deepEqual([picked.agy.month.month, picked.agy.month.current, picked.agy.empty], ["2026-12", false, null]);
});

test("reportView: Day in a past month defaults to its last day with spend", () => {
  const v = reportView(share(), READINGS, { month: "2026-11", mode: "day", day: null }, NOW);
  assert.equal(v.agy.day.day, "2026-11-09");
});

test("stepMonth: only to months in the list; back to the current month follows it again", () => {
  const months = ["2026-12", "2026-11"];
  const older = stepMonth(defaultSel(), months, -1, NOW);
  assert.deepEqual(older, { month: "2026-11", mode: "month", day: null });
  assert.equal(stepMonth(older, months, -1, NOW), older); // no older month
  assert.deepEqual(stepMonth(older, months, 1, NOW), { month: null, mode: "month", day: null });
  assert.deepEqual(stepMonth(defaultSel(), months, 1, NOW), defaultSel()); // nothing newer
});

test("columnSel: a column picks its day", () => {
  assert.deepEqual(columnSel({ month: null, mode: "month", day: null }, "2026-12-05", NOW), { month: null, mode: "day", day: "2026-12-05" });
  assert.deepEqual(columnSel({ month: "2026-11", mode: "month", day: null }, "2026-11-05", NOW), { month: "2026-11", mode: "day", day: "2026-11-05" });
});

test("reportView: the limit line, and no limit", () => {
  assert.equal(reportView(share(), READINGS, defaultSel(), NOW).agy.limit.text, "$18.00 of $300");
  const none = reportView(share({ budgetUsd: null }), READINGS, defaultSel(), NOW).agy.limit;
  assert.deepEqual(none, { usd: null, text: "Set a monthly limit" });
});

test("reportView: Claude and Codex as one line each; no share → no Antigravity part", () => {
  const v = reportView(null, READINGS, defaultSel(), NOW);
  assert.equal(v.agy, null);
  assert.deepEqual(v.others.map((o) => [o.id, o.title, o.text]), [["claude", "Claude", "5h 42% · wk 18%"]]);
});

test("reportView: each model's colour index follows its rank over all days", () => {
  const v = reportView(share(), READINGS, { month: "2026-11", mode: "month", day: null }, NOW);
  assert.deepEqual(v.agy.order, ["gemini-4-neon", "gemini-4-hydrogen"]);
});

test("reportView: the limit bar's pace tick is how much of the current month has passed; none for a past month", () => {
  const v = reportView(share(), READINGS, defaultSel(), NOW);
  const start = Date.parse("2026-11-30T16:00:00Z"), end = Date.parse("2026-12-31T16:00:00Z");
  close(v.agy.pace, (NOW - start) / (end - start));
  assert.equal(reportView(share(), READINGS, { month: "2026-11", mode: "month", day: null }, NOW).agy.pace, null);
});

test("reportCommand: herdr-app do dock-overview.report-<…> moves the selection; others are not report commands", () => {
  const months = ["2026-12", "2026-11"];
  const sel = defaultSel();
  assert.deepEqual(reportCommand(sel, "report-older", months, NOW), { sel: { month: "2026-11", mode: "month", day: null } });
  assert.deepEqual(reportCommand(sel, "report-day", months, NOW), { sel: { month: null, mode: "day", day: null } });
  assert.deepEqual(reportCommand({ month: null, mode: "day", day: "2026-12-05" }, "report-month", months, NOW), { sel: defaultSel() });
  assert.deepEqual(reportCommand(sel, "report-col-5", months, NOW), { sel: { month: null, mode: "day", day: "2026-12-05" } });
  assert.deepEqual(reportCommand({ month: "2026-11", mode: "month", day: null }, "report-col-30", months, NOW), { sel: { month: "2026-11", mode: "day", day: "2026-11-30" } });
  assert.equal(reportCommand(sel, "report-col-32", months, NOW), null);
  assert.deepEqual(reportCommand(sel, "report-edit-limit", months, NOW), { edit: true });
  assert.deepEqual(reportCommand(sel, "report-cancel-limit", months, NOW), { edit: false });
  assert.deepEqual(reportCommand(sel, "report-limit-300", months, NOW), { limit: "300" });
  assert.deepEqual(reportCommand(sel, "report-limit-250.5", months, NOW), { limit: "250.5" });
  assert.equal(reportCommand(sel, "something-else", months, NOW), null);
});

test("reportView: sums older than 25 minutes are marked stale with their time", () => {
  const fresh = reportView(share({ fetchedMs: NOW - 24 * 60e3 }), READINGS, defaultSel(), NOW).agy;
  assert.deepEqual([fresh.stale, fresh.asOf], [false, "09:36"]);
  const old = reportView(share({ fetchedMs: NOW - 26 * 60e3 }), READINGS, defaultSel(), NOW).agy;
  assert.deepEqual([old.stale, old.asOf], [true, "09:34"]);
});

test("reportView: a day picked in the followed month doesn't outlive it (new month: its own day)", () => {
  const v = reportView(share(), READINGS, { month: null, mode: "day", day: "2026-12-31" }, JAN1);
  assert.deepEqual([v.agy.month.month, v.agy.day.day], ["2027-01", "2027-01-01"]);
});

test("stepMonth: a picked month no longer in the list steps back to the current month", () => {
  assert.deepEqual(stepMonth({ month: "2025-12", mode: "month", day: null }, ["2026-12", "2026-11"], -1, NOW), defaultSel());
  assert.deepEqual(stepMonth({ month: "2025-12", mode: "day", day: "2025-12-03" }, ["2026-12"], 1, NOW), defaultSel());
});

test("reportView: which way the month can step (‹ older, › newer)", () => {
  const cur = reportView(share(), READINGS, defaultSel(), NOW).agy;
  assert.deepEqual([cur.canOlder, cur.canNewer], [true, false]);
  const nov = reportView(share(), READINGS, { month: "2026-11", mode: "month", day: null }, NOW).agy;
  assert.deepEqual([nov.canOlder, nov.canNewer], [false, true]);
  const only = reportView(share({ days: { "2026-12-01": DAYS["2026-12-01"] } }), READINGS, defaultSel(), NOW).agy;
  assert.deepEqual([only.canOlder, only.canNewer], [false, false]);
});

const SUB = { ...DAYS, "2026-12-17": { cloud: DAYS["2026-12-17"].cloud, other: { "gemini-4-neon": T(4, 0, 0) } },
  "2026-10-20": { cloud: {}, other: { "gemini-4-hydrogen": T(0, 6, 0) } } };

test("reportView: tokens for the month or the picked day, both plans", () => {
  const m = reportView(share({ days: SUB }), READINGS, defaultSel(), NOW).agy.tokens;
  assert.deepEqual([m.label, m.total, m.empty], ["Dec 2026", 2e6 + 4, null]);
  assert.deepEqual(m.rows.map((r) => [r.family, r.plan]), [["gemini-4-neon", "cloud"], ["gemini-4-neon", "other"]]);
  const d = reportView(share({ days: SUB }), READINGS, { month: null, mode: "day", day: "2026-12-01" }, NOW).agy.tokens;
  assert.deepEqual([d.label, d.total], ["1 Dec", 1e6]);
});

test("reportView: a subscription-only month is listed, has no $ but has tokens, and Day lands on its used day", () => {
  const v = reportView(share({ days: SUB }), READINGS, { month: "2026-10", mode: "day", day: null }, NOW);
  assert.deepEqual(v.agy.months, ["2026-12", "2026-11", "2026-10"]);
  assert.equal(v.agy.empty, "No Google Cloud spend in Oct 2026");
  assert.equal(v.agy.day.day, "2026-10-20");
  assert.equal(v.agy.tokens.total, 6);
  assert.deepEqual(v.agy.order, ["gemini-4-neon", "gemini-4-hydrogen"]);
});

test("reportView: nothing used → the tokens' empty line; an old share without `other` still counts Google Cloud", () => {
  assert.equal(reportView(share(), READINGS, defaultSel(), JAN1).agy.tokens.empty, "No Antigravity tokens in Jan 2027");
  const old = Object.fromEntries(Object.entries(DAYS).map(([d, s]) => [d, { cloud: s.cloud }]));
  assert.equal(reportView(share({ days: old }), READINGS, defaultSel(), NOW).agy.tokens.total, 2e6);
});

test("reportView: each day column's tokens (both plans), also in a month with no Google Cloud spend", () => {
  const dec = reportView(share({ days: SUB }), READINGS, defaultSel(), NOW).agy;
  assert.equal(dec.dayTokens.length, 31);
  assert.deepEqual([dec.dayTokens[0], dec.dayTokens[1], dec.dayTokens[16]], [1e6, 0, 1e6 + 4]);
  const oct = reportView(share({ days: SUB }), READINGS, { month: "2026-10", mode: "month", day: null }, NOW).agy;
  assert.equal(oct.empty, "No Google Cloud spend in Oct 2026");
  assert.deepEqual([oct.dayTokens.length, oct.dayTokens[19]], [31, 6]);
});

test("columnTip: a day's $ by model and its tokens; tokens only; nothing", () => {
  const col = { day: "2026-12-17", usd: 15, models: [{ family: "gemini-4-neon", usd: 15, tokens: 1e6 }, { family: "claude-x", usd: null, tokens: 5e5 }] };
  assert.equal(columnTip(col, 1.5e6 + 4), "17 Dec · $15.00 · neon $15.00 · claude-x 500k tok · 1.5M tokens");
  assert.equal(columnTip({ day: "2026-10-20", usd: 0, models: [] }, 4.5e6), "20 Oct · no Google Cloud spend · 4.5M tokens");
  assert.equal(columnTip({ day: "2026-10-03", usd: 0, models: [] }, 0), "3 Oct · nothing");
});
