# Jira Settings Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Jira page's gear form with a Settings tab, at the end of the tab row, that edits every setting in `jira-<site>.json`: connection, general options, tabs (with several coloured buttons and severity levels each), Start/Finish rules and projects. It has one draft and one Save.

**Architecture:** A pure draft module (`src/shared/jira/settings-draft.js`) holds the file's object while it is edited. It is checked by the page's own `jiraOptions` and turned back into settings for `saveSettings`. The page holds one draft, a pool of `InputState`s keyed by field path (created only in event handlers, never in `render`), and draws the tab from section modules next to `main.js`. Save writes the file, then goes through the existing `reloadSettings` path a hand edit takes.

**Tech Stack:** Plain ES modules, Herdr's `gpui-kit` / `gpui-base` (`InputState`, `Input`, `EditorState`, `Editor`, `Popover`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-jira-settings-tab-design.md`

## Global Constraints

- No company specifics in code, defaults, tests, README or RECIPE. Labels, skill names, project keys and field ids appear only in the user's file. Test data uses generic names (`SEC`, `/triage`, `customfield_10000`).
- File stays `v: 1`. `views[].buttons` is new. `views[].button` is still read, as a list of one.
- Button colour uses severity's palette: `COLOR_NAMES` (`red, orange, yellow, green, blue, purple, gray`) or `#rrggbb`. No colour means the theme's accent.
- Never overwrite a settings file that isn't valid JSON. Never write while a field has a problem. Unknown keys survive a save.
- The token is never written into the JSON (only `saveToken` → `secrets/`).
- `InputState.new` / `EditorState.new` only in `init` or event handlers, never in `render`.
- Every element method used must be in `tests/fixtures/gpui-element-methods.json` (the host stub throws otherwise).
- Every mod change needs `npm run build:app` and a committed `app/`, or `tests/build-app.test.mjs` fails.
- Platforms: macOS, Linux, Windows. Folder fields accept `~` and native paths.

## Review Focus

1. **Typing after a structural change.** Adding, removing or moving a row re-syncs the inputs, but a field whose text already equals the draft must not get `set_value` (it would jump the cursor). Pinned in Task 5 (`syncInputs` test).
2. **A JSON box open while rows shift.** Editors are keyed by path, so a move or remove would point an open box at another block. While any JSON box is open, add/remove/move/reset are disabled, with the tooltip "Apply or close the JSON box first". Pinned in Task 7 (class test).
3. **A hand edit while the draft has changes.** It must show the conflict bar and keep the draft, never reload over it. Pinned in Task 4 (`draftReload`) and Task 5 (class test).
4. **Two project rows with the same key.** Turning the rows back into the `projects` map would silently drop one. Instead, it's a problem on the second row ("is already listed"). Pinned in Task 4.
5. **Comma lists typed loosely** (`"Blocker, Critical,"`, `" P1 ,, P2 "`) become `["Blocker","Critical"]` / `["P1","P2"]`, and empty becomes "key removed". Pinned in Task 3 (`setList`).

---

### Task 1: Several coloured buttons per tab, and `group: "none"`

**Files:**
- Modify: `src/shared/jira/settings.js` (`jiraOptions`, the view loop)
- Modify: `src/shared/jira/views.js` (`TODAY`, `MINE`, `ALL`, `fromView`, `builtin`; export the built-in defaults)
- Modify: `src/mods/dock-jira/main.js` (`header`: buttons; `button()`: `color` option)
- Modify: `README.md` ("Your own tabs" paragraph and example)
- Test: `tests/jira-settings.test.mjs`, `tests/jira-views.test.mjs`

**Interfaces:**
- Produces: `jiraOptions(settings).views[i].buttons: Array<{ label: string, task: string, color: string | null }>`. This replaces `.button`. `group` is now `"type" | "severity" | null`, and `"none"` is accepted, giving `null`.
- Produces: tabs from `tabList` carry `buttons` (always an array, `[]` for Today and the defaults) instead of `button`.
- Produces: `export const BUILTIN_TABS = { mine: { name: "Mine", jql: <MINE.jql> }, all: { name: "All", jql: <ALL_JQL> } }` in `views.js`.
- Consumes: `COLOR_NAMES`, `colorOf` from `severity.js`. `tabButtonWork(button)` from `page.js`, unchanged.

- [ ] **Step 1: Write the failing tests** in `tests/jira-settings.test.mjs`:

```js
test("jiraOptions: buttons is a list; a legacy button reads as a list of one", () => {
  const o = jiraOptions({ views: [
    { id: "a", name: "A", jql: "x", button: { label: "Go", task: "/go" } },
    { id: "b", name: "B", jql: "x", buttons: [{ label: "One", task: "/one", color: "red" }, { label: "Two", task: "/two", color: "#00aa11" }] },
    { id: "c", name: "C", jql: "x", buttons: [{ label: "Bad" }, { label: "Ok", task: "/ok", color: "pink" }] },
  ] });
  assert.deepEqual(o.views[0].buttons, [{ label: "Go", task: "/go", color: null }]);
  assert.deepEqual(o.views[1].buttons.map((b) => b.color), ["red", "#00aa11"]);
  assert.deepEqual(o.views[2].buttons, [{ label: "Ok", task: "/ok", color: null }]);
  assert.ok(o.warnings.includes("views[2].buttons[0]: needs a label and a task"));
  assert.ok(o.warnings.some((w) => w.startsWith("views[2].buttons[1]: colour is not")));
});

test("jiraOptions: buttons wins over a legacy button; buttons that isn't a list is one warning", () => {
  const o = jiraOptions({ views: [
    { id: "a", name: "A", jql: "x", button: { label: "Old", task: "/old" }, buttons: [{ label: "New", task: "/new" }] },
    { id: "b", name: "B", jql: "x", buttons: "nope" },
  ] });
  assert.deepEqual(o.views[0].buttons.map((b) => b.label), ["New"]);
  assert.deepEqual(o.views[1].buttons, []);
  assert.ok(o.warnings.includes("views[1]: buttons is not a list"));
});

test('jiraOptions: group "none" keeps severity but no sections', () => {
  const severity = { field: "customfield_10000", levels: [{ values: ["High"], label: "H", color: "red" }] };
  const o = jiraOptions({ views: [{ id: "a", name: "A", jql: "x", severity, group: "none" }] });
  assert.equal(o.views[0].group, null);
  assert.ok(o.views[0].severity);
  assert.deepEqual(o.warnings, []);
});
```

