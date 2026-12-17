import { test } from "node:test";
import assert from "node:assert/strict";
import { quotaRows, quotaGroups, iconBadge, barLevel, PROVIDERS } from "../src/mods/dock-quotas/view.js";

const S = (o = {}) => ({ fetchedMs: 1_000_000, stale: false, sessions: new Map(),
  windows: [{ kind: "five_hour", usedPercent: 5, resetsMs: 1_000_000 + 7_500_000 }], ...o });
const CLAUDE = PROVIDERS.find((p) => p.id === "claude");
const CODEX = PROVIDERS.find((p) => p.id === "codex");

test("providers: Claude then Codex, each naming its source", () => {
  assert.deepEqual(PROVIDERS.map((p) => p.id), ["claude", "codex", "antigravity"]);
  assert.equal(CLAUDE.title, "Claude"); assert.equal(CLAUDE.source, "Claude status line");
  assert.equal(CODEX.title, "Codex"); assert.equal(CODEX.source, "Codex session logs");
});
test("quotaRows formats windows (the group header names the provider)", () => {
  const [r] = quotaRows(S(), 1_000_000 + 30_000, CLAUDE);
  assert.equal(r.label, "5-hour"); assert.equal(r.value, "5% used");
  assert.match(r.detail, /^resets in 2h 04m · just now$/);
  assert.equal(r.stale, false); assert.equal(r.percent, 5);
  assert.equal(r.tooltip, "Claude · 5-hour: 5% used · resets in 2h 04m · just now · source: Claude status line");
});
test("quotaRows weekly label, null reset", () => {
  const [r] = quotaRows(S({ windows: [{ kind: "weekly", usedPercent: 40, resetsMs: null }] }), 1_060_000, CODEX);
  assert.equal(r.label, "weekly");
  assert.equal(r.detail, "1m ago");
  assert.equal(r.tooltip, "Codex · weekly: 40% used · 1m ago · source: Codex session logs");
});
test("a stale reading marks every row stale", () => {
  const rows = quotaRows(S({ stale: true }), 2_000_000, CLAUDE);
  assert.ok(rows.every((r) => r.stale));
});
test("quotaGroups: one group per provider with usage, in provider order; none recorded hides the provider", () => {
  const g = quotaGroups({ codex: S({ windows: [{ kind: "weekly", usedPercent: 31, resetsMs: null }] }), claude: S() }, 1_030_000);
  assert.deepEqual(g.map((x) => [x.id, x.title, x.rows.length]), [["claude", "Claude", 1], ["codex", "Codex", 1]]);
  assert.deepEqual(quotaGroups({ claude: null, codex: S() }, 1_030_000).map((x) => x.id), ["codex"]);
  // A Claude cache with sessions but no windows has nothing for Quotas.
  assert.deepEqual(quotaGroups({ claude: S({ windows: [] }), codex: null }, 0), []);
  assert.deepEqual(quotaGroups({}, 0), []);
});
test("barLevel", () => {
  assert.equal(barLevel(69.9), "ok"); assert.equal(barLevel(70), "warn"); assert.equal(barLevel(89.9), "warn"); assert.equal(barLevel(90), "high");
});
test("iconBadge: the highest used % across providers, stale with the reading it came from", () => {
  const w = [{ kind: "five_hour", usedPercent: 14 }, { kind: "weekly", usedPercent: 62.4 }];
  assert.deepEqual(iconBadge([S({ windows: w })]), { text: "62%", stale: false });
  assert.deepEqual(iconBadge([S({ windows: w, stale: true })]), { text: "62%", stale: true });
  assert.deepEqual(iconBadge([S({ windows: w }), S({ windows: [{ kind: "weekly", usedPercent: 80 }], stale: true })]), { text: "80%", stale: true });
  assert.equal(iconBadge([null, null]), null);
  assert.equal(iconBadge([]), null);
  assert.equal(iconBadge([S({ windows: [] })]), null);
  assert.deepEqual(iconBadge([S({ windows: [{ kind: "five_hour", usedPercent: NaN }, { kind: "weekly", usedPercent: null }, { kind: "weekly", usedPercent: 7 }] })]), { text: "7%", stale: false });
});

