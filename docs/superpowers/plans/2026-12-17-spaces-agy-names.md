# Spaces: Names and Copy for Antigravity Agents — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agy agent row in Spaces reads its conversation title (else its tab, never its address) and has a Copy pill that copies its address.

**Architecture:** The agy status-line writer already runs on every agy update; it also notes its parent process's conversation title. Spaces' name pass reads that note for local agy agents, proven by the same pid/created check Claude names use. `rowLabel` stops taking a title that is just the address. The Copy pill copies the Claude peer name for Claude, the address for any other local agent.

**Tech Stack:** Node ESM, `node --test` on Node 23 (`/opt/homebrew/bin/node`), Herdr mod runtime (gpui-kit).

**Spec:** `docs/superpowers/specs/2026-12-17-spaces-agy-names-design.md`

## Global Constraints

- Tests on Node 23: `PATH=/opt/homebrew/bin:$PATH node --test …`; full suite `node --test --test-timeout=180000`.
- No `structuredClone` in mod code.
- The writer stores no paths, prompts or account details: per process id only a title (one line, ≤ 80 characters) and a time.
- Claude rows, the Agents panel and Quotas don't change.
- Work on `main`; commits and the push wait for Adam's one yes at the end.

## Review Focus

1. A reused process id: an old `terminals` entry must not name a new agy terminal (entry seen before the terminal was made → no name) (Task 2).
2. An agy agent before its first status-line event: no title; the row reads its named tab or "Antigravity", and Copy still copies the address (Tasks 2–3).
3. A title with a newline, control characters or 500 characters: one trimmed line, ≤ 80 (Task 1).
4. Claude rows: same label, same Copy (peer name), "same name" still only for Claude peer names (Task 3).
5. A remote agent (address with "/"): no Copy, as today (Task 3).

---

### Task 1: The writer notes each agy process's conversation title

**Files:**
- Modify: `scripts/herdr-agy-statusline.mjs` (`main`, header comment)
- Test: `tests/antigravity.test.mjs`

**Interfaces:**
- Produces: cache field `terminals: { [String(process.ppid)]: { title: string | null, seen: number } }`, the 50 with the latest `seen` kept; `title` from `event.conversation_title`: control characters and newlines to spaces, trimmed, cut to 80, empty → null.