In `tests/jira-views.test.mjs`, update existing `button` expectations to `buttons` (Today, Mine and All give `[]`, and a view's list passes through, including an override of `mine`). Add:

```js
test("BUILTIN_TABS are Mine's and All's defaults", () => {
  const tabs = tabList([], { today: true });
  assert.equal(BUILTIN_TABS.mine.jql, tabs.find((t) => t.id === "mine").jql);
  assert.equal(BUILTIN_TABS.all.name, "All");
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test tests/jira-settings.test.mjs tests/jira-views.test.mjs`
Expected: FAIL. `buttons` is undefined, `group "none"` gives a warning, and `BUILTIN_TABS` isn't exported.

- [ ] **Step 3: Implement.** In `jiraOptions`, parse each button with a helper `parseButton(b, at)`, returning `{ button } | { warning }`. Colour: absent or `""` gives `null`. A `COLOR_NAMES` entry or `#rrggbb` is kept, with names lower-cased. Anything else gives the warning `${at}: colour is not red, orange, yellow, green, blue, purple, gray or #rrggbb`, and the button is kept with `color: null`. A non-list `buttons` gives `${at}: buttons is not a list` and `[]`. Accept `group: "none"` as `null`. In `views.js`, rename `button` to `buttons` everywhere and export `BUILTIN_TABS`.

- [ ] **Step 4: Run them and see them pass**

Run: `node --test tests/jira-settings.test.mjs tests/jira-views.test.mjs tests/jira-page.test.mjs`
Expected: PASS

- [ ] **Step 5: Draw the buttons in the header.** In `main.js` `header`, replace the single `tab.button` with `tab.buttons`. The first `HEADER_BUTTONS = 2` are drawn inline, ids `jira-tab-button-<i>`. The rest go in a `Popover` "…" menu, id `jira-tab-buttons-more`, open state `this.buttonsMoreOpen`, closed on tab switch the way `filterOpen` is. (A fixed count is the plan's call: the header has no width measurement to know what fits.) Give `button()` a `color` option: with a colour, border and text use `colorOf(color)` (theme token via `t[theme]`, else the hex). Without one, keep `accent`. The tooltip stays `tabButtonWork(b).args.task`.

- [ ] **Step 6: README.** In "Your own tabs", document `"buttons": [{ "label", "task", "color"? }]`: several allowed, the first two inline and the rest under "…", colour from the palette or `#rrggbb`. Say that `"button"` still works. Document `"group": "none"`. Update the example to `buttons`.

- [ ] **Step 7: Full tests, then commit**

Run: `node --test`
Expected: PASS

```bash
git add src/shared/jira/settings.js src/shared/jira/views.js src/mods/dock-jira/main.js README.md tests/jira-settings.test.mjs tests/jira-views.test.mjs
git commit -m "feat(jira): a tab carries a list of coloured buttons; group \"none\""
```

---

### Task 2: Never overwrite a settings file that isn't JSON

**Files:**
- Modify: `src/shared/jira/store.js` (`saveSettings`, new `saveRawSettings`)
- Test: `tests/jira-settings.test.mjs`

**Interfaces:**
- Produces: `saveSettings(io, site, settings, expectedText)` returns `{ ok: false, error: "the settings file isn't valid JSON; fix it in Settings first" }` when `expectedText` is a string that `parseSettings` rejects. Nothing is written.
- Produces: `saveRawSettings(io, site, text, expectedText) -> Promise<{ ok: true, text } | { ok: false, error }>`. Writes `text` as is, only if `parseSettings(text).ok`. Otherwise the error is `not valid JSON (<parser message>)`. Same stale handling as `saveSettings`.

- [ ] **Step 1: Write the failing tests** (real temp files, as the existing store tests do):

```js
test("saveSettings refuses to replace a file that isn't JSON", async () => {
  // file holds "{ broken"; loadJira gives settingsText "{ broken"
  const r = await saveSettings(io, "work", { baseUrl: "https://j.example.com" }, "{ broken");
  assert.deepEqual(r, { ok: false, error: "the settings file isn't valid JSON; fix it in Settings first" });
  assert.equal(readFileSync(settingsPath, "utf8"), "{ broken");
});

test("saveRawSettings writes fixed text as typed, and refuses text that still doesn't parse", async () => {
  assert.match((await saveRawSettings(io, "work", "{ still", "{ broken")).error, /^not valid JSON/);
  const ok = await saveRawSettings(io, "work", '{ "v": 1, "custom": 1 }\n', "{ broken");
  assert.equal(ok.ok, true);
  assert.equal(readFileSync(settingsPath, "utf8"), '{ "v": 1, "custom": 1 }\n');
});
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/jira-settings.test.mjs`. Expected: FAIL, because the first test overwrites the file and `saveRawSettings` doesn't exist.
- [ ] **Step 3: Implement both** in `store.js`.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/jira-settings.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/shared/jira/store.js tests/jira-settings.test.mjs
git commit -m "fix(jira): saving never replaces a settings file that isn't valid JSON"
```

---

### Task 3: The draft — opening, editing, rows, built-ins, back to settings

**Files:**
- Create: `src/shared/jira/settings-draft.js`
- Test: `tests/jira-settings-draft.test.mjs`

**Interfaces:**
- Consumes: `parseSettings`, `formatSettings` (settings.js) and `BUILTIN_TABS` (Task 1).
- Produces (all pure; every edit returns a **new** draft with `dirty: true`; paths are arrays like `["views", 0, "buttons", 1, "label"]`):
  - `type Draft = { base: string | null, value: object, projects: Array<{ key: string, folder: string }>, broken: null | { text: string, error: string }, dirty: boolean }`
  - `openDraft({ settings, settingsText }) -> Draft`. `value` is a deep clone of the settings, with each view's legacy `button` moved to `buttons: [button]` when it has no `buttons`. `projects` comes from `Object.entries(settings.projects ?? {})`. `broken` is set when `settingsText` is a string `parseSettings` rejects (its `error`).
  - `getAt(draft, path) -> any`
  - `setAt(draft, path, value) -> Draft`. `""`, `null`, `undefined` or `[]` deletes the key (object parent).
  - `setList(draft, path, text) -> Draft`. Splits on `,`, trims each item, drops empties, then `setAt`.
  - `listText(draft, path) -> string`. Joins with `", "`.
  - `insertAt(draft, listPath, item, index = end) -> Draft`, `removeAt(draft, path) -> Draft`, `moveAt(draft, listPath, from, to) -> Draft`. Missing lists are created on insert.
  - `ownViews(draft) -> Array<{ index: number, view: object }>`. Views whose id isn't `mine`/`all`, in file order.
  - `moveOwnView(draft, from, to) -> Draft`. `from`/`to` index `ownViews`. The reordered own views go back into the slots own views held, so `mine`/`all` overrides never move.
  - `viewIdFrom(name, taken: string[]) -> string`
  - `addView(draft, name = "New tab") -> { draft, index }`. Appends `{ id: viewIdFrom(name, ids), name, jql: "" }`.
  - `ensureBuiltin(draft, id: "mine" | "all") -> { draft, index }`. Returns the override's index, appending `{ id, ...BUILTIN_TABS[id] }` if missing. `builtinIndex(draft, id) -> number` (−1 if none). `resetBuiltin(draft, id) -> Draft`.
  - `effectiveGroup(view) -> "none" | "type" | "severity"`. With no `group`, it's `"severity"` when `view.severity` is an object, else `"none"`. `setGroup(draft, i, g) -> Draft` deletes `group` when `g` equals what no key would give, else sets it.
  - `setProject(draft, i, { key, folder })`, `addProject(draft)`, `removeProject(draft, i)`. These operate on `draft.projects`.
  - `toSettings(draft) -> object`. A clone of `value`: `projects` rebuilt from rows (rows with both fields empty are skipped; the key omitted if no rows), `button` deleted wherever `buttons` exists, empty `buttons` deleted.

- [ ] **Step 1: Write the failing tests** in `tests/jira-settings-draft.test.mjs`:

```js
const loaded = (settings, text = JSON.stringify(settings)) => ({ settings, settingsText: text });

test("openDraft moves a legacy button into buttons and keeps unknown keys", () => {
  const d = openDraft(loaded({ v: 1, custom: { a: 1 }, views: [{ id: "a", name: "A", jql: "x", button: { label: "Go", task: "/go" } }] }));
  assert.deepEqual(d.value.views[0].buttons, [{ label: "Go", task: "/go" }]);
  assert.equal(d.value.views[0].button, undefined);
  assert.deepEqual(toSettings(d).custom, { a: 1 });
  assert.equal(d.dirty, false);
});

test("openDraft on text that isn't JSON is broken, with the parser's error", () => {
  const d = openDraft({ settings: parseSettings("{ x").settings, settingsText: "{ x" });
  assert.equal(d.broken.text, "{ x");
  assert.match(d.broken.error, /^not valid JSON/);
});

test("setAt deletes on empty; setList trims and drops empties", () => {
  let d = openDraft(loaded({ v: 1, caFile: "/ca.pem" }));
  d = setAt(d, ["caFile"], "");
  assert.equal("caFile" in d.value, false);
  d = setList(d, ["highPriorities"], " P1 ,, P2 ,");
  assert.deepEqual(d.value.highPriorities, ["P1", "P2"]);
  assert.equal(listText(d, ["highPriorities"]), "P1, P2");
  d = setList(d, ["highPriorities"], " , ");
  assert.equal("highPriorities" in d.value, false);
  assert.equal(d.dirty, true);
});

test("edits never touch the draft they came from", () => {
  const d = openDraft(loaded({ v: 1, views: [] }));
  insertAt(d, ["views"], { id: "a" });
  assert.deepEqual(d.value.views, []);
});

test("viewIdFrom: lower-case dashes, starts with a letter, 24 at most, never a built-in or taken id", () => {
  assert.equal(viewIdFrom("My Bugs!", []), "my-bugs");
  assert.equal(viewIdFrom("2024 work", []), "tab-2024-work");
  assert.equal(viewIdFrom("Mine", []), "mine-2");
  assert.equal(viewIdFrom("Bugs", ["bugs", "bugs-2"]), "bugs-3");
  assert.equal(viewIdFrom("x".repeat(40), []).length, 24);
  assert.equal(viewIdFrom("!!!", []), "tab");
});

test("built-ins: editing Mine creates its override, reset removes it; own views reorder among themselves", () => {
  let d = openDraft(loaded({ v: 1, views: [{ id: "a", name: "A", jql: "x" }, { id: "all", name: "Everything", jql: "y" }, { id: "b", name: "B", jql: "z" }] }));
  assert.deepEqual(ownViews(d).map((o) => o.view.id), ["a", "b"]);
  const { draft, index } = ensureBuiltin(d, "mine");
  assert.equal(draft.value.views[index].name, "Mine");
  assert.equal(ensureBuiltin(draft, "mine").index, index);
  d = resetBuiltin(draft, "mine");
  assert.equal(builtinIndex(d, "mine"), -1);
  d = moveOwnView(d, 1, 0);
  assert.deepEqual(d.value.views.map((v) => v.id), ["b", "all", "a"]);
});

test("group: the key is written only when it differs from what no key gives", () => {
  const sev = { field: "f", levels: [{ values: ["H"], label: "H", color: "red" }] };
  let d = openDraft(loaded({ v: 1, views: [{ id: "a", name: "A", jql: "x", severity: sev }] }));
  assert.equal(effectiveGroup(d.value.views[0]), "severity");
  d = setGroup(d, 0, "none");
  assert.equal(d.value.views[0].group, "none");
  d = setGroup(d, 0, "severity");
  assert.equal("group" in d.value.views[0], false);
});

test("projects rows round-trip in order; blank rows are skipped", () => {
  let d = openDraft(loaded({ v: 1, projects: { SEC: "~/sec", WEB: "/w" } }));
  d = addProject(d);
  d = setProject(d, 0, { key: "SEC", folder: "~/security" });
  assert.deepEqual(toSettings(d).projects, { SEC: "~/security", WEB: "/w" });
  d = removeProject(removeProject(removeProject(d, 2), 1), 0);
  assert.equal("projects" in toSettings(d), false);
});
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/jira-settings-draft.test.mjs`. Expected: FAIL (the module doesn't exist).
- [ ] **Step 3: Implement** `settings-draft.js` with the signatures above. Use `structuredClone` for copies, and copy the draft per edit (no mutation).
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/jira-settings-draft.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/shared/jira/settings-draft.js tests/jira-settings-draft.test.mjs
git commit -m "feat(jira): a pure settings draft — edits, rows, built-in overrides, back to settings"
```

---

### Task 4: The draft — problems by field, fields to edit, JSON blocks, reloads

**Files:**
- Modify: `src/shared/jira/settings-draft.js`
- Test: `tests/jira-settings-draft.test.mjs`

**Interfaces:**
- Consumes: `jiraOptions`, `normalizeBaseUrl` (settings.js), and Task 3's draft.
- Produces:
  - `pathKey(path) -> string`, e.g. `["views",0,"buttons",1,"label"]` gives `"views[0].buttons[1].label"`.
  - `draftProblems(draft) -> Map<string, string[]>`. Keys are the owning block's `pathKey`: `"baseUrl"`, `"board"`, `"views[i]"`, `"views[i].buttons[j]"`, `"views[i].severity"`, `"actions[i]"`, `"projects[i]"`. A warning that names no block goes under `""`. Sources:
    - `jiraOptions(toSettings(draft)).warnings`, split at the first `": "`. The prefix is the key; `projects.<KEY>` maps to that row's index.
    - `normalizeBaseUrl(value.baseUrl)` errors, only when `baseUrl` is non-empty.
    - A duplicate project key: `"is already listed"` on the second row.
    - A row with a key but no folder, or a folder but no key: `"needs a project key and a folder"`.
  - `canSave(draft) -> boolean`: `!broken && dirty && draftProblems(draft).size === 0`.
  - `draftFields(draft) -> Array<{ key: string, path: Array<string|number>, list: boolean }>`. Every text field the form shows:
    - top level: `baseUrl`, `caFile`, `startTask`, `briefBugs`, `checkTask`, `highPriorities` (list)
    - `filters[i].name` and `.jql`
    - per view: `views[i].name`, `.id`, `.jql`, `.buttons[j].label`, `.task`, `.color`; `.severity.field`, `.unrated`, `.levels[k].values` (list), `.label`, `.color`
    - per rule: `actions[i].project`, `.type`, `.parentType` (list), `.start`, `.finish`
    - per project row: `projects[i].key` and `.folder`, where the path is `["#projects", i, "key"]` (the `#` marks `draft.projects`, not `value`)
  - `fieldText(draft, field) -> string`. A list's `listText`, a project row's own value, else `String(getAt(...) ?? "")`.
  - `editField(draft, field, text) -> Draft`. Uses `setList` for lists, `setProject` for `#projects`, else `setAt`.
  - `blockJson(draft, path) -> string`. `JSON.stringify(getAt(draft, path), null, 2)`.
  - `applyBlockJson(draft, path, text) -> { draft } | { error: string }`. It must parse to an object, else `error` is `"not valid JSON (<message>)"` or `"not a JSON object"`.
  - `draftReload(draft, fileText) -> "same" | "load" | "conflict"`. Returns `same` when `fileText === draft.base`, else `conflict` if `dirty`, else `load`.

- [ ] **Step 1: Write the failing tests:**

```js
test("draftProblems: warnings land on the block they name", () => {
  const d = setAt(openDraft(loaded({ v: 1, baseUrl: "https://j.example.com", views: [
    { id: "a", name: "A", jql: "x", buttons: [{ label: "Go" }] },
    { id: "b", name: "B", jql: "x", severity: { field: "f", levels: [{ values: ["H"], label: "H", color: "pink" }] } },
  ], actions: [{ project: "SEC" }] })), ["baseUrl"], "not a url at all");
  const p = draftProblems(d);
  assert.deepEqual(p.get("views[0].buttons[0]"), ["needs a label and a task"]);
  assert.match(p.get("views[1].severity")[0], /^levels\[0\] colour/);
  assert.deepEqual(p.get("actions[0]"), ["needs a start or a finish"]);
  assert.ok(p.has("baseUrl"));
  assert.equal(canSave(d), false);
});

test("draftProblems: a duplicate or half-filled project row is a problem, not a silent drop", () => {
  let d = openDraft(loaded({ v: 1, projects: { SEC: "/a" } }));
  d = setProject(addProject(d), 1, { key: "SEC", folder: "/b" });
  d = setProject(addProject(d), 2, { key: "WEB", folder: "" });
  const p = draftProblems(d);
  assert.deepEqual(p.get("projects[1]"), ["is already listed"]);
  assert.deepEqual(p.get("projects[2]"), ["needs a project key and a folder"]);
});

test("canSave: clean and changed; not when untouched or broken", () => {
  const d = openDraft(loaded({ v: 1, baseUrl: "https://j.example.com" }));
  assert.equal(canSave(d), false);
  assert.equal(canSave(setAt(d, ["startTask"], "hi")), true);
});

test("draftFields covers a view's buttons and severity levels, and project rows", () => {
  const d = openDraft(loaded({ v: 1, views: [{ id: "a", name: "A", jql: "x", buttons: [{ label: "Go", task: "/go" }],
    severity: { field: "f", levels: [{ values: ["H", "I"], label: "H", color: "red" }] } }], projects: { SEC: "/s" } }));
  const keys = draftFields(d).map((f) => f.key);
  for (const k of ["views[0].buttons[0].color", "views[0].severity.levels[0].values", "#projects[0].folder", "highPriorities"]) assert.ok(keys.includes(k), k);
  const values = draftFields(d).find((f) => f.key === "views[0].severity.levels[0].values");
  assert.equal(values.list, true);
  assert.equal(fieldText(d, values), "H, I");
  assert.deepEqual(editField(d, values, "H,,J").value.views[0].severity.levels[0].values, ["H", "J"]);
});

test("applyBlockJson replaces one block; junk says why and changes nothing", () => {
  const d = openDraft(loaded({ v: 1, actions: [{ type: "Bug", finish: "/fix {key}" }] }));
  assert.match(blockJson(d, ["actions", 0]), /"finish": "\/fix \{key\}"/);
  assert.match(applyBlockJson(d, ["actions", 0], "{ nope").error, /^not valid JSON/);
  assert.equal(applyBlockJson(d, ["actions", 0], "[1]").error, "not a JSON object");
  assert.deepEqual(applyBlockJson(d, ["actions", 0], '{ "type": "Task", "start": "/s" }').draft.value.actions[0], { type: "Task", start: "/s" });
});

test("draftReload: same text is nothing; a clean draft reloads; a changed draft is a conflict", () => {
  const d = openDraft(loaded({ v: 1 }, "A"));
  assert.equal(draftReload(d, "A"), "same");
  assert.equal(draftReload(d, "B"), "load");
  assert.equal(draftReload(setAt(d, ["startTask"], "x"), "B"), "conflict");
});
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/jira-settings-draft.test.mjs`. Expected: FAIL, because the new functions aren't defined.
- [ ] **Step 3: Implement** the functions above in `settings-draft.js`.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/jira-settings-draft.test.mjs tests/jira-settings.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/shared/jira/settings-draft.js tests/jira-settings-draft.test.mjs
git commit -m "feat(jira): the draft's problems by field, its editable fields, JSON blocks and reload decision"
```

---

### Task 5: The Settings tab in the page — draft lifecycle, Save, Revert, conflicts, a broken file

**Files:**
- Create: `src/mods/dock-jira/settings-inputs.js` (the `InputState` pool)
- Create: `src/mods/dock-jira/settings-tab.js` (the tab's frame: section list, save bar, conflict bar, broken-file box; the section bodies come from Tasks 6–8, drawn as `div()` placeholders until then)
- Modify: `src/mods/dock-jira/tabs.js` (the Settings tab item)
- Modify: `src/mods/dock-jira/main.js` (`editing` → `settingsShown`, `openSettings`, `command`, `render`, `reloadSettings`, new `saveDraft` / `revertDraft`)
- Modify: `tests/fixtures/host-stubs-loader.mjs` (gpui-base: `InputState`, `Input`, `EditorState`, `Editor`, `Popover`)
- Test: `tests/dock-jira-settings-class.test.mjs`

**Interfaces:**
- Consumes: Task 3–4 (`openDraft`, `draftFields`, `fieldText`, `editField`, `canSave`, `draftProblems`, `draftReload`, `toSettings`) and Task 2 (`saveRawSettings`).
- Produces in `settings-inputs.js`:
  - `syncInputs(pool: Map<string, { state, field }>, draft, onEdit: (field, text, cx) => void, make = (field) => InputState.new({})) -> void`. For each `draftFields(draft)` entry: create a missing state (wiring `change` to `onEdit`), and call `set_value(fieldText)` **only when `state.value()` differs**. Release (`state.release()`) and delete keys that are no longer present. Call it only from event handlers.
  - `inputFor(pool, key) -> InputState | null`, for drawing.
- Produces on the page (used by Tasks 6–8):
  - `page.draft: Draft | null`, `page.fieldInputs: Map`, `page.settingsShown: boolean`, `page.settingsSection: "connection" | "general" | "tabs" | "rules" | "projects"`, `page.conflict: boolean`, `page.jsonEditors: Map<string, EditorState>`
  - `page.edit(fn: (draft) => Draft, cx)`: applies a structural change, then `syncInputs`, then `cx.notify()`. Every add/remove/move/reset/setGroup/colour/toggle goes through it.
  - `page.problemsAt(key) -> string[]`, from `draftProblems(page.draft)`.
- Behaviour pinned here:
  - The Settings tab is drawn last in `tabBar`, after All, with a 1px left divider. Its label is `Settings`, plus ` •` while `draft?.dirty`. Clicking it or the gear (`command("settings")`) runs `openSettings`. `tab-next`/`tab-prev` never land on it (it isn't in `tabs()`). Clicking any other tab sets `settingsShown = false` and keeps the draft. `command("close")` on Settings goes back to the shown tab.
  - `openSettings(cx)`: if there is no draft, or the draft isn't dirty, `draft = openDraft(this.jira)`. Then `syncInputs`, clear the token input, `settingsShown = true`.
  - `pageState`'s `editing` argument is `settingsShown`. In `render`, state `"setup"` draws Settings with only Connection (title "Connect Jira", button "Connect") and no tab row. State `"settings"` draws the header (title + host; no search, buttons, count or List/Board), the tab row only when `this.connected`, then the Settings tab.
  - `saveDraft(cx)`: if `draft.broken`, `saveRawSettings(io, site, editorText, draft.base)`. Otherwise refuse unless `canSave(draft)` or a token is typed. Save a typed token first (`saveToken`), then `saveSettings(io, site, toSettings(draft), draft.base ?? undefined)`. On success mark the draft clean and call `reloadSettings(cx)`, which reopens the draft and applies the file the way a hand edit does. If a token was typed while the address was unchanged, also set `connected = false` and `connect(cx)`. Errors go to `formError`, shown in the save bar.
  - `revertDraft(cx)`: `draft = openDraft(this.jira)`, `conflict = false`, close every JSON editor, `syncInputs`.
  - `reloadSettings`: after the existing handling, `draftReload(draft, text)`. `"load"` reopens the draft and syncs. `"conflict"` sets `conflict = true`. The bar reads "The settings file changed outside the form.", with buttons **Load file** (= `revertDraft`) and **Keep editing** (`conflict = false`).
  - Broken file: Settings shows `draft.broken.error` and an `Editor` over an `EditorState({ language: "json", value: draft.broken.text })`, created in `openSettings`. Save writes it back. The other sections draw read-only, except the token field.
  - The old `settingsForm`, its Cancel button and the `editing` flag are removed. `fileNote` becomes one line at the bottom of Settings: `Saved to <settingsPath>; editing that file by hand works too.`

- [ ] **Step 1: Check the editor widget in Herdr before relying on it.** `TextareaState.value()` came back empty in Herdr before (see the comment near `commentInput`). Build and deploy a throwaway: put a temporary `Editor.new(EditorState.new({ language: "json", value: "{}" }))` in the Settings frame, and log `value()` on its `change` event. Then type in it inside Herdr. If `value()` returns the typed text, use `EditorState` for every JSON box. If not, use a one-line `InputState` holding the JSON on one line (`JSON.stringify(value)`), and note it in the commit message. Remove the throwaway before Step 2.

- [ ] **Step 2: Extend the host stub.** In `host-stubs-loader.mjs`'s gpui-base source, add:
  - `InputState.new(o)` returning `{ _v: o?.value ?? "", value() { return this._v }, set_value(v) { this._v = v; (globalThis.__setValues ??= []).push(v) }, on() { return true }, set_masked() {}, focus() {}, blur() {}, release() { this.released = true; return true } }`
  - `EditorState.new(o)`, the same shape
  - `Input.new`, `Editor.new` and `Popover.new` returning `chain()`

- [ ] **Step 3: Write the failing class tests** in `tests/dock-jira-settings-class.test.mjs`, following `tests/dock-spaces-class.test.mjs`:

```js
test("syncInputs: creates, never re-sets an unchanged field, releases removed ones", () => {
  const pool = new Map();
  let d = openDraft({ settings: { v: 1, views: [{ id: "a", name: "A", jql: "x" }] }, settingsText: "{}" });
  syncInputs(pool, d, () => {});
  const name = inputFor(pool, "views[0].name");
  assert.equal(name.value(), "A");
  globalThis.__setValues = [];
  syncInputs(pool, d, () => {});
  assert.deepEqual(globalThis.__setValues, []);         // typing isn't disturbed
  d = removeAt(d, ["views", 0]);
  syncInputs(pool, d, () => {});
  assert.equal(name.released, true);
  assert.equal(inputFor(pool, "views[0].name"), null);
});

test("dock-jira: the gear opens the Settings tab; a hand edit with unsaved changes is a conflict, not a reload", async () => {
  // page with jira loaded from herdr.data.files, connected = true
  page.command("settings", cx);
  assert.equal(page.settingsShown, true);
  page.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, baseUrl: "https://j.example.com", checkTask: "by hand" }));
  await page.reloadSettings(cx);
  assert.equal(page.conflict, true);
  assert.equal(page.draft.value.startTask, "changed");
  page.render(cx);                                       // draws without an unknown element method
});

