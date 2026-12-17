# Overview Quota Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Quota report on the Overview page: Antigravity's estimated Google Cloud spend against an adjustable monthly limit, per day and per model (columns + pie), filtered by month or day, with toasts at 80% and 100%; Claude and Codex as one line each.

**Architecture:** The agy usage helper keeps a per-day history (13 months) and prints it; Quotas shares it with the rates, limit and location under one shared key and raises the budget toasts after each run; Overview prices it (pure `src/shared/quota-report.js`), draws day columns as boxes and the pie as an SVG file it writes, and edits the limit in `antigravity.json`.

**Tech Stack:** Herdr mods (gpui-kit / gpui-base / herdr host API), Node helper scripts, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-17-overview-quota-report-design.md`

## Global Constraints

- The $ is an estimate: tokens × list price via `costOf` (`src/shared/antigravity-payg.js`); only the `cloud` side counts; labelled "est.".
- No limit in code: the limit is `monthlyBudgetUsd` in `<app home>/herdr-dock/antigravity.json`; unset → "Set a monthly limit", no toasts.
- Thresholds exactly `[80, 100]` percent of the limit, each once per month; state in `<app home>/herdr-dock/agy-budget-alerts.json`.
- History: 13 months of days (the current month and the 12 before it); older days dropped.
- Pie files: `<app home>/herdr-dock/report/pie-<key>.svg`, shown as `image("herdr-dock/report/pie-<key>.svg")`; the helper deletes ones older than 7 days.
- No `structuredClone` (Herdr runtime lacks it). Copy with spreads / `JSON.parse(JSON.stringify(x))`.
- `writeTextFile(path, text, expected)` needs the file's current text (null = new file); a stale snapshot rejects.
- Day keys are local `YYYY-MM-DD`, months `YYYY-MM` (as the helper already uses).
- Overview must work at full width, ~680 px and ~360 px (pie + legend wrap under the columns).

## Review Focus

- Local midnight / month rollover while Overview is open: "today" and the current month move on; a selected past month stays selected; pace shows only for the current month.
- `antigravity.json` that is invalid JSON, or holds `rates`: saving the limit must not clobber it (invalid → refuse with a message; `rates` kept).
- Junk limit input (`abc`, `0`, `-5`, empty): refused, file unchanged.
- A period with only unpriced models: no pie slices, legend lists tokens, total reads `$0.00`, no division by zero.
- `writeTextFile` rejecting a stale snapshot (file changed under us): re-read and retry once, else show the error under the field.

---

### Task 1: Helper keeps a per-day history and tidies old pies

**Files:**
- Modify: `scripts/herdr-agy-usage.mjs` (the `mtimeMs < monthStart` skip, the `files` loop, output, new `--tidy`)
- Modify: `src/shared/antigravity-payg.js` (`parseAgyUsageOutput`)
- Test: `tests/antigravity-usage.test.mjs`, `tests/antigravity-payg.test.mjs`

**Interfaces:**
- Produces: helper output gains `days: { "YYYY-MM-DD": { cloud: {family: {in, cached, out}}, other: {...} } }` for days from the first day of (current month − 12) to today; `today`/`month`/`cloud`/`other` unchanged. `parseAgyUsageOutput` returns null when `days` is not an object.
- Produces: `--tidy <dir>` deletes `pie-*.svg` in `<dir>` with mtime older than 7 days (missing dir is fine).

- [ ] **Step 1: Write the failing tests** (replace "a file last changed before this month is skipped")
  - `helper: a file last changed before this month still gives its days, outside the month` — transcript with a turn on `2026-11-20T01:00:00Z`, mtime 2026-11-30 → `out.days["2026-11-20"].other` = `{ "gemini-4-neon": { in: 4, cached: 0, out: 0 } }`, `out.other.month` = `{}`.
  - `helper: a conversation whose transcript is gone keeps its days from the cache` — run, delete the transcript folder, run again → same `days`.
  - `helper: days before the 13-month window are dropped` — turn on `2025-11-30T01:00:00Z` → no `"2025-11-30"` key; turn on `2025-12-01T01:00:00Z` (Taipei) → key present.
  - `helper: --tidy deletes pie files older than 7 days only` — dir with `pie-a.svg` (mtime 8 days before NOW), `pie-b.svg` (1 day), `other.svg` (8 days) → only `pie-a.svg` gone. NOW comes from `HERDR_DOCK_NOW_MS`.
  - In `tests/antigravity-payg.test.mjs`: `parseAgyUsageOutput: no days → null`, and an existing valid fixture gains `days: {}`.
- [ ] **Step 2: Run** `node --test tests/antigravity-usage.test.mjs tests/antigravity-payg.test.mjs` — expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Read every transcript (no month skip), cached by the existing key; keep `old[id]` (and `oldRecords[id]`) for ids whose transcript is gone; drop day keys before the window and file entries left with no days; sum `days` across files; `--tidy` uses `readdirSync` + `statSync` + `rmSync`, all errors ignored. Update the header comment's output line.
- [ ] **Step 4: Run** the same command — expected: all PASS.
- [ ] **Step 5: Commit** `git add scripts/herdr-agy-usage.mjs src/shared/antigravity-payg.js tests/antigravity-usage.test.mjs tests/antigravity-payg.test.mjs` — `feat(quotas): the agy usage helper keeps 13 months of per-day sums and tidies old report pies`.

### Task 2: Report model (pure)

**Files:**
- Create: `src/shared/quota-report.js`
- Test: `tests/quota-report.test.mjs`

**Interfaces:**
- Consumes: `costOf(tok, rates, location)` from `antigravity-payg.js`; Task 1's `days`.
- Produces:
  - `REPORT_THRESHOLDS = [80, 100]`
  - `monthsWithSpend(days) -> string[]` — `"YYYY-MM"` with any cloud tokens, newest first.
  - `periodSpend(days, dayKeys, rates, location) -> { usd: number, models: [{ family, usd: number|null, tokens: number }] }` — cloud side only; priced models by usd desc, then unpriced by tokens desc; `usd` sums priced only (0 when none).
  - `monthReport(days, month, rates, location, budgetUsd, nowMs) -> { month, label, current, columns: [{ day, n, usd, models }], usd, models, budgetUsd, usedPercent: number|null, paceUsd: number|null }` — one column per calendar day; `label` like `"Dec 2026"`; `paceUsd` = usd ÷ days elapsed (today counts) × days in month, current month only.
  - `dayReport(days, day, rates, location) -> { day, label, usd, models }` — `label` like `"17 Dec"`.
  - `modelOrder(days, rates, location) -> string[]` — families by total priced usd over all days (stable colour order).
  - `reportShare(usage, settings, location) -> { days, rates, budgetUsd, location, fetchedMs, problem }` — what Quotas shares.

- [ ] **Step 1: Write the failing tests** — `periodSpend` with neon (priced) + `claude-x` (unpriced) → neon first, claude-x last with `usd: null`; only-unpriced period → `{ usd: 0, models: [claude-x] }` (Review Focus); `monthReport` for 2026-12 at NOW 2026-12-17 Taipei: 31 columns, `columns[16].day === "2026-12-17"`, `paceUsd === usd / 17 * 31`, `usedPercent === usd / 300 * 100` with budget 300, `null` with no budget; for 2026-11: `current: false`, `paceUsd: null`; rollover: NOW = `2026-12-31T16:00:00Z` (1 Jan local) → `monthReport(..., "2026-12", ...)` has `current: false`; `monthsWithSpend` ignores months with only `other` tokens; regional location applies ×1.1 (matches `costOf`).
- [ ] **Step 2: Run** `node --test tests/quota-report.test.mjs` — FAIL (module missing).
- [ ] **Step 3: Implement** the functions above in `src/shared/quota-report.js` (no host imports).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(quotas): a pure report model for Antigravity's spend by month, day and model`.

