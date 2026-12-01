# Notes page: quick notes and a to-do list in a folder you pick — design

Date: 2026-12-01. Status: drafted, awaiting the user's approval. Builds on the dock pages
(`README.md` → Dock pages, `src/mods/_page.js`), the Jira page's settings pattern
(`2026-11-30-jira-settings-tab-design.md`, `src/shared/jira/store.js`) and dock-browser's agent command + skill
(`src/app/browse.js`, `src/app/browser-skill.md`, `src/app/browser-install.js`).

## Intent

A place for "random stuff I'll pick up later": quick ideas, and things that came up in an agent session that the
user wants kept **where they can see and browse them**, instead of in the agent's own memory. Both the user and
agents write to it: the user by typing in the page, an agent when told "put that in my notes" or "add a to-do: …".
Notes and to-dos are plain Markdown files in a folder the user picks, normally inside an Obsidian vault, so they
are searchable and linkable in Obsidian later.

It is a **general herdr-dock feature**, not a work tool: any herdr-dock user can add it, and nothing in it knows
about the user's job, Jira, their CLAUDE.md conventions or their Obsidian MCP.

## Goals

1. **A dock page, `dock-notes`** ("Notes"), with three tabs in a row like the Jira page (layout A, chosen from
   mockups): **Notes | To-do | Settings**. Notes and To-do show a count on the tab.
2. **Notes tab.** Left: the notes, newest first; each row shows title, when (today 14:02 / Nov 29), and a tag:
   **me** or **agent · <repo>**. At the top of the list a capture box: type a title, Enter creates the note and
   opens it in the editor. Right: the selected note, with **Edit / Preview**, **Open in Obsidian**, **Delete**.
   - Edit: Herdr's `EditorState` with `language: "markdown"`, `soft_wrap: true`, no line numbers, no folding.
   - Preview: `TextView.markdown`, with the frontmatter hidden (shown as one dim "source" line instead).
   - Saving: automatic, about 1 s after typing stops, and on switching notes, tabs or pages. No Save button.
3. **To-do tab.** One file of Markdown task lines (`- [ ] …`). An add box at the top (Enter adds). Click a
   checkbox to tick or untick. Open items first, in file order; done items below, dimmed, until **Clear done**
   removes them from the file. Items an agent added show an **agent** tag. Editing an item's text is out of scope
   (see Non-goals); Open in Obsidian covers it.