test("dock-jira: a broken settings file is never saved over by fields", async () => {
  // settings file "{ broken"
  page.command("settings", cx);
  assert.ok(page.draft.broken);
  assert.equal(canSave(page.draft), false);
});
```

- [ ] **Step 4: Run them and see them fail.** Run: `node --test tests/dock-jira-settings-class.test.mjs`. Expected: FAIL, because `settings-inputs.js` is missing and `settingsShown` is undefined.
- [ ] **Step 5: Implement** `settings-inputs.js`, `settings-tab.js` (frame only: a left section list, the active section's body via `sectionBody(page, t)` drawing placeholders, the conflict bar, the save bar with **Save** primary, enabled by `canSave` or a typed token, **Revert**, and `formError`), the `tabs.js` item and the `main.js` changes above.
- [ ] **Step 6: Run them and see them pass.** Run: `node --test`. Expected: PASS.
- [ ] **Step 7: Commit**

```bash
git add src/mods/dock-jira/settings-inputs.js src/mods/dock-jira/settings-tab.js src/mods/dock-jira/tabs.js src/mods/dock-jira/main.js tests/fixtures/host-stubs-loader.mjs tests/dock-jira-settings-class.test.mjs
git commit -m "feat(jira): a Settings tab with one draft, Save, Revert and a conflict bar; the gear opens it"
```

---

### Task 6: Connection and General sections

**Files:**
- Create: `src/mods/dock-jira/settings-general.js`. It takes over from `main.js`: `field`, `boardField`, `preview`, the transport choice and the token field.
- Modify: `src/mods/dock-jira/main.js` (remove the moved drawing code; `urlInput`/`taskInput`/`caInput`/`prioInput` go, since their fields now come from the pool; keep `tokenInput` and `boardInput`, which aren't draft text)
- Modify: `src/mods/dock-jira/settings-tab.js` (wire the two sections)
- Test: `tests/dock-jira-settings-class.test.mjs`

**Interfaces:**
- Consumes: `page.fieldInputs` via `inputFor`, `page.edit`, `page.problemsAt`, `page.draft` (Task 5).
- Produces: `connectionSection(page, t, { first: boolean })` and `generalSection(page, t)`, both returning elements.
- Content:
  - **Connection:** Jira address (`baseUrl`); token (masked `tokenInput`, label as today); Herdr (fetch) / curl choice, which calls `page.edit(d => setAt(d, ["transport"], v))`; CA file (`caFile`, shown only with curl); Disconnect (immediate, as today).
  - **General:**
    - Start-work message (`startTask`) with today's preview
    - Scrum board (today's search; picking calls `page.edit(d => setAt(d, ["board"], id))`, No board passes `null`)
    - High priorities (`highPriorities`, hint as today)
    - Brief's bugs search (`briefBugs`, hint: `Empty: ` + `DEFAULT_BRIEF_BUGS`)
    - Check message (`checkTask`, hint lists `{key} {summary} {when} {mine}`)
    - Extra filters for All: rows of name + JQL, with add/remove via `insertAt`/`removeAt` on `["filters"]`
  - Each field shows its `problemsAt` lines under it in `WARN`. The hint copy for existing fields stays word for word.

- [ ] **Step 1: Write the failing class test:**

```js
test("dock-jira: Connection's curl choice and General's board edit the draft", () => {
  page.command("settings", cx);
  handlers()["jira-transport-curl:on_click"]({}, cx);
  assert.equal(page.draft.value.transport, "curl");
  page.pickBoard({ id: 7, name: "Team" }, cx);
  assert.equal(page.draft.value.board, 7);
  page.settingsSection = "general"; page.render(cx);
  assert.ok(texts().includes("Brief's bugs search"));
});
```

- [ ] **Step 2: Run it and see it fail.** Run: `node --test tests/dock-jira-settings-class.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the two sections and remove the moved code from `main.js`.
- [ ] **Step 4: Run all tests.** Run: `node --test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/mods/dock-jira/settings-general.js src/mods/dock-jira/settings-tab.js src/mods/dock-jira/main.js tests/dock-jira-settings-class.test.mjs
git commit -m "feat(jira): Settings' Connection and General sections, from the draft"
```

