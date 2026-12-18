// src/shared/quota-report.js: the Overview quota report's numbers (pure): Antigravity's estimated Google Cloud spend by
// month, day and model, from the agy usage helper's per-day sums.
process.env.TZ = "Asia/Taipei";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RATES } from "../src/shared/antigravity-payg.js";
import { alertStep, alertToast, budgetAlerts, dayReport, limitText, modelOrder, monthReport, monthsWithSpend, monthsWithUse, parseLimit, periodTokens, periodSpend, pieKey, pieNeedsWrite, pieSlices, pieSvg, reportShare, saveLimitWith, shareDue, withLimit } from "../src/shared/quota-report.js";

const NOW = Date.parse("2026-12-17T02:00:00Z"); // 10:00 on 17 Dec in Taipei
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const T = (i, c, o) => ({ in: i, cached: c, out: o });
const DAYS = {
  "2026-12-01": { cloud: { "gemini-4-neon": T(1e6, 0, 0) }, other: {} }, // $3
  "2026-12-17": { cloud: { "gemini-4-neon": T(0, 0, 1e6), "claude-x": T(5e5, 0, 0) }, other: {} }, // $15 + unpriced
  "2026-11-05": { cloud: { "gemini-4-hydrogen": T(2e6, 0, 0) }, other: {} }, // $3
  "2026-10-03": { cloud: {}, other: { "gemini-4-neon": T(1e6, 0, 0) } }, // not billed
};

test("periodSpend: priced models by $, then unpriced by tokens; the $ counts priced ones only", () => {
  const p = periodSpend(DAYS, ["2026-12-01", "2026-12-17"], DEFAULT_RATES, "global");
  close(p.usd, 18);
  assert.deepEqual(p.models.map((m) => [m.family, m.usd === null ? null : Math.round(m.usd * 100) / 100, m.tokens]),
    [["gemini-4-neon", 18, 2e6], ["claude-x", null, 5e5]]);
});

test("periodSpend: only unpriced models → $0 and the tokens", () => {
  const p = periodSpend({ d: { cloud: { "claude-x": T(5e5, 0, 0) }, other: {} } }, ["d"], DEFAULT_RATES, "global");
  assert.deepEqual(p, { usd: 0, models: [{ family: "claude-x", usd: null, tokens: 5e5 }] });
});

test("periodSpend: the other side (subscription) is not billed; a missing day is nothing", () => {
  assert.deepEqual(periodSpend(DAYS, ["2026-10-03", "2026-10-04"], DEFAULT_RATES, "global"), { usd: 0, models: [] });
});

test("periodSpend: outside global costs ×1.1", () => {
  close(periodSpend(DAYS, ["2026-12-01"], DEFAULT_RATES, "us-central1").usd, 3.3);
});

test("monthReport: the current month, a column per day, pace and the limit's %", () => {
  const m = monthReport(DAYS, "2026-12", DEFAULT_RATES, "global", 300, NOW);
  assert.equal(m.label, "Dec 2026");
  assert.equal(m.current, true);
  assert.equal(m.columns.length, 31);
  assert.deepEqual([m.columns[16].day, m.columns[16].n], ["2026-12-17", 17]);
  close(m.columns[16].usd, 15);
  close(m.columns[0].usd, 3);
  assert.equal(m.columns[1].usd, 0);
  close(m.usd, 18);
  close(m.paceUsd, (18 / 17) * 31);
  close(m.usedPercent, 6);
  assert.equal(m.budgetUsd, 300);
  assert.equal(monthReport(DAYS, "2026-12", DEFAULT_RATES, "global", null, NOW).usedPercent, null);
});

test("monthReport: a past month has no pace", () => {
  const m = monthReport(DAYS, "2026-11", DEFAULT_RATES, "global", 300, NOW);
  assert.deepEqual([m.current, m.paceUsd, m.columns.length], [false, null, 30]);
  close(m.usd, 3);
});

test("monthReport: past local midnight on the 31st the month is no longer current", () => {
  const m = monthReport(DAYS, "2026-12", DEFAULT_RATES, "global", 300, Date.parse("2026-12-31T16:00:00Z")); // 1 Jan 2027 in Taipei
  assert.deepEqual([m.current, m.paceUsd], [false, null]);
});

