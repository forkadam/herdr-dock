# Jira page: pick the agent a Start or Finish launches — design

Date: 2026-12-17. Status: designed, not built. Size: a small change (short design). Builds on Start work, Start in… and
Finish (`2026-11-24-jira-start-in-repo-design.md`).

## Intent

More agents than Claude are now installed for ticket work (agy, codex, gemini are on PATH). Every Jira launch is
hard-wired to `argv: ["claude"]` (`src/shared/jira/page.js` `startWork`, `finishWork`; `src/shared/jira/start-in.js`
`openCommand`). The user wants to send a ticket's Start or Finish to another agent, one launch at a time, with Claude
staying the default.

## Goals (the user's)

- A second pill beside **Start work│▾** in the ticket detail, showing the picked agent (icon, name, chevron); **Claude**
  by default.
- **Start work**, **Start in…** (the ▾ folder picker), **Finish** and the row's **▶** launch the pill's agent, with the
  same first message, folder and tab name as today.
- **Per launch:** after a launch the pill goes back to Claude.
- **The list:** a small dropdown under the pill, built like the status menu (`statusMenu`, `src/mods/dock-jira/main.js`),
  listing the installed agents from Herdr's `knownAgents()`, each started with its own `run` as `argv`. The current one
  is ticked.

## My calls (the user may correct)

- A Start in… whose folder picker is closed with Esc launched nothing: the pill keeps its agent.
- Switching tickets doesn't reset the pick; only a launch does. The pill shows the agent at all times.
- Claude is always listed, even when `knownAgents()` fails or omits it (it is then launched as `["claude"]`, as today).
- Tooltips and status lines name the picked agent instead of "Claude".
- The page's `start`, `start-in` and `finish` commands use the pick too (they run the same `startWork` / `finishWork`).
- Tab names are unchanged, so the ticket's terminal markers (found by tab name) keep working.

## Non-goals

- A different first message per agent (the Start and Finish messages are sent as they are; the user knows `/qnap-*`
  rule messages are Claude skills).
- Remembering a pick per ticket or across launches.
- An agent choice for tab buttons (`views[].button`) or the brief's check.

## Anti-goals

- Launching an agent that isn't installed.
- A pick that silently stays after a launch.

## Approaches

1. **A dropdown under the pill, like the status menu, agents from `knownAgents()` (chosen, 2026-12-17).** Matches the
   menu beside it and follows whatever agents are installed with no settings.
2. A full-page picker like the folder picker: too heavy for a handful of choices, and two pickers in a row gets clunky.
3. An agents list in the Jira settings: hand-kept, while Herdr already knows what is installed.

## Found while building (2026-12-17)

- Herdr passes `task` as one more word after `argv` (`hc get`: `["agy", "<task>"]`). Plain `agy` refuses it ("Prompts
  are read only from -p/--print, -i/--prompt-interactive"); `agy -i <task>` takes it. **The user's pick:** a small
  built-in list of the words an agent needs before its first message, only `agy → -i` for now, added when the agent's
  `run` lacks it; any other agent gets the message as today. agy asks once per new folder whether to trust it; codex
  shows its sign-in screen until signed in.

## Left to the builder

- Pure pieces under `src/shared/jira/` with tests: the menu's list (installed agents, Claude always there and first
  when nothing else is known) and putting the picked `argv` into a launch command (plain `tab.new` and `openCommand`).
