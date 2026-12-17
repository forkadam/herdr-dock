// Antigravity on a Google Cloud project: list prices, the rates file, and the spend windows Quotas draws
// (src/shared/antigravity-payg.js).
import test from "node:test";
import assert from "node:assert/strict";
import { CLOUD_PLAN } from "../src/shared/antigravity.js";
import { DEFAULT_RATES, NON_GLOBAL_FACTOR, PRICES_AS_OF, SPEND_STALE_MS, costOf, familyOf, parseAgyUsageOutput, readRateSettings, spendWindows, withSpend } from "../src/shared/antigravity-payg.js";

const NOW = Date.parse("2026-12-17T02:00:00Z");
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const usageOf = (over = {}) => ({
  ok: true, fetchedMs: NOW, today: "2026-12-17", month: "2026-12",
  monthStartsMs: Date.parse("2026-11-30T16:00:00Z"), todayEndsMs: Date.parse("2026-12-17T16:00:00Z"), monthEndsMs: Date.parse("2026-12-31T16:00:00Z"),
  cloud: { today: { "gemini-4-hydrogen": { in: 1e6, cached: 0, out: 0 } }, month: { f: { in: 1e6, cached: 0, out: 0 } } },
  other: { today: { "gemini-4-neon": { in: 1e6, cached: 0, out: 0 } }, month: {} },
  ...over,
});
const RATES_F = (budget) => JSON.stringify({ rates: { f: { input: 10, cachedInput: 0, output: 0 } }, ...(budget ? { monthlyBudgetUsd: budget } : {}) });

test("the built-in prices: Standard, Global, as of 2026-12-16", () => {
  assert.equal(PRICES_AS_OF, "2026-12-16");
  assert.equal(NON_GLOBAL_FACTOR, 1.1);
  assert.deepEqual(DEFAULT_RATES["gemini-4-neon"], { input: 3, cachedInput: 0.15, output: 15 });
  assert.deepEqual(DEFAULT_RATES["gemini-4-hydrogen"], { input: 1.5, cachedInput: 0.075, output: 7.5 });
  assert.deepEqual(DEFAULT_RATES["gemini-4-carbon"], { input: 4, cachedInput: 0.2, output: 20 });
  assert.deepEqual(DEFAULT_RATES["gemini-4-argon"], { input: 4, cachedInput: 0.2, output: 20 });
});

test("familyOf strips the effort suffix only", () => {
  assert.equal(familyOf("gemini-4-neon-high"), "gemini-4-neon");
  assert.equal(familyOf("gemini-4-hydrogen-xhigh"), "gemini-4-hydrogen");
  assert.equal(familyOf("gemini-4-neon-low"), "gemini-4-neon");
  assert.equal(familyOf("gemini-4-carbon"), "gemini-4-carbon");
  assert.equal(familyOf("gemini-4-neon-extra"), "gemini-4-neon");
});

test("costOf: neon at global and non-global prices", () => {
  const tok = { "gemini-4-neon": { in: 150608, cached: 1080814, out: 11838 } };
  close(costOf(tok, DEFAULT_RATES, "global").usd, 0.7915161);
  close(costOf(tok, DEFAULT_RATES, "us-central1").usd, 0.87066771);
  close(costOf(tok, DEFAULT_RATES, null).usd, 0.7915161); // no location saved: global
  assert.deepEqual(costOf(tok, DEFAULT_RATES, "global").tokens, { in: 150608, cached: 1080814, out: 11838 });
});

test("costOf: a family with no rate is listed, never priced at 0", () => {
  assert.deepEqual(costOf({ "claude-x": { in: 10, cached: 0, out: 5 } }, DEFAULT_RATES, "global"), { usd: null, unpriced: ["claude-x"], tokens: { in: 10, cached: 0, out: 5 } });
  const mixed = costOf({ "claude-x": { in: 10, cached: 0, out: 5 }, "gemini-4-hydrogen": { in: 1e6, cached: 0, out: 0 } }, DEFAULT_RATES, "global");
  assert.equal(mixed.usd, 1.5);
  assert.deepEqual(mixed.unpriced, ["claude-x"]);
  assert.deepEqual(costOf({}, DEFAULT_RATES, "global"), { usd: null, unpriced: [], tokens: { in: 0, cached: 0, out: 0 } });
});

test("readRateSettings: overrides one family, keeps the rest; junk falls back with a problem", () => {
  const s = readRateSettings('{"rates":{"gemini-4-neon":{"input":2,"cachedInput":0.1,"output":10}},"monthlyBudgetUsd":50}');
  assert.equal(s.rates["gemini-4-neon"].input, 2);
  assert.equal(s.rates["gemini-4-hydrogen"].input, 1.5);
  assert.equal(s.budgetUsd, 50);
  assert.equal(s.problem, null);
  assert.deepEqual(readRateSettings(null), { rates: DEFAULT_RATES, budgetUsd: null, problem: null });
  const junk = readRateSettings("{");
  assert.deepEqual(junk.rates, DEFAULT_RATES);
  assert.ok(junk.problem);
  const bad = readRateSettings('{"rates":{"gemini-4-neon":{"input":-1,"cachedInput":0.1,"output":10}},"monthlyBudgetUsd":0}');
  assert.deepEqual(bad.rates["gemini-4-neon"], DEFAULT_RATES["gemini-4-neon"]);
  assert.equal(bad.budgetUsd, null);
  assert.ok(bad.problem);
});