test("dayReport: one day's $ and models", () => {
  const d = dayReport(DAYS, "2026-12-17", DEFAULT_RATES, "global");
  assert.equal(d.label, "17 Dec");
  assert.equal(d.day, "2026-12-17");
  close(d.usd, 15);
  assert.deepEqual(d.models.map((m) => m.family), ["gemini-4-neon", "claude-x"]);
});

test("monthsWithSpend: months with Google Cloud tokens, newest first", () => {
  assert.deepEqual(monthsWithSpend(DAYS), ["2026-12", "2026-11"]);
  assert.deepEqual(monthsWithSpend({}), []);
});

test("modelOrder: by total $ over every day, unpriced last (a model keeps its colour across filters)", () => {
  assert.deepEqual(modelOrder(DAYS, DEFAULT_RATES, "global"), ["gemini-4-neon", "gemini-4-hydrogen", "claude-x"]);
});

test("reportShare: what Quotas shares for the report: both sides of each day", () => {
  const usage = { fetchedMs: NOW, days: DAYS };
  const settings = { rates: DEFAULT_RATES, budgetUsd: 300, problem: null };
  const both = Object.fromEntries(Object.entries(DAYS).map(([d, s]) => [d, { cloud: s.cloud, other: s.other }]));
  assert.deepEqual(reportShare(usage, settings, "global"), { days: both, rates: DEFAULT_RATES, budgetUsd: 300, location: "global", fetchedMs: NOW, problem: null });
  assert.deepEqual(reportShare({ fetchedMs: NOW, days: { d: { cloud: {} } } }, settings, "global").days, { d: { cloud: {}, other: {} } });
});

test("periodTokens: both plans summed, a row per model and plan, most tokens first", () => {
  const days = { a: { cloud: { "gemini-4-neon": T(2, 10, 1) }, other: { "gemini-4-neon": T(1, 2, 0), "gemini-4-hydrogen": T(0, 0, 3) } } };
  const p = periodTokens(days, ["a"]);
  assert.deepEqual([p.in, p.cached, p.out, p.total], [3, 12, 4, 19]);
  assert.deepEqual(p.rows.map((r) => [r.family, r.plan, r.tokens]), [["gemini-4-neon", "cloud", 13], ["gemini-4-hydrogen", "other", 3], ["gemini-4-neon", "other", 3]]);
  close(p.rows[0].share, 13 / 19);
});

test("periodTokens: junk counts are 0, empty rows left out, a missing day or side is nothing", () => {
  const days = { a: { cloud: { x: { in: "x", cached: null }, y: T(0, 0, 0) } }, b: {} };
  assert.deepEqual(periodTokens(days, ["a", "b", "c"]), { in: 0, cached: 0, out: 0, total: 0, rows: [] });
});

test("periodTokens: a negative count is 0", () => {
  const p = periodTokens({ a: { cloud: { x: { in: -5, cached: 0, out: 10 } } } }, ["a"]);
  assert.deepEqual([p.in, p.out, p.total, p.rows[0].tokens], [0, 10, 10, 10]);
});

test("monthsWithUse: months with tokens on either plan, newest first", () => {
  assert.deepEqual(monthsWithUse(DAYS), ["2026-12", "2026-11", "2026-10"]);
  assert.deepEqual(monthsWithUse({}), []);
});

test("modelOrder: subscription-only models come after the Google Cloud ones, by tokens", () => {
  const days = { ...DAYS, "2026-10-04": { cloud: {}, other: { "gemini-4-flash": T(5, 0, 0) } } };
  assert.deepEqual(modelOrder(days, DEFAULT_RATES, "global"), ["gemini-4-neon", "gemini-4-hydrogen", "claude-x", "gemini-4-flash"]);
});

test("shareDue: a changed share at once; the same one again only every 5 minutes (so its age stays fresh)", () => {
  const share = { days: {}, budgetUsd: 300, fetchedMs: NOW };
  const first = shareDue(null, share, NOW);
  assert.equal(first.due, true);
  assert.equal(shareDue(first.last, { ...share, fetchedMs: NOW + 60e3 }, NOW + 60e3).due, false);
  assert.equal(shareDue(first.last, { ...share, fetchedMs: NOW + 6 * 60e3 }, NOW + 6 * 60e3).due, true);
  assert.equal(shareDue(first.last, { ...share, budgetUsd: 400, fetchedMs: NOW + 60e3 }, NOW + 60e3).due, true);
});