- [ ] **Step 1: Write the tests.**
  - "writer: notes its parent process's conversation title, one short line": event with `conversation_title: "  Fix\nthe   build " + "x".repeat(200)` → `c.terminals[String(process.pid)].title` has no `\n`, starts with "Fix the build", length ≤ 80; `seen > 0`. (The test spawns the writer, so its parent pid is the test process's.)
  - "writer: no title is null; the 50 processes seen last are kept": an event with no title → `title === null`; a cache seeded with 60 entries (seen 1..60) → 50 kept, the lowest `seen` gone.
- [ ] **Step 2: Run.** `node --test tests/antigravity.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** in `main` (read `prev.terminals`, keep valid entries, set this one, keep 50).
- [ ] **Step 4: Run.** Expected: PASS.

### Task 2: Reading agy names for Spaces

**Files:**
- Modify: `src/shared/antigravity.js` (new `isLocalAgy`, `readAgyNames`)
- Test: `tests/antigravity.test.mjs`

**Interfaces:**
- Consumes: Task 1's `terminals`; `sigOf` from `src/shared/claude.js`.
- Produces: `isLocalAgy(a)` → no "/" in `a.address` and (`a.app === "antigravity"` or `a.program?.key === "antigravity"`).
- Produces: `readAgyNames(list, io, nowMs)` → `Map<address, { sig, pid, createdMs, name }>` for local agy agents; `io.get(address)` → parsed `hc get --json` or null; `io.readCache()` → the cache text or null (read once per pass). A name only when `info.foreground.pid` has an entry whose `seen * 1000 >= info.created_ms - 5000` and a non-null title.

- [ ] **Step 1: Write the tests.**
  - "readAgyNames: a local agy agent is named by its process's title": list `[{ address: "t7", app: "antigravity", program: { key: "antigravity" }, pane: "p1" }, a Claude agent]`, `get` → `{ foreground: { pid: 99 }, created_ms: 1000 }`, cache `terminals: { "99": { title: "Email sharing", seen: 5 } }` → map has only `t7` with `name: "Email sharing"`, `pid: 99`.
  - "readAgyNames: an entry older than the terminal (a reused pid) names nothing": `seen: 0.5`, `created_ms: 10_000` → empty map.
  - "readAgyNames: no title, no entry, a remote agent, or a failing get name nothing": each → empty; a `get` that throws for one agent still names the next.
- [ ] **Step 2: Run.** Expected: FAIL (no export).
- [ ] **Step 3: Implement** both in `src/shared/antigravity.js`.
- [ ] **Step 4: Run.** Expected: PASS.

### Task 3: Spaces rows: the agy name, a title that's the address, the Copy pill

**Files:**
- Modify: `src/shared/agent-rows.js` (`rowLabel`; new `copyTarget`)
- Modify: `src/mods/dock-spaces/main.js` (`refreshNames`, `nameFor`, the names trigger, `agentRow`, the dupes line)
- Test: `tests/agent-rows.test.mjs`, `tests/dock-spaces-class.test.mjs`

**Interfaces:**
- Consumes: Task 2.
- Produces: `rowLabel(a, name)`: a title whose cleaned text equals `a.address` is skipped.
- Produces: `copyTarget(a, peerName)` → `{ text, tip }` or null: Claude with a peer name → `{ text: peerName, tip: "Copy the name other sessions message it by" }`; any other local agent → `{ text: a.address, tip: "Copy its address (hc send <address> …)" }` (the real address in the tip); remote → null.
- Produces (Spaces): the name pass also runs `readAgyNames` (`io.readCache` reads `~/.gemini/antigravity-cli/statusline-cache/agy-statusline.json`); the 1-second trigger watches Claude and local agy agents; `nameFor` accepts an agy entry with the same `sigOf`; dupes count only Claude peer names.

- [ ] **Step 1: Write the tests.**
  - agent-rows: "rowLabel: a title that is just the address doesn't count; a named tab wins" (`{ address: "t7", title: "t7", tab_name: "Email sharing" }` → "Email sharing"; with `tab_name: "4"` and `program: { name: "Antigravity" }` → "Antigravity").
  - agent-rows: "copyTarget: Claude copies its peer name, another local agent its address, a remote one nothing" (the three cases, exact `text` and `tip`; a Claude agent with no peer name → its address).
  - dock-spaces-class: "dock-spaces: an agy agent gets its title from the name pass and a Copy pill with its address" — in the class test's harness, a pass with an agy agent and an `io` giving a title → the drawn row's label is the title, the pill's click writes `"t7"` to the clipboard.
- [ ] **Step 2: Run.** `node --test tests/agent-rows.test.mjs tests/dock-spaces-class.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** agent-rows.js and dock-spaces main.js as in Interfaces.
- [ ] **Step 4: Run.** Expected: PASS; the other dock-spaces and claude tests still pass.

### Task 4: Build, deploy, check on screen; README

**Files:**
- Modify: `README.md` (the Spaces agent-row paragraph: agy names and Copy)
- Rebuild: `app/`

- [ ] **Step 1: Build and run the full suite.** `npm run build:app`; `node --test --test-timeout=180000` — Expected: exit 0, 0 fail.
- [ ] **Step 2: Deploy** (`npm run deploy`, background, 10-minute watchdog) — Expected: exit 0, `check passed: dock-spaces`, `check passed: dock-quotas`.
- [ ] **Step 3: Check the parent pid.** After the next agy status-line event (Adam's next agy turn in t7 or t3h): the cache's `terminals` has a key equal to `hc get t7 --json` `foreground.pid`, and a title. If the key is a shell under agy instead, Ruling: the writer takes its grandparent too (`ps -o ppid= -p <ppid>`), with a test.
- [ ] **Step 4: Check on screen** (`herdr-app shot`): t7 and t3h rows read their titles (or a named tab, never `t7`); hovering an agy row shows Copy; Claude rows unchanged.

### Finish

- [ ] Final whole-change review (fresh reviewer, most capable model), one fix pass, then ask Adam for the commits (`fix(spaces): …` source+tests+docs, then `build(spaces): rebuild app/ …`), the push and a redeploy.