---

### Task 7: Tabs section — your tabs, built-ins, buttons, severity, Test JQL, JSON

**Files:**
- Create: `src/mods/dock-jira/settings-views.js`
- Modify: `src/mods/dock-jira/settings-tab.js`, `src/mods/dock-jira/main.js` (`testJql`)
- Test: `tests/dock-jira-settings-class.test.mjs`

**Interfaces:**
- Consumes: `ownViews`, `addView`, `moveOwnView`, `removeAt`, `insertAt`, `moveAt`, `ensureBuiltin`, `resetBuiltin`, `builtinIndex`, `effectiveGroup`, `setGroup`, `setAt`, `blockJson`, `applyBlockJson` (Tasks 3–4); `page.edit`, `inputFor`, `problemsAt`, `jsonEditors` (Task 5); `COLOR_NAMES`, `colorOf` (severity.js).
- Produces: `viewsSection(page, t)`. On the page: `page.openView: number | null` (the view index being edited), `page.jqlTests: Map<string, "testing" | { count: number } | { problem: string }>`, `page.testJql(viewIndex, cx)`, `page.toggleJson(pathKey, path, cx)`, `page.applyJson(pathKey, path, cx)`.
- Content:
  - **The list:** Today (fixed; its row reads "Its options are in General", no edit) → your tabs, each with ▲ ▼ ✕ → Mine and All (fixed; **Edit** calls `ensureBuiltin`, **Reset** shows only when an override exists). Then **+ Add tab** (`addView`, which opens it).
  - **Editing one view:** Name, Id (hint: "Changing it resets this tab's remembered list/board choice."), JQL with **Test** (calls `client.search(jql, { maxResults: 0, fields: ["key"] })` and shows `N issues` or the problem's `message`), Group none / type / severity (`setGroup`; severity is disabled when there's no severity block).
  - **Buttons:** rows of label, task, colour. Colour is seven swatches (`COLOR_NAMES` via `colorOf`), plus a "default" swatch that clears it, plus the hex field `.color`. Each row has ▲ ▼ ✕, then **+ Add button**.
  - **Severity:** **Add severity** creates `{ field: "", levels: [{ values: [], label: "", color: "red" }] }`. Otherwise it shows Field id, the unrated label and level rows (values list, label, colour swatches + hex, an Attention toggle, ▲ ▼ ✕), **+ Add level** and **Remove severity**.
  - **Edit as JSON** on the view and on its severity block. While a block is in JSON mode its fields are replaced by the editor, with **Apply** and **Cancel**. Apply's error shows under it and keeps the box open. While **any** JSON box is open, every add/remove/move/reset control is disabled with the tooltip `Apply or close the JSON box first`.
  - Problems from `problemsAt("views[i]")`, `"views[i].buttons[j]"` and `"views[i].severity"` show at their block.

