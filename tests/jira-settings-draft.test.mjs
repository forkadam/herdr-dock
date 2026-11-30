// The Settings tab's draft (src/shared/jira/settings-draft.js): pure edits, rows, built-in overrides, back to settings.
import test from "node:test";
import assert from "node:assert/strict";
import { parseSettings } from "../src/shared/jira/settings.js";
import {
  addProject, addView, applyBlockJson, blockJson, builtinIndex, canSave, draftFields, draftProblems, draftReload, editField,
  effectiveGroup, ensureBuiltin, fieldText, getAt, insertAt, listText, moveAt, moveOwnView, openDraft,
  ownViews, pathKey, removeAt, removeProject, renameView, resetBuiltin, setAt, setGroup, setList, setProject, toSettings, viewIdFrom,
} from "../src/shared/jira/settings-draft.js";

const loaded = (settings, text = JSON.stringify(settings)) => ({ settings, settingsText: text });

// Herdr's JavaScript runtime has no structuredClone (Node does): the draft must open, edit and save without it.
test("the draft works without structuredClone, as in Herdr", () => {
  const saved = globalThis.structuredClone;
  delete globalThis.structuredClone;
  try {
    let d = openDraft(loaded({ v: 1, custom: { a: 1 }, views: [{ id: "a", name: "A", jql: "x", button: { label: "Go", task: "/go" } }] }));
    d = setAt(d, ["startTask"], "hi");
    d = insertAt(d, ["views", 0, "buttons"], { label: "Two", task: "/two", color: "red" });
    const s = toSettings(d);
    assert.equal(s.startTask, "hi");
    assert.deepEqual(s.views[0].buttons.map((b) => b.label), ["Go", "Two"]);
    assert.deepEqual(s.custom, { a: 1 });
  } finally {
    globalThis.structuredClone = saved;
  }
});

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

test("openDraft with no file is not broken", () => {
  assert.equal(openDraft({ settings: parseSettings(null).settings, settingsText: null }).broken, null);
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
  assert.equal(d.dirty, false);
});

test("insertAt creates a missing list and takes an index; removeAt and moveAt work on lists", () => {
  let d = openDraft(loaded({ v: 1, views: [{ id: "a", name: "A", jql: "x" }] }));
  d = insertAt(d, ["views", 0, "buttons"], { label: "One", task: "/1" });
  d = insertAt(d, ["views", 0, "buttons"], { label: "Two", task: "/2" });
  d = insertAt(d, ["views", 0, "buttons"], { label: "Zero", task: "/0" }, 0);
  assert.deepEqual(getAt(d, ["views", 0, "buttons"]).map((b) => b.label), ["Zero", "One", "Two"]);
  d = moveAt(d, ["views", 0, "buttons"], 0, 2);
  assert.deepEqual(getAt(d, ["views", 0, "buttons"]).map((b) => b.label), ["One", "Two", "Zero"]);
  d = removeAt(d, ["views", 0, "buttons", 1]);
  assert.deepEqual(getAt(d, ["views", 0, "buttons"]).map((b) => b.label), ["One", "Zero"]);
});

test("moveAt and moveOwnView with a target outside the list change nothing", () => {
  const d = openDraft(loaded({ v: 1, views: [{ id: "a", name: "A", jql: "x" }, { id: "b", name: "B", jql: "y" }] }));
  assert.equal(moveAt(d, ["views"], 0, 5), d);
  assert.equal(moveAt(d, ["views"], 0, -1), d);
  assert.equal(moveOwnView(d, 1, 2), d);
  assert.equal(moveAt(d, ["views"], 0, 5).dirty, false);
});

test("viewIdFrom: lower-case dashes, starts with a letter, 24 at most, never a built-in or taken id", () => {
  assert.equal(viewIdFrom("My Bugs!", []), "my-bugs");
  assert.equal(viewIdFrom("2024 work", []), "tab-2024-work");
  assert.equal(viewIdFrom("Mine", []), "mine-2");
  assert.equal(viewIdFrom("Today", []), "today-2");
  assert.equal(viewIdFrom("Bugs", ["bugs", "bugs-2"]), "bugs-3");
  assert.equal(viewIdFrom("x".repeat(40), []).length, 24);
  assert.equal(viewIdFrom("x".repeat(40), ["x".repeat(24)]).length <= 24, true);
  assert.equal(viewIdFrom("!!!", []), "tab");
});

