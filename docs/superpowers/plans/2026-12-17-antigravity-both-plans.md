# Antigravity: Subscription and Google Cloud in One Group — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Antigravity group says which plan is in use now (badge) and shows the subscription's quota and the Google Cloud spend side by side when both were used this month.

**Architecture:** The status-line writer stops clearing the subscription's plan on cloud events. `parseAgyCache` always returns the quota windows plus which plan is in use now. `withSpend` appends the spend windows (with their own age and staleness in `spend`) instead of replacing everything. `quotaGroups` puts a section line above each part when both parts are present. Last, an `agy usage --json` poll keeps the plan in use (and the quota) current between agy sessions.

**Tech Stack:** Node ESM, `node --test` on Node 23 (`/opt/homebrew/bin/node`), Herdr mod runtime (gpui-kit).

**Spec:** `docs/superpowers/specs/2026-12-17-antigravity-both-plans-design.md` (follows `2026-12-16-antigravity-payg-design.md`).

## Global Constraints

- Tests run on Node 23: `PATH=/opt/homebrew/bin:$PATH node --test …`. Full suite: `node --test --test-timeout=180000`.
- No `structuredClone` in mod code (Herdr runtime lacks it).
- No paths, prompts, emails or account details in any cache or fixture (the writer keeps ids, plan name, buckets, times).
- Claude's and Codex's groups don't change.
- Work on `main`. Each commit and the push wait for Adam's yes, asked once at the end with the whole diff; until then the work is deployed uncommitted for the on-screen check.
- Group badge for Google Cloud stays exactly `Google Cloud · est.`; section lines read the subscription's plan name (fallback `Subscription`) and `Google Cloud`.

## Review Focus

1. Switching back to Starter mid-month: the badge is the Starter plan, the Starter bars are fresh, and the Google Cloud section still shows the month's spend (test in Task 3).
2. A new month while on Starter: the Google Cloud section goes away, not stuck on last month's figure (Task 3).
3. On Google Cloud after the Starter window's reset: the Starter section disappears and no lone section line is left (Tasks 2 and 4).
4. A cache written by the shipped writer (`plan: null`, `mode: "cloud"`): reads without error; the quota section is labelled `Subscription` (Task 2).
5. The bottom strip (dock-limits) gets the same badge and rows from `dock.quotas.readings`: `publishable` carries `mode`, `quotaPlan` and `spend` (Task 4).

---

### Task 1: The writer keeps the subscription's plan through cloud events

**Files:**
- Modify: `scripts/herdr-agy-statusline.mjs` (the `plan:` line in `main`, and the comment above it)
- Test: `tests/antigravity.test.mjs` (the test "writer: a Google Cloud event sets mode cloud, clears the plan and records the conversation")

**Interfaces:**
- Produces: cache field `plan` = the last `plan_tier` seen (string, ≤ 64 chars) or `prev.plan`, in every mode.

- [ ] **Step 1: Change the test.** Rename it to "writer: a Google Cloud event sets mode cloud, keeps the subscription's plan and records the conversation"; seed a quota event with `plan_tier: "Google AI Pro"` first, then the cloud event; assert `c.mode === "cloud"` and `c.plan === "Google AI Pro"` (was `null`).
- [ ] **Step 2: Run it.** `node --test tests/antigravity.test.mjs` — Expected: FAIL on `c.plan`.
- [ ] **Step 3: Implement.** `plan: typeof event.plan_tier === "string" ? event.plan_tier.slice(0, 64) : prev.plan ?? null`; the comment says the plan names the subscription, whichever plan is in use now.
- [ ] **Step 4: Run it.** Expected: PASS, file 10/10.

### Task 2: `parseAgyCache` returns both parts and the plan in use

**Files:**
- Modify: `src/shared/antigravity.js` (`parseAgyCache`, header comment; new export `CLOUD_PLAN`)
- Test: `tests/antigravity.test.mjs` (replace "parseAgyCache: mode cloud drops the Starter buckets and keeps the reading")