- [ ] **Step 1: Write the failing class tests:**

```js
test("dock-jira Tabs: add a tab and a coloured button; Mine's edit creates an override and Reset removes it", () => {
  page.command("settings", cx); page.settingsSection = "tabs"; page.render(cx);
  handlers()["jira-set-view-add:on_click"]({}, cx);
  const i = page.openView;
  handlers()[`jira-set-view-${i}-button-add:on_click`]({}, cx);
  handlers()[`jira-set-view-${i}-button-0-color-blue:on_click`]({}, cx);
  assert.equal(page.draft.value.views[i].buttons[0].color, "blue");
  handlers()["jira-set-builtin-mine-edit:on_click"]({}, cx);
  assert.notEqual(builtinIndex(page.draft, "mine"), -1);
  handlers()["jira-set-builtin-mine-reset:on_click"]({}, cx);
  assert.equal(builtinIndex(page.draft, "mine"), -1);
});

test("dock-jira Tabs: while a JSON box is open, rows can't move or go", () => {
  // draft with views a, b; open view 0; toggle its JSON box
  page.toggleJson("views[0]", ["views", 0], cx); page.render(cx);
  assert.equal(handlers()["jira-set-view-0-down:on_click"], undefined);
  page.applyJson("views[0]", ["views", 0], cx);          // valid JSON closes it
  page.render(cx);
  assert.ok(handlers()["jira-set-view-0-down:on_click"]);
});
```

