# Jira page: a ticket's terminals — design

Date: 2026-12-04 · Size: small change

## Intent

From the Jira page, see that a ticket has a Claude terminal (opened by Start work or Finish), whether Claude needs
you there, and jump back to it in one click. Start work and Finish themselves do not change.

## Goals

- Each list row and board card for a ticket with a live Claude terminal shows a compact status marker; clicking it
  shows the terminal and focuses that pane.
- The detail pane lists the ticket's terminals in full: status, tab name, space, status word; a row click focuses it.

## Non-goals

- No change to Start work, Finish, Start in… or the picker (`openWork`, `launch`, `start-in.js` untouched).
- No stored link between ticket and terminal; nothing remembered across restarts beyond what Herdr's tab names carry.
- No closing, renaming or starting terminals from the page.

## Anti-goals

- The page getting slower: `agents()` is read once per draw, not once per row.
- A marker that lies: a tab that is gone, or whose Claude has exited, shows nothing.

## Approaches (picked: A)

| | Link | Trade-off |
|---|---|---|
| **A. By tab name** — picked | Live `agents()` entries whose `tab_name` is the ticket key or starts with `KEY ` (Start names the tab `KEY`, Finish `KEY finish`: `src/shared/jira/page.js:104`, `:124`) | No new state; works for tabs already open and after restart. A renamed tab drops out; a hand-named `KEY …` tab shows up. |
| B. Remember at launch | Save ticket → terminal when Start/Finish opens it | Survives renames; misses tabs opened before; needs `tab.new` to return the new terminal (not checked). |
| C. Both | Saved link, else name | Most code for a rare case. |

User picked A: the tab name is a free link, and Start's code stays untouched.

## Placement (picked: 2)

```
List row / card:   TEM61510-123  Login fails after 2FA      !●     In Progress
Detail pane:       Terminals
                     ● TEM61510-123          herdr-dock     Needs you
                     ○ TEM61510-123 finish   herdr-dock     idle
```

Compact marker on rows and cards; full lines in the detail pane only. Option 1 (full lines under every row/card) was
rejected for crowding the board; option 3 (detail only) for hiding "needs you" until a ticket is opened.

## Decided

- Matching is by `tab_name` only (approach A), against Herdr's `agents()` — panes running an agent, so a tab whose
  Claude exited shows nothing.
- The marker shows the most urgent status among the ticket's terminals (blocked > done > working > idle, the order
  `src/shared/agent-rows.js:57` uses).
- 2026-12-07 revision (user picked "A" after the bare idle ring proved near-invisible): the marker is a chip with the
  agent's program icon plus its status glyph (`agentStatus(t, a, true)`; none when idle), tinted in a theme colour by
  status (`markerTone`): blocked, working and done their own token, idle the `accent` — never the theme's idle grey.

## My calls (correct any)

- Match rule: `tab_name === KEY` or `tab_name.startsWith(KEY + " ")`, case-sensitive, so `TEM61510-12` never matches
  `TEM61510-123`.
- A pure helper (new `src/shared/jira/terminals.js`, tests in `tests/jira-terminals.test.mjs`) turns one `agents()`
  read into `Map<key, terminal[]>`, each list sorted most urgent first; the page builds it once per draw.
- Marker click focuses the most urgent terminal (`showTerminal()` then `run("pane.focus", { pane })`, as the Spaces
  and Agents panels do); its tooltip names every terminal and its status.
- Terminals on another machine are included like local ones.
- The "Terminals" section sits under the Start work / Finish buttons and is hidden when the ticket has none.

## Left to the builder

- Whether Herdr redraws the page when an agent's status changes (not checked). If it doesn't, the page's existing
  tick (`TICK_MS`, 30 s, `src/mods/dock-jira/main.js:55`) is too slow; add a light check like dock-agents'
  `claudeKey(agents())` comparison and `cx.notify()` on change.
- Exact marker spacing in the row (`main.js:1766`) and card (`main.js:1862`) beside the existing Start button.
