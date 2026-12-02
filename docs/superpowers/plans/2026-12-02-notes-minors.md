# Notes page minors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the five minors deferred at the Notes page's final review.

**Architecture:** Five independent small fixes: the CLI's file write (`src/app/notes.js`), the skill text
(`src/app/notes-skill.md`), and three places in the page class (`src/mods/dock-notes/main.js`). Each is TDD'd on its own.

**Tech Stack:** Node ESM, `node --test` on Node 23, Herdr gpui mods, esbuild (`npm run build:app` for the committed `app/`).

**Spec:** `docs/superpowers/specs/2026-12-01-notes-page-design.md` (anti-goal: "Never lose text").

## Global Constraints

- Tests run with `PATH=/opt/homebrew/opt/node@23/bin:$PATH`.
- After source changes, `npm run build:app` and commit `app/` with them (`tests/build-app.test.mjs` compares it).
- Nothing work-specific in code, skill text or tests.
- One branch off main (`fix/notes-minors`), one commit per task.

## Review Focus

- A note whose file has mixed line endings (some `\r\n`, some `\n`): typing must still save (no endless stale refusal).
- A to-do file symlink pointing at a missing target: the write fails with an error, never creates a regular file at the link.
- A CRLF note when Herdr's editor keeps `\r\n` as is: behaviour unchanged (no conversion, no spurious "unsaved").

---

### Task 1: CLI write follows a symlinked file

**Files:** Modify `src/app/notes.js` (`nodeIo().writeTextFile`); Test `tests/notes-cli.test.mjs`.

Today a replace writes a temp file beside `path` and renames it over `path`; when `path` is a symlink (a to-do file
linked from elsewhere) the rename replaces the link with a regular file.

- [ ] **Step 1: Failing tests** in `tests/notes-cli.test.mjs`:
  - `"nodeIo: replacing a symlinked file writes through to the target and keeps the link"`: make `real.md` with
    `"a\n"` and `link.md` → `real.md` (`symlinkSync`); `await io.writeTextFile(link, "b\n", "a\n")`;
    assert `lstatSync(link).isSymbolicLink()`, `readFileSync(real, "utf8") === "b\n"`, and no `.tmp` left in either folder.
  - `"nodeIo: a dangling symlink is stale, never replaced by a file"`: `link.md` → missing target;
    `writeTextFile(link, "x", "")` rejects with message `"stale"`; `lstatSync(link).isSymbolicLink()` still true.
- [ ] **Step 2:** Run; expect the first to fail on `isSymbolicLink()`.
- [ ] **Step 3:** In `writeTextFile`, for a replace (expected not null) resolve `realpathSync(path)` (on failure keep
  `path`; ENOENT of the target already reads as `current === null` → stale) and build the temp name, chmod and rename on
  the resolved path. Map both the temp path and the resolved path back to `path` in error messages.
- [ ] **Step 4:** Run the file; all pass.
- [ ] **Step 5:** Commit `fix(notes): the notes command writes through a symlinked to-do file instead of replacing the link`.

### Task 2: PowerShell 5.1 keeps non-ASCII text

**Files:** Modify `src/app/notes-skill.md`, `src/app/notes.js` (`readStdin`); Test `tests/notes-skill.test.mjs`, `tests/notes-cli.test.mjs`.

Windows PowerShell 5.1 pipes text to programs in ASCII (`$OutputEncoding`), so `é`/`中` arrive as `?`.

- [ ] **Step 1: Failing tests**:
  - skill: `"the PowerShell form sets a UTF-8 output encoding without BOM before piping"`: the template matches
    `/\$OutputEncoding = \[System\.Text\.UTF8Encoding\]::new\(\$false\)/` in both PowerShell examples (count 2).
  - cli: `"add drops a BOM at the start of the body"`: `main(["add","T"], env, { stdin: () => "\uFEFFbody\n" })`;
    the written note's body starts with `body`, not `\uFEFF`.
- [ ] **Step 2:** Run; both fail.
- [ ] **Step 3:** Skill: prefix each PowerShell example with `$OutputEncoding = [System.Text.UTF8Encoding]::new($false);`
  (here-string example: its own first line) and one sentence: "Windows PowerShell 5.1 sends ASCII to programs unless
  told otherwise; that first line keeps accents and other scripts." CLI: strip one leading `\uFEFF` from the stdin body.
- [ ] **Step 4:** Run both files; pass.
- [ ] **Step 5:** Commit `fix(notes): PowerShell 5.1 sends the note body as UTF-8; a leading BOM is dropped`.

### Task 3: CRLF notes stay editable and keep their line endings