### Task 3: Limit and alerts (pure)

**Files:**
- Modify: `src/shared/quota-report.js`
- Test: `tests/quota-report.test.mjs`

**Interfaces:**
- Produces:
  - `parseLimit(input: string) -> number|null` — accepts `300`, `$300`, ` 300.50 `; null for empty, non-numeric, ≤ 0.
  - `withLimit(text: string|null, usd: number) -> { text: string } | { error: string }` — sets `monthlyBudgetUsd`, keeps every other key; null text → `{ monthlyBudgetUsd }`; invalid JSON or non-object → `{ error: "antigravity.json isn't valid JSON; fix it before setting a limit" }`.
  - `budgetAlerts(state, month, usd, budgetUsd) -> { fire: number|null, state }` — `state = { month, budgetUsd, fired: number[] }`; a new month or a changed `budgetUsd` resets `fired`; returns the highest newly crossed threshold (crossing 80 and 100 at once → `fire: 100`, both marked); no budget → `fire: null`, state unchanged.
  - `alertToast(threshold, usd, budgetUsd) -> { title, body, level }` — 80: `{ title: "Antigravity at 80% of $300", body: "Estimated $241.20 of $300 this month on Google Cloud", level: "warning" }`; 100: title `"Antigravity reached $300"`, level `"error"`. Amounts as `$x.xx`, the limit without cents when whole.

