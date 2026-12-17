# Overview quota report — design

Date: 2026-12-17. Status: draft for Adam's approval.

## Why

Adam's Antigravity runs on a Google Cloud project billed per token, with a **$300 monthly limit**. Adam has no
permission to see the project's Google Cloud billing, so the dock's estimate is the only way to watch the bill.
Adam wants to see, on the Overview page, how much of the month's $300 is gone, which models it went on, and which
days, and to be warned before the limit is reached.

## Goals

- A **Quota report** section on the Overview page (`dock-overview`), under the agent status counts and above the
  agent groups, laid out as in the sketch below.
- **Antigravity (Google Cloud, estimated)** in detail:
  - the month's estimated spend against the limit: `$187.40 of $300`, a bar, and (current month only) **on pace
    for $X**, being month-to-date spend ÷ days elapsed × days in the month;
  - **per day, by model**: one column per day of the month, stacked by model, each column's tooltip giving the
    day's dollars per model and total;
  - **share of the period by model**: a **pie**, with a legend beside it giving each model's $ and %.
- **Filter**: `‹ Dec 2026 ›` steps between months that have data; **Month | Day** switches the pie and legend
  between the whole month and one day. Clicking a column picks that day (and switches to Day); its column is
  highlighted.
- **Claude and Codex**: one line each with their current windows' % (as in Quotas). No charts: they have no cost.
- **Warnings** at **80%** and **100%** of the limit, as a dock toast (recorded in the notification history), once
  each per month, firing even while Overview is not shown.
- **Adjustable limit**: click the limit on the report to edit it. Saved as `monthlyBudgetUsd` in
  `<app home>/herdr-dock/antigravity.json` (other keys kept), which Quotas already reads, so the Quotas month bar
  follows the same limit.
- **History**: past months stay viewable. The dock keeps per-day sums from now on (today only this month's
  transcripts exist: 5, all 2026-12).

```
Overview   Needs you 1 · Done 2 · Working 3          (agents, as now)
───────────────────────────────────────────────────────────────────
Quota report                  ‹ Dec 2026 ›   [Month] Day
Claude  5h 42% · wk 18%        Codex  5h 10% · wk 3%

Antigravity · Google Cloud · est.
$187.40 of $300  ██████████████░░░░░░░░  on pace for $290

per day, by model                       share of the month
$20 ▏         █                          ┌──────────┐
    ▏    █    █  █                       │   pie    │ neon    64%
$10 ▏  █ █ █  █ █  █ █                   │ (picture)│ carbon  27%
    ▏█ █ █ █ █ █ █ █ █ █                 └──────────┘ hydrogen 9%
    ▏1        10       17       31
```

## Non-goals

- Reading the real Google Cloud bill (Adam has no billing permission).
- Charts for Claude or Codex.
- Editing per-model rates from the page (they stay in `antigravity.json`).
- Export (CSV, image).

## Anti-goals (a failure even if it works)

- The report's figures disagreeing with Quotas' today/month rows for the same period.
- A warning toast repeating every minute, or again after a restart, for a threshold already announced this month.
- A hard-coded $300 anywhere in code.
- Past days changing or vanishing once their transcripts are gone.

## Constraints

- The figure is an **estimate** (tokens × list price, `antigravity-payg.js`), labelled "est." as in Quotas. Only turns
  attributed to Google Cloud count toward the $ (the "cloud" side); turns on the subscription are not billed.
- Herdr's kit has no chart element. Columns are sized boxes (as the Quotas bars, `draw.js`); the pie is an SVG file
  shown with `image(...)` (as `dock-render` shows diagrams), so it has no tooltip per slice: the legend carries
  the figures.
- No `structuredClone` in Herdr mods; Node tests don't catch runtime-only gaps (check on screen).
- Mods can read and write files (`readTextFile`, `writeTextFile`) and run Node helpers (`exec`).

## Approaches

- **A. Quotas keeps the data, Overview draws it (picked by Adam).** The agy usage helper that Quotas already runs
  every minute keeps a per-day history and prints it; Quotas shares it and raises the warnings where the sums
  arrive; Overview prices and draws it. One source for Quotas' rows, the report and the warnings.
- B. Overview runs its own copy of the helper when shown or filtered. Rejected: two writers of one cache file, a
  second set of numbers, and warnings only while Overview runs.

## How (decided)

- **Helper** (`scripts/herdr-agy-usage.mjs`): stop dropping conversations whose transcript changed before this
  month. Every conversation's per-day sums stay in the cache (read once, reused while unchanged), and a conversation
  whose transcript is gone keeps its last sums and attribution record. It prints, besides today/month as now,
  `days: { "YYYY-MM-DD": { cloud: {family: tokens}, other: {...} } }` for the kept range.
- **Quotas** shares the days with the rates and limit (one shared key) for Overview, and checks the 80% / 100%
  thresholds of the current month after each run.
- **Overview** builds the report from the shared days (pricing with `costOf`), draws columns as boxes and the pie
  as an SVG it writes under the app home, and edits the limit in `antigravity.json`.

## Left to the builder (Claude's calls, marked)

- *Call:* history kept for **13 months** of days; older days dropped from the cache.
- *Call:* no limit set → the report shows "Set a monthly limit" in place of `of $300` and no warnings fire; Adam
  enters $300 once in the field (not seeded by code).
- *Call:* "warned this month" is remembered in a small file under `<app home>/herdr-dock/` (month + thresholds
  fired), so a restart doesn't repeat a toast; raising the limit mid-month allows the thresholds to fire again at
  the new amount.
- *Call:* a model's colour is the same in columns, pie and legend; models ordered by the period's $ (most first),
  unpriced models shown by tokens in the legend and left out of the pie and the $.
- *Call:* a month with no Google Cloud spend shows the limit line and "No Google Cloud spend in <month>" in place of
  the charts; with no Antigravity data at all the Antigravity part is left out (Claude/Codex lines stay).
- *Call:* the month switcher only offers months that have data; Day mode defaults to today (current month) or
  the month's last day with data.
- *Call:* the pie's SVG is named by a hash of its slices and theme, and old ones are tidied, as Render tidies its
  diagrams.
- **To check on screen first:** whether Quotas keeps running while the left panel is in `icons` or `hidden` mode.
  If it doesn't, Overview (pages stay mounted while hidden, `README.md:182`) runs the helper itself whenever the
  shared days are older than 2 minutes, so the data and warnings keep coming; only one runs at a time.
- Layout at narrow widths (Overview at ~680 px and ~360 px): the pie and legend wrap under the columns.
