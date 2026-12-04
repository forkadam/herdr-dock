# Jira ticket terminals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Jira page shows each ticket's live Claude terminals (found by tab name) as a status marker on list rows
and board cards and as full lines in the detail pane; a click jumps to the terminal.

**Architecture:** A pure helper (`src/shared/jira/terminals.js`) groups one `agents()` read into
`Map<ticketKey, Terminal[]>` by parsing each tab name's leading ticket key. `render()` reads it once per draw into
`this.terms`; `row()`, `card()` and `detailView()` draw from it. Start work, Finish and the picker are untouched.

**Tech Stack:** Herdr mod JS (gpui-kit / gpui-base), `node --test`, esbuild via `npm run build:app`.

**Spec:** `docs/superpowers/specs/2026-12-04-jira-ticket-terminals-design.md`

## Global Constraints

- No change to `startWork`, `finishWork`, `openWork`, `launch`, `start-in.js` or the picker.
- Nothing stored: no new `shared()` / `localStorage` key.
- Match: `tab_name === KEY` or `tab_name.startsWith(KEY + " ")`, case-sensitive.
- Status order, most urgent first: blocked > done > working > idle (`URGENCY`, `src/shared/agent-rows.js:57`).
- Status words: blocked "Needs you", done "Done", working "Working", idle "Idle".
- `agents()` read once per `render()`, never per row.
- Herdr's runtime has no `structuredClone`; use plain objects/Maps only.
- Every mod change: `npm run build:app` and commit `app/` (tests/build-app.test.mjs checks drift).
- Run the suite with `/opt/homebrew/bin/node --test` (Node 23; nvm's 22.14 fails dock-core-class).
- Branch `jira-ticket-terminals` from `main`; stage explicit paths only.

## Review Focus

1. Key prefix collision: a `TEM61510-123` tab must not show on `TEM61510-12` (Task 1 test).
2. A marker click on a board card must not select the card or arm a drag (`this.press`); on a row it must not select
   the row (Task 2 test).
3. A ticket with no terminals draws exactly as before: no marker element, no "Terminals" heading (Task 2 test).
4. A pane that closed between draw and click: `pane.focus` throwing is said in the detail pane, not a crash (Task 2 test).
5. A new redraw source (Task 3's fallback, if added) must not re-run scroll/size handlers into jumps — lesson from the
   Spaces hover-jump bug; audit `on_size_change` handlers in dock-jira if Task 3 adds a timer.

---

### Task 1: `ticketTerminals` helper

**Files:**
- Create: `src/shared/jira/terminals.js`
- Modify: `src/shared/agent-rows.js:57` (`const URGENCY` → `export const URGENCY`; adding an export narrows nothing.
  Consumers checked: `foldRows` in the same file is the only user.)
- Test: `tests/jira-terminals.test.mjs`

**Interfaces:**
- Produces:
  - `ticketTerminals(list: AgentInfo[]): Map<string, Terminal[]>` where
    `Terminal = { pane: string, name: string, space: string, status: string }` (`name` = `tab_name`,
    `space` = `space_name`). Key = leading `/^([A-Z][A-Z0-9_]*-\d+)(?= |$)/` of `tab_name`. Each list sorted by
    `URGENCY` desc, then `name`. Non-array input → empty Map.
  - `statusWord(status: string): string` — the Global Constraints words; unknown → the status itself.
  - `terminalsTip(terms: Terminal[]): string` — one line per terminal: `${name} · ${space} · ${statusWord}`, joined `\n`.

- [ ] **Step 1: Write the failing tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { statusWord, terminalsTip, ticketTerminals } from "../src/shared/jira/terminals.js";

const a = (tab_name, status, pane = tab_name, space_name = "herdr-dock") => ({ tab_name, status, pane, space_name });

test("ticketTerminals: Start's and Finish's tabs, most urgent first", () => {
  const m = ticketTerminals([a("TEM61510-123", "idle", "p1"), a("TEM61510-123 finish", "blocked", "p2")]);
  assert.deepEqual(m.get("TEM61510-123").map((x) => x.pane), ["p2", "p1"]);
});
test("ticketTerminals: no prefix collision, no lowercase, no bare number", () => {
  const m = ticketTerminals([a("TEM61510-123", "idle"), a("tem61510-12", "idle"), a("3", "idle"), a("TEM61510-12x", "idle")]);
  assert.deepEqual([...m.keys()], ["TEM61510-123"]);
  assert.equal(m.has("TEM61510-12"), false);
});
test("ticketTerminals: ties sort by name; bad input is empty", () => {
  const m = ticketTerminals([a("K-1 b", "working", "pb"), a("K-1 a", "working", "pa")]);
  assert.deepEqual(m.get("K-1").map((x) => x.name), ["K-1 a", "K-1 b"]);
  assert.equal(ticketTerminals(null).size, 0);
});
test("statusWord / terminalsTip", () => {
  assert.equal(statusWord("blocked"), "Needs you");
  assert.equal(terminalsTip(ticketTerminals([a("K-1", "done")]).get("K-1")), "K-1 · herdr-dock · Done");
});
```

- [ ] **Step 2: Run to see it fail**

Run: `/opt/homebrew/bin/node --test tests/jira-terminals.test.mjs`
Expected: FAIL, cannot find module `terminals.js`.

- [ ] **Step 3: Implement the three exports in `src/shared/jira/terminals.js`** (pure; no host imports), and export
  `URGENCY` from `agent-rows.js`.

- [ ] **Step 4: Run to see it pass**

Run: `/opt/homebrew/bin/node --test tests/jira-terminals.test.mjs tests/agent-rows.test.mjs`
Expected: all pass, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add src/shared/jira/terminals.js src/shared/agent-rows.js tests/jira-terminals.test.mjs
git commit -m "feat(jira): find a ticket's terminals by their tab name"
```

### Task 2: Draw markers and the Terminals section

**Files:**
- Modify: `src/mods/dock-jira/main.js` — imports (line 8 add `agents`; import `agentStatus` from `../_agent.js`;
  `ticketTerminals, statusWord, terminalsTip` from `../../shared/jira/terminals.js`), `render()` (~2075), `row()`
  (~1766), `card()` (~1862, also used by `sprint-view.js:111`), `detailView()` (~1964)
- Test: `tests/dock-jira-terminals-class.test.mjs` (same harness as `tests/dock-jira-settings-class.test.mjs`)
- Build: `app/` via `npm run build:app`

**Interfaces:**
- Consumes: Task 1's `ticketTerminals`, `statusWord`, `terminalsTip`; `agentStatus(t, a, compact)` from
  `src/mods/_agent.js` (reads `a.status`).
- Produces (methods on the page class):
  - `this.terms: Map<string, Terminal[]>` — set at the top of `render()` from `ticketTerminals(agents())`; `init`
    sets it to an empty Map.
  - `focusTerminal(pane: string, cx)` — `showTerminal()` then `run("pane.focus", { pane })`; a throw sets
    `this.actionMsg = { ok: false, message: \`Couldn't show the terminal: ${msg}\` }` and `cx.notify()`.
  - `termMarker(t, key: string, idPrefix: "jira-row-term" | "jira-card-term")` — null when no terminals; else an
    element with id `${idPrefix}-${key}`, child `agentStatus(t, terms[0], true)`, tooltip `terminalsTip(terms)`,
    `on_mouse_down("left")` that stops propagation, and `on_click` that stops propagation and calls
    `focusTerminal(terms[0].pane, cx)`.

- [ ] **Step 1: Write the failing class tests** — load the page as the settings class test does (`resetHost`,
  `herdr.data.agents = [...]`, `p.render()` once to fill `this.terms`), then:

```js
test("row and card: a marker for a ticket with a terminal, none without", () => {
  // agents: { tab_name: "K-1 finish", status: "blocked", pane: "p9", space_name: "s" }
  p.row(t, { key: "K-1", summary: "x" }, 0, 80); p.card(t, { key: "K-1", summary: "x" });
  assert.ok(handlers()["jira-row-term-K-1:on_click"]); assert.ok(handlers()["jira-card-term-K-1:on_click"]);
  p.row(t, { key: "K-2", summary: "y" }, 0, 80);
  assert.equal(handlers()["jira-row-term-K-2:on_click"], undefined);
});
test("marker click focuses the most urgent pane and doesn't select or arm a drag", () => {
  handlers()["jira-card-term-K-1:on_mouse_down"]?.({ position: { x: 0, y: 0 } }, cx);
  handlers()["jira-card-term-K-1:on_click"]({}, cx);
  assert.deepEqual(herdr.data.runs.at(-1), ["pane.focus", { pane: "p9" }]);
  assert.equal(p.selected, null); assert.equal(p.press ?? null, null);
});
test("detail pane: Terminals section lists each terminal; absent with none", () => {
  // p.detail = { key: "K-1", summary: "x", ... }; render detailView
  assert.ok(texts().includes("Terminals")); assert.ok(texts().includes("K-1 finish")); assert.ok(texts().includes("Needs you"));
  assert.ok(handlers()["jira-detail-term-p9:on_click"]);
  // p.detail = K-2 → clearTexts(); detailView → !texts().includes("Terminals")
});
test("a closed pane: focus failing is said, not thrown", () => {
  herdr.data.runs = { push() { throw new Error("no pane p9"); } };
  handlers()["jira-row-term-K-1:on_click"]({}, cx);
  assert.match(p.actionMsg.message, /Couldn't show the terminal: no pane p9/);
});
```

  Confirm the exact handler-key format against `tests/fixtures/host-stubs-loader.mjs` (`"<id>:on_click"` as used at
  `tests/dock-jira-settings-class.test.mjs:70`) and whether `on_mouse_down` is recorded; if it isn't, assert the
  card's `press` stays null after the marker click only.

- [ ] **Step 2: Run to see them fail**

Run: `/opt/homebrew/bin/node --test tests/dock-jira-terminals-class.test.mjs`
Expected: FAIL (no `jira-row-term-K-1` handler).

- [ ] **Step 3: Implement**
  - `render()`: first line after `theme()`: `this.terms = ticketTerminals(agents());`.
  - `row()`: insert `termMarker(t, r.key, "jira-row-term")` just before the Start button (`jira-start-${r.key}`), in a
    fixed `w(18)` slot so columns stay aligned whether or not a ticket has one.
  - `card()`: in the bottom `h_flex`, after `div().flex_1()` and before the assignee, `termMarker(t, r.key,
    "jira-card-term")` when non-null.
  - `detailView()`: after the buttons row and before `pendingStep`, when `this.terms.get(d.key)` is non-empty, a
    `v_flex().gap(2)` with a dim 11.5 "Terminals" heading and one `h_flex` per terminal, id `jira-detail-term-${pane}`,
    cursor pointer, hover bg: `agentStatus(t, x, true)`, name (flex_1, truncate), space (dim), `statusWord` (blocked
    in `t.blocked`, else dim); `on_click` → `focusTerminal(x.pane, cx)`.

- [ ] **Step 4: Run the new tests, then build and run the whole suite**

Run: `/opt/homebrew/bin/node --test tests/dock-jira-terminals-class.test.mjs` → all pass.
Run: `npm run build:app` → exit 0.
Run: `/opt/homebrew/bin/node --test` → report the real totals line (`# pass N`, `# fail 0`) and exit code 0.

- [ ] **Step 5: Commit**

```bash
git add src/mods/dock-jira/main.js tests/dock-jira-terminals-class.test.mjs app/ docs/superpowers/specs/2026-12-04-jira-ticket-terminals-design.md docs/superpowers/plans/2026-12-04-jira-ticket-terminals.md
git commit -m "feat(jira): a ticket's Claude terminals show on its row, card and detail pane; a click jumps to it"
```

(`app/`: stage only the paths `git status` shows changed under `app/` from this build, listed explicitly.)

### Task 3: Check in Herdr, redraw fallback only if needed

**Files:**
- Modify (only if Step 2 fails): `src/mods/dock-jira/main.js` `init` timers (~215)

- [ ] **Step 1: Deploy to the local Herdr** — `npm run deploy` in the background with a 10-minute watchdog; exit 0.

- [ ] **Step 2: Check in Herdr (user, or a screenshot the user sends):** Start work on a ticket → its row shows a
  spinner marker within ~2 s; when that Claude asks a permission question, the marker turns to "!" without touching
  the page; clicking the marker focuses that terminal; the detail pane lists it under "Terminals".
  `herdr.d.ts` says `agents()` is "Live", which suggests the page redraws on status change — not checked.

- [ ] **Step 3 (only if the marker does not update on its own):** in `init`, `cx.timer.every(2000, (cx) => { const k =
  terminalsKey(agents()); if (k !== this.termsKey) { this.termsKey = k; cx.notify(); } })`, with `terminalsKey(list)`
  added to `terminals.js` as the sorted `${pane}=${tab_name}=${status}` of matching agents joined by `,` (plus a
  Task-1-style test that a status change changes the key). Audit `on_size_change` / scroll handlers in dock-jira for
  redraw-triggered jumps (Review Focus 5). Rebuild, full suite, redeploy, recheck Step 2. Commit with explicit paths.

- [ ] **Step 4: Land** — fast-forward `main` to the branch, push, deploy from `main`; report the commit hash and
  the Herdr check result.