// ---- the monthly limit and its alerts ----
test("parseLimit: a positive amount, with or without $ and spaces", () => {
  assert.equal(parseLimit("300"), 300);
  assert.equal(parseLimit("$300"), 300);
  assert.equal(parseLimit(" 300.50 "), 300.5);
});

test("parseLimit: junk, zero, negative and empty are refused", () => {
  for (const s of ["abc", "0", "-5", "", "  ", "$", "30x"]) assert.equal(parseLimit(s), null, s);
});

test("withLimit: sets monthlyBudgetUsd and keeps every other key", () => {
  const text = '{"rates":{"x":{"input":1,"cachedInput":0,"output":2}},"note":"mine"}';
  assert.deepEqual(JSON.parse(withLimit(text, 300).text), { rates: { x: { input: 1, cachedInput: 0, output: 2 } }, note: "mine", monthlyBudgetUsd: 300 });
  assert.deepEqual(JSON.parse(withLimit(null, 250).text), { monthlyBudgetUsd: 250 });
});

test("withLimit: an antigravity.json that isn't a JSON object is left alone", () => {
  const err = { error: "antigravity.json isn't valid JSON; fix it before setting a limit" };
  assert.deepEqual(withLimit("{oops", 300), err);
  assert.deepEqual(withLimit("[1]", 300), err);
});

test("budgetAlerts: each threshold once a month", () => {
  let state = { month: null, budgetUsd: null, fired: [] };
  const step = (usd) => { const r = budgetAlerts(state, "2026-12", usd, 300); state = r.state; return r.fire; };
  assert.equal(step(237), null); // 79%
  assert.equal(step(243), 80);
  assert.equal(step(246), null);
  assert.equal(step(303), 100);
  assert.equal(step(310), null);
  assert.deepEqual(state, { month: "2026-12", budgetUsd: 300, fired: [80, 100] });
});

test("budgetAlerts: a new month or a changed limit starts again", () => {
  const fired = { month: "2026-12", budgetUsd: 300, fired: [80] };
  assert.equal(budgetAlerts(fired, "2027-01", 250, 300).fire, 80);
  const raised = budgetAlerts(fired, "2026-12", 250, 400);
  assert.deepEqual([raised.fire, raised.state.fired], [null, []]); // 62.5% of the new limit
  assert.equal(budgetAlerts(raised.state, "2026-12", 330, 400).fire, 80);
});

test("budgetAlerts: crossing both at once → one toast at 100, both marked", () => {
  let r = budgetAlerts({ month: "2026-12", budgetUsd: 300, fired: [] }, "2026-12", 150, 300);
  r = budgetAlerts(r.state, "2026-12", 360, 300);
  assert.deepEqual([r.fire, r.state.fired], [100, [80, 100]]);
});

test("budgetAlerts: no limit → nothing fires, state unchanged", () => {
  const state = { month: "2026-12", budgetUsd: 300, fired: [80] };
  assert.deepEqual(budgetAlerts(state, "2026-12", 999, null), { fire: null, state });
});

test("alertToast: the copy", () => {
  assert.deepEqual(alertToast(80, 241.2, 300), { title: "Antigravity at 80% of $300", body: "Estimated $241.20 of $300 this month on Google Cloud", level: "warning" });
  assert.deepEqual(alertToast(100, 303, 300), { title: "Antigravity reached $300", body: "Estimated $303.00 of $300 this month on Google Cloud", level: "error" });
  assert.equal(alertToast(80, 200, 250.5).title, "Antigravity at 80% of $250.50");
});

// ---- the pie ----
const COLORS = { "gemini-4-neon": "#4c8bf5", "gemini-4-hydrogen": "#3fb950", "claude-x": "#999999" };
const colorOf = (f) => COLORS[f];

test("pieSlices: priced models with $ only, shares summing to 1", () => {
  const slices = pieSlices([{ family: "gemini-4-neon", usd: 15, tokens: 1 }, { family: "gemini-4-hydrogen", usd: 5, tokens: 1 },
    { family: "gemini-4-carbon", usd: 0, tokens: 1 }, { family: "claude-x", usd: null, tokens: 9 }], colorOf);
  assert.deepEqual(slices, [{ family: "gemini-4-neon", share: 0.75, color: "#4c8bf5" }, { family: "gemini-4-hydrogen", share: 0.25, color: "#3fb950" }]);
});

