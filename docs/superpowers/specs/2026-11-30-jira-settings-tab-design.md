# Jira page: a Settings tab for everything — design

Date: 2026-11-30. Status: drafted, awaiting the user's approval. Builds on `2026-11-22-dock-pages-jira-design.md`
(the page, its settings file and form), `2026-11-23-jira-views-design.md` (tabs from `views`, `actions`),
`2026-11-23-jira-tab-button-design.md` (one `button` per tab), `2026-11-24-jira-severity-design.md` (a view's
`severity` block) and `2026-11-24-jira-start-in-repo-design.md` (`projects`).

## Intent

Most of the Jira page's configuration lives only in `herdr-dock/jira-<site>.json`: the tabs (`views`), their buttons,
their severity levels, the Start/Finish rules (`actions`) and the project → folder map (`projects`). The gear's form
covers only connection, the Start-work message, the Scrum board and High priorities, and for the rest it just prints
the file's path. The user has asked "where is this in the UI?" more than once (for buttons, then for severity and
`projects`). They want **one place inside the Jira page where every setting can be seen and edited**. They expect
more tab buttons to come and want the design to leave room for that.

## Goals

1. **A Settings tab** at the right end of the Jira tab row (after All), visually set apart from the issue tabs: no
   count, no List/Board toggle, no search box. The gear icon (and the `dock-jira.settings` command) shows this tab.
2. **Everything is editable there**, in sections:
   - **Connection**: Jira address, personal access token, Herdr (fetch) / curl, Company CA file, Disconnect.
   - **Tabs**: the list of views. Each one has name, id, JQL, group (none / type / severity), its buttons and its
     severity block. You can add, remove and reorder tabs.
   - **Start/Finish**: the `actions` rules. Each one has its match (project, type, sub-task, parent type) and its
     start and finish messages. You can add, remove and reorder rules, since order decides which rule wins.
   - **Projects**: rows of Jira project key → folder.
   - **General**: Start-work message (with its existing preview), Scrum board (existing board search), High
     priorities, the brief's bugs search (`briefBugs`), the Check-against-my-work message (`checkTask`), and the
     extra filters for the All tab (`filters`: name + JQL rows).
3. **Real fields for the complex parts.** Severity has field id, levels (Jira values, label, colour, attention) and
   the unrated label. Rules have match keys and messages. Neither needs the file.
4. **Fields load from the file, and any block can be edited as JSON.** A tab, a severity block or a rule can switch to
   a JSON text box that shows just that block. Pasting there and switching back fills the fields. Invalid JSON keeps
   the box open and shows what's wrong.