**Files:** Modify `src/mods/dock-notes/main.js`; Test `tests/dock-notes-class.test.mjs`.

If Herdr's editor turns `\r\n` into `\n`, every exact compare between `editor.value()` and `note.disk` fails: openNote
opens the note read-only (EDITOR_FAILED). Decision: compare with line endings ignored, and write back in the file's own
line ending. `note.disk` keeps the exact disk text (it is the `expected` for writes).

- [ ] **Step 1: Failing tests** (stub `EditorState.new` as the C1 test does, with an editor whose `value()` and
  `set_value` turn `\r\n` into `\n`):
  - `"CRLF: a CRLF note opens editable in an editor that keeps only \\n, with nothing unsaved"`: open a note whose
    text is `A_TEXT` with `\n`→`\r\n`; `p.editor` not null, `p.note.readOnly` null, `p.unsaved()` false; `flush()` writes nothing.
  - `"CRLF: typing in a CRLF note is saved with \\r\\n line endings"`: type `"x\ny\n"` → after `flush()` the file is
    exactly `"x\r\ny\r\n"` and `p.unsaved()` is false.
  - `"CRLF: a mixed-ending note saves typing (written with \\r\\n), never an endless stale"`: disk `"a\r\nb\n"`, type
    `"a\nb\nc\n"` → file `"a\r\nb\r\nc\r\n"`, one write.
  - `"CRLF: an editor that keeps \\r\\n is unchanged"`: default stub, CRLF note, type `"q\r\n"` → file `"q\r\n"`.
- [ ] **Step 2:** Run; the first fails on readOnly.
- [ ] **Step 3:** Add module helpers `lf(text) -> string` (`\r\n`→`\n`) and `sameText(a, b) -> boolean`
  (`lf(a) === lf(b)`, nulls compare exactly) and `toEol(text, disk) -> string` (when `disk` contains `\r\n`:
  `lf(text)` with `\n`→`\r\n`; else `text`). Use `sameText` for every compare of an editor value with disk text:
  `openNote` check, `setEditorText` checks, `flush` (both loops), `unsaved`, `diskChanged` (`current === note.disk`
  and `text === current`). `writeNote` saves `toEol(text, note.disk)` and on success stores that written text in `note.disk`.
- [ ] **Step 4:** Run the file, then `npm test`; all pass.
- [ ] **Step 5:** Commit `fix(notes): a CRLF note stays editable when the editor drops \r, and is saved with its own line endings`.

### Task 4: a failed task's message lands on the tab it ran from

**Files:** Modify `src/mods/dock-notes/main.js` (`run`, `showError`); Test `tests/dock-notes-class.test.mjs`.

- [ ] **Step 1: Failing test** `"F1: a task that fails after a tab switch shows its message on the tab it started from"`:
  `p.tab = "todo"`; `run(c, async () => { p.tab = "notes"; throw new Error("todo said no"); })`; assert
  `p.todoMessage === "todo said no"` and `p.noteMessage` null.
- [ ] **Step 2:** Run; fails.
- [ ] **Step 3:** `run` captures `const tab = this.tab` before spawning; `showError(text, tab = this.tab)` picks by `tab`.
- [ ] **Step 4:** Run; the new and old F1 tests pass.
- [ ] **Step 5:** Commit `fix(notes): a failed task's message shows on the tab it was started from`.

### Task 5: Set up says nothing on a plain reinstall

**Files:** Modify `src/mods/dock-notes/main.js` (`runSetup`); Test `tests/dock-notes-class.test.mjs`.

Decision: the script's output is shown only when Set up wrote no skill at all (no line starting `wrote skill`), since
then the Agents line can't explain itself; a reinstall that rewrote a skill shows nothing extra.

- [ ] **Step 1: Failing test** `"M6: a Set up that only rewrote installed skills shows no output"`: exec returns
  `"wrote skill for Claude Code: C:/home/.claude/skills/dock-notes/SKILL.md\nskill: Antigravity has no skills folder (x); skipped\n"`
  with the skill already installed before and after → `p.agentsMessage` null. The existing M6 test stays green.
- [ ] **Step 2:** Run; fails.
- [ ] **Step 3:** In `runSetup`'s finally, add `&& !/^wrote skill /m.test(said)` to the condition; update the comment above `runSetup`.
- [ ] **Step 4:** Run; pass.
- [ ] **Step 5:** Commit `fix(notes): Set up shows the script's output only when it wrote no skill`.

### Task 6: rebuild and verify

- [ ] `npm run build:app`, `npm test` (expect 0 fail), commit `build(notes): app rebuilt for the minors`.
- [ ] Merge, push and deploy wait for the user.
