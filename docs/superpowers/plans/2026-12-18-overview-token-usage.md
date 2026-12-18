# Overview Token Usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Overview's quota report gets a Tokens block: Antigravity's tokens for the picked month or day, both plans, split in / cached / out and by model and plan.

**Architecture:** Quotas' share (`dock.quotas.agyReport`) also carries each day's `other` side. A pure `periodTokens` in `src/shared/quota-report.js` sums a period; `reportView` adds a `tokens` field for the focus; `report.js` draws it under the $ part. The $ functions keep reading the `cloud` side only.

**Tech Stack:** plain JS mods (gpui-kit / gpui-base), `node --test`, `npm run build:app`, `npm run deploy`.

**Spec:** `docs/superpowers/specs/2026-12-18-overview-token-usage-design.md`

## Global Constraints

- Plan labels: `cloud` → "Google Cloud"; `other` → "subscription".
- Empty copy: `No Antigravity tokens in <label>` (label: "Dec 2026" or "17 Dec").
- Grey ‹ tooltip: "No earlier month with Antigravity use".
- Subscription row tooltip adds: "counted outside the Google Cloud spans the status line recorded".
- $, limit, pace, pie and 80 / 100% alerts unchanged (they read `cloud` only).
- Existing model colours unchanged; subscription-only models come after, by tokens.
- Token figures use the report's short form (`report.js tokens`: 1.9M, 162k).
- Work on main; `npm run build:app` after `src/` changes (drift test); commit spec and plan with the code.

## Review Focus