test("pieSvg: two slices → two paths, the larger with the large-arc flag", () => {
  const svg = pieSvg([{ family: "a", share: 0.75, color: "#111111" }, { family: "b", share: 0.25, color: "#222222" }], 140, "#000000");
  assert.match(svg, /^<svg [^>]*width="140" height="140"/);
  const paths = [...svg.matchAll(/<path d="([^"]+)" fill="(#[0-9a-f]+)"/g)];
  assert.equal(paths.length, 2);
  assert.match(paths[0][1], / A [\d.]+ [\d.]+ 0 1 1 /);
  assert.match(paths[1][1], / A [\d.]+ [\d.]+ 0 0 1 /);
  assert.deepEqual(paths.map((p) => p[2]), ["#111111", "#222222"]);
});

test("pieSvg: one slice is a full circle; none draws no shapes", () => {
  const one = pieSvg([{ family: "a", share: 1, color: "#111111" }], 140, "#000000");
  assert.match(one, /<circle [^>]*fill="#111111"/);
  assert.doesNotMatch(one, /<path/);
  const none = pieSvg([], 140, "#000000");
  assert.match(none, /^<svg /);
  assert.doesNotMatch(none, /<(path|circle)/);
});

test("pieKey: 8 hex chars, the same for the same pie, another for a changed share", () => {
  const a = [{ family: "a", share: 0.75, color: "#111111" }, { family: "b", share: 0.25, color: "#222222" }];
  assert.match(pieKey(a, 140), /^[0-9a-f]{8}$/);
  assert.equal(pieKey(a, 140), pieKey(a.map((x) => ({ ...x })), 140));
  assert.notEqual(pieKey(a, 140), pieKey([{ ...a[0], share: 0.752 }, { ...a[1], share: 0.248 }], 140));
  assert.notEqual(pieKey(a, 140), pieKey(a, 120));
});

test("pieNeedsWrite: a pie not written yet, or written over a day ago (the helper deletes them after 7 days)", () => {
  assert.equal(pieNeedsWrite(undefined, NOW), true);
  assert.equal(pieNeedsWrite(NOW - 23 * 3600e3, NOW), false);
  assert.equal(pieNeedsWrite(NOW - 25 * 3600e3, NOW), true);
});

test("limitText: whole amounts without cents", () => {
  assert.deepEqual([limitText(300), limitText(250.5)], ["$300", "$250.50"]);
});

test("pieKey: another theme background is another file", () => {
  const a = [{ family: "a", share: 1, color: "#111111" }];
  assert.notEqual(pieKey(a, 140, "#000000"), pieKey(a, 140, "#ffffff"));
});

test("alertStep: the state to write (null: unchanged) and the threshold to toast", () => {
  const first = alertStep(null, "2026-12", 250, 300);
  assert.deepEqual([JSON.parse(first.write), first.fire], [{ month: "2026-12", budgetUsd: 300, fired: [80] }, 80]);
  assert.deepEqual(alertStep(first.write, "2026-12", 260, 300), { write: null, fire: null });
  assert.equal(alertStep("{junk", "2026-12", 250, 300).fire, 80); // an unreadable state starts again
  assert.deepEqual(alertStep(null, "2026-12", 250, null), { write: null, fire: null });
});

test("saveLimitWith: a file changed under us is read again and the write retried once", async () => {
  const io = (fails) => { const log = []; let n = 0; return { log,
    read: async () => (log.push("read"), '{"rates":{}}'),
    write: async (text, expected) => { log.push(`write ${JSON.parse(text).monthlyBudgetUsd} ${expected}`); if (n++ < fails) throw new Error("stale snapshot"); } }; };
  const ok = io(1);
  assert.deepEqual(await saveLimitWith(ok.read, ok.write, 300), { error: null });
  assert.deepEqual(ok.log, ["read", 'write 300 {"rates":{}}', "read", 'write 300 {"rates":{}}']);
  const bad = io(2);
  assert.deepEqual(await saveLimitWith(bad.read, bad.write, 300), { error: "Couldn't save: stale snapshot" });
  const junk = { read: async () => "{oops", write: async () => { throw new Error("must not write"); } };
  assert.deepEqual(await saveLimitWith(junk.read, junk.write, 300), { error: "antigravity.json isn't valid JSON; fix it before setting a limit" });
});
