# Overview quota report: token usage (short design)

Approved by Adam, 2026-12-18. Builds on `2026-12-17-overview-quota-report-design.md`.

## Intent

A general view of what Antigravity's tokens went to, for the month or day picked in the report: Adam's words, "i just
want to have a general view and idea what i have been using the tokens for". Daily and monthly, both plans.

## Approaches

1. **A Tokens block under the $ charts (picked).** Follows the same month / day pick; total, an in / cached / out split
   bar, and one row per model and plan. The $ charts stay as they are.
2. A $ / Tokens switch that redraws the columns and pie in tokens. Dropped: $ and tokens can't be seen together.
3. Tokens by task (conversation title). Dropped: needs a title per conversation id, which nothing records yet
   (titles are kept per agy process, `scripts/herdr-agy-statusline.mjs`).

## Design

- **Data.** Quotas' share (`dock.quotas.agyReport`, `quota-report.js reportShare`) carries each day's `other` side too,
  numbers only. Its readers: `dock-overview/main.js` and `dock-overview/report-view.js`. The $ functions read the
  `cloud` side only, so $, the limit and the 80% / 100% alerts are unchanged.
- **The block** (under the $ part, inside the report card), for the focus (picked day, else month):
  - header `Tokens · <label>`, total on the right;
  - one bar split into in, cached and out, each figure beside it;
  - a row per model and plan, most tokens first: the model's colour dot, short model name, plan, tokens, % of total;
    the row's tooltip gives in / cached / out;
  - nothing in the period: `No Antigravity tokens in <label>`.
- **Plan label.** `cloud` → "Google Cloud"; `other` → "subscription". The helper counts a turn as `other` when it falls
  outside a Google Cloud span the status line recorded (`scripts/herdr-agy-usage.mjs:12`); the subscription row's
  tooltip says so.
- **Months.** ‹ › step through months with any agy tokens (either plan). A subscription-only month: the $ part says
  `No Google Cloud spend in <month>`, the Tokens block still shows. The grey ‹ tooltip: "No earlier month with
  Antigravity use".
- **Colours.** Models keep their current colours (cloud order by $). A model used only on the subscription comes after
  them, by tokens.

## Non-goals

Tokens by task; tokens on the day columns or the pie; any change to the $ figures, limit or alerts.

## Left to the builder

The split bar's three tones (from the theme), widths and spacing, matching the report's existing look at full width
and below `REPORT_NARROW_PX`.
