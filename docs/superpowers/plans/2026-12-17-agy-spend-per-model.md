# Antigravity spend per model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Under Quotas' Google Cloud part, each total line (today, month) is followed by one indented line per model used on Google Cloud in that period, its tooltip listing count × rate = dollars per kind of token.

**Architecture:** `costOf` (src/shared/antigravity-payg.js) also returns the cost per family. The view (src/mods/dock-quotas/view.js) turns each spend row's families into `kind: "spend-model"` rows, inserted after their total in `quotaGroups` (so `quotaRows` and its tests stay as they are); the strip leaves them out; `quotaRowEl` draws them indented, dim, without a bar. Both the Quotas panel and the bottom strip's hover panel draw `quotaGroups` rows, so both get the lines.

**Tech Stack:** Herdr mod JS, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-17-agy-spend-per-model-design.md`

## Global Constraints

- Only families with Google Cloud tokens in that period get a line; most expensive first, unpriced ones last (by tokens).
- A line's label is the family without `gemini-4-` (`gemini-4-neon` → `neon`); any other family as it is.
- Tooltip: `<family> · <period>: <cost> · <in> in × $<rate> = $<x> · <cached> cached × $<rate> = $<x> · <out> out × $<rate> = $<x> · $ per 1M tokens, <location>, list prices <PRICES_AS_OF>`; rates and parts to 2 decimals; outside global ` · ×1.1 outside global` before the unit part, and each part already includes it. A family with no rate: `<family> · <period>: <n> tok · no rate for it · <in> in / <cached> cached / <out> out`.
- The strip (dock-limits items) keeps today and month totals only.
- No change to prices, budgets, token counting or the totals' own text.
- Work on main; commits `feat(quotas): …` (source, tests, README, spec, plan) then `build(quotas): rebuild app/ …` after Adam's yes.

## Review Focus

1. A period with Google Cloud tokens from no model (only "other" turns): no model lines, the total as today (Task 2 test "no cloud tokens, no model lines").
2. A model with tokens but no rate: a line reading tokens, sorted last, no "$0" (Task 2 test "an unpriced model reads tokens, last").
3. Non-global location: the parts and the line's cost include ×1.1 and the tooltip says so (Task 1 test "byFamily at a regional location", Task 2 test "regional tooltip").
4. Both plans used (section lines): model lines sit under Google Cloud, never under the subscription part (Task 2 test "both plans: model lines under Google Cloud").
5. The strip doesn't grow (Task 2 test "stripItems leaves model lines out").

---

### Task 1: The cost per family

**Files:**
- Modify: `src/shared/antigravity-payg.js` (`costOf`)
- Test: `tests/antigravity-payg.test.mjs`

**Interfaces:**
- Produces: `costOf(...)` also returns `byFamily: { [family]: { usd, tokens: { in, cached, out }, rate, factor } }` — `usd` null and `rate` null for a family with no rate; `rate` the `{ input, cachedInput, output }` used; `factor` 1 or `NON_GLOBAL_FACTOR`. Every existing field unchanged.

- [ ] **Step 1: Write the tests.**
  - "costOf: byFamily prices each family": tok `{ "gemini-4-neon": { in: 1e6, cached: 2e6, out: 1e5 }, "gemini-4-hydrogen": { in: 1e6, cached: 0, out: 0 }, "claude-x": { in: 5e5, cached: 0, out: 0 } }` at "global" → neon `usd` ≈ 4.8, `rate` = `DEFAULT_RATES["gemini-4-neon"]`, `factor` 1; hydrogen ≈ 1.5; claude-x `usd` null, `rate` null, `tokens.in` 5e5; top-level `usd` ≈ 6.3 as before.
  - "costOf: byFamily at a regional location": same tok at "us-central1" → neon `usd` ≈ 5.28, `factor` 1.1.
- [ ] **Step 2: Run.** `node --test tests/antigravity-payg.test.mjs` — Expected: FAIL (`byFamily` undefined).
- [ ] **Step 3: Implement** in `costOf`.
- [ ] **Step 4: Run.** Expected: PASS, the file's other tests too.

### Task 2: The model lines

**Files:**
- Modify: `src/mods/dock-quotas/view.js` (new `spendModelRows`; `quotaGroups` inserts them; `stripItems` filter)
- Modify: `src/mods/dock-quotas/draw.js` (`hasBar`, `quotaRowEl` for `spend-model`)
- Test: `tests/quotas-view.test.mjs`
- Modify: `README.md` (the Antigravity Google Cloud paragraph: a line per model, tooltip with prices)

**Interfaces:**
- Consumes: Task 1's `byFamily` (on each spend window, since `spendWindows` spreads `costOf`'s result).
- Produces: rows `{ kind: "spend-model", label, short: null, value, usage: value, detail: "", stale, tooltip, percent: null, pace: null, reset: null }`; `value` `$x.xx` or `<n> tok`.

- [ ] **Step 1: Write the tests** (reuse `spendReading`, `PNOW`, `AGY`, `both` in the file).
  - "quotaGroups: a line per model after each spend total, most expensive first": month tok as Task 1 → Antigravity group labels `["today", "neon", "month", "neon", "hydrogen", "claude-x"]`; the month's neon row `value` "$4.80", `kind` "spend-model".
  - "quotaGroups: a model line's tooltip lists the price": neon month tooltip equals `gemini-4-neon · month: $4.80 · 1.0M in × $3.00 = $3.00 · 2.0M cached × $0.15 = $0.30 · 100k out × $15.00 = $1.50 · $ per 1M tokens, global, list prices 2026-12-16`.
  - "quotaGroups: an unpriced model reads tokens, last": claude-x `value` "500k tok", tooltip starts `claude-x · month: 500k tok · no rate for it`.
  - "quotaGroups: regional tooltip": reading with `location: "us-central1"` → neon month `value` "$5.28", tooltip contains ` · ×1.1 outside global · ` and `$3.30` for the in part.
  - "quotaGroups: no cloud tokens, no model lines": `spendReading(null, {})` → labels `["today", "neon", "month"]` (today keeps the fixture's neon).
  - "quotaGroups: both plans: model lines under Google Cloud": `both()` labels `["Antigravity Starter Quota", "weekly", "Google Cloud", "today", "neon", "month", "neon"]` (replaces the existing expectation in "quotaGroups: both plans used → a section line over each part").
  - "stripItems leaves model lines out": the existing stripItems test still gives two items, add month tok with two families and assert the same two.
- [ ] **Step 2: Run.** `node --test tests/quotas-view.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement.** `quotaGroups`: after `quotaRows`, each spend row followed by `spendModelRows` of its window (rows and windows line up: one row per window), then `withSections` as now (it must count `spend-model` with the spend part: `r.kind?.startsWith("spend")`). `stripItems`: also drop `spend-model`. `draw.js`: `hasBar` false for `spend-model`; `quotaRowEl` draws it with the label indented 12px and `t.dim`, the value column 52 wide like spend.
- [ ] **Step 4: Run.** `node --test tests/quotas-view.test.mjs tests/antigravity-payg.test.mjs tests/dock-quotas*.test.mjs tests/dock-limits*.test.mjs` (the globs that exist) — Expected: PASS.
- [ ] **Step 5: README** sentence.

### Task 3: Build, deploy, check on screen

- [ ] **Step 1:** `npm run build:app`; `node --test --test-timeout=180000` — Expected: exit 0 except the known `tests/dock-core-class.test.mjs` (registerHooks on Node 22.14), which fails the same without this change.
- [ ] **Step 2:** `npm run deploy` (background, 10-minute watchdog) — Expected: `check passed: dock-quotas`, `check passed: dock-limits`.
- [ ] **Step 3:** `herdr-app shot`: the Quotas panel's Google Cloud part shows today, neon, month, neon (this month's data has only neon on Google Cloud); no re-render banner; `herdr-app status` errors `[]`. The bottom strip still reads `today $… mo $…`.

### Finish

- [ ] Fresh whole-change review (most capable model), one fix pass, then ask Adam before the commits and push.