Disabled controls register no `on_click`, the same way the page's `button(..., { enabled: false })` already works, which is what the second test relies on.

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/dock-jira-settings-class.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `settings-views.js` and the page methods. Element ids are `jira-set-view-<i>-…`, `jira-set-builtin-<id>-…`, `jira-set-view-add`, as used by the tests.
- [ ] **Step 4: Run all tests.** Run: `node --test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/mods/dock-jira/settings-views.js src/mods/dock-jira/settings-tab.js src/mods/dock-jira/main.js tests/dock-jira-settings-class.test.mjs
git commit -m "feat(jira): Settings' Tabs section — tabs, built-ins, coloured buttons, severity, Test JQL, JSON"
```

---

### Task 8: Start/Finish and Projects sections

**Files:**
- Create: `src/mods/dock-jira/settings-rules.js`
- Modify: `src/mods/dock-jira/settings-tab.js`
- Test: `tests/dock-jira-settings-class.test.mjs`

**Interfaces:**
- Consumes: `insertAt`, `removeAt`, `moveAt`, `setAt`, `addProject`, `removeProject`, `blockJson`, `applyBlockJson` (Tasks 3–4); `page.edit`, `inputFor`, `problemsAt`, `toggleJson`, `applyJson` (Tasks 5, 7).
- Produces: `rulesSection(page, t)` and `projectsSection(page, t)`.
- Content:
  - **Start/Finish** opens with a line: "The first rule that matches a ticket wins; a rule gives Start, Finish or both." Each rule shows:
    - Project, Type and Parent types (list, hint "comma-separated")
    - Sub-task: any / yes / no. Any deletes the `subtask` key; yes/no set `true`/`false`.
    - Start message and Finish message (hint lists the Start-work placeholders, as the General field does)
    - ▲ ▼ ✕, Edit as JSON
    
    At the end, **+ Add rule** (`insertAt(["actions"], {})`). Rule problems come from `problemsAt("actions[i]")`.
  - **Projects:** rows of project key + folder (hint: "Start work opens tickets of this project in that folder; ~ works."), each with ✕, then **+ Add project**. Row problems come from `problemsAt("projects[i]")`.
  - The JSON-box lock from Task 7 applies here too.