- [ ] **Step 1: Write the failing tests** — the Review Focus cases: `parseLimit("abc")`, `("0")`, `("-5")`, `("")` → null; `withLimit('{"rates":{"x":{"input":1,"cachedInput":0,"output":2}}}', 300)` keeps `rates`; `withLimit("{oops", 300)` → error; `budgetAlerts` sequence 79% → none, 81% → 80, 82% → none, 101% → 100; new month resets; changed budget resets; jump 50% → 120% → `fire: 100`, `fired: [80, 100]`; `alertToast(80, 241.2, 300)` equals the exact copy above.
- [ ] **Step 2: Run** `node --test tests/quota-report.test.mjs` — new tests FAIL.
- [ ] **Step 3: Implement** in `src/shared/quota-report.js`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(quotas): the monthly limit's parsing, saving and 80%/100% alerts (pure)`.

### Task 4: Pie SVG (pure)

**Files:**
- Modify: `src/shared/quota-report.js`
- Test: `tests/quota-report.test.mjs`

**Interfaces:**
- Produces:
  - `pieSlices(models, colorOf: (family) => string) -> [{ family, share, color }]` — priced models with usd > 0, shares summing to 1.
  - `pieSvg(slices, size: number, background: string) -> string` — `<svg … width=size height=size>`; one slice → a full `<circle>`; else `<path d="M c c L … A r r 0 large 1 …Z">` per slice from 12 o'clock clockwise; a ring gap of 1 px in `background` between slices.
  - `pieKey(slices, size) -> string` — 8 hex chars, FNV-1a over size + each `color:share` rounded to 0.001.

- [ ] **Step 1: Write the failing tests** — two slices 0.75/0.25: two `<path`, the first's large-arc flag `1`; one slice: one `<circle` and no `<path`; empty slices: an svg with no shapes; `pieKey` same input → same key, a share change of 0.002 → different key.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(quotas): a pie chart as SVG for the report (pure)`.

### Task 5: Quotas shares the history and raises the budget toasts

**Files:**
- Modify: `src/mods/dock-quotas/main.js` (`reloadAgyUsage`, ~lines 276-300)

**Interfaces:**
- Consumes: Task 1 output, `reportShare`, `monthReport`, `budgetAlerts`, `alertToast`.
- Produces: shared key `dock.quotas.agyReport` = `reportShare(...)` (set only when its JSON changes); helper run with `--tidy ${root}/herdr-dock/report`.