5. **Buttons can grow.** A tab holds a **list** of buttons. Each has a label, a task (Claude's first message, as
   today) and a **colour** (the user's earlier request: a colour per button, set in settings).
6. **Try a tab's JQL.** A "Test" action next to the JQL runs it against Jira and shows the count, or Jira's error.

## Non-goals

- Per-ticket buttons (next to Start and Finish). The button shape is reused if they come later, but they're not
  built now.
- Changing what `actions` rules can match (labels and the like). The editor edits today's rule shape only.
- Changing how tabs, severity, Start/Finish or buttons behave on the page. Only how they are configured changes,
  plus multiple buttons per tab and button colour.
- Settings sync across PCs. The file stays per PC.

## Anti-goals

- **No company specifics in code, defaults, tests, README or RECIPE.** Labels, skill names, project keys and field
  ids live only in the user's file. Placeholders in the form are generic.
- **Never lose hand edits.** Keys the form doesn't know are kept on save, as `parseSettings` already does. Saving
  over a file edited elsewhere since the form loaded is refused with a clear message. The form never silently
  overwrites it.
- **A half-finished edit never goes live.** Nothing is written until Save, and Save refuses while a field is invalid.

## Constraints

- **File compatibility.** The file stays `v: 1`. `views[].buttons` (a list) is new. An existing
  `views[].button: {label, task}` is still read, as a list of one. On save the form writes `buttons` and drops
  `button` for views it touched. Hand-written files with either keep working.
- **Button colour** uses the same palette as severity levels (`COLOR_NAMES` or `#rrggbb`). No colour means the
  theme's accent, which is today's look.
- **Validation is the page's own.** Save runs the draft through `jiraOptions` / `parseSeverity` / `parseProjects`.
  Any warning those produce for the draft blocks Save and is shown at the field it belongs to (or at the top of its
  section if it can't be placed).
- **Writes go through `saveSettings` with `expectedText`** (the text the draft was loaded from), so Herdr's
  replace-if-unchanged write refuses a stale save. The token still goes only to `secrets/` via `saveToken`, never
  into the JSON.
- **First run.** With no address or token there are no issue tabs. The page opens on the Settings tab showing only
  the Connection section, titled "Connect Jira", with a Connect button (today's setup screen moved into the tab).
- **main.js is about 1,960 lines.** The Settings tab's drawing goes in its own module(s) next to it in
  `src/mods/dock-jira/`. The draft logic (load → edit → validate → serialize) goes in a pure module under
  `src/shared/jira/` with tests, following `settings.js`.
- **Platforms.** macOS, Linux (Omarchy) and Windows. Folder fields accept `~` and native paths, as `projects` does
  today.

## Approaches

1. **Hand-built sections over one draft, one Save (chosen).** Opening Settings reads the file into a draft. Each
   section edits the draft. Save validates with the page's existing rules and writes once. *Trade:* each new kind of
   setting needs its own small section. Growing buttons doesn't, since a button is a list row. Chosen because it
   extends what the current form already does (fields → Save → file) and keeps the special cases (board search,
   severity colours, Test JQL, start preview) natural.
2. **Generic form drawn from a schema.** *Trade:* new settings become one schema line. But the special cases above
   would be exceptions anyway, and it's the most up-front work. Not chosen.
3. **Save as you type.** *Trade:* no Save button, but a half-typed JQL or rule goes live and breaks a tab, and it
   races hand edits to the file. Not chosen, since it violates an anti-goal.

## Decided by the user

- Settings lives **inside the Jira page as a tab**, not as a separate page.
- **Connection moves into that tab too.** The gear's separate form goes away.
- **Buttons must be able to grow** (more per tab, more kinds later).
- **Real fields for severity and Start/Finish rules**, with **JSON as well**.
- Approach 1.

## Calls made by the designer (the user can overturn)

- The Settings tab sits **last**, after All, and is reached by the gear. It isn't counted by next/prev tab
  keys. *(Builder may revisit if the key handling makes this awkward.)*
- **Save is per page, not per section.** There's one Save and one Revert at the bottom (or pinned), plus a "you have
  unsaved changes" mark on the tab. Leaving the tab with unsaved changes keeps the draft in memory for that page.
  It isn't written and isn't lost until the page closes.
- **The file changed on disk while the draft has edits:** show a bar with "The settings file changed outside the
  form", and two buttons: **Load file** (drop the draft) and **Keep editing** (Save will then refuse as stale until
  the user reloads). With no edits in the draft, the form just reloads from the file silently.
- **Header buttons:** a tab's buttons sit left to right after the search box. Those that don't fit move into a "…"
  menu, so the header never wraps.
- "Edit as JSON" applies to **one tab, one severity block, one rule**. There's no whole-file JSON box: the file
  itself is that.
- **"Group: none" is written as `group: "none"`.** Today a view with a severity block and no `group` groups by
  severity, so leaving the key out can't mean "none". `jiraOptions` learns `"none"` (group null, severity chips and
  attention still on). An older page reading it warns once and already treats an unknown group as no grouping, so its
  behaviour is right anyway. The form writes `group` only when it differs from what the file would default to.
- **Built-in tabs appear in the Tabs list as fixed rows.** Today, Mine and All show where they stand on the page and
  can't be moved or removed. Mine and All are editable like any tab (name, JQL, group, buttons, severity). Editing one
  creates its override view (id `mine` / `all`), and **Reset** removes it. Today has no edit of its own: its options
  (board, brief's bugs) are in General, and its row says so. Your own tabs are reordered among themselves, between
  Today and Mine.
- **A settings file that isn't valid JSON is never overwritten by the form.** Settings shows the parse error and the
  file's raw text in a JSON box to fix it there. Save writes that text back only once it parses, then the fields load
  from it. Until then the other sections are read-only. Connection still works for the token, since the token lives
  outside the file. This replaces today's "using defaults until it's saved again" overwrite.
- Tab **id**: filled in from the name for a new tab (lower-case, dashes) and editable. Changing an existing tab's id
  is allowed but warns that its remembered layout resets.
- **Test JQL** reuses the page's existing search call with `maxResults: 0` and shows "N issues" or Jira's message.
- **One Save covers connection too**, as today's `saveForm` does: a newly pasted token goes to `secrets/` via
  `saveToken`, the rest to the JSON. A changed Jira address forgets the old site's issues and reconnects, as Save does
  today. Disconnect stays an immediate action of its own.

## Left to the builder

- Section navigation inside the tab (a left list of sections vs. one scrolling page with headings), within the
  page's existing look.
- Exact widgets: colour swatches vs. a text field for hex, the reorder affordance (up/down arrows are fine), the
  multi-line inputs for messages and JSON (whatever `gpui-base` `InputState` offers; fall back to a single line with
  `\n` as today).
- Module split between the view file(s) and the pure draft module, and test layout (follow `tests/jira-*.test.mjs`).
- Copy for hints and empty states, kept generic.