- [ ] **Step 1: Write the failing class test:**

```js
test("dock-jira Start/Finish: a rule's sub-task choice sets and clears the key; rules reorder", () => {
  // draft with actions [{ type: "Bug", finish: "/fix {key}" }, { project: "SEC", start: "/s {key}" }]
  page.command("settings", cx); page.settingsSection = "rules"; page.render(cx);
  handlers()["jira-set-rule-0-subtask-yes:on_click"]({}, cx);
  assert.equal(page.draft.value.actions[0].subtask, true);
  handlers()["jira-set-rule-0-subtask-any:on_click"]({}, cx);
  assert.equal("subtask" in page.draft.value.actions[0], false);
  handlers()["jira-set-rule-1-up:on_click"]({}, cx);
  assert.equal(page.draft.value.actions[0].project, "SEC");
});
```

- [ ] **Step 2: Run it and see it fail.** Run: `node --test tests/dock-jira-settings-class.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both sections.
- [ ] **Step 4: Run all tests.** Run: `node --test`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/mods/dock-jira/settings-rules.js src/mods/dock-jira/settings-tab.js tests/dock-jira-settings-class.test.mjs
git commit -m "feat(jira): Settings' Start/Finish rules and Projects sections"
```

---

### Task 9: README, app build, and a check in Herdr