- [ ] **Step 1: Implement.** After a good run: build the share (location from `this.agyBase?.location`), `setShared` when changed; read `agy-budget-alerts.json` (missing → `{ month: null, budgetUsd: null, fired: [] }`), run `budgetAlerts` with the current month's `monthReport(...).usd`; on `fire`, `notify({ ...alertToast(...) })` from `herdr`, then `writeTextFile` the new state with the text read as `expected`.
- [ ] **Step 2: Run** `npm test` — the counts and exit code as before this task (only `dock-core-class` failing on Node 22.14's missing `registerHooks`).
- [ ] **Step 3: Build, deploy, check on screen.** `npm run build:app && npm run deploy`; in Herdr read `dock.quotas.agyReport` (via the shared-state method in memory `herdr-runtime-gaps`) and confirm `days` is there. Then put the left panel in `icons` and in `hidden` mode for 3 minutes each and check whether `fetchedMs` keeps advancing. **Record the answer in the plan's Task 7 line.**
- [ ] **Step 4: Commit** `feat(quotas): share Antigravity's daily history and toast at 80% and 100% of the monthly limit`, then `build(quotas): rebuild app/ …` with the `app/` paths.

### Task 6: The report on the Overview page

**Files:**
- Create: `src/mods/dock-overview/report.js` (drawing), `src/mods/dock-overview/report-view.js` (pure view model)
- Modify: `src/mods/dock-overview/main.js` (state, section placement under the status counts), `README.md` (Overview section)
- Test: `tests/overview-report.test.mjs`

**Interfaces:**
- Consumes: shared `dock.quotas.agyReport`, `dock.quotas.readings` (`quotaGroups`, `stripItems` from `dock-quotas/view.js`, as `dock-limits` does), Tasks 2-4.
- Produces: `reportView(share, readings, sel, nowMs) -> { months, sel, month: monthReport|null, day: dayReport|null, focus: { usd, models }, others: [{ title, text }], limit: { usd|null, text }, empty: string|null }` with `sel = { month, mode: "month"|"day", day }`; `defaultSel(share, nowMs)`; `stepMonth(sel, months, dir)`.

- [ ] **Step 1: Write the failing tests** — `defaultSel` → current month, mode month, day = today; `stepMonth` only to months in `months`; a selected past month survives a NOW past midnight; `focus` is the day's report in day mode; no share → Antigravity part absent, `others` still listed; a month with no cloud spend → `empty === "No Google Cloud spend in Dec 2026"`; no limit → `limit.text === "Set a monthly limit"`.
- [ ] **Step 2: Run** `node --test tests/overview-report.test.mjs` — FAIL.
- [ ] **Step 3: Implement `report-view.js`.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Implement `report.js` + wiring.** Header row: title, `‹ label ›`, Month | Day. Claude/Codex lines from `others`. Limit line: `$x of $limit`, bar (`quotaBar` look), "on pace for $y"; click the limit → `InputState` field; Enter → `parseLimit` → read `antigravity.json` → `withLimit` → `writeTextFile(path, text, readText)`; on reject re-read and retry once, else show the error under the field (Review Focus). Columns: one box column per day, height ∝ day usd ÷ max day usd in the month, segments coloured by `modelOrder` index into `[t.accent, t.done, t.working, t.blocked, t.muted]`, tooltip `17 Dec · $12.40 · neon $9.10 · carbon $3.30`, click → `{ mode: "day", day }`, selected column outlined. Pie: `pieSlices` → `pieKey` → write `herdr-dock/report/pie-<key>.svg` once per key per session (read first for `expected`) → `image(...)` 140 px; legend rows `● neon  $120.00  64%`, unpriced as `claude-x  1.2M tok`. Below ~680 px wide the pie and legend wrap under the columns. README: the report, the limit field and the toasts.
- [ ] **Step 6: Run** `npm test`, `npm run build:app && npm run deploy`; on screen (memory `check-dock-page-on-screen`): open Overview at full, ~680 and ~360 px; step months, switch Day, click a column, set the limit to 300 and see the Quotas month bar follow.
- [ ] **Step 7: Commit** `feat(overview): a quota report with Antigravity's spend by day and model, a pie, and an adjustable monthly limit`, then the `build(overview): rebuild app/ …` commit.

### Task 7: Fallback polling (only if Task 5 Step 3 found Quotas stops while the left panel is collapsed)

Result of the check (2026-12-17): Quotas keeps running with the left panel in `icons` and in `hidden` mode (dock.quotas.top.at refreshed 11 s and 22 s before each 150 s window ended). **Skipped.**

**Files:**
- Modify: `src/mods/dock-overview/main.js`; move the run-and-alert code from Task 5 into `src/mods/_agy-report.js` used by both mods.

- [ ] **Step 1:** Extract `runAgyReport(cx, root, location) -> Promise<share|null>` (helper run, share, alerts) into `src/mods/_agy-report.js`; Quotas calls it as before.
- [ ] **Step 2:** Overview calls it every 60 s when `dock.quotas.agyReport.fetchedMs` is older than 120 s, one run at a time.
- [ ] **Step 3:** `npm test`; build, deploy; repeat Task 5 Step 3's check with the left panel hidden: `fetchedMs` advances.
- [ ] **Step 4: Commit** `feat(overview): keep Antigravity's report and alerts running while Quotas is collapsed` + the build commit.

### Final step: push

- [ ] Spec and plan docs go in the first feature commit (`git add docs/superpowers/specs/2026-12-17-overview-quota-report-design.md docs/superpowers/plans/2026-12-17-overview-quota-report.md`). Push to `main` only when Adam says so.