test("a window whose reset time has passed shows as reset, with no bar, and stays out of the badge", () => {
  const now = 5_000_000;
  const old = S({ fetchedMs: 1_000_000, stale: true, windows: [{ kind: "weekly", usedPercent: 95, resetsMs: 4_000_000 }] });
  const [r] = quotaRows(old, now, CODEX);
  assert.equal(r.value, "reset");
  assert.equal(r.percent, null);
  assert.match(r.detail, /^reset · /);
  const fresh = S({ fetchedMs: now, windows: [{ kind: "five_hour", usedPercent: 40, resetsMs: now + 60_000 }] });
  assert.deepEqual(iconBadge([fresh, old], now), { text: "40%", stale: false });
  assert.equal(iconBadge([old], now), null);
});

// ---- Limits from the claude CLI: per-model rows, pace, plan, source ----
test("quotaRows: a model's own weekly limit, the pace tick, the CLI as the source", () => {
  const now = Date.parse("2026-11-22T14:00:00Z");
  const cli = { source: "cli", plan: "team", fetchedMs: now, stale: false, windows: [
    { kind: "five_hour", usedPercent: 14, resetsMs: now + 3600e3, durationMs: 5 * 3600e3 },
    { kind: "model", label: "Fable", usedPercent: 3, resetsMs: now + 3.5 * 86400e3, durationMs: 7 * 86400e3 }] };
  const [five, fable] = quotaRows(cli, now, CLAUDE);
  assert.equal(five.pace, 0.8);
  assert.equal(fable.label, "weekly · Fable");
  assert.equal(fable.pace, 0.5);
  assert.match(five.tooltip, /source: Claude Code \(\/usage\)$/);
  assert.match(five.tooltip, /80% of the window has passed/);
  // A status-line reading has no window length: no tick, and it names the status line.
  const [sl] = quotaRows(S(), 1_000_000, CLAUDE);
  assert.equal(sl.pace, null);
  assert.match(sl.tooltip, /source: Claude status line$/);
});

test("quotaGroups: Claude's group carries the plan", () => {
  const now = 1_000_000;
  const cli = { source: "cli", plan: "claude_max_20x", fetchedMs: now, stale: false, windows: [{ kind: "weekly", usedPercent: 1, resetsMs: null, durationMs: 1 }] };
  assert.equal(quotaGroups({ claude: cli }, now)[0].plan, "Max 20x");
  assert.equal(quotaGroups({ claude: S() }, now)[0].plan, null);
});

// ---- One line per window: label, bar, usage, reset ----
import { shortReset } from "../src/mods/dock-quotas/view.js";

test("shortReset: the time left, short, for a one-line row", () => {
  const now = 1_000_000;
  assert.equal(shortReset(now + 7_440_000, now), "2h 04m");
  assert.equal(shortReset(now + (5 * 86400 + 5 * 3600 + 30 * 60) * 1000, now), "5d 5h");
  assert.equal(shortReset(now + 38 * 60e3, now), "38m");
  assert.equal(shortReset(now + 20e3, now), "<1m");
  assert.equal(shortReset(null, now), null);
  assert.equal(shortReset(now - 1, now), null);
});

test("quotaRows: the one-line usage and reset, and the full detail in the tooltip", () => {
  const [r] = quotaRows(S(), 1_000_000 + 30_000, CLAUDE);
  assert.equal(r.usage, "5%");
  assert.equal(r.reset, "2h 04m");
  assert.match(r.tooltip, /resets in 2h 04m · just now/);
  const [reset] = quotaRows(S({ windows: [{ kind: "five_hour", usedPercent: 50, resetsMs: 999_000 }] }), 1_000_000, CLAUDE);
  assert.equal(reset.usage, "reset");
  assert.equal(reset.reset, null);
});

// ---- The bottom-bar strip ----
import { publishable, stripItems } from "../src/mods/dock-quotas/view.js";

test("quotaRows: a short label for the strip (5h, wk, the model's name)", () => {
  const now = 1_000_000;
  const r = quotaRows({ fetchedMs: now, stale: false, windows: [
    { kind: "five_hour", usedPercent: 1, resetsMs: null }, { kind: "weekly", usedPercent: 2, resetsMs: null },
    { kind: "model", label: "Fable", usedPercent: 3, resetsMs: null }] }, now, CLAUDE);
  assert.deepEqual(r.map((x) => x.short), ["5h", "wk", "Fable"]);
});

test("publishable: a reading as plain JSON for shared state (no session map), null stays null", () => {
  const reading = { ...S(), source: "cli", plan: "team" };
  const p = publishable(reading);
  assert.deepEqual(Object.keys(p).sort(), ["fetchedMs", "plan", "source", "stale", "windows"]);
  assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
  assert.equal(publishable(null), null);
});

