# Quotas: Antigravity's Google Cloud spend per model — design

Date: 2026-12-17. Status: designed, not built. Size: a small change (short design). Builds on the Google Cloud spend
rows (`2026-12-17-antigravity-both-plans`, `src/shared/antigravity-payg.js`).

## Intent

Quotas shows Antigravity's estimated Google Cloud spend as one dollar figure for today and one for the month. The
user wants to see which model the spend went to, and at what price. The token sums are already per model family
(`herdr-agy-usage.mjs` `sumsOf`); `costOf` adds them into one figure.

## Goals (the user's pick: A, 2026-12-17)

- Under **Google Cloud**, after each total line (**today**, **month**), one line per model used on Google Cloud in
  that period, showing its estimated cost.
- A model line's tooltip lists the price: per kind of token, the count × the rate = dollars, then the total, the unit
  ($ per 1M tokens), the location and the prices' date.

## My calls (the user may correct)

- The total lines stay (the month's budget bar and the bottom strip need them); model lines are indented under them.
- Only models with Google Cloud tokens in that period get a line, most expensive first (an unpriced model last, by
  tokens). A line reads the model's short name (`gemini-4-neon` → `neon`); the tooltip names it in full.
- A model with no rate reads its token count, and its tooltip says there is no rate for it, as the totals do.
- Outside the global location the tooltip shows the ×1.1 too.
- Turns not attributed to Google Cloud stay one line in the total's tooltip, not split.
- The bottom strip (dock-limits) keeps the totals only; its hover panel shows the model lines as the Quotas panel does.

## Non-goals

- Splitting by effort level (`-low`/`-high` share a price; `familyOf`).
- Changing the prices, the budget or how tokens are counted.

## Approaches

- **A. A line per model in the panel (chosen).** Which model costs what is visible without hovering.
- B. Totals only, the split in the tooltip: keeps the panel as it is, but the split needs a hover.
