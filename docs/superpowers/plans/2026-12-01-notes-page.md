# Notes page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A general herdr-dock dock page, `dock-notes`, for quick Markdown notes and a to-do list kept in a folder the
user picks (normally an Obsidian vault), which agents also write to through a bundled `notes` command and skill.

**Architecture:** Pure, Node-tested modules in `src/shared/notes/` hold the format (settings, note header, file
names, to-do lines, Obsidian vault list, folder listing) and an `io`-based store (read/write with Herdr's
expected-text check, folders and listing via `exec("node", …)`). The page (`src/mods/dock-notes/`) and the agent
command (`src/app/notes.js` → `notes.mjs`) both use that store, the page through Herdr's calls and the command
through a Node `io` with the same contract. A skill template plus a setup script (`herdr-notes-setup.mjs`) teach
agents the command.

**Tech Stack:** Herdr mod JavaScript (gpui-kit / gpui-base / herdr), esbuild bundling (`scripts/build.mjs`),
`node --test` on Node 23.

**Spec:** `docs/superpowers/specs/2026-12-01-notes-page-design.md` (read it; the plan argues from it).

## Global Constraints

- Nothing work- or company-specific anywhere (code, defaults, tests, skill text, README): no Jira, QNAP, `00_Inbox`.
- Defaults: `notesFolder: "Quick Notes"`, `todoFile: "Quick Notes/To-do.md"`, `noteName: "{date} {title}.md"`.
- Settings file: `<app home>/herdr-dock/notes.json`, `{ "v": 1, "vault", "notesFolder", "todoFile", "noteName" }`;
  unknown keys kept on save; never in `config/dock.json`.
- Note header, in this key order: `type: quick-note`, `created: YYYY-MM-DDTHH:MM` (local), `source: me|agent`,
  `repo` and `branch` (agent notes only, each only when known), `tags: [quick-note]`, `related_notes: []`.
- Agent to-do marker: a trailing ` #agent`.
- Herdr runtime has no `structuredClone`: deep copies are `JSON.parse(JSON.stringify(x))`.
- Herdr's `writeTextFile(path, text, expected)` replaces only if the file still holds `expected` (null: must not
  exist), cannot create folders; `readTextFile` reads at most 1 MiB; mod `fs/promises` writes only under app home.
  Folders, listing and trash go through `exec("node", ["-e", SCRIPT, …args])`.
- `platform` is `window().platform`: `"macos" | "linux" | "windows"`. Paths are slash paths (`slashPath`).
- Skill marker line: `<!-- herdr-dock: dock-notes -->`; skill folder name `dock-notes`.
- Work in a worktree cut from `main` (`superpowers:using-git-worktrees`); fast-forward `main` at the end.
- `npm test` must pass (Node 23) after every task; `app/` is rebuilt and committed in the last task.

## Review Focus

1. **Titles that aren't file-safe** (`a/b: c?`, trailing dots/spaces, `CON`, empty, 200 chars) → a valid name on all
   three OSes; empty becomes `Untitled`. Test in Task 3.
2. **Paths with spaces and non-ASCII** (`Obsidian Vault`, `筆記`) → listing, create, trash and the `obsidian://`
   URL all work (URL is percent-encoded). Tests in Tasks 2 and 5.
3. **CRLF files** (written on Windows or by Obsidian) → the header still parses, and toggling / adding / clearing
   to-dos keeps `\r\n` endings. Tests in Tasks 3 and 4.
4. **The folder disappears** (renamed in Obsidian, vault on an unplugged drive) → the page says "Folder not found:
   <path>" with Settings, nothing throws, and it recovers when the folder is back. Tests in Tasks 5 and 9.