1. **An old share without `other`** (shared.json keeps Quotas' last share until it sends again): the block shows the Google Cloud tokens, no crash. Test in Task 2.
2. **A model on both plans**: two rows, same colour dot. Test in Task 1 (rows) and Task 2 (order has it once).
3. **A subscription-only month**: in the ‹ › list, $ part says `No Google Cloud spend in …`, tokens present, Day mode lands on a day with tokens. Test in Task 2.
4. **Junk counts** (missing, non-number, negative-free zero rows): no NaN, zero rows left out. Test in Task 1.
5. **Narrow page** (< `REPORT_NARROW_PX`): the block's rows fit without overflow. On-screen check in Task 3.

---

### Task 1: periodTokens, monthsWithUse, colour order, share carries `other`

**Files:**
- Modify: `src/shared/quota-report.js` (`modelOrder`, `reportShare`; new `periodTokens`, `monthsWithUse`)
- Test: `tests/quota-report.test.mjs`

**Interfaces:**
- Produces:
  - `periodTokens(days, dayKeys) -> { in, cached, out, total, rows: [{ family, plan: "cloud" | "other", in, cached, out, tokens, share }] }`: both sides summed; rows with tokens > 0, most tokens first (ties: family, then cloud before other); `share` = tokens / total.
  - `monthsWithUse(days) -> ["YYYY-MM", …]`: months with any tokens on either side, newest first. `monthsWithSpend` stays exported, unchanged.
  - `modelOrder(days, rates, location)`: as now, then families seen only on `other`, by their total tokens.
  - `reportShare(...)`: each day is `{ cloud, other }` (`other` defaults to `{}`).

- [ ] **Step 1: Write the failing tests** (reuse the file's `DAYS`, `T`):

```js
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

test("monthsWithUse: months with tokens on either plan, newest first", () => {
  assert.deepEqual(monthsWithUse(DAYS), ["2026-12", "2026-11", "2026-10"]);
  assert.deepEqual(monthsWithUse({}), []);
});

test("modelOrder: subscription-only models come after the Google Cloud ones, by tokens", () => {
  const days = { ...DAYS, "2026-10-04": { cloud: {}, other: { "gemini-4-flash": T(5, 0, 0) } } };
  assert.deepEqual(modelOrder(days, DEFAULT_RATES, "global"), ["gemini-4-neon", "gemini-4-hydrogen", "claude-x", "gemini-4-flash"]);
});
```

Change the existing `reportShare` test: rename to "reportShare: what Quotas shares for the report: both sides of each day", expected `days` = `DAYS` with every day as `{ cloud, other }`; add `reportShare({ fetchedMs: NOW, days: { d: { cloud: {} } } }, settings, "global").days` deep-equals `{ d: { cloud: {}, other: {} } }`. Add `periodTokens, monthsWithUse` to the import.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/quota-report.test.mjs`
Expected: FAIL (`periodTokens` / `monthsWithUse` not exported; reportShare test differs on `other`).

- [ ] **Step 3: Implement** in `src/shared/quota-report.js`: the four Interfaces above; counts through `Number(x) || 0`; update the file's head comment and `reportShare`'s comment (both sides now; $ still prices `cloud` only).

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/quota-report.test.mjs`
Expected: PASS, all tests.

- [ ] **Step 5: Commit**

```bash
git add src/shared/quota-report.js tests/quota-report.test.mjs docs/superpowers/specs/2026-12-18-overview-token-usage-design.md docs/superpowers/plans/2026-12-18-overview-token-usage.md
git commit -m "feat(overview): the report's numbers sum tokens on both plans per period"
```

### Task 2: reportView's tokens field and months with any use

**Files:**
- Modify: `src/mods/dock-overview/report-view.js` (`reportView`, `dayFor`, head comment)
- Test: `tests/overview-report.test.mjs`

**Interfaces:**
- Consumes: `periodTokens`, `monthsWithUse`, `modelOrder` (Task 1).
- Produces: `reportView(...).agy.tokens = { label, in, cached, out, total, rows, empty: null | "No Antigravity tokens in <label>" }` for the focus (picked day, else every day of the month shown). `agy.months` from `monthsWithUse` (current month always in). `dayFor` in a past month: last day with Google Cloud tokens, else last day with any tokens, else the month's last day.

- [ ] **Step 1: Write the failing tests** (reuse the file's `DAYS`, `share`, `READINGS`):

```js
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
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test tests/overview-report.test.mjs`
Expected: FAIL (`agy.tokens` undefined; months lack "2026-10").

- [ ] **Step 3: Implement** in `report-view.js`: months from `monthsWithUse`; `dayFor` fallback as in Interfaces; `tokens` from `periodTokens` over the focus days (`label` = `focus.label`); update the head comment and the `reportView` return comment.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test tests/overview-report.test.mjs tests/quota-report.test.mjs`
Expected: PASS, all tests (the existing "which way the month can step" and "Day in a past month" tests unchanged and green).

- [ ] **Step 5: Commit**

```bash
git add src/mods/dock-overview/report-view.js tests/overview-report.test.mjs
git commit -m "feat(overview): the report view carries the focus period's tokens and lists months with any Antigravity use"
```

### Task 3: draw the Tokens block, docs, build, deploy, check on screen

**Files:**
- Modify: `src/mods/dock-overview/report.js` (new `tokensBlock`; `reportEl` places it; ‹ tooltip copy; head comment)
- Modify: `README.md:187-193` (Overview paragraph: one sentence on the Tokens block)
- Rebuild: `app/` via `npm run build:app`

**Interfaces:**
- Consumes: `agy.tokens`, `agy.order` (Task 2); `modelColors`, `short`, `tokens` already in `report.js`.

- [ ] **Step 1: Implement `tokensBlock(t, a, colorOf)`** and call it in `reportEl` after the $ part (`a.empty` or columns + pie), inside the `a` branch, so it shows even when `a.empty`:
  - header row: `Tokens · <label>` (text_size 11.5, dim) and the total right-aligned (12, foreground), `id("qr-tokens")`;
  - split bar: fixed 240 px wide, 8 px high, rounded; three segments sized by in / cached / out share of total (`t.accent`, `t.muted`, `t.done`), then `in 4.9M · cached 106.9M · out 0.5M` (12, dim) beside it; `flex_wrap` on the row so it wraps when narrow;
  - one row per `rows` entry: dot (8 px, `colorOf(family)`), `short(family)` w80 truncate, plan label w96 dim ("Google Cloud" / "subscription"), tokens w64 right, `Math.round(share × 100)%` w36 right dim (`<1%` when share > 0 and rounds to 0); tooltip `in X · cached Y · out Z`, plus for `other` "· counted outside the Google Cloud spans the status line recorded";
  - `tokens.empty`: that line alone (12, dim).
  - ‹ grey tooltip: "No earlier month with Antigravity use".

- [ ] **Step 2: README** — after the pie sentence in the Overview paragraph add: "Under them, **Tokens**: the same month or day's Antigravity tokens on both plans, split in / cached / out, with a row per model and plan (Google Cloud or subscription)."

- [ ] **Step 3: Build and run the full suite**

Run: `npm run build:app && npm test 2>&1 | tail -15`
Expected: every test passes but the known `tests/dock-core-class.test.mjs` failure (Node 22.14 lacks `registerHooks`); the drift test passes.

- [ ] **Step 4: Commit**

```bash
git add src/mods/dock-overview/report.js README.md
git commit -m "feat(overview): the quota report draws a Tokens block: in / cached / out and a row per model and plan"
git add app
git commit -m "build(overview): rebuild app/ for the report's Tokens block"
```

- [ ] **Step 5: Deploy and check on screen** (memory: check-dock-page-on-screen)

Run: `npm run deploy`, then `herdr-app do dock-core.page dock-overview` and `herdr-app shot <scratchpad>/tokens-full.png`; then `herdr-app do dock-overview.report-day`, shot; `dock-overview.report-older` to a month with no use, shot (‹ grey, tooltip copy not checkable by shot: say so); narrow by `herdr-app do dock-core.right` (right panel shown), shot; restore panel and page.
Expected: the block's total for Dec 2026 equals the sum of the helper's day sums for December (re-run the cache sum from the design talk); rows for gemini-4-neon on Google Cloud and on subscription; nothing clipped at either width.