test("stripItems: per provider, each window short; the time to reset only from amber up", () => {
  const now = 1_000_000;
  const claude = { source: "cli", plan: "team", fetchedMs: now, stale: false, windows: [
    { kind: "five_hour", usedPercent: 92, resetsMs: now + 38 * 60e3, durationMs: 5 * 3600e3 },
    { kind: "weekly", usedPercent: 20, resetsMs: now + 2 * 86400e3, durationMs: 7 * 86400e3 }] };
  const s = stripItems(quotaGroups({ claude }, now));
  assert.deepEqual(s.map((g) => g.id), ["claude"]);
  assert.deepEqual(s[0].items.map((i) => [i.short, i.usage, i.reset, i.level]), [["5h", "92%", "38m", "high"], ["wk", "20%", null, "ok"]]);
  assert.ok(s[0].items[0].pace > 0);
  assert.deepEqual(stripItems([]), []);
});

// ---- Antigravity ----
test("Antigravity: its group, a bucket's own label and short label, the status line as source", () => {
  const now = 1_000_000;
  const agy = { source: "agy-statusline", plan: "Google AI Pro", fetchedMs: now, stale: false, windows: [
    { kind: "five_hour", usedPercent: 3, resetsMs: null, durationMs: 5 * 3600e3 },
    { kind: "bucket", label: "3p-weekly", short: "3p wk", usedPercent: 50, resetsMs: null, durationMs: 7 * 86400e3 }] };
  const g = quotaGroups({ antigravity: agy }, now);
  assert.deepEqual(g.map((x) => [x.id, x.title, x.agent, x.plan]), [["antigravity", "Antigravity", "antigravity", "Google AI Pro"]]);
  assert.deepEqual(g[0].rows.map((r) => [r.label, r.short]), [["5-hour", "5h"], ["3p-weekly", "3p wk"]]);
  assert.match(g[0].rows[0].tooltip, /source: Antigravity status line$/);
});

test("Antigravity: an unused window (no reset time, 0%) reads 0%, no countdown or pace, \"not started\" in its tooltip", () => {
  const now = 1_000_000;
  const agy = { source: "agy-statusline", plan: null, fetchedMs: now, stale: false, windows: [
    { kind: "bucket", label: "3p-5h", short: "3p 5h", usedPercent: 0, resetsMs: null, durationMs: 5 * 3600e3 }] };
  const [r] = quotaGroups({ antigravity: agy }, now)[0].rows;
  assert.deepEqual([r.usage, r.reset, r.pace, r.percent], ["0%", null, null, 0]);
  assert.match(r.tooltip, /^Antigravity · 3p-5h: 0% used · not started · /);
});

test("Antigravity's group carries Herdr's shipped icon as a fallback (its agent key may not be in the table)", () => {
  const now = 1_000_000;
  const agy = { source: "agy-statusline", plan: null, fetchedMs: now, stale: false, windows: [{ kind: "five_hour", usedPercent: 3, resetsMs: null, durationMs: 1 }] };
  assert.equal(quotaGroups({ antigravity: agy }, now)[0].icon, "icons/antigravity.svg");
  assert.equal(quotaGroups({ claude: S() }, now)[0].icon, null);
});

import { topQuota } from "../src/mods/dock-quotas/view.js";

test("topQuota: the highest window across providers, named, with its reset time", () => {
  const now = 5_000_000;
  const byId = {
    claude: S({ windows: [{ kind: "weekly", usedPercent: 69, resetsMs: now + 1 }, { kind: "model", label: "Fable", usedPercent: 10 }] }),
    codex: null,
    antigravity: S({ windows: [{ kind: "five_hour", usedPercent: 90.56, resetsMs: now + 60_000 }, { kind: "weekly", usedPercent: 99, resetsMs: now - 1 }] }),
  };
  assert.deepEqual(topQuota(byId, now), { p: 91, stale: false, what: "Antigravity 5-hour", resetsMs: now + 60_000 });
  assert.deepEqual(topQuota({ claude: S({ windows: [{ kind: "model", label: "Fable", usedPercent: 12 }] }) }, now),
    { p: 12, stale: false, what: "Claude weekly · Fable", resetsMs: null });
  assert.equal(topQuota({}, now), null);
});

// ---- Antigravity on a Google Cloud project: the spend rows (src/shared/antigravity-payg.js windows) ----
import { readRateSettings, withSpend } from "../src/shared/antigravity-payg.js";
import { CLOUD_PLAN } from "../src/shared/antigravity.js";

