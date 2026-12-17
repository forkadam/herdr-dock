# Jira agent picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pill beside Start work│▾ in the Jira ticket detail picks the agent (Claude by default) that the next Start work, Start in…, Finish or row ▶ launches; after one launch it goes back to Claude.

**Architecture:** A pure module (`src/shared/jira/agent-pick.js`) turns Herdr's `knownAgents()` into the menu's choices and swaps an `argv` into a launch command. The page keeps `agents` (the choices) and `agentPick` (a key, null = Claude); its one launch funnel, `launch(c, cx)`, puts the picked agent's `run` into the command and clears the pick after `run` succeeds. The pill is a `Popover` like `statusMenu`.

**Tech Stack:** Herdr mod JS (gpui-kit / gpui-base), `node --test` with the host stubs in `tests/fixtures/`.

**Spec:** `docs/superpowers/specs/2026-12-17-jira-agent-picker-design.md`

## Global Constraints

- Claude is the default and always listed; with nothing else known it launches `["claude"]`, as today.
- Same first message, folder and tab name as today; only `argv` changes.
- Per launch: the pick returns to Claude after a launch; a launch that didn't happen (picker closed with Esc, `run` threw) keeps it.
- Only installed agents with a non-empty `run` are listed; an agent is started with its own `run` as `argv`.
- Tab buttons (`tabButtonWork`) and the brief's check (`brief.js` line 297) stay on Claude.
- No company specifics (project keys, paths) in code, tests or README.
- Work on main; commits `feat(jira): …` (source, tests, docs, spec, plan) then `build(jira): rebuild app/ …`.

## Review Focus

1. `knownAgents()` rejects or returns nothing: the pill shows Claude, Start launches `["claude"]` (Task 2 test "agentChoices: nothing known…", Task 3 test "knownAgents fails…").
2. Start in… opened with agy picked, then Esc: nothing launched, the pill still says agy; the next pick in the picker launches agy (Task 3 test "Esc in the folder picker keeps the pick").
3. `run` throws: the pick stays (Task 3 test "a refused launch keeps the pick").
4. The picked agent is no longer in the list (uninstalled since): launch uses Claude, the pill shows Claude (Task 2 test "pickedAgent: a key not listed is Claude").
5. Finish and row ▶ use the same pick as Start work and clear it (Task 3 tests "Finish launches the picked agent…", "row ▶ …").

---

### Task 1: Check that a first message reaches agy and codex (done 2026-12-17: agy needs `-i`, see the spec)

Spec "Left to the builder": Herdr's `task` must reach other agents as their first message. No code.

- [ ] **Step 1: Start agy with a task in the background.**
```bash
hc run agy "Reply with the single word PONG and nothing else." --bg
```
Note the terminal address it prints.
- [ ] **Step 2: Wait and read it.** `hc wait <t>` then `hc read <t>` — Expected: the screen shows the task as the first message and a reply with PONG.
- [ ] **Step 3: Same for codex** (`hc run codex "…" --bg`, `hc wait`, `hc read`).
- [ ] **Step 4: Clean up.** `hc kill <t>` then `hc rm <t>` for both terminals started here (only these).
- [ ] **Step 5: Ruling.** Both got it: go on. Either didn't (task typed into a prompt it ignored, or no message): stop and tell Adam which agent and what `hc read` showed; don't build on it.

### Task 2: The pure pieces

**Files:**
- Create: `src/shared/jira/agent-pick.js`
- Test: `tests/jira-agent-pick.test.mjs`