5. **A note over 1 MiB** (`readTextFile`'s limit) → opened read-only with "Too large to edit here; Open in
   Obsidian", never autosaved (autosave would truncate it). Tests in Tasks 5 and 9.

---

### Task 1: Probe `EditorState` in Herdr (STOP for the user)

The spec makes this the first step: confirm that `EditorState.value()` returns typed text inside Herdr.

**Files:**
- Create: `src/mods/dock-notes/manifest.json`, `src/mods/dock-notes/mod.json`, `src/mods/dock-notes/icon.svg`, `src/mods/dock-notes/main.js`
- Modify: `src/shared/config.js:11` (`PAGE_ONLY`)
- Test: `tests/config.test.mjs`

**Interfaces:**
- Produces: the mod skeleton every later page task extends; `PAGE_ONLY` containing `"dock-notes"`.

- [ ] **Step 1: Write the failing test** in `tests/config.test.mjs`:

```js
test("dock-notes can only be placed in pages", () => {
  assert.ok(PAGE_ONLY.includes("dock-notes"));
});
```

- [ ] **Step 2:** Run `node --test tests/config.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Add `"dock-notes"` to `PAGE_ONLY`. Create `manifest.json`
  `{ "id": "dock-notes", "name": "Notes", "icon": "icon.svg", "regions": ["pages"], "settings": {} }`, `mod.json`
  `{ "place": "none", "title": "Notes" }`, and a 16×16 single-path notepad `icon.svg` in the style of
  `src/mods/dock-jira/icon.svg`. `main.js`: a `View` whose `init` creates
  `EditorState.new({ language: "markdown", value: "", soft_wrap: true, line_numbers: false, folding: false })`, registers
  `on("change", …)` that does `setShared("dock.notes.probe", state.value())`, and renders `Editor.new(state)` filling the page
  with the line "Probe: type here" above it. Guard host calls with `checking()` as other mods do.
- [ ] **Step 4:** `npm test` → PASS; `npm run deploy` → every `herdr-app check` passes.
- [ ] **Step 5: STOP.** Ask the user to add **Notes** in the Dock layout dialog (Pages), open it and type `hello **world**`.
  Then read `~/.config/herdr-app/shared.json` and check `dock.notes.probe` equals what they typed.
  Record the outcome in the task report: **editor = EditorState** if it matches, otherwise **editor = Textarea**
  (`TextareaState.new({ rows })` / `Textarea.new(state)`), which Task 9 then uses.
- [ ] **Step 6: Commit** `feat(notes): dock-notes page skeleton with an editor probe`.

---

### Task 2: Settings and the Obsidian vault list (pure)

**Files:**
- Create: `src/shared/notes/settings.js`, `src/shared/notes/obsidian.js`
- Test: `tests/notes-settings.test.mjs`, `tests/notes-obsidian.test.mjs`

**Interfaces:**
- Produces (`settings.js`):
  - `NOTES_DEFAULTS = { v: 1, vault: "", notesFolder: "Quick Notes", todoFile: "Quick Notes/To-do.md", noteName: "{date} {title}.md" }`
  - `notesPaths(appHome: string) -> { dir, settingsPath }` (`<appHome>/herdr-dock`, `<dir>/notes.json`)
  - `parseNotesSettings(text: string|null) -> { ok: true, settings } | { ok: false, error, settings: NOTES_DEFAULTS copy }`
    (null/empty → defaults; strips a BOM; missing keys take defaults; wrong-typed keys → `ok: false` naming the key)
  - `formatNotesSettings(settings) -> string` (2-space JSON + `\n`; unknown keys kept)
  - `resolveNotes(settings, home: string) -> { ok: true, vault, notesDir, todoPath, todoName } | { ok: false, problem }`
    (`~` expanded; `notesFolder`/`todoFile` relative to `vault`; problems: `"Choose a folder in Settings"` when
    vault is empty, `"<key> must be inside the vault"` for an absolute path or `..` segment)
- Produces (`obsidian.js`):
  - `obsidianConfigPaths(platform, home) -> string[]` (macOS `~/Library/Application Support/obsidian/obsidian.json`;
    Linux `~/.config/obsidian/obsidian.json` then `~/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json`;
    Windows `~/AppData/Roaming/obsidian/obsidian.json`)
  - `parseVaultList(text) -> { path, name, open }[]` (from `vaults` values; `name` is the last path segment; open
    ones first, then by `ts` descending; bad JSON → `[]`)
  - `obsidianOpenUrl(absPath) -> string` (`obsidian://open?path=` + `encodeURIComponent(absPath)`)

- [ ] **Step 1: Write the failing tests**, including:

```js
test("defaults when the file is absent", () => assert.deepEqual(parseNotesSettings(null), { ok: true, settings: NOTES_DEFAULTS }));
test("unknown keys survive a round trip", () => {
  const { settings } = parseNotesSettings('{"v":1,"vault":"/v","extra":7}');
  assert.equal(JSON.parse(formatNotesSettings(settings)).extra, 7);
});
test("a todoFile outside the vault is a problem", () =>
  assert.equal(resolveNotes({ ...NOTES_DEFAULTS, vault: "/v", todoFile: "../x.md" }, "/h").ok, false));
test("~ and spaces resolve", () =>
  assert.deepEqual(resolveNotes({ ...NOTES_DEFAULTS, vault: "~/My Vault" }, "/h"),
    { ok: true, vault: "/h/My Vault", notesDir: "/h/My Vault/Quick Notes", todoPath: "/h/My Vault/Quick Notes/To-do.md", todoName: "To-do.md" }));
test("vault list: open first, then newest", () => { /* two vaults, one open:true → it is [0] */ });
test("windows config path", () => assert.deepEqual(obsidianConfigPaths("windows", "C:/Users/a"), ["C:/Users/a/AppData/Roaming/obsidian/obsidian.json"]));
test("open url encodes spaces and non-ASCII", () =>
  assert.equal(obsidianOpenUrl("/h/My Vault/筆記.md"), "obsidian://open?path=%2Fh%2FMy%20Vault%2F%E7%AD%86%E8%A8%98.md"));
```

- [ ] **Step 2:** `node --test tests/notes-settings.test.mjs tests/notes-obsidian.test.mjs` → FAIL.
- [ ] **Step 3:** Implement both files (pure, no host or Node imports).
- [ ] **Step 4:** Run again → PASS; `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(notes): settings file and Obsidian's vault list`.

---

### Task 3: Notes: header, parsing and file names (pure)

**Files:**
- Create: `src/shared/notes/note.js`
- Test: `tests/notes-note.test.mjs`

**Interfaces:**
- Produces:
  - `stamp(date: Date) -> "YYYY-MM-DDTHH:MM"` and `dayOf(date: Date) -> "YYYY-MM-DD"` (local time)
  - `noteText({ created, source, repo?, branch?, body }) -> string` (header per Global Constraints, a blank line,
    then the body; ends with `\n`)
  - `parseNote(text) -> { header: Record<string,string|string[]> | null, body: string }` (accepts `\n` or `\r\n`;
    a header is a first line `---` and a closing `---`; `[a, b]` → array; anything else → string; no header →
    `header: null`, body = text)
  - `safeTitle(title) -> string` (removes `\/:*?"<>|` and control chars, collapses spaces, trims trailing dots and
    spaces, prefixes `_` to Windows reserved names `CON PRN AUX NUL COM1-9 LPT1-9`, caps 120 chars, `""` → `"Untitled"`)
  - `noteFileName(pattern, { date: Date, title }) -> string` (`{date}` → `dayOf`, `{title}` → `safeTitle`; adds
    `.md` if missing)
  - `nextName(name, attempt: number) -> string` (attempt 1 → `name`; 2 → `"<base> 2.md"`, …)

- [ ] **Step 1: Write the failing tests**, including:

```js
test("agent header in order", () => assert.equal(
  noteText({ created: "2026-12-01T14:02", source: "agent", repo: "herdr-dock", branch: "main", body: "Hi" }),
  "---\ntype: quick-note\ncreated: 2026-12-01T14:02\nsource: agent\nrepo: herdr-dock\nbranch: main\ntags: [quick-note]\nrelated_notes: []\n---\n\nHi\n"));
test("my note has no repo/branch", () => assert.ok(!noteText({ created: "x", source: "me", body: "" }).includes("repo:")));
test("CRLF header parses", () => assert.equal(parseNote("---\r\nsource: me\r\ntags: [a, b]\r\n---\r\nB").header.tags[1], "b"));
test("no header", () => assert.equal(parseNote("just text").header, null));
for (const [t, want] of [["a/b: c?", "ab c"], ["  ", "Untitled"], ["con", "_con"], ["end. ", "end"]])
  test(`safeTitle ${JSON.stringify(t)}`, () => assert.equal(safeTitle(t), want));
test("file name", () => assert.equal(noteFileName("{date} {title}.md", { date: new Date(2026, 11, 1, 9), title: "Idea" }), "2026-12-01 Idea.md"));
test("second try", () => assert.equal(nextName("2026-12-01 Idea.md", 2), "2026-12-01 Idea 2.md"));
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(notes): note header, parsing and safe file names`.

---

### Task 4: To-do lines (pure)

**Files:**
- Create: `src/shared/notes/todo.js`
- Test: `tests/notes-todo.test.mjs`

**Interfaces:**
- Produces:
  - `parseTodos(text) -> { line: number, done: boolean, text: string, agent: boolean, raw: string }[]` (lines
    matching `^\s*[-*] \[( |x|X)\] `; `text` without the box and without a trailing ` #agent`)
  - `toggleTodo(fileText, item: { raw }, done: boolean) -> string | null` (finds the first line equal to `item.raw`,
    not by line number; null when gone; every other byte unchanged, line endings kept)
  - `addTodo(fileText, text, { agent: boolean }) -> string` (appends `- [ ] <text>` + ` #agent` when agent; newlines in
    `text` become spaces; uses the file's line ending; adds one first if the file doesn't end with one)
  - `clearDone(fileText) -> string` (drops done task lines only)
  - `openCount(fileText) -> number`

- [ ] **Step 1: Write the failing tests**, including:

```js
const F = "# To-do\r\n- [ ] a\r\n- [x] b #agent\r\nnotes\r\n";
test("parse", () => assert.deepEqual(parseTodos(F).map((t) => [t.text, t.done, t.agent]), [["a", false, false], ["b", true, true]]));
test("toggle by text keeps CRLF and other lines", () => assert.equal(toggleTodo(F, { raw: "- [ ] a" }, true), "# To-do\r\n- [x] a\r\n- [x] b #agent\r\nnotes\r\n"));
test("toggle a vanished line → null", () => assert.equal(toggleTodo(F, { raw: "- [ ] zzz" }, true), null));
test("add as agent", () => assert.equal(addTodo("- [ ] a", "x\ny", { agent: true }), "- [ ] a\n- [ ] x y #agent\n"));
test("clear done", () => assert.equal(clearDone(F), "# To-do\r\n- [ ] a\r\nnotes\r\n"));
test("open count", () => assert.equal(openCount(F), 1));
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(notes): to-do lines: parse, toggle, add, clear done`.

---

### Task 5: The store: listing, create, save, trash, to-do updates (io-based)

**Files:**
- Create: `src/shared/notes/listing.js`, `src/shared/notes/store.js`
- Test: `tests/notes-store.test.mjs` (a fake `io` backed by a `Map`, like the Jira store tests, and real-Node tests
  of the `-e` scripts against a temp folder via `child_process.execFileSync("node", ["-e", SCRIPT, …])`)

**Interfaces:**
- `io` contract (page and command build one each): `{ appHome, home, platform, readTextFile(path) -> string|null,
  writeTextFile(path, text, expected) /* rejects with /stale/i when the file no longer holds expected */, exec(cmd, args) -> { code, stdout, stderr } }`
- Produces (`listing.js`):
  - `NODE_LIST` (script: argv[1] = dir → prints JSON `{ ok: true, files: [{ name, mtimeMs, size, head }] }` for
    `*.md` files directly in dir, `head` = the first 4096 chars; a missing dir → `{ ok: false, missing: true }`)
  - `parseListing(stdout, { todoName, now: Date }) -> { ok: true, notes: NoteRow[] } | { ok: false, missing }`
    where `NoteRow = { name, title, createdMs, when, source: "me"|"agent"|null, repo: string|null, tooBig: boolean }`
    (`title` = name without `.md` and a leading `YYYY-MM-DD `; `createdMs` from `created` else `mtimeMs`; `tooBig`
    when `size > 1048576`; the to-do file excluded; newest first)
  - `whenText(ms, now: Date) -> string` (`"today 14:02"`, `"yesterday 09:10"`, `"Nov 29"`, `"Nov 29, 2025"` for another year)
- Produces (`store.js`):
  - `loadNotesSettings(io) -> { settings, settingsText, problem: string|null }`
  - `saveNotesSettings(io, settings, expectedText) -> { ok: true, text } | { ok: false, stale?: true, error }`
    (also creates `notesDir` and the folder of `todoPath`; `herdr-dock/` folder made if needed)
  - `ensureFolder(io, dir) -> string|null` (error text or null; `NODE_MKDIR` like `src/shared/jira/store.js`)
  - `listNotes(io, notesDir, todoName) -> parseListing result`
  - `createNote(io, { notesDir, pattern, title, body, source, repo?, branch?, now: Date }) -> { ok: true, path, name } | { ok: false, error }`
    (writes with `expected = null`; on rejection tries `nextName` attempts 2…50)
  - `saveNote(io, path, text, expected) -> { ok: true } | { ok: false, stale: true, diskText } | { ok: false, error }`
  - `trashNote(io, vault, path) -> { ok: true, to } | { ok: false, error }` (`NODE_TRASH` renames into
    `<vault>/.trash/`, creating it, with `nextName` if taken)
  - `updateTodoFile(io, todoPath, change: (text: string) => string|null) -> { ok: true, text } | { ok: false, gone?: true, error }`
    (missing file reads as `""` and writes with `expected = null`; on a stale write re-read and re-apply once;
    `change` returning null → `{ ok: false, gone: true, error: "That to-do changed in another app" }`)

- [ ] **Step 1: Write the failing tests**, including:

```js
test("listing: missing folder", () => assert.deepEqual(parseListing(JSON.stringify({ ok: false, missing: true }), { todoName: "To-do.md", now }), { ok: false, missing: true }));
test("listing: excludes the to-do file, newest first, tags from header", () => { /* 3 files incl. To-do.md → 2 rows, agent row has repo */ });
test("listing: > 1 MiB is tooBig", () => { /* size 1048577 → tooBig true */ });
test("NODE_LIST on a real folder with spaces and non-ASCII", () => { /* mkdtemp + "My Vault/筆記.md" → one file */ });
test("NODE_TRASH moves into <vault>/.trash and renames on clash", () => { /* real temp folder */ });
test("createNote retries a taken name", async () => { /* fake io rejects the first expected=null write → name ends " 2.md" */ });
test("updateTodoFile re-applies after a stale write", async () => { /* first write rejects /stale/, second succeeds; final text has both the agent line and the toggle */ });
test("updateTodoFile: the line vanished", async () => { /* change returns null → gone: true */ });
test("whenText", () => { assert.equal(whenText(new Date(2026, 11, 1, 14, 2).getTime(), new Date(2026, 11, 1, 18)), "today 14:02"); });
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(notes): store: list, create, save, trash, to-do updates`.

---

### Task 6: The agent command `notes.mjs`

**Files:**
- Create: `src/app/notes.js`
- Modify: `scripts/build.mjs` (a `dock-notes` block like `dock-browser`'s: bundle `src/app/notes.js` → `notes.mjs`, `platform: "node"`)
- Test: `tests/notes-cli.test.mjs` (runs the built-from-source file with `node src/app/notes.js …`, `HERDR_APP_HOME` set to a temp app home holding `herdr-dock/notes.json` whose vault is a temp folder)

**Interfaces:**
- Consumes: Task 2 `parseNotesSettings`, `resolveNotes`; Task 3 `noteText`; Task 4 `addTodo`; Task 5 `createNote`, `updateTodoFile`, `ensureFolder`.
- Produces: `nodeIo({ appHome, home, platform }) -> io` (exported; `writeTextFile` uses `wx` for `expected === null`,
  otherwise compares the current text and throws `Error("stale")`), and the CLI:
  - `node notes.mjs add "<title>"` (body = stdin when not a TTY) → prints the new file's path, exit 0
  - `node notes.mjs todo "<text>"` → prints `added to <todoPath>`, exit 0
  - `node notes.mjs where` → prints `notes: <notesDir>` and `to-do: <todoPath>`, exit 0
  - exit 2 + `Notes isn't set up: open the Notes page → Settings` when settings are missing or `resolveNotes` fails
  - exit 3 + `The write was refused (<code>). Ask the person to allow it, then run the same command again.` on `EACCES`/`EPERM`/`EROFS`
  - exit 1 + usage for anything else
  - app home: `HERDR_APP_HOME`, else two folders above the script; `repo` = basename of `git rev-parse --show-toplevel`
    from the cwd, `branch` = `git branch --show-current`; either omitted on failure; `source: agent`.

- [ ] **Step 1: Write the failing tests**: `add` writes a file whose header has `source: agent` and `repo`/`branch`
  when the cwd is a temp git repo (and none when it isn't); `todo` appends a `#agent` line without touching an
  existing ticked line; `where` prints both paths; no settings → exit 2 with the message; a read-only notes folder
  (`chmodSync(dir, 0o500)`, skip on Windows) → exit 3 with the message.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `src/app/notes.js` and the build block. **Step 4:** Run → PASS;
  `npm test` → PASS; `npm run build` produces `dist/mods/dock-notes/notes.mjs`.
- [ ] **Step 5: Commit** `feat(notes): notes.mjs: the command agents use`.

---

### Task 7: The skill and its setup script

**Files:**
- Create: `src/app/notes-skill.md`, `src/app/notes-setup.js`, `src/shared/notes/skill.js`
- Modify: `src/app/browser-install.js` (`installSkills` / `removeSkills` gain `dir` and `mark` options defaulting to
  today's `SKILL_DIR` / `SKILL_MARK`, so dock-browser callers are unchanged; add `refreshSkills`), `scripts/build.mjs`
  (bundle `notes-setup.js` → `herdr-notes-setup.mjs`, copy `notes-skill.md`), `scripts/deploy.mjs` (after the
  browser block: unless `--no-skills`, `refreshSkills` for dock-notes)
- Test: `tests/notes-skill.test.mjs`, existing `tests/browser-install.test.mjs` must still pass

**Interfaces:**
- Produces:
  - `NOTES_SKILL_MARK = "<!-- herdr-dock: dock-notes -->"`, `NOTES_SKILL_DIR = "dock-notes"` (in `src/shared/notes/skill.js`)
  - `notesSkillFiles(home) -> { name, file }[]` (Claude `~/.claude/skills/dock-notes/SKILL.md`, Codex `~/.codex/…`,
    Antigravity `~/.gemini/config/skills/…`) and `isOurSkill(text) -> boolean` (marker in the first 8 lines): the page uses these for status
  - `notesSkillText(template, notesMjsPath) -> string` (`{{NOTES}}` → `node "<slash path>"`)
  - `refreshSkills({ targets, text, dir, mark, dry, say }) -> { written }` (rewrites only where a SKILL.md with `mark` already exists)
  - CLI: `node herdr-notes-setup.mjs` installs for every tool whose folder exists; `--remove` removes ours only; prints one line per tool; exit 0
- Skill copy (`notes-skill.md`): frontmatter `name: dock-notes`, a description that triggers on "put that in my
  notes", "keep this in my notes", "add a to-do", "add to my to-do list"; then the marker; then: run
  `{{NOTES}} add "<short title>"` with the Markdown body on stdin, or `{{NOTES}} todo "<text>"`; write a short
  title and a self-contained body (what, why, where it came from); never write files in the notes folder directly;
  if the command exits 2, tell the person to open the Notes page → Settings; if it exits 3 or the sandbox refuses
  it, ask the person to approve the command, then run it again. Generic wording only.

- [ ] **Step 1: Write the failing tests**: `notesSkillText` fills the path; install → remove round trip in temp
  `DOCK_CLAUDE_HOME`/`DOCK_CODEX_HOME`; `removeSkills` with the notes mark leaves a dock-notes folder whose SKILL.md
  lacks the marker; `refreshSkills` writes nothing where no skill exists and rewrites ours; the skill template
  contains the marker and no `Jira`/`QNAP`/`00_Inbox`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm test` → PASS;
  `node scripts/deploy.mjs --dry-run` mentions the dock-notes skill only where one is installed.
- [ ] **Step 5: Commit** `feat(notes): dock-notes skill, its setup script, deploy refresh`.

---

### Task 8: Page: tabs, loading and the Settings tab

**Files:**
- Modify: `src/mods/dock-notes/main.js` (replace the probe)
- Create: `src/mods/dock-notes/tabs.js`, `src/mods/dock-notes/settings-tab.js`
- Modify: `tests/fixtures/host-stubs-loader.mjs` (`exec` calls `d().exec` when set; `TextView = { markdown: () => chain() }`;
  `TextareaState`/`Textarea` like `InputState`/`Input`; `pickFolder` returns `d().pickFolder ?? null`)
- Test: `tests/dock-notes-class.test.mjs` (pattern of `tests/dock-jira-settings-class.test.mjs`)

**Interfaces:**
- Consumes: Tasks 2, 5, 7 (`notesSkillFiles`, `isOurSkill`).
- Produces (on the `Notes` view class, used by Tasks 9–10): `tab: "notes" | "todo" | "settings"`, `showTab(id, cx)`,
  `io()`, `settings`, `resolved` (the `resolveNotes` result), `load()` (settings, then `reload()`), `reload()` (no-op here; Tasks 9–10 fill it),
  `draft` `{ vault, notesFolder, todoFile, noteName, dirty }`, `saveSettings(cx)`, `cancelSettings(cx)`, `vaults` (`parseVaultList` of the first config path that reads).
- Behaviour: tab row as `src/mods/dock-jira/tabs.js` (Notes and To-do with counts, Settings set apart, `•` while
  the draft is dirty). First run (no vault) opens Settings. Settings: vault list rows (click selects), **Choose folder…**
  (`pickFolder({ prompt: "Notes folder" })`), three text fields, Agents line per tool (installed / not, from
  `notesSkillFiles` + `readTextFile`) with **Set up** / **Remove** running
  `exec("node", ["<app home>/mods/dock-notes/herdr-notes-setup.mjs", …])` then re-reading the status,
  **Open notes.json**, **Cancel**, **Save**. Save refuses (message under the buttons) while `resolveNotes` fails,
  and shows `saveNotesSettings`'s stale message. Settings file re-read every 30 s; applied when its text changed and the draft isn't dirty.

- [ ] **Step 1: Write the failing tests**: no settings → `tab === "settings"`; picking the open vault then Save writes
  `notes.json` with that vault and the defaults (check `herdr.data.writes`); a `todoFile` of `../x.md` blocks Save
  with the problem text; Cancel restores the loaded values; Set up runs the setup script path through `exec`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm test` → PASS; `npm run deploy` checks pass.
- [ ] **Step 5: Commit** `feat(notes): page tabs and Settings`.

---

### Task 9: Page: the Notes tab

**Files:**
- Create: `src/mods/dock-notes/notes-tab.js`
- Modify: `src/mods/dock-notes/main.js`
- Test: `tests/dock-notes-class.test.mjs`

**Interfaces:**
- Consumes: Task 5 `listNotes`, `createNote`, `saveNote`, `trashNote`; Task 3 `parseNote`; Task 2 `obsidianOpenUrl`;
  `openUrlCommand` (`src/shared/platform.js`); Task 1's editor outcome (EditorState or Textarea).
- Produces: `notes: NoteRow[]`, `selected: string|null` (file name), `mode: "edit" | "preview"`, `openNote(name, cx)`,
  `capture(title, cx)`, `flush()` (saves pending typing now), `conflict: null | { diskText }`, `useTheirs(cx)`, `keepMine(cx)`, `confirmDelete`, `deleteNote(cx)`.
- Behaviour (spec Goal 2 and Constraints): list newest first with title, `when`, tag (**me** / **agent · repo** / none);
  capture box creates `source: me` and opens it in edit mode; autosave 1000 ms after the last change and on
  `flush()` (called when switching note, tab, or when the page hides: `pageShown` false); stale save → if nothing
  unsaved, reload silently, else the conflict bar; Preview = `TextView.markdown` of `parseNote(text).body` with one
  dim source line; Delete asks inline ("Move to the vault's .trash? Delete / Cancel"); Open in Obsidian only when
  `vaults` is non-empty; `tooBig` → read-only notice, no autosave; listing `missing` → "Folder not found: <path>" + Settings button;
  `reload()` re-lists, and re-reads the open note when its text on disk changed.

- [ ] **Step 1: Write the failing tests**: capture writes a `source: me` file named `<today> <title>.md`; typing then
  `flush()` writes with `expected` = the loaded text; a stale rejection with no pending typing reloads, with pending
  typing sets `conflict`; `keepMine` writes expecting `conflict.diskText`; `tooBig` note never writes; missing folder renders
  the "Folder not found" text; Delete runs the trash script via `exec` only after confirm.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm test` → PASS; `npm run deploy` checks pass.
- [ ] **Step 5: Commit** `feat(notes): Notes tab: list, capture, editor, preview, conflicts, delete`.

---

### Task 10: Page: the To-do tab, the badge and live updates

**Files:**
- Create: `src/mods/dock-notes/todo-tab.js`
- Modify: `src/mods/dock-notes/main.js`
- Test: `tests/dock-notes-class.test.mjs`

**Interfaces:**
- Consumes: Task 4 `parseTodos`, `toggleTodo`, `addTodo`, `clearDone`, `openCount`; Task 5 `updateTodoFile`.
- Produces: `todos`, `addTodoItem(text, cx)`, `toggle(item, cx)`, `clearDoneItems(cx)`.
- Behaviour: add box at top (Enter adds, `agent: false`); open items in file order, done items below dimmed; **agent** tag;
  **Clear done** shown when any are done; a `gone` result shows its error for 5 s and reloads. Badge: `setShared("dock.page.badge.dock-notes", n || null)`.
  Live: a `cx.spawn` loop `await watchFolder(resolved.notesDir)` → `reload()` → `cx.notify()`, restarted when
  settings change, cancelled on release; plus `reload()` when the page becomes shown and a 60 s timer fallback
  (Linux watches can be refused).

- [ ] **Step 1: Write the failing tests**: add writes `- [ ] x` to the to-do path; toggle writes the ticked line;
  a stale write is retried and keeps an agent line added meanwhile; clear done; the badge equals the open count and
  is `null` at zero; the to-do file is created (`expected === null`) when absent.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm test` → PASS; `npm run deploy` checks pass.
- [ ] **Step 5: Commit** `feat(notes): To-do tab, Pages badge, live reload`.

---

### Task 11: README, app build, deploy and the check in Herdr

**Files:**
- Modify: `README.md` (a "## Notes page" section after "## Jira page": what it is, adding it, Settings, the file
  format, the agent command and skill with Set up / Remove, the sandbox note, Obsidian optional), `app/` (via `npm run build:app`)
- Test: `tests/build-app.test.mjs`, `tests/build.test.mjs`

- [ ] **Step 1:** Write the README section (generic wording only).
- [ ] **Step 2:** `npm run build:app`; `npm test` → PASS (build-app compares `app/` with a fresh build).
- [ ] **Step 3:** `npm run deploy` → all checks pass.
- [ ] **Step 4: STOP for the user in Herdr**: pick a vault and Save; Set up the skill; capture a note, type, switch
  away and back (saved); tick a to-do; in a Claude session say "put that in my notes" and "add a to-do: test" and
  watch both appear without a refresh; edit the open note in Obsidian (silent reload) and again while typing (conflict bar).
- [ ] **Step 5: Commit** `docs(notes): README section; app rebuilt`, then fast-forward `main` (do not push unless asked).