**Files:**
- Modify: `README.md` (Jira page: Settings tab replaces the "edited in the file" wording)
- Modify: `app/` (regenerated)

- [ ] **Step 1: README.** In "Jira page", describe the Settings tab:
  - It's at the end of the tab row, and the gear opens it.
  - Its sections are Connection, General, Tabs, Start/Finish and Projects.
  - There's one Save and one Revert, the tab shows `•` while there are unsaved changes, and the conflict bar appears when the file changes on disk.
  - Edit as JSON works per block, and a broken file is fixed in place.
  - Editing the file by hand still works.

  Replace sentences that say tabs, `actions`, `projects`, `severity` or buttons can only be edited in the file.
- [ ] **Step 2: Build the app and run the whole suite**

Run: `npm run build:app && node --test`
Expected: PASS (including `tests/build-app.test.mjs`)

- [ ] **Step 3: Commit**

```bash
git add README.md app/
git commit -m "docs(jira): the Settings tab; app rebuilt"
```

- [ ] **Step 4: Check it in Herdr** (with the user's consent to deploy: `npm run deploy`). On the real Jira page, confirm:
  1. The gear and the Settings tab open the same view.
  2. Adding a second button to a tab, with a colour, saves and shows in that tab's header in that colour.
  3. Editing PSIRT's severity level label saves, and the chips change.
  4. A rule reordered saves in that order in `jira-work.json`.
  5. A hand edit of the file while the draft is dirty shows the conflict bar.
  6. Test JQL shows a count.
  7. Unknown keys and the token's absence from the JSON both hold after a save (`git diff`-style comparison of the file before and after).

  Report each one with what was seen.