4. **Settings tab** (one draft, Save / Cancel, same behaviour as Jira Settings):
   - **Vault**: a list of the vaults Obsidian knows on this PC (read from Obsidian's `obsidian.json`), the one open
     in Obsidian marked; plus **Choose folder…** (`pickFolder`) for any folder. With no Obsidian installed the list
     is simply absent.
   - **Notes folder** (relative to the vault; default `Quick Notes`), **To-do file** (default
     `Quick Notes/To-do.md`), **New note name** (default `{date} {title}.md`). Missing folders are created on Save.
   - **Agents**: whether the `dock-notes` skill is installed for Claude Code / Codex / Antigravity, with a
     **Set up** button (see Agents below).
   - **Open notes.json**.
5. **Agents write through one command.** `notes.mjs`, shipped in the mod, run as `node "<app home>/mods/dock-notes/notes.mjs" …`:
   - `add "<title>"` with the body on stdin → writes a new note with the header below; prints its path.
   - `todo "<text>"` → appends one `- [ ] <text> #agent` line to the to-do file; never rewrites the file.
   - `where` → prints the notes folder and to-do file (or why they aren't set).
   - It reads the same `notes.json` as the page and uses the same shared code (`src/shared/notes/`), so files look
     the same whoever wrote them. With no settings yet it exits non-zero with "open the Notes page → Settings first".
6. **A skill tells agents about it.** `dock-notes` SKILL.md (template `src/app/notes-skill.md`, marker line like
   dock-browser's): when the person says to keep something in their notes, or add a to-do, run the command; write
   a short title and the body in Markdown; never write files in the notes folder directly. The skill names the
   command only, not the folder, so changing the folder in Settings needs no reinstall. **If the agent's sandbox
   refuses the write** (the vault is outside its working folder), the skill tells it to ask the person to approve
   it and then run the command again. Set up never edits Claude Code's, Codex's or Antigravity's settings or
   allow rules (the user's choice).
7. **Live.** The page watches the notes folder (`watchFolder`), so a note or to-do an agent writes appears without
   a refresh. The Pages bar badge (`dock.page.badge.dock-notes`) shows the number of open to-dos (plain, no tone).

## The files

**Settings**, per PC: `<app home>/herdr-dock/notes.json` (paths differ between the user's macOS, Linux and
Windows machines, so never in the synced `config/dock.json`):

```json
{ "v": 1, "vault": "/Users/me/Documents/My Vault", "notesFolder": "Quick Notes",
  "todoFile": "Quick Notes/To-do.md", "noteName": "{date} {title}.md" }
```

Unknown keys are kept on save; hand edits are re-read when the file changes (as Jira's file is).

**A note**, `<vault>/<notesFolder>/2026-12-01 Pipelines retry path.md`:

```markdown
---
type: quick-note
created: 2026-12-01T14:02
source: agent
repo: herdr-dock
branch: main
tags: [quick-note]
related_notes: []
---

Retry goes through `ci-client.js`, not the budget limiter, …
```

- `source` is `me` or `agent`. `repo` and `branch` only for agent notes, from the agent's working folder (git;
  left out when it isn't a repo). The title is the file name, not a field.
- `type: quick-note` and the tag let Obsidian search / Bases find all quick notes; `related_notes` holds
  `[[wikilinks]]`. The user explicitly chose this lighter header over their Jira-note standard.
- `{date}` is the local date `YYYY-MM-DD`; `{title}` has characters illegal in file names on any of the three OSes
  removed. A name that already exists gets ` 2`, ` 3`….
- The list's "when" is `created` from the header, or the file's modified time when a note has no header (a note
  written in Obsidian by hand still shows, with no me/agent tag).
- **What counts as a note**: every `.md` file directly in the notes folder (not subfolders, so moving a note into a
  project folder takes it off the list), except the to-do file.

**The to-do file**: ordinary Markdown; the page reads only lines matching `- [ ] ` / `- [x] ` (any indentation,
`*` too) and leaves every other line untouched. `#agent` at the end of a line marks it as added by an agent (shown
as the tag, hidden from the text).

## Approaches considered

1. **Skill only**: the skill tells agents the folder and format, and they write files themselves. Cheapest, but
   every agent formats the header and name its own way, and one adding a to-do may rewrite the file and drop a box
   the user just ticked.
2. **Skill + a small `notes` command (chosen)**: agents run one command that owns the format and only appends to
   the to-do file. One more bundled file, same pattern as dock-browser's `browse.mjs`. The user picked this.
3. **Through Obsidian's Local REST plugin / MCP**: needs Obsidian open with the plugin and a key on every PC;
   nothing saves while it is closed. Ruled out.

## Non-goals

- Search inside the page, tags UI, linking UI. Obsidian does those.
- Editing a to-do's text in the page, due dates, priorities, sub-lists as structure.
- Notes on another machine's spaces (`on`): the folder is this PC's.
- Syncing between PCs. If the vault itself is synced (Obsidian Sync, git), that is the user's business.
- Any Obsidian plugin, MCP or REST dependency. Obsidian need not be installed.

## Anti-goals

- **Nothing work- or company-specific** in code, defaults, skill text, tests, README or RECIPE (no Jira, QNAP,
  `00_Inbox`). Same rule the Jira page follows.
- **Never lose text.** A note edited in Obsidian while open in the page, or a to-do line an agent appended while
  the page ticks a box, must not be overwritten (see Constraints). Delete is recoverable.
- **The page never blocks typing** on disk work: reads, writes and listing run off the UI thread.

## Constraints

- **Herdr's file calls.** `writeTextFile(path, text, expected)` replaces a file only if it still holds `expected`
  (null: must not exist), can't create folders; `readTextFile` reads up to 1 MiB. Folders are made with
  `exec("node", …)` as `src/shared/jira/store.js` does. `fs/promises` may read under the home folder only, so
  listing a vault outside home goes through `exec("node", …)` too.
- **Conflicts.**
  - Note open in the page, file changed elsewhere (the watch fires, or an autosave is refused as stale): if the
    page has no unsaved typing, it reloads silently. If it has, it keeps the typing and shows a bar: "Changed in
    another app — **Use theirs** / **Keep mine**" (Keep mine writes over it, now expecting the new text).
  - To-do toggle / add / Clear done refused as stale: re-read, re-apply the same change to the matching line
    (matched by text, not line number), write again; if the line is gone, say so.
- **Delete** moves the note into Obsidian's trash folder, `<vault>/.trash/` (created if needed), through
  `exec("node", …)` rename; Obsidian shows it in its own trash. Asks once in the page (an inline confirm, never a
  browser dialog).
- **Open in Obsidian**: `obsidian://open?path=<absolute path>` with the platform opener (`openUrlCommand` in
  `src/shared/platform.js`); the button is hidden when no Obsidian vault list was found.
- **Obsidian's vault list** lives at `~/Library/Application Support/obsidian/obsidian.json` (macOS),
  `~/.config/obsidian/obsidian.json` (Linux; Flatpak: `~/.var/app/md.obsidian.Obsidian/config/obsidian/`),
  `%APPDATA%\obsidian\obsidian.json` (Windows). A helper picks by platform; tests cover all three.
- **Herdr runtime.** No `structuredClone` (deep copy with JSON). `EditorState.value()` returning typed text in
  Herdr is **not yet confirmed** (open item from the Jira Settings work). The plan's first task is a small probe page
  deployed to Herdr; it **stops for the user to type in it once** (Herdr's runtime errors are only visible there),
  and the result is read back via `setShared` → `shared.json`. If `EditorState` fails, the Notes tab uses
  `TextareaState` / `Textarea` (plain multi-line, no highlighting) instead.
- **Placement.** `dock-notes` joins `PAGE_ONLY` in `src/shared/config.js` and is offered in the Dock layout
  dialog's Pages section like Overview. It is **not** added to the shared `config/dock.json` by default.
- **Install paths.** Both deploy and the Herdr-way app install (`app/`, `npm run build:app`) must ship `notes.mjs`,
  the skill template and a setup script. The skill is installed by Settings → **Set up** (runs the setup script with
  node, like the Quotas and Render panels' Set up), and deploy refreshes it where it is already ours (whether or not
  the page is placed). Settings has **Remove** next to Set up (the setup script's `--remove`); it deletes the skill
  only where its marker line is ours. Deploy never removes it. `installSkills` / `removeSkills` take the skill's folder name instead of the
  hard-coded `dock-browser`.
- **Tests**: Node unit tests for everything pure (header writing/reading, file naming, to-do line parsing and
  toggling, settings parse/format, vault-list path by platform, stale re-apply); the mod's `herdr-app check` on
  deploy.

## Decided with the user

- Purpose and two writers (user and agents); to-dos are a separate list either can add to.
- Layout A (tabs like Jira), the Settings contents in the mockup.
- Lighter, notes-only header (`type`, `created`, `source`, `repo`, `branch`, `tags`, `related_notes`).
- Approach 2: skill + `notes` command.
- A general herdr-dock page, nothing work-specific; Obsidian optional.
- A sandbox-blocked write: the agent asks the person and retries; no pre-approved allow rules.

## My calls (the user can override)

- Default folder `Quick Notes`, to-do file `Quick Notes/To-do.md`, name `{date} {title}.md`.
- Autosave after ~1 s idle; Delete to `<vault>/.trash`; `#agent` as the to-do marker.
- Done to-dos stay until Clear done; badge counts open to-dos only.
- Skill installed from Settings → Set up, not silently by deploy on first run; Remove in Settings; deploy only
  refreshes an installed one.
- Notes list = `.md` files directly in the notes folder, minus the to-do file; no subfolders.
- First plan task is the `EditorState` probe with a stop for the user; `Textarea` is the fallback.

## Left to the builder

File/module split under `src/mods/dock-notes/` and `src/shared/notes/`; exact styling (follow the Jira page's
tab row and Settings look); the watch/reload loop details; how the list is capped if a folder holds thousands of
notes; README section and RECIPE wording.