**Interfaces:**
- Produces: `export const CLOUD_PLAN = "Google Cloud · est."`
- Produces: `parseAgyCache(text, nowMs)` → `{ source, plan, quotaPlan, fetchedMs, stale, windows, mode, location, lastEventMs, cloudSeen } | null` where
  - `mode`: the cache's `mode`, default `"quota"`; `plan`: `CLOUD_PLAN` when mode is `"cloud"`, else `quotaPlan`; `quotaPlan`: the cache's `plan` or null.
  - `windows`: the quota windows as today; in mode `"cloud"` a window whose `resetsMs <= nowMs` is left out.
  - `fetchedMs`: `fetched_at_unix * 1000` when there are windows, else `last_event_unix * 1000`; `stale` as today from that.
  - `lastEventMs`: `last_event_unix * 1000` or null; `cloudSeen`: true when any `sessions[*].cloud_from` is a number.
  - null when the text isn't an antigravity cache, or when there are no windows and mode isn't `"cloud"` and not `cloudSeen`.

- [ ] **Step 1: Write the tests.**
  - "parseAgyCache: on Google Cloud the Starter windows stay until their reset, under the cloud badge": cache `{ mode: "cloud", plan: "Antigravity Starter Quota", fetched_at_unix: NOW/1000 - 3600, last_event_unix: NOW/1000, buckets: { "gemini-weekly": { remaining_fraction: 0.83, reset_time: <NOW + 2 d> }, "gemini-5h": { remaining_fraction: 1, reset_time: <NOW − 1 h> } }, sessions: { a: { cloud_from: 1, quota_last: null, seen: 1 } } }` → `plan === CLOUD_PLAN`, `quotaPlan === "Antigravity Starter Quota"`, windows kinds `["weekly"]` (the past 5-hour is gone), `mode === "cloud"`, `cloudSeen === true`, `lastEventMs === NOW`.
  - "parseAgyCache: the shipped writer's cloud cache (no plan, no buckets) reads with no windows": `{ mode: "cloud", plan: null, last_event_unix, gcp_location: "global", buckets: {} }` → `windows: []`, `quotaPlan: null`, `fetchedMs === last_event_unix*1000`, `location: "global"`.
  - "parseAgyCache: quota mode keeps the plan as the badge and a past window as reset": `mode: "quota"`, `plan: "Google AI Pro"` → `plan === quotaPlan === "Google AI Pro"`, the past 5-hour window is still in `windows`.
  - "parseAgyCache: quota mode with no windows is null unless Google Cloud was used": no buckets, no sessions → null; with a session `cloud_from` → a reading with `windows: []`.
- [ ] **Step 2: Run.** `node --test tests/antigravity.test.mjs` — Expected: the four FAIL.
- [ ] **Step 3: Implement** in `src/shared/antigravity.js`; one parse path for both modes (no early return for cloud).
- [ ] **Step 4: Run.** Expected: PASS; the existing parseAgyCache tests still pass.

### Task 3: `withSpend` adds the spend part instead of replacing the reading

**Files:**
- Modify: `src/shared/antigravity-payg.js` (`withSpend`)
- Test: `tests/antigravity-payg.test.mjs` (replace "withSpend: the cloud reading gets the spend windows, an estimate plan, and goes stale with an old helper run")

**Interfaces:**
- Consumes: Task 2's reading (`mode`, `windows`, `location`).
- Produces: `withSpend(reading, usage, settings, nowMs)` →
  - `reading` unchanged when `reading.mode !== "cloud"` and the month's cloud tokens (in + cached + out over `usage.cloud.month`) are 0;
  - else `{ ...reading, windows: [...reading.windows, ...spendWindows(usage, settings, reading.location, nowMs)], spend: { fetchedMs: usage.fetchedMs, stale: nowMs - usage.fetchedMs > SPEND_STALE_MS, location: reading.location ?? null, ratesProblem: settings?.problem ?? null } }`. `plan`, `fetchedMs` and `stale` stay the reading's.

- [ ] **Step 1: Write the tests.**
  - "withSpend: on Google Cloud the spend windows follow the Starter ones, each part with its own age": reading `{ mode: "cloud", plan: CLOUD_PLAN, fetchedMs: NOW − 2 h, stale: true, windows: [weekly 17%] }`, usage fetched NOW − 5 s → window kinds `["weekly", "spend", "spend"]`, `plan === CLOUD_PLAN`, `stale === true`, `spend.stale === false`, `spend.fetchedMs === NOW − 5000`.
  - "withSpend: back on Starter, this month's cloud spend still shows" (Review Focus 1): `mode: "quota"`, usage with `cloud.month` neon 1000 in → three windows.
  - "withSpend: back on Starter in a new month with no cloud tokens, no spend part" (Review Focus 2): `mode: "quota"`, `cloud.month: {}` → the same object back (`assert.equal(r, reading)`).