const AGY = PROVIDERS.find((p) => p.id === "antigravity");
const PNOW = Date.parse("2026-12-17T02:00:00Z");
const spendUsage = (cloudMonth, otherToday = {}) => ({
  ok: true, fetchedMs: PNOW, today: "2026-12-17", month: "2026-12",
  monthStartsMs: Date.parse("2026-11-30T16:00:00Z"), todayEndsMs: Date.parse("2026-12-17T16:00:00Z"), monthEndsMs: Date.parse("2026-12-31T16:00:00Z"),
  cloud: { today: { "gemini-4-neon": { in: 150608, cached: 1080814, out: 11838 } }, month: cloudMonth },
  other: { today: otherToday, month: {} },
});
const CLOUD = { source: "agy-statusline", plan: CLOUD_PLAN, quotaPlan: null, mode: "cloud", location: "global", fetchedMs: PNOW, stale: false, windows: [] };
const spendReading = (budget, cloudMonth = { "gemini-4-neon": { in: 1e6, cached: 0, out: 0 } }, otherToday = {}) =>
  withSpend(CLOUD, spendUsage(cloudMonth, otherToday), readRateSettings(budget ? JSON.stringify({ monthlyBudgetUsd: budget }) : null), PNOW);

test("quotaRows: spend rows show dollars, today and month, with the estimate in the tooltip", () => {
  const [today, month] = quotaRows(spendReading(null, undefined, { "gemini-4-hydrogen": { in: 1e6, cached: 0, out: 0 } }), PNOW, AGY);
  assert.deepEqual([today.kind, today.label, today.short, today.value, today.usage, today.percent, today.pace], ["spend", "today", "today", "$0.79", "$0.79", null, null]);
  assert.equal(today.reset, "14h 0m".replace(" 0m", " 00m"));
  assert.match(today.tooltip, /^Antigravity · today: \$0\.79 · 151k in \/ 1\.1M cached \/ 12k out · estimate at list prices \(global, 2026-12-16\) · not attributed: \$1\.50 · source: agy transcripts$/);
  assert.deepEqual([month.label, month.short, month.value, month.percent], ["month", "mo", "$3.00", null]);
  assert.doesNotMatch(month.tooltip, /budget|not attributed/);
});

test("quotaRows: a month budget gives the month row a % and a pace tick", () => {
  const month = quotaRows(spendReading(50), PNOW, AGY)[1];
  assert.equal(month.percent, 6);
  assert.equal(month.usage, "$3.00");
  assert.ok(Math.abs(month.pace - (PNOW - Date.parse("2026-11-30T16:00:00Z")) / (31 * 86400e3)) < 1e-12);
  assert.match(month.tooltip, /month: \$3\.00 of \$50 budget/);
});

test("quotaRows: tokens with no rate show as tokens, never $0; nothing at all is $0.00", () => {
  const month = quotaRows(spendReading(null, { "claude-x": { in: 1_200_000, cached: 0, out: 0 } }), PNOW, AGY)[1];
  assert.equal(month.value, "1.2M tok");
  assert.match(month.tooltip, /no rate for claude-x/);
  assert.equal(quotaRows(spendReading(null, {}), PNOW, AGY)[1].value, "$0.00");
});

test("topQuota: a spend window counts only with a budget", () => {
  assert.equal(topQuota({ antigravity: spendReading(null) }, PNOW), null);
  const t = topQuota({ antigravity: spendReading(10, { "gemini-4-neon": { in: 3e6, cached: 0, out: 0 } }) }, PNOW);
  assert.deepEqual([t.p, t.what], [90, "Antigravity month"]);
});

test("stripItems: spend items carry their kind; the group carries the estimate plan", () => {
  const g = quotaGroups({ antigravity: spendReading(null) }, PNOW);
  assert.equal(g[0].plan, "Google Cloud · est.");
  assert.deepEqual(stripItems(g)[0].items.map((it) => [it.kind, it.short, it.usage]), [["spend", "today", "$0.79"], ["spend", "mo", "$3.00"]]);
});

import { agyCloudNotice } from "../src/mods/dock-quotas/view.js";

test("agyCloudNotice: on a Google Cloud project with no sum yet, Quotas says why the group is missing", () => {
  assert.equal(agyCloudNotice({ cloud: false, hasUsage: false, error: null }), null);
  assert.equal(agyCloudNotice({ cloud: true, hasUsage: true, error: "x" }), null); // the rows show; a later failure only fades them
  assert.deepEqual(agyCloudNotice({ cloud: true, hasUsage: false, error: null }),
    { text: "Antigravity: adding up this month's transcripts…", tip: "agy bills a Google Cloud project: Quotas shows the estimated spend from its transcripts once they are added up." });
  const failed = agyCloudNotice({ cloud: true, hasUsage: false, error: "no answer" });
  assert.equal(failed.text, "Antigravity: couldn't add up the transcripts");
  assert.match(failed.tip, /no answer/);
});

