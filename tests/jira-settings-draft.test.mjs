// The Settings tab's draft (src/shared/jira/settings-draft.js): pure edits, rows, built-in overrides, back to settings.
import test from "node:test";
import assert from "node:assert/strict";
import { parseSettings } from "../src/shared/jira/settings.js";
import {
  addProject, addView, builtinIndex, effectiveGroup, ensureBuiltin, getAt, insertAt, listText, moveAt, moveOwnView, openDraft,
  ownViews, removeAt, removeProject, resetBuiltin, setAt, setGroup, setList, setProject, toSettings, viewIdFrom,
} from "../src/shared/jira/settings-draft.js";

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
