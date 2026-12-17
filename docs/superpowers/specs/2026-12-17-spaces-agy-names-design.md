# Spaces: names and Copy for Antigravity agents — design (short)

Date: 2026-12-17.

## Intent

In the Spaces panel, an Antigravity (`agy`) agent row reads its terminal address (`t7`, `t3h`) instead of a name, and
has no Copy pill; Claude rows have both. agy rows should read like Claude's and offer Copy.

## Findings (2026-12-17)

- Copy and the name come from Claude's own session record (`~/.claude/sessions/<pid>.json`), read only for local Claude
  agents (`src/shared/claude.js` `isLocalClaude`, `readPeerNames`; `src/mods/dock-spaces/main.js` `agentRow`).
- The row label falls through: Claude name → pane name → title → a named tab → program → address
  (`src/shared/agent-rows.js` `rowLabel`). t7's tab is named "Email sharing in Claude Code" (`herdr-app ls`), its pane
  has no name, the core's title is "" (`hc get t7`), yet the row reads `t7`: guess, Herdr's `agents()` title is the
  address when the program sets none.
- Other sessions reach an agy session by its address: `hc send t7 …` (herdr-collab skill).
- agy's status-line event has `conversation_title` (key seen in the 2026-12-16 capture; the committed fixture has
  `null`). The status-line command is `node "…/herdr-agy-statusline.mjs"`, run by agy (`settings.json` statusLine).

## Design

1. **The writer notes each agy process's conversation title**: in its cache, `terminals: { <its parent pid>:
   { title, seen } }`, the 50 seen last; title trimmed, one line, at most 80 characters, or null.
2. **Spaces names a local agy agent by that title**, only while `hc get <address>` reports the same foreground pid and
   the entry was seen after the terminal was made (as Claude's names are proven).
3. **A title equal to the agent's address doesn't count** as a title, so a named tab wins over `t7`.
4. **Copy** on a local agent that isn't Claude copies its address (what `hc send` takes), with the tooltip "Copy its
   address (hc send <address> …)". Claude keeps copying its peer name. "same name" stays about Claude peer names.

## Anti-goals

- No change to Claude rows, the Agents panel, or Quotas.
- No prompts or paths stored: only a short conversation title per process id.
