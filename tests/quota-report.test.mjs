// src/shared/quota-report.js: the Overview quota report's numbers (pure): Antigravity's estimated Google Cloud spend by
// month, day and model, from the agy usage helper's per-day sums.
process.env.TZ = "Asia/Taipei";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RATES } from "../src/shared/antigravity-payg.js";
import { dayReport, modelOrder, monthReport, monthsWithSpend, periodSpend, reportShare } from "../src/shared/quota-report.js";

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

test("reportShare: what Quotas shares for the report", () => {
  const usage = { fetchedMs: NOW, days: DAYS };
  const settings = { rates: DEFAULT_RATES, budgetUsd: 300, problem: null };
  assert.deepEqual(reportShare(usage, settings, "global"), { days: DAYS, rates: DEFAULT_RATES, budgetUsd: 300, location: "global", fetchedMs: NOW, problem: null });
});