// Both plans used this month: the subscription's quota and the Google Cloud spend in one group.
const STARTER_WEEKLY = { kind: "weekly", usedPercent: 17, resetsMs: PNOW + 2 * 86400e3, durationMs: 7 * 86400e3 };
const both = (over = {}) => withSpend({ ...CLOUD, quotaPlan: "Antigravity Starter Quota", fetchedMs: PNOW - 2 * 3600e3, stale: true, windows: [STARTER_WEEKLY], ...over },
  spendUsage({ "gemini-4-neon": { in: 1e6, cached: 0, out: 0 } }), readRateSettings(null), PNOW);

test("quotaGroups: both plans used → a section line over each part", () => {
  const g = quotaGroups({ antigravity: both() }, PNOW)[0];
  assert.equal(g.plan, CLOUD_PLAN);
  assert.deepEqual(g.rows.map((r) => r.label), ["Antigravity Starter Quota", "weekly", "Google Cloud", "today", "neon", "month", "neon"]);
  assert.deepEqual(g.rows.filter((r) => r.kind === "section").map((r) => r.label), ["Antigravity Starter Quota", "Google Cloud"]);
  // Each part has its own age: the Starter row is stale, the spend rows are not.
  assert.deepEqual(g.rows.filter((r) => r.kind !== "section").map((r) => r.stale), [true, false, false, false, false]);
});

test("quotaGroups: one part only → no section lines", () => {
  assert.ok(!quotaGroups({ antigravity: spendReading(null) }, PNOW)[0].rows.some((r) => r.kind === "section"));
  const starterOnly = { ...CLOUD, mode: "quota", plan: "Antigravity Starter Quota", quotaPlan: "Antigravity Starter Quota", windows: [STARTER_WEEKLY] };
  assert.ok(!quotaGroups({ antigravity: starterOnly }, PNOW)[0].rows.some((r) => r.kind === "section"));
});

test("quotaGroups: an old cache's quota part is labelled Subscription", () => {
  assert.equal(quotaGroups({ antigravity: both({ quotaPlan: null }) }, PNOW)[0].rows[0].label, "Subscription");
});

test("publishable → quotaGroups gives the strip the same rows", () => {
  const r = both({ location: "us-central1" });
  const pub = JSON.parse(JSON.stringify(publishable(r)));
  assert.deepEqual(quotaGroups({ antigravity: pub }, PNOW), quotaGroups({ antigravity: r }, PNOW));
  assert.match(quotaGroups({ antigravity: pub }, PNOW)[0].rows.find((x) => x.label === "today").tooltip, /us-central1/);
  const items = stripItems(quotaGroups({ antigravity: pub }, PNOW))[0].items;
  assert.deepEqual(items.map((it) => it.short), ["wk", "today", "mo"]);
});

test("topQuota: a budget spend window is stale only when the spend part is", () => {
  const r = withSpend({ ...CLOUD, stale: true }, spendUsage({ "gemini-4-neon": { in: 4e6, cached: 0, out: 0 } }), readRateSettings(JSON.stringify({ monthlyBudgetUsd: 15 })), PNOW);
  const t = topQuota({ antigravity: r }, PNOW);
  assert.deepEqual([t.p, t.stale], [80, false]);
  assert.equal(iconBadge([r], PNOW).stale, false);
});

test("topQuota: a fresh window wins over a higher stale one (an old Starter reading can't hide a Claude warning)", () => {
  const claude = { source: "statusline", plan: null, fetchedMs: PNOW, stale: false, windows: [{ kind: "five_hour", usedPercent: 92, resetsMs: PNOW + 3600e3 }] };
  const agy = { ...CLOUD, stale: true, windows: [{ ...STARTER_WEEKLY, usedPercent: 98 }] };
  const t = topQuota({ claude, antigravity: agy }, PNOW);
  assert.deepEqual([t.p, t.stale, t.what], [92, false, "Claude 5-hour"]);
  // Only stale ones: the highest, marked stale.
  assert.deepEqual([topQuota({ antigravity: agy }, PNOW).p, topQuota({ antigravity: agy }, PNOW).stale], [98, true]);
});

