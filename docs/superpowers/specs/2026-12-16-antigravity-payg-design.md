# Antigravity on a Google Cloud project: estimated spend in Quotas — design (short)

Date: 2026-12-16.

## Intent

- Adam switched the Antigravity CLI (agy) from the Starter Quota to a Google Cloud project, billed per token
  through Vertex AI. That billing has no quota pool and no live percentage.
- He wants Quotas to show the estimated spend instead, at once, without Billing permissions.
- The old Starter Quota reading must stop showing as if it were current.

## Findings (2026-12-16)

- **The status line in this mode** sends no `plan_tier`, no `cost` and no `quota`. All 9 events captured from a live
  agy turn agreed. The events do carry an `email` key, which herdr-dock never stores.
- **Stale reading:** the writer keeps the old buckets and time when an event has no quota
  (`scripts/herdr-agy-statusline.mjs:28-34`). So the panel showed "Antigravity Starter Quota", weekly 17%, stale.
- **Mode signal:** `~/.gemini/antigravity-cli/settings.json` has `gcp.project` and `gcp.location` after the switch.
  The backup from 2026-12-11 has no `gcp`. The docs: `gcp` is "Saved by the Use a Google Cloud project sign-in".
  This can't tell pay-as-you-go from Gemini Enterprise.
- **Transcripts:** `~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/transcript.jsonl`.
  Each `PLANNER_RESPONSE` line has `created_at` (UTC), `model` (such as `gemini-4-neon-high`), `input_tokens` (without
  cache reads), `cache_read_tokens` and `output_tokens`. Also `transcript_full.jsonl`, which is never read (it would
  count twice).
- **Prices** (cloud.google.com/vertex-ai/generative-ai/pricing, Standard, Global, read 2026-12-16; USD per 1M tokens;
  output is "response and reasoning"):

  | Family | Input | Cache read | Output |
  |---|---|---|---|
  | gemini-4-neon | 3.00 | 0.15 | 15.00 |
  | gemini-4-hydrogen | 1.50 | 0.075 | 7.50 |
  | gemini-4-carbon (from 2026-12-01) | 4.00 | 0.20 | 20.00 |
  | gemini-4-argon (from 2026-12-01) | 4.00 | 0.20 | 20.00 |

  Non-global endpoints cost 1.10 times as much. Cache writes are charged from 2027-01-12. The transcript doesn't log
  them.
- **Cloud Monitoring** (the other route) is out: no `gcloud` and no `~/.config/gcloud` on this Mac, and it means
  credentialed polling (rejected in `2026-11-22-quotas-by-provider-design.md`).

## Design

1. **Writer** records the mode of each event and, per conversation, when the Google Cloud mode was first seen and
   when a quota was last seen. A Google Cloud event clears the plan.
2. **Usage helper** (Node, shipped in dock-quotas like `herdr-claude-usage.mjs`): sums this month's transcript tokens
   by local day and model family. A turn counts as Google Cloud only when its conversation's record says so; any other
   turn counts as "not attributed". Sums are cached per file.
3. **Rates** are built in (the table above, dated), and can be overridden per PC in
   `<app home>/herdr-dock/antigravity.json`, along with an optional monthly budget. A family with no rate shows
   tokens, never a price.
4. **Quotas** in the Google Cloud mode: the Antigravity group hides the Starter buckets and shows two rows, today and
   this month, in estimated USD. With a budget, the month row has a bar and feeds the bottom-bar warnings like any
   other window.

## Anti-goals

- No billed amounts: everything is an estimate from local transcripts at list prices, and says so.
- No credentials, no Google API calls.
- No prompt text, paths or account details in any cache.