test("spendWindows: today and month; the month has a % only with a budget; resets at the helper's ends", () => {
  const withBudget = readRateSettings(RATES_F(50));
  const [today, month] = spendWindows(usageOf(), withBudget, "global", NOW);
  assert.deepEqual([today.kind, today.label, today.short, today.usedPercent, today.resetsMs], ["spend", "today", "today", null, Date.parse("2026-12-17T16:00:00Z")]);
  assert.equal(today.usd, 1.5);
  assert.equal(today.other.usd, 3); // the turns not attributed to the cloud mode, priced on their own
  assert.deepEqual([month.kind, month.label, month.short, month.usd, month.usedPercent], ["spend", "month", "mo", 10, 20]);
  assert.equal(month.resetsMs, Date.parse("2026-12-31T16:00:00Z"));
  assert.equal(month.startsMs, Date.parse("2026-11-30T16:00:00Z"));
  assert.equal(month.durationMs, 31 * 86400e3);
  assert.equal(spendWindows(usageOf(), readRateSettings(RATES_F()), "global", NOW)[1].usedPercent, null);
});

const WEEKLY_W = { kind: "weekly", usedPercent: 17, resetsMs: NOW + 2 * 86400e3, durationMs: 7 * 86400e3 };

test("withSpend: on Google Cloud the spend windows follow the Starter ones, each part with its own age", () => {
  const reading = { source: "agy-statusline", plan: CLOUD_PLAN, quotaPlan: "Antigravity Starter Quota", mode: "cloud", location: "global",
    fetchedMs: NOW - 2 * 3600e3, stale: true, windows: [WEEKLY_W] };
  const r = withSpend(reading, usageOf({ fetchedMs: NOW - 5000 }), readRateSettings(null), NOW);
  assert.deepEqual(r.windows.map((w) => w.kind), ["weekly", "spend", "spend"]);
  assert.equal(r.plan, CLOUD_PLAN);
  assert.equal(r.stale, true);
  assert.equal(r.fetchedMs, NOW - 2 * 3600e3);
  assert.deepEqual(r.spend, { fetchedMs: NOW - 5000, stale: false, location: "global", ratesProblem: null });
  assert.equal(withSpend(reading, usageOf({ fetchedMs: NOW - SPEND_STALE_MS - 1 }), readRateSettings(null), NOW).spend.stale, true);
  assert.ok(withSpend(reading, usageOf(), readRateSettings("junk"), NOW).spend.ratesProblem);
});

test("withSpend: back on Starter, this month's cloud spend still shows", () => {
  const reading = { source: "agy-statusline", plan: "Antigravity Starter Quota", mode: "quota", location: "global", fetchedMs: NOW, stale: false, windows: [WEEKLY_W] };
  const r = withSpend(reading, usageOf(), readRateSettings(null), NOW);
  assert.deepEqual(r.windows.map((w) => w.kind), ["weekly", "spend", "spend"]);
  assert.equal(r.plan, "Antigravity Starter Quota");
});

test("withSpend: back on Starter in a new month with no cloud tokens, no spend part", () => {
  const reading = { source: "agy-statusline", plan: "Antigravity Starter Quota", mode: "quota", location: "global", fetchedMs: NOW, stale: false, windows: [WEEKLY_W] };
  const r = withSpend(reading, usageOf({ cloud: { today: {}, month: {} } }), readRateSettings(null), NOW);
  assert.equal(r, reading);
  // On Google Cloud, $0.00 rows still show (the plan in use).
  assert.equal(withSpend({ ...reading, mode: "cloud" }, usageOf({ cloud: { today: {}, month: {} } }), readRateSettings(null), NOW).windows.length, 3);
});

test("parseAgyUsageOutput: the helper's last line; junk and ok:false are null", () => {
  const u = usageOf();
  assert.deepEqual(parseAgyUsageOutput("noise\n" + JSON.stringify(u) + "\n"), u);
  assert.equal(parseAgyUsageOutput("junk"), null);
  assert.equal(parseAgyUsageOutput(""), null);
  assert.equal(parseAgyUsageOutput('{"ok":false,"error":"x"}'), null);
  assert.equal(parseAgyUsageOutput('{"ok":true}'), null); // no sums
});

test("withSpend: on the subscription the spend part isn't stale between the 10-minute sums", () => {
  const reading = { source: "agy-statusline", plan: "Antigravity Starter Quota", mode: "quota", location: "global", fetchedMs: NOW, stale: false, windows: [WEEKLY_W] };
  assert.equal(withSpend(reading, usageOf({ fetchedMs: NOW - 12 * 60e3 }), readRateSettings(null), NOW).spend.stale, false);
  assert.equal(withSpend(reading, usageOf({ fetchedMs: NOW - 26 * 60e3 }), readRateSettings(null), NOW).spend.stale, true);
  assert.equal(withSpend({ ...reading, mode: "cloud" }, usageOf({ fetchedMs: NOW - 12 * 60e3 }), readRateSettings(null), NOW).spend.stale, true);
});

test("withSpend: on the subscription, sums from a month that has ended show nothing (even when the next sum fails)", () => {
  const reading = { source: "agy-statusline", plan: "Antigravity Starter Quota", mode: "quota", location: "global", fetchedMs: NOW, stale: false, windows: [WEEKLY_W] };
  const lastMonth = usageOf({ monthEndsMs: NOW - 1000 });
  assert.equal(withSpend(reading, lastMonth, readRateSettings(null), NOW), reading);
});