test("quotaGroups: the subscription's section line says its quota was last seen while it was in use", () => {
  const section = quotaGroups({ antigravity: both() }, PNOW)[0].rows[0];
  assert.equal(section.tooltip, "The subscription's quota as last seen while it was in use (agy reports it only then)");
});

test("quotaRows: a partly priced row reads $x.xx+ and the tooltip gives the unpriced families' own tokens", () => {
  const month = quotaRows(spendReading(null, { "gemini-4-neon": { in: 1e6, cached: 0, out: 0 }, "claude-x": { in: 5e6, cached: 0, out: 0 } }), PNOW, AGY)[1];
  assert.equal(month.value, "$3.00+");
  assert.equal(month.usage, "$3.00+");
  assert.match(month.tooltip, /month: \$3\.00\+ · 6\.0M in \/ 0 cached \/ 0 out · no rate for claude-x \(5\.0M tok, not in the \$\)/);
});

// ---- the Google Cloud spend per model: a line per model after each total ----
const THREE = { "gemini-4-neon": { in: 1e6, cached: 2e6, out: 1e5 }, "gemini-4-hydrogen": { in: 1e6, cached: 0, out: 0 }, "claude-x": { in: 5e5, cached: 0, out: 0 } };
const agyRows = (reading) => quotaGroups({ antigravity: reading }, PNOW)[0].rows;
const monthLine = (rows, label) => rows.slice(rows.findIndex((r) => r.label === "month")).find((r) => r.label === label);

test("quotaGroups: a line per model after each spend total, most expensive first", () => {
  const rows = agyRows(spendReading(null, THREE));
  assert.deepEqual(rows.map((r) => r.label), ["today", "neon", "month", "neon", "hydrogen", "claude-x"]);
  const neon = monthLine(rows, "neon");
  assert.deepEqual([neon.kind, neon.value, neon.usage, neon.short, neon.percent, neon.reset], ["spend-model", "$4.80", "$4.80", null, null, null]);
});

test("quotaGroups: a model line's tooltip lists the price", () => {
  const rows = agyRows(spendReading(null, THREE));
  assert.equal(monthLine(rows, "neon").tooltip,
    "gemini-4-neon · month: $4.80 · 1,000,000 in × $3.00/1M = $3.00 · 2,000,000 cached × $0.15/1M = $0.30 · 100,000 out × $15.00/1M = $1.50 · global, list prices 2026-12-16");
  assert.match(monthLine(rows, "hydrogen").tooltip, / 0 cached × \$0\.075\/1M = \$0\.00/);
});

test("quotaGroups: an unpriced model reads tokens, last", () => {
  const rows = agyRows(spendReading(null, THREE));
  const x = monthLine(rows, "claude-x");
  assert.equal(x.value, "500k tok");
  assert.equal(x.tooltip, "claude-x · month: 500k tok · no rate for it · 500k in / 0 cached / 0 out");
  assert.equal(rows.at(-1), x);
});

test("quotaGroups: a model line's count is exact, so count × rate gives its dollars", () => {
  const rows = agyRows(spendReading(null, { "gemini-4-neon": { in: 0, cached: 0, out: 162410 } }));
  assert.match(monthLine(rows, "neon").tooltip, / · 162,410 out × \$15\.00\/1M = \$2\.44 · /);
});

test("quotaGroups: regional tooltip", () => {
  const rows = agyRows(withSpend({ ...CLOUD, location: "us-central1" }, spendUsage(THREE), readRateSettings(null), PNOW));
  const neon = monthLine(rows, "neon");
  assert.equal(neon.value, "$5.28");
  assert.match(neon.tooltip, / · 1,000,000 in × \$3\.00\/1M = \$3\.30 · /);
  assert.match(neon.tooltip, / · ×1\.1 outside global · us-central1, list prices 2026-12-16$/);
});

test("quotaGroups: no cloud tokens, no model lines (turns not attributed stay in the total's tooltip)", () => {
  const rows = agyRows(spendReading(null, {}, { "gemini-4-hydrogen": { in: 1e6, cached: 0, out: 0 } }));
  assert.deepEqual(rows.map((r) => r.label), ["today", "neon", "month"]);
  assert.match(rows[0].tooltip, /not attributed: \$1\.50/);
});

test("stripItems leaves model lines out", () => {
  const items = stripItems(quotaGroups({ antigravity: spendReading(null, THREE) }, PNOW))[0].items;
  assert.deepEqual(items.map((it) => [it.kind, it.short]), [["spend", "today"], ["spend", "mo"]]);
});