test("addView appends a tab with a fresh id", () => {
  const d = openDraft(loaded({ v: 1, views: [{ id: "new-tab", name: "X", jql: "x" }] }));
  const { draft, index } = addView(d);
  assert.equal(index, 1);
  assert.deepEqual(draft.value.views[1], { id: "new-tab-2", name: "New tab", jql: "" });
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

test("a project row with only a key, or only a folder, isn't written", () => {
  let d = openDraft(loaded({ v: 1, projects: { WEB: "/w" } }));
  d = addProject(addProject(d));
  d = setProject(d, 1, { key: "SEC", folder: "" });
  d = setProject(d, 2, { key: "", folder: "/x" });
  assert.deepEqual(toSettings(d).projects, { WEB: "/w" });
});

test("toSettings drops button where buttons exists and an empty buttons list", () => {
  const d = setAt(openDraft(loaded({ v: 1, views: [{ id: "a", name: "A", jql: "x", buttons: [{ label: "Go", task: "/go" }] }, { id: "b", name: "B", jql: "y", buttons: [] }] })), ["views", 0, "name"], "A2");
  const out = toSettings(d);
  assert.deepEqual(out.views[0].buttons, [{ label: "Go", task: "/go" }]);
  assert.equal("buttons" in out.views[1], false);
});

test("every editor leaves the draft it was given untouched and returns a dirty one", () => {
  const sev = { field: "f", levels: [{ values: ["H"], label: "H", color: "red" }] };
  const input = openDraft(loaded({
    v: 1, caFile: "/ca.pem",
    projects: { SEC: "~/sec" },
    views: [{ id: "a", name: "A", jql: "x", severity: sev, buttons: [{ label: "One", task: "/1" }, { label: "Two", task: "/2" }] }, { id: "b", name: "B", jql: "y" }],
  }));
  const editors = {
    setAt: (d) => setAt(d, ["caFile"], "/other.pem"),
    setAtDelete: (d) => setAt(d, ["caFile"], ""),
    setList: (d) => setList(d, ["highPriorities"], "P1, P2"),
    insertAt: (d) => insertAt(d, ["views", 0, "buttons"], { label: "Three", task: "/3" }),
    removeAt: (d) => removeAt(d, ["views", 0, "buttons", 0]),
    moveAt: (d) => moveAt(d, ["views", 0, "buttons"], 0, 1),
    moveOwnView: (d) => moveOwnView(d, 0, 1),
    addView: (d) => addView(d).draft,
    ensureBuiltin: (d) => ensureBuiltin(d, "mine").draft,
    resetBuiltin: (d) => resetBuiltin(ensureBuiltin(d, "all").draft, "all"),
    setGroup: (d) => setGroup(d, 0, "type"),
    setProject: (d) => setProject(d, 0, { key: "SEC", folder: "/new" }),
    addProject: (d) => addProject(d),
    removeProject: (d) => removeProject(d, 0),
  };
  const before = structuredClone(input);
  for (const [name, run] of Object.entries(editors)) {
    const out = run(input);
    assert.deepEqual(input, before, `${name} changed its input`);
    assert.notEqual(out, input, name);
    assert.equal(out.dirty, true, `${name} is not dirty`);
  }
});

test("openDraft leaves the settings it was given untouched", () => {
  const settings = { v: 1, projects: { SEC: "~/sec" }, views: [{ id: "a", name: "A", jql: "x", button: { label: "Go", task: "/go" } }] };
  const before = structuredClone(settings);
  const d = openDraft(loaded(settings));
  setAt(d, ["views", 0, "name"], "Z");
  assert.deepEqual(settings, before);
});

test("removing what isn't there creates nothing and changes nothing", () => {
  const d = openDraft(loaded({ v: 1, views: [{ id: "a", name: "A", jql: "x" }] }));
  assert.equal(setAt(d, ["views", 0, "severity", "field"], ""), d);
  assert.equal("severity" in d.value.views[0], false);
  assert.equal(removeAt(d, ["views", 5]), d);
  assert.equal(d.value.views.length, 1);
  assert.equal(setGroup(d, 7, "type"), d);
  assert.equal(d.value.views.length, 1);
});

test("pathKey writes a path the way the form names a block", () => {
  assert.equal(pathKey(["views", 0, "buttons", 1, "label"]), "views[0].buttons[1].label");
  assert.equal(pathKey(["#projects", 0, "key"]), "#projects[0].key");
  assert.equal(pathKey(["baseUrl"]), "baseUrl");
});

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

test("draftProblems: a legacy button warning goes on buttons[0]; list-level ones keep their name", () => {
  const base = openDraft(loaded({ v: 1 }));
  const legacy = { ...base, value: { v: 1, views: [{ id: "a", name: "A", jql: "x", button: { label: "Go" } }] } };
  assert.deepEqual(draftProblems(legacy).get("views[0].buttons[0]"), ["needs a label and a task"]);
  assert.deepEqual(draftProblems({ ...base, value: { v: 1, views: 3 } }).get("views"), ["not a list"]);
  assert.deepEqual(draftProblems({ ...base, value: { v: 1, board: "x" } }).get("board"), ["not a board id"]);
});

test("draftProblems: a duplicate or half-filled project row is a problem, not a silent drop", () => {
  let d = openDraft(loaded({ v: 1, projects: { SEC: "/a" } }));
  d = setProject(addProject(d), 1, { key: "SEC", folder: "/b" });
  d = setProject(addProject(d), 2, { key: "WEB", folder: "" });
  const p = draftProblems(d);
  assert.deepEqual(p.get("projects[1]"), ["is already listed"]);
  assert.deepEqual(p.get("projects[2]"), ["needs a project key and a folder"]);
});

test("draftProblems: an empty address and a blank project row are no problem", () => {
  assert.equal(draftProblems(addProject(openDraft(loaded({ v: 1 })))).size, 0);
});

test("canSave: clean and changed; not when untouched or broken", () => {
  const d = openDraft(loaded({ v: 1, baseUrl: "https://j.example.com" }));
  assert.equal(canSave(d), false);
  assert.equal(canSave(setAt(d, ["startTask"], "hi")), true);
  assert.equal(canSave({ ...setAt(d, ["startTask"], "hi"), broken: { text: "{", error: "x" } }), false);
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

test("fieldText and editField reach filters, actions and project rows", () => {
  let d = openDraft(loaded({ v: 1, filters: [{ name: "F", jql: "q" }], actions: [{ type: "Bug", parentType: ["Epic", "Story"], finish: "/f" }], projects: { SEC: "/s" } }));
  const by = (k) => draftFields(d).find((f) => f.key === k);
  assert.equal(fieldText(d, by("filters[0].name")), "F");
  assert.equal(fieldText(d, by("actions[0].parentType")), "Epic, Story");
  assert.equal(fieldText(d, by("actions[0].start")), "");
  assert.equal(fieldText(d, by("#projects[0].key")), "SEC");
  d = editField(d, by("#projects[0].folder"), "/new");
  assert.deepEqual(d.projects, [{ key: "SEC", folder: "/new" }]);
  assert.equal(d.dirty, true);
  assert.equal(editField(d, by("caFile"), "/ca.pem").value.caFile, "/ca.pem");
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

test("draftProblems: a filter with a name and no JQL (or the reverse) is a problem; an empty row is none", () => {
  let d = openDraft(loaded({ v: 1 }));
  d = insertAt(d, ["filters"], { name: "Mine", jql: "" });
  d = insertAt(d, ["filters"], { name: " ", jql: "project = SEC" });
  d = insertAt(d, ["filters"], { name: "", jql: "" });
  d = insertAt(d, ["filters"], { name: "Ok", jql: "q" });
  const p = draftProblems(d);
  assert.deepEqual(p.get("filters[0]"), ["needs a name and a JQL"]);
  assert.deepEqual(p.get("filters[1]"), ["needs a name and a JQL"]);
  assert.equal(p.has("filters[2]"), false);
  assert.equal(p.has("filters[3]"), false);
  assert.equal(draftProblems(insertAt(openDraft(loaded({ v: 1 })), ["filters"], { name: "", jql: "" })).size, 0);
});

test("toSettings drops filter rows with neither a name nor a JQL", () => {
  let d = openDraft(loaded({ v: 1, filters: [{ name: "F", jql: "q" }] }));
  d = insertAt(d, ["filters"], { name: "", jql: "" });
  d = insertAt(d, ["filters"], { name: " ", jql: " " }, 0);
  assert.deepEqual(toSettings(d).filters, [{ name: "F", jql: "q" }]);
  assert.equal(d.value.filters.length, 3); // the draft keeps its rows
});

test("a new tab's id follows its name until the id is edited by hand", () => {
  const start = openDraft(loaded({ v: 1, views: [{ id: "bugs", name: "Bugs", jql: "x" }] }));
  const { draft, index } = addView(start, "New tab");
  const name = draftFields(draft).find((f) => f.key === `views[${index}].name`);
  const id = draftFields(draft).find((f) => f.key === `views[${index}].id`);
  let d = editField(draft, name, "Security");
  assert.equal(getAt(d, ["views", index, "id"]), "security");
  d = editField(d, name, "Bugs"); // "bugs" is taken by the other tab
  assert.equal(getAt(d, ["views", index, "id"]), "bugs-2");
  assert.equal(renameView(d, index, "").value.views[index].id, "tab");
  d = editField(d, id, "mine-own");
  d = editField(d, name, "Other");
  assert.equal(getAt(d, ["views", index, "id"]), "mine-own");
  assert.equal(getAt(d, ["views", index, "name"]), "Other");
});

test("renaming a tab the file already has, or Mine / All, never changes its id", () => {
  const d = openDraft(loaded({ v: 1, views: [{ id: "bugs", name: "Bugs", jql: "x" }, { id: "mine", name: "Mine" }] }));
  assert.equal(renameView(d, 0, "Security").value.views[0].id, "bugs");
  assert.equal(renameView(d, 0, "Security").value.views[0].name, "Security");
  assert.equal(renameView(d, 1, "Me").value.views[1].id, "mine");
  const all = ensureBuiltin(d, "all");
  assert.equal(renameView(all.draft, all.index, "Everything").value.views[all.index].id, "all");
});
