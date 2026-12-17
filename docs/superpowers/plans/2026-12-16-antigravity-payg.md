# Antigravity on a Google Cloud project: estimated spend — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When agy bills through a Google Cloud project, Quotas' Antigravity group shows today's and this month's estimated spend (USD) from the local transcripts, instead of a stale Starter Quota reading.

**Architecture:** The status-line writer records each event's mode (`quota` / `cloud` / `none`) and, per conversation, when the cloud mode began. A Node helper shipped in dock-quotas sums this month's `transcript.jsonl` tokens by local day and model family, attributes each turn to the cloud mode or not, and prints one JSON line. A pure module prices it (built-in dated rates, per-PC overrides) into two `spend` windows that the existing Quotas rows, the strip and the warnings draw.

**Tech Stack:** Node (writer, helper), Herdr mod API (`exec`, `readTextFile`, `appHome`, `watchFolder`), `node --test`, `npm run build:app`, `npm run deploy`.

**Spec:** `docs/superpowers/specs/2026-12-16-antigravity-payg-design.md`

## Calls this plan makes beyond the spec (Adam can overrule)

1. **Rates live in `<app home>/herdr-dock/antigravity.json`**, per PC like `k8s.json` and `notes.json`, not in `config/dock.json`: mods only see `regions` from the config (`src/mods/dock-core/main.js:593`).
2. **The mode is "cloud", labelled "Google Cloud", not "pay-as-you-go"**: nothing local tells pay-as-you-go from Gemini Enterprise.
3. **A turn counts as Google Cloud** only when its conversation has a record with `cloud_from` set, and the turn is no earlier than `cloud_from - 120 s` and later than `quota_last`. Every other turn (including all of today's turns before this ships, and subagent conversations the status line never reports) goes to "not attributed", shown in the tooltip with its own estimate.
4. **The helper's per-file cache goes in `<app home>/herdr-dock/agy-usage-cache.json`**, passed as `--cache`. Not in `statusline-cache/`: Quotas watches that folder, and a write there would re-run the helper.
5. **The helper runs at most once a minute**, only while the cache says `mode: "cloud"`.
6. **Not priced:** cache writes (charged from 2027-01-12; the transcript doesn't log them) and long-context surcharges (the pricing page doesn't say whether they apply to Gemini 4).

## Global Constraints

- Work directly on `main`. Each commit and push needs Adam's yes. `app/` is rebuilt with `npm run build:app` and committed separately (`build(quotas): rebuild app/ …`), as the repo's history does.
- No Jira ticket: commits use the repo's conventional style (`feat(quotas): …`).
- The writer and helper never throw out and never print anything but their one result. The writer prints nothing.
- No prompt text, paths, project id or account details in any cache file. A conversation id (`[\w-]{1,64}`) is allowed.
- No `structuredClone` in mod code (Herdr's runtime lacks it; Node tests don't catch that).
- Built-in rates, USD per 1M tokens, Standard Global, as of `2026-12-16`:
  `gemini-4-neon` 3.00 / 0.15 / 15.00, `gemini-4-hydrogen` 1.50 / 0.075 / 7.50, `gemini-4-carbon` 4.00 / 0.20 / 20.00, `gemini-4-argon` 4.00 / 0.20 / 20.00 (input / cache read / output). Non-global factor `1.1`.
- Every amount is labelled an estimate: "est." in the plan badge, "estimate at list prices" in each tooltip.

## Review Focus

1. **Switching back to the Starter Quota while `gcp` stays in settings.json**: events carry quota again, so the mode must go back to `quota` and the Starter bars must return. Task 1 test.
2. **A transcript line half-written by agy, or not JSON**: skipped; the other lines still count. Task 3 test.
3. **Turns either side of local midnight in UTC+8** (`15:59Z` and `16:01Z`): different local days. Task 3 test.
4. **A model with no rate** (a third-party model, a new Gemini): its tokens are shown, never priced at $0. Task 2 test.
5. **The helper fails or prints junk**: the last spend reading stays (marked stale after 10 min); nothing crashes. Task 2 test (junk → null) and Task 5 on-screen check.

---

### Task 1: The writer records the mode and the conversations

**Files:**
- Modify: `scripts/herdr-agy-statusline.mjs`
- Test: `tests/antigravity.test.mjs`

**Interfaces:**
- Produces the cache (`~/.gemini/antigravity-cli/statusline-cache/agy-statusline.json`), new keys beside the existing ones:
  - `mode`: `"quota"` (the event had at least one bucket), `"cloud"` (no bucket, and settings.json has a non-empty `gcp.project`), or `"none"`.
  - `last_event_unix`: seconds, every event.
  - `gcp_location`: `gcp.location` if a string ≤ 64 chars, else `null`.
  - `plan`: `event.plan_tier` if a string; otherwise `null` in mode `cloud`, `prev.plan` otherwise.
  - `sessions`: `{ [id]: { cloud_from: number|null, quota_last: number|null, seen: number } }` (seconds). `id` is the folder name before `/.system_generated/` in `event.transcript_path`, else `event.conversation_id`, used only if it matches `/^[\w-]{1,64}$/`; no id, no record. A `quota` event sets `quota_last`; a `cloud` event sets `cloud_from` if null. At most 200 entries; the ones with the oldest `seen` go.
  - `buckets` and `fetched_at_unix`: unchanged rules (kept when an event has none).

- [ ] **Step 1: Write the failing tests** (extend `write()` to accept a `settings` object written to `<home>/.gemini/antigravity-cli/settings.json` first)

```js
test("writer: a Google Cloud event sets mode cloud, clears the plan and records the conversation", () => {
  // settings { gcp: { project: "proj-x", location: "global" } }; payload = fixture minus quota and plan_tier,
  // transcript_path "/home/u/.gemini/antigravity-cli/brain/abc-123/.system_generated/logs/transcript.jsonl"
  // first the plain fixture (quota) with the same transcript_path, then the cloud payload
  assert.equal(c.mode, "cloud");
  assert.equal(c.plan, null);
  assert.equal(c.gcp_location, "global");
  assert.ok(c.sessions["abc-123"].quota_last > 0);
  assert.ok(c.sessions["abc-123"].cloud_from >= c.sessions["abc-123"].quota_last);
  assert.equal(c.fetched_at_unix, before.fetched_at_unix);   // buckets and their time kept
  for (const leak of ["proj-x", "transcript", "/home/u", "email"]) assert.ok(!text.includes(leak), leak);
});
test("writer: a quota event after Google Cloud goes back to mode quota", () => { /* cloud, then fixture → mode "quota", plan "Google AI Pro" */ });
test("writer: no quota and no gcp is mode none and keeps the last plan", () => { /* no settings file */ });
test("writer: keeps the 200 most recently seen conversations", () => { /* 201 events with ids c0..c200 → c0 gone, c200 kept */ });
```

- [ ] **Step 2: Run** `node --test tests/antigravity.test.mjs` — the new tests fail (no `mode`), the old ones pass.
- [ ] **Step 3: Implement in `scripts/herdr-agy-statusline.mjs`**: read settings.json with `readFileSync` in a try (missing or bad JSON = no gcp); compute the keys above; keep the header comment's promise ("No paths, prompts or account details") true.
- [ ] **Step 4: Run** `node --test tests/antigravity.test.mjs` — all pass.
- [ ] **Step 5: Commit** `git add scripts/herdr-agy-statusline.mjs tests/antigravity.test.mjs docs/superpowers/specs/2026-12-16-antigravity-payg-design.md docs/superpowers/plans/2026-12-16-antigravity-payg.md` (the spec and plan go with the first code) — `feat(quotas): Antigravity writer records the Google Cloud mode per conversation`

### Task 2: Prices and spend windows (pure)

**Files:**
- Create: `src/shared/antigravity-payg.js`
- Test: `tests/antigravity-payg.test.mjs`

**Interfaces:**
- Consumes: the helper's output (Task 3): `{ ok: true, fetchedMs, today: "YYYY-MM-DD", month: "YYYY-MM", monthStartsMs, todayEndsMs, monthEndsMs, cloud: { today: Tok, month: Tok }, other: { today: Tok, month: Tok } }`, `Tok = { [family]: { in, cached, out } }`.
- Produces:
  - `PRICES_AS_OF = "2026-12-16"`, `DEFAULT_RATES` (Global Constraints table, keys `input`, `cachedInput`, `output`), `NON_GLOBAL_FACTOR = 1.1`, `SPEND_STALE_MS = 10 * 60e3`.
  - `familyOf(model: string): string` — strips one trailing `-(low|medium|high|xhigh|extra)`.
  - `readRateSettings(text: string|null): { rates, budgetUsd: number|null, problem: string|null }` — per-family override of `DEFAULT_RATES`; missing file → defaults, no problem; bad JSON or a non-positive / non-number rate → defaults for that part and a `problem` sentence.
  - `parseAgyUsageOutput(stdout: string): usage|null`.
  - `costOf(tok: Tok, rates, location: string|null): { usd: number|null, unpriced: string[], tokens: { in, cached, out } }` — `usd` is null when no family in `tok` has a rate.
  - `spendWindows(usage, settings, location, nowMs): window[]` — `[today, month]`, each `{ kind: "spend", label: "today"|"month", short: "today"|"mo", usd, tokens, unpriced, other: costOf(other…), usedPercent, resetsMs, durationMs, startsMs }`. `usedPercent`: month with a budget → `usd / budgetUsd * 100`; otherwise `null`. `resetsMs`: `todayEndsMs` / `monthEndsMs`. Month: `startsMs = monthStartsMs`, `durationMs = monthEndsMs - monthStartsMs`.
  - `withSpend(reading, usage, settings, nowMs): reading` — the cache reading with `windows = spendWindows(…)`, `plan: "Google Cloud · est."`, `fetchedMs = usage.fetchedMs`, `stale = nowMs - usage.fetchedMs > SPEND_STALE_MS`.

- [ ] **Step 1: Write the failing tests**

```js
test("familyOf strips the effort suffix only", () => {
  assert.equal(familyOf("gemini-4-neon-high"), "gemini-4-neon");
  assert.equal(familyOf("gemini-4-hydrogen-xhigh"), "gemini-4-hydrogen");
  assert.equal(familyOf("gemini-4-carbon"), "gemini-4-carbon");
});
test("costOf: neon at global and non-global prices", () => {
  const tok = { "gemini-4-neon": { in: 150608, cached: 1080814, out: 11838 } };
  assert.ok(Math.abs(costOf(tok, DEFAULT_RATES, "global").usd - 0.7915161) < 1e-9);
  assert.ok(Math.abs(costOf(tok, DEFAULT_RATES, "us-central1").usd - 0.87066771) < 1e-9);
});
test("costOf: a family with no rate is listed, never priced at 0", () => {
  assert.deepEqual(costOf({ "claude-x": { in: 10, cached: 0, out: 5 } }, DEFAULT_RATES, "global"), { usd: null, unpriced: ["claude-x"], tokens: { in: 10, cached: 0, out: 5 } });
  const mixed = costOf({ "claude-x": { in: 10, cached: 0, out: 5 }, "gemini-4-hydrogen": { in: 1e6, cached: 0, out: 0 } }, DEFAULT_RATES, "global");
  assert.equal(mixed.usd, 1.5); assert.deepEqual(mixed.unpriced, ["claude-x"]);
});
test("readRateSettings: overrides one family, keeps the rest; junk falls back with a problem", () => {
  const s = readRateSettings('{"rates":{"gemini-4-neon":{"input":2,"cachedInput":0.1,"output":10}},"monthlyBudgetUsd":50}');
  assert.equal(s.rates["gemini-4-neon"].input, 2); assert.equal(s.rates["gemini-4-hydrogen"].input, 1.5); assert.equal(s.budgetUsd, 50);
  assert.equal(readRateSettings(null).problem, null);
  assert.ok(readRateSettings("{").problem);
});
test("spendWindows: month has a % only with a budget; resets at the helper's ends", () => { /* budget 50, month usd 10 → 20; no budget → null; today.usedPercent null */ });
test("parseAgyUsageOutput: junk and ok:false are null", () => {
  assert.equal(parseAgyUsageOutput("junk"), null);
  assert.equal(parseAgyUsageOutput('{"ok":false,"error":"x"}'), null);
});
```

- [ ] **Step 2: Run** `node --test tests/antigravity-payg.test.mjs` — fails (no module).
- [ ] **Step 3: Implement** `src/shared/antigravity-payg.js` (pure, no Node built-ins, no `structuredClone`).
- [ ] **Step 4: Run** `node --test tests/antigravity-payg.test.mjs` — all pass.
- [ ] **Step 5: Commit** `git add src/shared/antigravity-payg.js tests/antigravity-payg.test.mjs` — `feat(quotas): Antigravity Google Cloud prices and spend windows`

### Task 3: The usage helper

**Files:**
- Create: `scripts/herdr-agy-usage.mjs`
- Modify: `scripts/build.mjs:104` (copy it into `mods/dock-quotas/`, next to the writer)
- Test: `tests/antigravity-usage.test.mjs`; `tests/build.test.mjs:294` (assert the copy exists)

**Interfaces:**
- Consumes: the cache's `sessions` (Task 1).
- Produces: `node herdr-agy-usage.mjs --cache <file>` prints one line, the usage shape in Task 2's Consumes (`fetchedMs` = now), or `{"ok":false,"error":"…"}`; exit 0 always. `HERDR_DOCK_NOW_MS` overrides now (tests). Days and month are local time.
- Reads `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl` only; skips files whose mtime is before the local month's start. Only lines with `type === "PLANNER_RESPONSE"` and numeric token fields count. Per-file cache entry keyed by `mtimeMs`, `size` and the conversation's record (JSON), holding sums by local day × family × cloud/other.

- [ ] **Step 1: Write the failing tests** (spawn with `env: { HOME, USERPROFILE: HOME, TZ: "Asia/Taipei", HERDR_DOCK_NOW_MS }`, now = `2026-12-17T02:00:00Z`)

```js
test("helper: a recorded Google Cloud conversation counts as cloud, another as other", () => {
  // brain/aaa (sessions.aaa.cloud_from = 2026-12-16T10:00Z) and brain/bbb (no record), one neon-high turn each on 12-17
  assert.deepEqual(out.cloud.today, { "gemini-4-neon": { in: 100, cached: 200, out: 30 } });
  assert.deepEqual(out.other.today, { "gemini-4-neon": { in: 1, cached: 2, out: 3 } });
});
test("helper: turns either side of local midnight land on different days", () => {
  // created_at 2026-12-16T15:59:00Z and 2026-12-16T16:01:00Z → only the second is in today (2026-12-17); both in month
});
test("helper: skips junk lines, other types and transcript_full.jsonl", () => { /* half a JSON line, a GENERIC line, a full file with big numbers */ });
test("helper: a file last changed before this month is skipped", () => { /* utimesSync to 2026-11-30 */ });
test("helper: an unchanged file comes from the cache", () => {
  // run once; rewrite the file with different numbers but the same size; utimesSync back to the old mtime; run again → same output
});
test("helper: no brain folder is ok with nothing counted", () => { assert.equal(out.ok, true); assert.deepEqual(out.cloud.month, {}); });
```

- [ ] **Step 2: Run** `node --test tests/antigravity-usage.test.mjs` — fails (no helper).
- [ ] **Step 3: Implement** `scripts/herdr-agy-usage.mjs` (header comment in the style of `herdr-claude-usage.mjs`: what it reads, what it prints, that it stores no text) and the `build.mjs` copy.
- [ ] **Step 4: Run** `node --test` (whole suite) — all pass; note the count.
- [ ] **Step 5: Commit** `git add scripts/herdr-agy-usage.mjs scripts/build.mjs tests/antigravity-usage.test.mjs tests/build.test.mjs` — `feat(quotas): helper that sums Antigravity transcript tokens by day`

### Task 4: The reading and the rows

**Files:**
- Modify: `src/shared/antigravity.js` (`parseAgyCache`)
- Modify: `src/mods/dock-quotas/view.js` (`labelOf`, `shortOf`, `quotaRows`, `stripItems`)
- Modify: `src/mods/dock-quotas/draw.js` (`quotaRowEl`)
- Test: `tests/antigravity.test.mjs`, `tests/quotas-view.test.mjs`

**Interfaces:**
- Consumes: `withSpend` windows (Task 2).
- Produces: `parseAgyCache(text, nowMs)` also returns `mode` and `location`. In mode `cloud` it returns `{ …, windows: [], plan: null, fetchedMs: last_event_unix * 1000 }` (no Starter buckets), not null. Other modes: unchanged.
- `quotaRows` for `kind: "spend"`: `value`/`usage` = `$` + `usd.toFixed(2)`, or the token total as `"1.2M tok"` when `usd` is null; `percent` = `usedPercent`; `pace` = month with a budget → `(nowMs - startsMs) / durationMs`, else null; `reset` = `shortReset(resetsMs)`; `tooltip` = `Antigravity · month: $8.90 of $50 budget · 1.2M in / 3.4M cached / 40k out · estimate at list prices (global, 2026-12-16) · not attributed: $0.80 · source: agy transcripts` (parts without data left out; unpriced families named).
- `stripItems` items carry `kind`. `quotaRowEl`: a `spend` row with `percent == null` draws no bar (a `flex_1` spacer), and its usage column is 52 px wide instead of 34.

- [ ] **Step 1: Write the failing tests**

```js
test("parseAgyCache: mode cloud drops the Starter buckets and keeps the reading", () => {
  const r = parseAgyCache(JSON.stringify({ provider: "antigravity", source: "agy-statusline", plan: null, mode: "cloud", gcp_location: "global",
    fetched_at_unix: now / 1000 - 3600, last_event_unix: now / 1000 - 30, buckets: { "gemini-weekly": { remaining_fraction: 0.83, reset_time: "2026-12-23T08:18:36Z" } } }), now);
  assert.equal(r.mode, "cloud"); assert.deepEqual(r.windows, []); assert.equal(r.location, "global");
});
test("quotaRows: spend rows show dollars, or tokens when nothing is priced", () => { /* "$0.79"; "1.2M tok"; tooltip includes "estimate at list prices" */ });
test("topQuota: a spend window counts only with a budget", () => {
  // no budget → null; budget 50, usd 45 → { p: 90, what: "Antigravity month" }
});
```

- [ ] **Step 2: Run** `node --test tests/antigravity.test.mjs tests/quotas-view.test.mjs` — the new tests fail.
- [ ] **Step 3: Implement** the four files' changes.
- [ ] **Step 4: Run** `node --test` — all pass; note the count.
- [ ] **Step 5: Commit** `git add src/shared/antigravity.js src/mods/dock-quotas/view.js src/mods/dock-quotas/draw.js tests/antigravity.test.mjs tests/quotas-view.test.mjs` — `feat(quotas): Antigravity spend rows in Quotas and the strip`

### Task 5: Wire it into Quotas, document, ship

**Files:**
- Modify: `src/mods/dock-quotas/main.js` (`reloadAgy`, new `reloadAgyUsage`)
- Modify: `src/mods/dock-limits/main.js` (`item`: no bar for a `spend` item without a percent)
- Modify: `README.md` (the Antigravity bullet near line 1195, and the per-PC files list)
- Modify: `app/` (rebuilt)

**Interfaces:**
- Consumes: Tasks 2–4. `HELPER = <appHome>/mods/dock-quotas/herdr-agy-usage.mjs`, `CACHE = <appHome>/herdr-dock/agy-usage-cache.json`, `SETTINGS = <appHome>/herdr-dock/antigravity.json`, `USAGE_EVERY_MS = 60e3`.
- Behaviour: `reloadAgy` parses the cache; in mode `cloud` it calls `reloadAgyUsage` (one at a time, at most every `USAGE_EVERY_MS`), which runs `exec("node", [HELPER, "--cache", CACHE], { timeout: 30000 })`, reads `SETTINGS`, and sets `this.agy = withSpend(reading, this.agyUsage, settings, now)`. A failed or junk run keeps the last `this.agyUsage`. The 30 s timer calls `reloadAgy` as today. A `settings.problem` is added to the tooltip.

- [ ] **Step 1: Implement** the two mods' changes and the README text (where the numbers come from, that they are estimates, `antigravity.json` with an example, what isn't priced).
- [ ] **Step 2: Run** `node --test` and `npm run build:app` — all pass, build exits 0.
- [ ] **Step 3: Commit** source and docs (`feat(quotas): …`), then `app/` (`build(quotas): rebuild app/ for Antigravity spend`), each after Adam's yes.
- [ ] **Step 4: Deploy** `npm run deploy` (background, 10-minute watchdog); confirm the deployed writer and helper match `app/mods/dock-quotas/` (`diff`).
- [ ] **Step 5: Check on screen** (memory "Check a dock page on screen"): one agy turn in t3h, then Quotas at full width and ~360 px, and the bottom strip's hover panel: the Antigravity group shows "Google Cloud · est." with today/month dollars, no Starter weekly bar; the tooltip's numbers match a hand `jq` sum of today's cloud-attributed turns × the rates.
- [ ] **Step 6: Push** to `main` after Adam's yes; report the pushed commit.
