# Notes page minors, round 2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the minors left after `2026-12-02-notes-minors.md` (its final review's deferred list and declined list).

**Architecture:** Small independent fixes in the CLI write (`src/app/notes.js`), the to-do store (`src/shared/notes/store.js`),
the skill text (`src/app/notes-skill.md`) and the page (`src/mods/dock-notes/main.js`). One — keeping ACLs through the
CLI's temp-file write — is not fixed (Task 7 says why).

**Tech Stack:** Node ESM, `node --test` on Node 23, Herdr gpui mods, `npm run build:app` for the committed `app/`.

**Spec:** `docs/superpowers/specs/2026-12-01-notes-page-design.md` (anti-goal: "Never lose text").

## Global Constraints

- Tests run with `PATH=/opt/homebrew/opt/node@23/bin:$PATH`; per-task completion runs the task's own test files (the
  `app/` drift test fails until Task 8 rebuilds `app/`).
- Nothing work-specific. Branch `fix/notes-minors-2` off main; one commit per task.

## Review Focus

- A to-do path that is a folder: the message must not claim a broken link.
- A classic-Mac (`\r`-only) note: never shown as unsaved when untouched; never converted unless typed in.
- PowerShell 7: the added encoding line must be harmless.

---

### Task 1: CLI never falls back to replacing a link

**Files:** `src/app/notes.js` (`nodeIo().writeTextFile`); test `tests/notes-cli.test.mjs`.

- [ ] **Test** `"nodeIo: when the link can't be resolved, the write fails and the link stays"`: stub via a new optional
  `nodeIo({ …, realpath })` parameter (default `realpathSync`, then `realpathSync.native`) that throws; a symlinked file
  → `writeTextFile(link, "b", "a\n")` rejects with a message containing `couldn't follow the link`; `lstat` is still a link.
- [ ] **Fix:** resolve with `realpath(path)`, then `realpathSync.native(path)`; when both fail and
  `lstatSync(path).isSymbolicLink()`, throw `Error(\`couldn't follow the link ${path}\`)`; a plain file keeps `path`.
- [ ] Commit `fix(notes): the notes command never replaces a link it can't follow`.

### Task 2: a to-do file that can't be created says so

**Files:** `src/shared/notes/store.js` (`updateTodoFile`), `tests/notes-store.test.mjs`, `tests/notes-cli.test.mjs`.

Today a dangling link (read: missing; create: refused as existing) loops twice and says "The to-do file kept changing; try again".

- [ ] **Tests:** store `"updateTodoFile: a missing file whose create is refused twice says something is in the way"` (io whose read
  returns null and write with expected null throws `stale`) → `error` is
  `` `Couldn't create ${todoPath}: something is already there (a broken link or a folder?)` ``;
  cli: in the dangling-link test, also `writeTextFile(link, "x", null)` rejects `stale` and the link stays.
- [ ] **Fix:** track whether every round read null; if so after two stale rounds, return that error.
- [ ] Commit `fix(notes): a to-do file that can't be created says something is in the way`.

### Task 3: Set up shows the reasons, not the "wrote" lines

**Files:** `src/mods/dock-notes/main.js` (`runSetup`), `tests/dock-notes-class.test.mjs`.

Decision: when Set up changed no tool's status, show the script's lines **other than** `wrote skill …` (the reasons a tool
was skipped or left alone); nothing when only "wrote" lines remain. On a PC without Antigravity a reinstall shows its one
"skipped" line — that is the reason the Agents line can't give.

- [ ] **Tests:** change `"M6: a Set up that only rewrote installed skills shows no output"` to two:
  only `wrote skill …` lines → `agentsMessage` null; `wrote skill for Claude Code: …\nskill: no C:/home/.codex; Codex skipped\n`
  → `agentsMessage === "skill: no C:/home/.codex; Codex skipped"`. The existing M6 test stays green.
- [ ] **Fix:** `const reasons = said.split("\n").filter((l) => l.trim() && !l.startsWith("wrote skill ")).join("\n")`; show `reasons` when non-empty and status unchanged.
- [ ] Commit `fix(notes): Set up shows why a tool was skipped, without the lines for skills it rewrote`.

### Task 4: CRLF tests through every path

**Files:** `tests/dock-notes-class.test.mjs` only (the reviewer traced these correct; they pin it).

With `openWithLfEditor(A_CRLF)`: another app writes `"n\r\new\r\n"` + `rereadNote()` → editor shows `"n\new\n"`, `unsaved()`
false, no write; with typing `"mine\n"` and disk changed → conflict bar; **Use theirs** → editor `"theirs\n"`-form, no write;
**Keep mine** → file `"mine\r\n"`; `close(cx)` with typing `"c\n"` → file `"c\r\n"`.
- [ ] Write them; they are expected to pass at once (coverage, not a fix) — ledger that.
- [ ] Commit `test(notes): CRLF notes through reread, conflict, Use theirs, Keep mine and close`.

### Task 5: PowerShell 5.1 reads the printed path as UTF-8

**Files:** `src/app/notes-skill.md`, `tests/notes-skill.test.mjs`.

- [ ] **Test:** both PowerShell forms also set `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`.
- [ ] **Fix:** add it beside the `$OutputEncoding` line (same line, `; `-joined, in both forms); the sentence says it also
  keeps the printed path right.
- [ ] Commit `fix(notes): the PowerShell form reads the command's output as UTF-8 too`.

### Task 6: classic-Mac (`\r`-only) notes stay editable

**Files:** `src/mods/dock-notes/main.js` (`lf`, `toEol`), `tests/dock-notes-class.test.mjs`.

- [ ] **Tests:** with an editor that turns `\r` into `\n`: a `"a\rb\r"` note opens editable, nothing unsaved, no write;
  typing `"a\nb\nc\n"` saves `"a\rb\rc\r"`. Existing CRLF tests stay green.
- [ ] **Fix:** `lf` turns `\r\n` and lone `\r` into `\n`; `toEol` writes `\r\n` when the disk has any `\r\n`, else `\r`
  when it has any `\r`, else `\n`.
- [ ] Commit `fix(notes): a classic-Mac note stays editable and keeps its line endings`.

### Task 7: ACLs through the CLI's temp-file write — not fixed

The temp file + rename keeps the file's mode but not ACLs or extended attributes. Writing in place would keep them but
lets the page or Obsidian read a half-written to-do file. Node has no way to copy ACLs. **Kept as is**; ledger a ruling.

### Task 8: rebuild and verify

- [ ] `npm run build:app`, `npm test` (0 fail), commit `build(notes): app rebuilt for the second round of minors`.
- [ ] Merge, push and deploy wait for the user.