**Interfaces:**
- Produces: `CLAUDE` = `{ key: "claude", name: "Claude", run: ["claude"], icon: null, tint: false }`.
- Produces: `taskArgv(run)` → `run` plus the words its command needs before a first message (Task 1's finding; `TASK_ARGS = { agy: ["-i"] }`, keyed by the command's last path part, with or without `.exe`), each added only when `run` lacks it; any other command unchanged; a new array.
- Produces: `agentChoices(known)` → `[{ key, name, run, icon, tint }]`: from `known` (knownAgents' array, or anything else = none), entries with `installed === true`, a string `key`, and `run` a non-empty array of strings; `run` passed through `taskArgv`; Claude first (the known Claude entry when there is one, else `CLAUDE`); then the rest in `known`'s order; one per key.
- Produces: `pickedAgent(choices, key)` → the choice with that `key`, else `choices[0]` (Claude); `key` null → Claude.
- Produces: `withAgent(c, argv)` → a copy of `c` (`{ command, args }`) with `args.argv = argv`; `c` null → null; the input isn't changed.

- [ ] **Step 1: Write the tests.**
  - "agentChoices: installed agents with a run, Claude first": known `[{key:"codex",name:"Codex",run:["codex"],installed:true,icon:"icons/codex.svg",tint:true},{key:"claude",name:"Claude Code",run:["claude"],installed:true,icon:"icons/claude.svg",tint:false},{key:"gemini",name:"Gemini",run:["gemini"],installed:false},{key:"agy",name:"Antigravity",run:[],installed:true}]` → keys `["claude","codex"]`; Claude's `name` is "Claude Code" (the known entry) and `icon` "icons/claude.svg".
  - "taskArgv: agy gets -i once, others unchanged": `["agy"]` → `["agy","-i"]`; `["agy","-i"]` → same; `["/opt/bin/agy.exe","--x"]` → `["/opt/bin/agy.exe","--x","-i"]`; `["codex"]` → `["codex"]`; the input array not changed.
  - "agentChoices: an agy entry runs with -i": known agy `{key:"antigravity",run:["agy"],installed:true}` → its choice's `run` is `["agy","-i"]`.
  - "agentChoices: nothing known gives Claude alone": `undefined`, `null`, `[]`, `"x"` → each `[CLAUDE]`.
  - "agentChoices: Claude missing from known is still first": known only codex → keys `["claude","codex"]`, first is `CLAUDE`.
  - "agentChoices: a repeated key keeps the first": two codex entries → one, the first's `run`.
  - "pickedAgent: a key not listed is Claude": `pickedAgent(choices, "agy")` with no agy → key "claude"; `pickedAgent(choices, null)` → "claude"; `pickedAgent(choices, "codex")` → codex.
  - "withAgent: swaps argv in tab.new and space.new, leaves the rest": `{command:"tab.new",args:{name:"K-1",argv:["claude"],task:"go",folder:"/f",space:"s1"}}` with `["codex"]` → same but `argv:["codex"]`; the input's argv still `["claude"]`; a `space.new` likewise; `withAgent(null, ["codex"])` → null.
- [ ] **Step 2: Run.** `node --test tests/jira-agent-pick.test.mjs` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/shared/jira/agent-pick.js` (no host imports, header comment in the repo's style).
- [ ] **Step 4: Run.** Expected: PASS.

### Task 3: The pill and the launches

**Files:**
- Modify: `src/mods/dock-jira/main.js` (import; `init` loads choices; new `agentMenu(t)`, `openAgents(open, cx)`, `pickAgent(key, cx)`, `agentChoice()`; `launch`; detail toolbar ~2041-2047; row ▶ tooltip ~1788; Start/Finish comments that say "a Claude tab")
- Modify: `tests/fixtures/host-stubs-loader.mjs:47` (`knownAgents` returns `d().knownAgents`, which may be an Error to reject with, else `[]`)
- Modify: `README.md` (Jira section: the **Start work** bullet ~388 and Finish: the agent pill)
- Test: `tests/dock-jira-agent-class.test.mjs`

**Interfaces:**
- Consumes: Task 2's `agentChoices`, `pickedAgent`, `withAgent`.
- Produces (page): `this.agents` (choices; `[CLAUDE]` until loaded), `this.agentPick` (key or null), `this.agentOpen` (menu open). `agentChoice()` → `pickedAgent(this.agents, this.agentPick)`. `openAgents(open, cx)`: sets `agentOpen`; on open reloads `agentChoices(await knownAgents())` (a rejection logs `dock-jira: agents unavailable: …` and keeps the list). `pickAgent(key, cx)`: `agentPick = key === "claude" ? null : key`, closes the menu, notifies. `launch(c, cx)`: `run` of `withAgent(c, this.agentChoice().run)`; after `run` returns, `agentPick = null`; when `run` throws, the pick stays.
- Ids: pill `jira-agent`, menu `jira-agent-menu`, rows `jira-agent-<key>`.

- [ ] **Step 1: Write the class tests** (harness as in `tests/dock-jira-terminals-class.test.mjs`; `herdr.data.knownAgents` = Claude + codex installed; `herdr.data.runs` records launches).
  - "the pill lists Claude and installed agents; Claude ticked by default": `p.detailView(t)` with a detail; `handlers()["jira-agent-claude:on_click"]` and `["jira-agent-codex:on_click"]` exist; `texts()` includes "Claude Code".
  - "Start work launches the picked agent, then the pill is Claude again": pick codex, `p.launch({command:"tab.new",args:{name:"K-1",argv:["claude"],task:"go"}}, cx)` → last run `["tab.new", {…, argv:["codex"]}]`; `p.agentPick === null`; a second launch → `argv:["claude"]`.
  - "Finish launches the picked agent, then back to Claude": with a rule giving `finish`, a project mapped to an existing temp folder (as `jira-start-in.test.mjs` does with `mkdtempSync`), pick codex, `p.finishWork(detail, cx)`, await `cx.tasks` → last run has `argv:["codex"]`, `name:"K-1 finish"`; pick null.
  - "row ▶ launches the picked agent": same setup, `handlers()["jira-start-K-1:on_click"]` → `argv:["codex"]`.
  - "Esc in the folder picker keeps the pick": nothing mapped so the picker opens; pick codex; `p.startWork(detail, cx)`, await tasks; `p.closePicker(cx)` → no run recorded, `agentPick === "codex"`; then start again and `p.pickEntry(p.picker.rows.length, cx)` (Here) → run with `argv:["codex"]`.
  - "a refused launch keeps the pick": stub `run` to throw (via `herdr.data.runThrows = true` added to the stub, or the existing gate if one exists) → `agentPick` still "codex", `actionMsg.ok === false`.
  - "knownAgents fails: only Claude, Start launches claude": `herdr.data.knownAgents = new Error("down")`, re-init → `p.agents` keys `["claude"]`; launch → `argv:["claude"]`.
  - "tooltips name the picked agent": pick codex; the Start work tooltip text starts "Opens a Codex tab with:" (read through the stub's tooltip capture, if the stub records tooltips; else assert `p.agentChoice().name === "Codex"` and leave the tooltip to the on-screen check).
- [ ] **Step 2: Run.** `node --test tests/dock-jira-agent-class.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** in `main.js` as in Interfaces. The pill: `h_flex` h 28, px 8, gap 5, rounded 7, `t.border` bg, the agent's face (svg tinted `t.muted` when `tint`, `image` otherwise, the name's first letter when no icon, as `providerFace` in `src/mods/dock-quotas/draw.js`), its name, chevron; tooltip "Agent the next launch uses (then back to Claude)". Menu rows h 30 like the status menu, a check on the current one; height via `fitHeight`. Placed right after the Start work│▾ group. Tooltips "a Claude tab" → `a ${this.agentChoice().name} tab`.
- [ ] **Step 4: Run.** `node --test tests/dock-jira-agent-class.test.mjs tests/dock-jira-terminals-class.test.mjs tests/dock-jira-settings-class.test.mjs tests/jira-start-in.test.mjs tests/jira-page.test.mjs` — Expected: PASS.
- [ ] **Step 5: README.** In the Start work bullet: the agent pill beside Start work│▾ (installed agents, Claude by default, one launch then back to Claude; Finish and ▶ use it too; the same message is sent, so a rule's message must suit the agent picked).

### Task 4: Build, deploy, check on screen

**Files:** Rebuild: `app/`

- [ ] **Step 1: Build and run the full suite.** `npm run build:app`; `node --test --test-timeout=180000` — Expected: exit 0, 0 fail.
- [ ] **Step 2: Deploy** (`npm run deploy`, background, 10-minute watchdog) — Expected: exit 0, `check passed: dock-jira`.
- [ ] **Step 3: Check on screen** (memory `check-dock-page-on-screen`: `herdr-app do dock-core.page` to the Jira page, `herdr-app shot`, both widths with `dock-core.right`, read for the re-render banner): the pill beside Start work│▾ reads Claude; the menu lists the installed agents. A launch is Adam's press (never automate pointer or keys on his display): ask him to pick an agent and Start one ticket, then confirm with `hc ls` that the tab named after the ticket runs that agent and the pill is back to Claude.

### Finish

- [ ] Final whole-change review (fresh reviewer, most capable model), one fix pass, then ask Adam for the commits (`feat(jira): …` source+tests+README+spec+plan, then `build(jira): rebuild app/ …`), the push and a redeploy.
