# Antigravity: subscription and Google Cloud in one group — design (short)

Date: 2026-12-17. Follows `2026-12-16-antigravity-payg-design.md` (shipped in 3c0ce73).

## Intent

Adam uses both Antigravity plans: a subscription with a quota (Antigravity Starter Quota) and a Google Cloud project
billed per token. Quotas must say which one is in use now, and show both when both were used, not one replacing the
other.

## Findings (2026-12-17)

- **Shipped behaviour:** the Antigravity group shows one plan only, whichever mode the latest status-line event had
  (`src/shared/antigravity.js` `parseAgyCache`). In cloud mode the writer clears the plan, so the Starter plan's name is
  lost (`scripts/herdr-agy-statusline.mjs`).
- **Events:** subscription events carry `quota` and `plan_tier`; Google Cloud events carry neither (9 captured live
  events; the fixture).
- **`agy usage --json`** (no model use): on the Google Cloud plan it exits 1 with "Error: no quota summary is available
  for this account". On Starter its output isn't known yet (needs one capture while Adam is on Starter).
- **Switching** happens on agy's Select plan screen at sign-in (`builtin/skills/antigravity_guide/references/
  plans-and-billing.md` §2). The live docs don't say whether `gcp` leaves settings.json when switching back, or whether
  two sessions can use different plans (`pay-as-you-go.md` is a 404).
- One agy process went from quota events to cloud events without a restart (cache times against the process start):
  the plan follows the login, not the session. A guess, not documented.

## Design

1. **Plan in use now:** the latest event's mode, shown as the group's badge: the subscription's own plan name
   (`plan_tier`, e.g. "Antigravity Starter Quota"), or "Google Cloud · est.".
2. **Two sections in one group** when both have something to show, each under a small section line:
   - **Subscription** (named by its plan): the last quota reading, until each window's reset time; faded as stale as
     today. A window past its reset is dropped while the plan in use is Google Cloud (nothing to refill).
   - **Google Cloud:** today and month spend, shown whenever this month has any cloud-attributed tokens, or the plan in
     use is Google Cloud.
   - One section only: no section line (as today).
3. **The writer keeps the subscription's plan name** (its `plan` field) through cloud events instead of clearing it.
4. **The usage helper runs** whenever any conversation has a cloud record, not only while the plan in use is Google
   Cloud, so the month's spend stays visible after switching back.
5. **`agy usage --json` poll** (last, after the Starter capture): every 5 minutes, like the claude CLI. Its answer sets
   the plan in use when no agy session is sending events.

## Anti-goals

- No change to Claude's or Codex's groups.
- No new credentials or Google API calls (the poll runs Adam's own `agy`, which costs no model use).