- [ ] **Step 2: Run.** `node --test tests/antigravity-payg.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** `withSpend` as in Interfaces.
- [ ] **Step 4: Run.** Expected: PASS.

### Task 4: Section lines, the published shape, per-part staleness

**Files:**
- Modify: `src/mods/dock-quotas/view.js` (`quotaGroups`, `spendRow`, `publishable`, `stripItems`, `topQuota`, `iconBadge`)
- Modify: `src/mods/dock-quotas/draw.js` (`quotaRowEl`: a section row)
- Test: `tests/quotas-view.test.mjs` (update `CLOUD` to `plan: CLOUD_PLAN` and the spend tests to put age/location/ratesProblem under `spend`; add the tests below)

**Interfaces:**
- Consumes: Tasks 2–3 readings.
- Produces:
  - `quotaGroups`: when a reading's windows hold both spend and other kinds, rows are `[{ kind: "section", label: planLabel(quotaPlan) ?? "Subscription" }, …quota rows, { kind: "section", label: "Google Cloud" }, …spend rows]`; one part only → no section rows. Group `plan` stays `planLabel(reading.plan)`.
  - `spendRow` reads `usage.spend.fetchedMs`, `.stale`, `.location`, `.ratesProblem`.
  - `publishable(reading)` also carries `quotaPlan`, `mode` and `spend` (a copy) when present.
  - `stripItems` leaves out section rows.
  - `topQuota` / `iconBadge`: a spend window's staleness is `r.spend?.stale`, others `r.stale`.
  - `quotaRowEl(t, r, id)` with `r.kind === "section"`: one line, `text_size(10.5)`, `t.dim`, `pt(4)`, no bar.

- [ ] **Step 1: Write the tests.**
  - "quotaGroups: both plans used → a section line over each part": reading from Task 3's first test → Antigravity rows' labels `["Antigravity Starter Quota", "weekly", "Google Cloud", "today", "month"]`, the two section rows have `kind: "section"`, group `plan === CLOUD_PLAN`.
  - "quotaGroups: one part only → no section lines" (Review Focus 3): cloud reading with `windows` = spend only → no `kind: "section"` row.
  - "quotaGroups: an old cache's quota part is labelled Subscription" (Review Focus 4): `quotaPlan: null` with both parts → first row label `"Subscription"`.
  - "publishable → quotaGroups gives the strip the same rows" (Review Focus 5): `quotaGroups({ antigravity: JSON.parse(JSON.stringify(publishable(r))) })` deep-equals `quotaGroups({ antigravity: r })`; `stripItems` of it has no section item.
  - "topQuota: a budget spend window is stale only when the spend part is": reading `stale: true`, `spend.stale: false`, month 80 % with a budget → `stale === false`.
- [ ] **Step 2: Run.** `node --test tests/quotas-view.test.mjs` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** view.js and draw.js as in Interfaces.
- [ ] **Step 4: Run.** `node --test tests/quotas-view.test.mjs tests/antigravity.test.mjs tests/antigravity-payg.test.mjs` — Expected: PASS.

### Task 5: Quotas runs the helper whenever Google Cloud was used; deploy and look

**Files:**
- Modify: `src/mods/dock-quotas/main.js` (`reloadAgy`, `agyView`, `reloadAgyUsage`, the panel's cloud notice; `agyCloud` becomes `agyBase`, the parsed reading in any mode)
- Modify: `README.md` (the Antigravity "On a Google Cloud project" sub-bullet: both parts, the badge, the section lines)
- Rebuild: `app/` (`npm run build:app`)

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `AGY_USAGE_IDLE_MS = 10 * 60e3`. `reloadAgy` runs `reloadAgyUsage(cx, every)` when `base.mode === "cloud"` (every `AGY_USAGE_EVERY_MS`) or `base.cloudSeen` (every `AGY_USAGE_IDLE_MS`: no cloud spend accrues on Starter, only the day and month roll over). `agyCloudNotice({ cloud: base?.mode === "cloud", … })`. After a helper run, `this.agy = this.agyView(this.agyBase)` whenever there is a base.

- [ ] **Step 1: Implement** main.js as in Interfaces (a host mod: no Node test reaches it; the build's mod check and the screen check cover it).
- [ ] **Step 2: Build and run the full suite.** `npm run build:app` then `node --test --test-timeout=180000` — Expected: exit 0, 0 fail.
- [ ] **Step 3: Deploy** (`npm run deploy`, background with a 10-minute watchdog) — Expected: exit 0, `check passed: dock-quotas`, `check passed: dock-limits`.
- [ ] **Step 4: Check on screen** (`herdr-app shot`, right panel shown and hidden, the dock-limits card): the live cache today (`mode: "cloud"`, `plan: null`, a `gemini-weekly` bucket) gives the badge `Google Cloud · est.`, a `Subscription` section with the weekly row if its reset hasn't passed, and a `Google Cloud` section with today and month. Read `dock.quotas.readings.antigravity` from `shared.json` to match.

### Task 6: `agy usage --json` poll (waits on one capture by Adam)

**Files:**
- Create: `tests/fixtures/antigravity/usage-starter.json` (captured, scrubbed), `tests/fixtures/antigravity/usage-cloud.txt`
- Modify: `src/shared/antigravity.js` (new `parseAgyUsageCli`, `withAgyPoll`), `src/mods/dock-quotas/main.js` (the poll)
- Test: `tests/antigravity.test.mjs`

**Interfaces:**
- Produces: `parseAgyUsageCli({ stdout, stderr, code }, nowMs)` → `{ atMs, mode: "cloud" }` when stderr says "no quota summary is available for this account"; `{ atMs, mode: "quota", plan, windows }` for a Starter answer; null otherwise.
- Produces: `withAgyPoll(reading, poll)` → when `poll.atMs > (reading?.lastEventMs ?? 0)`: `mode` and `plan` from the poll (`CLOUD_PLAN` for cloud); when the poll has quota windows and `poll.atMs > reading.fetchedMs`: the quota windows and `fetchedMs` from the poll, `stale: false` (spend windows untouched). A null reading with a quota poll becomes a reading.
- Produces (main.js): `AGY_POLL_EVERY_MS = 5 * 60e3`; `exec("agy", ["usage", "--json"], { timeout: 30000 })`, only when `~/.gemini/antigravity-cli` exists; resolve `agy` the way `reloadCli` resolves `claude`.

- [ ] **Step 1: Capture (Adam's move).** Adam switches agy to the Starter plan (agy's Select plan screen). I run `agy usage --json` once, record exit code, time taken, stdout and stderr, and check no `agy` process is left behind; scrub any email or id; save as the fixture. Save today's cloud answer (exit 1, "Error: no quota summary is available for this account") as `usage-cloud.txt`. The field mapping from the Starter output to `plan` and `windows` is decided from the capture and ledgered as a Ruling.
- [ ] **Step 2: Write the tests.** "parseAgyUsageCli: the cloud answer is mode cloud", "parseAgyUsageCli: the Starter answer gives the plan and the quota windows" (values from the fixture), "parseAgyUsageCli: junk, a timeout or another error is null", "withAgyPoll: a newer cloud poll flips the badge to Google Cloud and keeps the Starter windows", "withAgyPoll: a newer Starter poll refreshes the quota and keeps the spend windows", "withAgyPoll: an older poll changes nothing".
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement** both functions and the poll in main.js (`agyView` applies `withAgyPoll` before `withSpend`).
- [ ] **Step 5: Run, build, full suite, deploy, screen check** as in Task 5 — Expected: 0 fail; after Adam's switch, the badge follows the plan within 5 minutes with no agy session running.

### Finish

- [ ] Final whole-branch review (fresh reviewer, most capable model), fix pass, then ask Adam for: one `feat(quotas): …` commit (source, tests, README, spec, plan), one `build(quotas): rebuild app/ …` commit built after it, the push to origin `main`, and a redeploy.
