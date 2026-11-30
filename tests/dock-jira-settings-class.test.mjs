// Loads dock-jira's real class against stubbed host modules: the Settings tab's draft, its inputs, Save, Revert and
// the conflict bar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts } from "./fixtures/host-stubs.mjs";
import { builtinIndex, canSave, openDraft, ownViews, removeAt, setAt, toSettings } from "../src/shared/jira/settings-draft.js";
import { formatSettings } from "../src/shared/jira/settings.js";

const herdr = await import("herdr");
const { default: Jira } = await import("../src/mods/dock-jira/main.js");
const { syncInputs, inputFor } = await import("../src/mods/dock-jira/settings-inputs.js");
const { sectionOf } = await import("../src/mods/dock-jira/settings-tab.js");

const cx = { spawn: (f) => { const p = f(cx); cx.tasks.push(p); cx.last = p; }, tasks: [], notify() {}, stop_propagation() {}, timer: { every() {} }, focus_handle: () => ({ focus() {} }), sleep: async () => {} };
const settingsPath = "C:/home/app/herdr-dock/jira-work.json";
const tokenPath = "C:/home/app/herdr-dock/secrets/jira-work.token";
const FILE = JSON.stringify({ v: 1, baseUrl: "https://j.example.com", custom: 1 });

// A page with its settings read from herdr.data.files and (by default) connected, its shown tab counted as loaded so
// nothing asks Jira.
async function page(fileText = FILE, { connected = true } = {}) {
  resetHost(); // checking: true, so init stops before reading anything
  herdr.data.files.set(settingsPath, fileText);
  herdr.data.files.set(tokenPath, "tok");
  const p = new Jira(); p.init({}, cx);
  await p.load();
  p.connected = connected;
  p.state(p.tab().id).fetchedAt = Date.now();
  herdr.data.checking = false;
  return p;
}

test("syncInputs: creates, never re-sets an unchanged field, releases removed ones", () => {
  const pool = new Map();
  let d = openDraft({ settings: { v: 1, views: [{ id: "a", name: "A", jql: "x" }] }, settingsText: "{}" });
  syncInputs(pool, d, () => {});
  const name = inputFor(pool, "views[0].name");
  assert.equal(name.value(), "A");
  globalThis.__setValues = [];
  syncInputs(pool, d, () => {});
  assert.deepEqual(globalThis.__setValues, []); // typing isn't disturbed
  d = removeAt(d, ["views", 0]);
  syncInputs(pool, d, () => {});
  assert.equal(name.released, true);
  assert.equal(inputFor(pool, "views[0].name"), null);
});

test("syncInputs: a list field typed with a trailing comma isn't put back by a structural edit", () => {
  const pool = new Map();
  const d = openDraft({ settings: { v: 1, highPriorities: ["P0"] }, settingsText: "{}" });
  syncInputs(pool, d, () => {});
  inputFor(pool, "highPriorities")._v = "P0, ";
  globalThis.__setValues = [];
  syncInputs(pool, d, () => {});
  assert.deepEqual(globalThis.__setValues, []);
});

test("dock-jira: the gear opens the Settings tab; a hand edit with unsaved changes is a conflict, not a reload", async () => {
  const p = await page();
  p.command("settings", cx);
  assert.equal(p.settingsShown, true);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, baseUrl: "https://j.example.com", checkTask: "by hand" }));
  await p.reloadSettings(cx);
  assert.equal(p.conflict, true);
  assert.equal(p.draft.value.startTask, "changed");
  clearTexts();
  p.render(cx); // draws without an unknown element method
  assert.ok(texts().includes("The settings file changed outside the form."));
  handlers()["jira-conflict-keep:on_click"]({}, cx);
  assert.equal(p.conflict, false);
  assert.equal(p.draft.value.startTask, "changed");
});

test("dock-jira: a hand edit with no unsaved changes reloads the draft silently", async () => {
  const p = await page();
  p.command("settings", cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, baseUrl: "https://j.example.com", checkTask: "by hand" }));
  await p.reloadSettings(cx);
  assert.equal(p.conflict, false);
  assert.equal(p.draft.value.checkTask, "by hand");
  assert.equal(inputFor(p.fieldInputs, "checkTask").value(), "by hand");
});

test("dock-jira: a broken settings file is never saved over by fields", async () => {
  const p = await page("{ broken");
  p.command("settings", cx);
  assert.ok(p.draft.broken);
  assert.equal(canSave(p.draft), false);
  assert.equal(p.jsonEditors.get("#file").value(), "{ broken");
  p.render(cx);
  // Save writes the fixed text as typed, over the text it was loaded from.
  p.jsonEditors.get("#file").set_value('{ "v": 1 }');
  p.saveDraft(cx); await cx.last;
  assert.deepEqual(herdr.data.writes, [[settingsPath, '{ "v": 1 }', "{ broken"]]);
});

test("dock-jira: the Settings tab is last and marked while unsaved; another tab leaves it and keeps the draft", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Settings •"));
  assert.ok(!p.tabs().some((x) => x.id === "settings")); // tab-next / tab-prev never land on it
  p.state("mine").fetchedAt = Date.now(); // no search on showing it
  handlers()["jira-tab-mine:on_click"]({}, cx);
  assert.equal(p.settingsShown, false);
  assert.equal(p.tab().id, "mine");
  p.render(cx);
  handlers()["jira-settings-tab:on_click"]({}, cx);
  assert.equal(p.settingsShown, true);
  assert.equal(p.draft.value.startTask, "changed"); // an unsaved draft is kept, not reopened
  p.command("close", cx);
  assert.equal(p.settingsShown, false);
});

test("dock-jira: Revert drops the draft and closes the JSON editors", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  const box = { released: false, release() { this.released = true; return true; } };
  p.jsonEditors.set("views[0]", box);
  p.render(cx);
  handlers()["jira-revert:on_click"]({}, cx);
  assert.equal(p.draft.dirty, false);
  assert.equal(p.draft.value.startTask, "");
  assert.equal(inputFor(p.fieldInputs, "startTask").value(), "");
  assert.equal(box.released, true);
  assert.equal(p.jsonEditors.size, 0);
});

test("dock-jira: Save writes the draft over the text it was loaded from, unknown keys kept, never a token", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  p.render(cx);
  handlers()["jira-save:on_click"]({}, cx); await cx.last;
  assert.equal(p.formError, null);
  assert.equal(herdr.data.writes.length, 1);
  const [path, text, expected] = herdr.data.writes[0];
  assert.equal(path, settingsPath);
  assert.equal(expected, FILE);
  const written = JSON.parse(text);
  assert.equal(written.startTask, "changed");
  assert.equal(written.custom, 1);
  assert.ok(!("token" in written));
  assert.equal(p.draft.dirty, false);
});

test("dock-jira: a save a tick read first isn't left as a conflict", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  const saved = formatSettings(toSettings(p.draft));
  let finish;
  herdr.data.writeGate = new Promise((r) => { finish = r; });
  p.saveDraft(cx);
  herdr.data.files.set(settingsPath, saved); // the write lands, and a tick reads it before Save goes on
  await p.reloadSettings(cx);
  assert.equal(p.conflict, true);
  finish();
  await cx.last;
  assert.equal(p.conflict, false);
  assert.equal(p.draft.dirty, false);
  assert.equal(p.draft.base, saved);
  assert.equal(p.draft.value.startTask, "changed");
});

test("dock-jira: a save refused as stale brings the conflict bar back, with Load file", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  const io = p.io();
  p.io = () => ({ ...io, writeTextFile: async () => { throw new Error("stale snapshot"); } });
  p.conflict = false; // as after Keep editing
  p.saveDraft(cx); await cx.last;
  assert.equal(p.conflict, true);
  assert.equal(p.formError, "The settings file changed on disk. Load file to see it (your unsaved changes go), or Revert.");
  assert.equal(p.draft.dirty, true);
  p.render(cx);
  assert.equal(typeof handlers()["jira-conflict-load:on_click"], "function");
});

test("dock-jira: after a stale refusal, Load file shows the file as changed on disk, not the one the page read before", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  const byHand = JSON.stringify({ v: 1, baseUrl: "https://j.example.com", checkTask: "by hand" });
  herdr.data.files.set(settingsPath, byHand); // edited by hand; no tick has read it yet
  const io = p.io();
  p.io = () => ({ ...io, writeTextFile: async () => { throw new Error("stale snapshot"); } });
  p.saveDraft(cx); await cx.last;
  assert.equal(p.conflict, true);
  assert.equal(p.draft.value.startTask, "changed"); // the unsaved edits stay until Load file
  p.render(cx);
  handlers()["jira-conflict-load:on_click"]({}, cx);
  assert.equal(p.draft.base, byHand);
  assert.equal(p.draft.value.checkTask, "by hand");
  assert.equal(p.conflict, false);
});

test("dock-jira: edits typed while Save runs stay unsaved, on top of the saved text, with no conflict", async () => {
  for (const tickFirst of [false, true]) {
    const p = await page();
    p.command("settings", cx);
    p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
    const saved = formatSettings(toSettings(p.draft));
    let finish;
    herdr.data.writeGate = new Promise((r) => { finish = r; });
    p.saveDraft(cx);
    p.edit((d) => setAt(d, ["checkTask"], "typed meanwhile"), cx);
    herdr.data.files.set(settingsPath, saved);
    if (tickFirst) await p.reloadSettings(cx); // a tick reads the saved file before Save goes on
    finish();
    await cx.last;
    assert.equal(p.conflict, false, `tickFirst ${tickFirst}`);
    assert.equal(p.draft.dirty, true);
    assert.equal(p.draft.base, saved);
    assert.equal(p.draft.value.checkTask, "typed meanwhile");
    assert.equal(p.draft.value.startTask, "changed");
  }
});

test("dock-jira: Save refuses while a field has a problem, and writes nothing", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["baseUrl"], "not an address"), cx);
  assert.ok(p.problemsAt("baseUrl").length > 0);
  p.saveDraft(cx); await cx.last;
  assert.ok(p.formError);
  assert.deepEqual(herdr.data.writes, []);
});

test("dock-jira: a typed token is saved first; when that fails nothing else is written", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  p.tokenInput.set_value("new-token");
  p.saveDraft(cx); await cx.last; // the stub's exec fails, so the secrets folder can't be made private
  assert.match(p.formError, /secrets folder/);
  assert.deepEqual(herdr.data.writes, []);
  assert.equal(p.draft.dirty, true);
});

// Writes land in herdr.data.files (the stub only records them), node runs, and connect is counted, not run.
function liveFiles(p) {
  const io = p.io();
  p.io = () => ({ ...io, exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    writeTextFile: async (path, text, expected) => { herdr.data.writes.push([path, text, expected]); herdr.data.files.set(path, text); } });
  const connects = [];
  p.connect = async () => { connects.push(p.jira.settings.baseUrl); };
  return connects;
}

test("dock-jira: Save with a new address reconnects there", async () => {
  const p = await page();
  const connects = liveFiles(p);
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["baseUrl"], "https://other.example.com"), cx);
  p.saveDraft(cx); await cx.last;
  assert.equal(p.formError, null);
  assert.deepEqual(connects, ["https://other.example.com"]);
});

test("dock-jira: a typed token for the same address reconnects with it", async () => {
  const p = await page();
  const connects = liveFiles(p);
  p.command("settings", cx);
  p.tokenInput.set_value("new-token");
  p.saveDraft(cx); await cx.last;
  assert.equal(p.formError, null);
  assert.equal(p.jira.token, "new-token");
  assert.deepEqual(connects, ["https://j.example.com"]);
});

test("dock-jira: while not connected any Save reconnects; while connected only a connection change does", async () => {
  for (const [connected, path, value, want] of [
    [false, ["transport"], "curl", 1], [false, ["startTask"], "changed", 1],
    [true, ["transport"], "curl", 1], [true, ["caFile"], "/ca.pem", 1], [true, ["startTask"], "changed", 0],
  ]) {
    const p = await page(FILE, { connected });
    const connects = liveFiles(p);
    p.command("settings", cx);
    p.edit((d) => setAt(d, path, value), cx);
    p.saveDraft(cx); await cx.last;
    assert.equal(p.formError, null);
    assert.equal(connects.length, want, `${connected} ${path}`);
  }
});

test("dock-jira: Settings has Close while the tab row isn't drawn; Disconnect leaves Settings", async () => {
  const p = await page(FILE, { connected: false });
  p.command("settings", cx);
  clearTexts(); p.render(cx);
  assert.ok(texts().includes("Close"));
  handlers()["jira-settings-close:on_click"]({}, cx);
  assert.equal(p.settingsShown, false);
  // Connected: the tab row is the way out, no Close.
  const q = await page();
  q.command("settings", cx);
  clearTexts(); q.render(cx);
  assert.equal(texts().includes("Close"), false);
  assert.equal(handlers()["jira-settings-close:on_click"], undefined);
  liveFiles(q);
  handlers()["jira-disconnect:on_click"]({}, cx); await cx.last;
  assert.equal(q.settingsShown, false);
  assert.equal(q.jira.token, null);
});

test("dock-jira: the first run draws Settings with Connection only, and no tab row", async () => {
  resetHost();
  herdr.data.checking = false;
  cx.tasks = [];
  const p = new Jira(); p.init({}, cx);
  await cx.tasks[0];
  assert.ok(p.draft);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Connect Jira"));
  assert.ok(texts().includes("Connect"));
  assert.equal(handlers()["jira-settings-tab:on_click"], undefined);
  assert.equal(handlers()["jira-settings-section-tabs:on_click"], undefined);
});

test("dock-jira: Connection's curl choice and General's board edit the draft", async () => {
  const p = await page();
  p.command("settings", cx);
  p.render(cx);
  handlers()["jira-transport-curl:on_click"]({}, cx);
  assert.equal(p.draft.value.transport, "curl");
  p.pickBoard({ id: 7, name: "Team" }, cx);
  assert.equal(p.draft.value.board, 7);
  p.settingsSection = "general"; clearTexts(); p.render(cx);
  assert.ok(texts().includes("Brief's bugs search"));
  assert.ok(texts().includes("Scrum board: Team"));
  handlers()["jira-board-none:on_click"]({}, cx);
  assert.equal("board" in p.draft.value, false);
});

test("dock-jira: CA file shows only with curl; filters add and remove rows", async () => {
  const p = await page();
  p.command("settings", cx);
  clearTexts(); p.render(cx);
  assert.equal(texts().includes("Company CA file"), false);
  handlers()["jira-transport-curl:on_click"]({}, cx);
  clearTexts(); p.render(cx);
  assert.ok(texts().includes("Company CA file"));
  p.settingsSection = "general"; p.render(cx);
  handlers()["jira-filter-add:on_click"]({}, cx);
  assert.deepEqual(p.draft.value.filters, [{ name: "", jql: "" }]);
  assert.ok(inputFor(p.fieldInputs, "filters[0].jql"));
  p.render(cx);
  handlers()["jira-filter-remove-0:on_click"]({}, cx);
  assert.deepEqual(p.draft.value.filters, []);
  assert.equal(inputFor(p.fieldInputs, "filters[0].jql"), null);
});

test("dock-jira: a problem no section draws shows at the top of General", async () => {
  const p = await page(JSON.stringify({ v: 1, baseUrl: "https://j.example.com", views: "nope" }));
  p.command("settings", cx);
  assert.deepEqual(p.problemKeys(), ["views"]);
  p.settingsSection = "general"; clearTexts(); p.render(cx);
  assert.ok(texts().includes("not a list"));
});

test("dock-jira: a field's own problem draws under it", async () => {
  const p = await page();
  p.command("settings", cx);
  p.edit((d) => setAt(d, ["baseUrl"], "not a url"), cx);
  const [message] = p.problemsAt("baseUrl");
  assert.ok(message);
  clearTexts(); p.render(cx);
  assert.ok(texts().includes(message));
});

test("dock-jira: with a broken file Connection and General are read-only; the token field and Disconnect stay", async () => {
  const p = await page("{ nope");
  p.command("settings", cx);
  assert.ok(p.draft.broken);
  clearTexts(); p.render(cx);
  assert.equal(handlers()["jira-transport-curl:on_click"], undefined);
  assert.ok(texts().includes("Personal access token (saved; paste a new one to replace it)"));
  assert.equal(typeof handlers()["jira-disconnect:on_click"], "function");
  p.settingsSection = "general"; clearTexts(); p.render(cx);
  assert.equal(handlers()["jira-filter-add:on_click"], undefined);
  assert.equal(handlers()["jira-board-none:on_click"], undefined);
});

test("dock-jira: a section with a problem is marked in the list, and the save bar says why Save is off", async () => {
  const p = await page(JSON.stringify({ v: 1, baseUrl: "https://j.example.com", views: [{ id: "a", name: "A" }] }));
  p.command("settings", cx);
  assert.ok(p.problemsAt("views[0]").length > 0);
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  clearTexts(); p.render(cx);
  const after = (label) => texts()[texts().indexOf(label) + 1];
  assert.equal(after("Tabs"), "•");
  assert.notEqual(after("General"), "•");
  assert.notEqual(after("Projects"), "•");
  assert.ok(texts().includes("Fix the problems marked in the sections first"));
  assert.equal(handlers()["jira-save:on_click"], undefined);
  // Without the problem: no mark, no line.
  p.edit((d) => setAt(d, ["views", 0, "jql"], "project = SEC"), cx);
  clearTexts(); p.render(cx);
  assert.notEqual(after("Tabs"), "•");
  assert.equal(texts().includes("Fix the problems marked in the sections first"), false);
});

test("dock-jira: sectionOf puts each problem's key in its section", () => {
  assert.deepEqual(["baseUrl", "caFile", "transport", "startTask", "filters[0]", "", "views", "actions", "projects", "views[2].buttons[0]", "actions[1]", "projects[0]"].map(sectionOf),
    ["connection", "connection", "connection", "general", "general", "general", "general", "general", "general", "tabs", "rules", "projects"]);
});

test("dock-jira: the first-run screen shows the other sections' problems, so Connect is never refused unexplained", async () => {
  resetHost();
  herdr.data.checking = false;
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, baseUrl: "https://j.example.com", views: [{ id: "a", name: "A" }] }));
  cx.tasks = [];
  const p = new Jira(); p.init({}, cx);
  await cx.tasks[0];
  const [problem] = p.problemsAt("views[0]");
  assert.ok(problem);
  clearTexts(); p.render(cx);
  assert.ok(texts().includes("Connect Jira"));
  assert.ok(texts().includes(`views[0]: ${problem}`));
});

// ---- Tabs ----

const TWO_VIEWS = JSON.stringify({ v: 1, baseUrl: "https://j.example.com", views: [{ id: "a", name: "A", jql: "project = SEC" }, { id: "b", name: "B", jql: "project = OPS" }] });

// The page on Settings' Tabs section.
async function tabsPage(fileText = TWO_VIEWS) {
  const p = await page(fileText);
  p.command("settings", cx);
  p.settingsSection = "tabs";
  p.render(cx);
  return p;
}

test("dock-jira Tabs: add a tab and a coloured button; Mine's edit creates an override and Reset removes it", async () => {
  const p = await tabsPage(FILE);
  handlers()["jira-set-view-add:on_click"]({}, cx);
  const i = p.openView;
  assert.equal(p.draft.value.views[i].name, "New tab");
  p.render(cx);
  handlers()[`jira-set-view-${i}-button-add:on_click`]({}, cx);
  p.render(cx);
  handlers()[`jira-set-view-${i}-button-0-color-blue:on_click`]({}, cx);
  assert.equal(p.draft.value.views[i].buttons[0].color, "blue");
  assert.equal(inputFor(p.fieldInputs, `views[${i}].buttons[0].color`).value(), "blue");
  p.render(cx);
  handlers()[`jira-set-view-${i}-button-0-color-default:on_click`]({}, cx);
  assert.equal("color" in p.draft.value.views[i].buttons[0], false);
  p.render(cx);
  handlers()["jira-set-builtin-mine-edit:on_click"]({}, cx);
  assert.notEqual(builtinIndex(p.draft, "mine"), -1);
  assert.equal(p.openView, builtinIndex(p.draft, "mine"));
  p.render(cx);
  handlers()["jira-set-builtin-mine-reset:on_click"]({}, cx);
  assert.equal(builtinIndex(p.draft, "mine"), -1);
  assert.equal(p.openView, null);
});

test("dock-jira Tabs: typing a new tab's name fills in its id field", async () => {
  const p = await tabsPage();
  handlers()["jira-set-view-add:on_click"]({}, cx);
  const i = p.openView;
  const type = (key, text) => { const e = p.fieldInputs.get(key); e.state._v = text; p.editText(e.field, text, cx); };
  type(`views[${i}].name`, "Security");
  assert.equal(p.draft.value.views[i].id, "security");
  assert.equal(inputFor(p.fieldInputs, `views[${i}].id`).value(), "security");
  type(`views[${i}].id`, "sec");
  type(`views[${i}].name`, "Security bugs");
  assert.equal(inputFor(p.fieldInputs, `views[${i}].id`).value(), "sec");
});

test("dock-jira Tabs: while a JSON box is open, rows can't move or go", async () => {
  const p = await page(TWO_VIEWS);
  p.command("settings", cx);
  p.settingsSection = "tabs";
  p.openView = 0;
  const tips = {};
  const button = p.button.bind(p);
  p.button = (t, id, label, onClick, o = {}) => { tips[id] = o.tip; return button(t, id, label, onClick, o); };
  p.toggleJson("views[0]", ["views", 0], cx); p.render(cx);
  assert.equal(handlers()["jira-set-view-0-down:on_click"], undefined);
  assert.equal(handlers()["jira-set-view-1-remove:on_click"], undefined);
  assert.equal(handlers()["jira-set-view-add:on_click"], undefined);
  assert.equal(handlers()["jira-set-builtin-mine-edit:on_click"], undefined);
  assert.equal(tips["jira-set-view-0-down"], "Apply or close the JSON box first");
  assert.equal(tips["jira-set-view-add"], "Apply or close the JSON box first");
  assert.equal(p.jsonEditors.get("views[0]").value(), JSON.stringify(p.draft.value.views[0], null, 2));
  p.applyJson("views[0]", ["views", 0], cx); // valid JSON closes it
  assert.equal(p.jsonEditors.size, 0);
  assert.equal(p.draft.dirty, false); // the same block back changes nothing
  p.render(cx);
  assert.ok(handlers()["jira-set-view-0-down:on_click"]);
});

test("dock-jira Tabs: Apply with bad JSON keeps the box open and says why; good JSON fills the fields", async () => {
  const p = await tabsPage();
  p.openView = 1;
  p.render(cx);
  handlers()["jira-set-view-1-json:on_click"]({}, cx);
  const box = p.jsonEditors.get("views[1]");
  box.set_value("{ nope");
  p.render(cx);
  handlers()["jira-set-view-1-json-apply:on_click"]({}, cx);
  assert.equal(p.jsonEditors.get("views[1]"), box);
  clearTexts(); p.render(cx);
  assert.ok(texts().some((x) => x.startsWith("not valid JSON")));
  box.set_value(JSON.stringify({ id: "b", name: "Bugs", jql: "type = Bug", buttons: [{ label: "Triage", task: "/triage {key}" }] }));
  handlers()["jira-set-view-1-json-apply:on_click"]({}, cx);
  assert.equal(p.jsonEditors.size, 0);
  assert.equal(box.released, true);
  assert.equal(p.draft.value.views[1].name, "Bugs");
  assert.equal(inputFor(p.fieldInputs, "views[1].name").value(), "Bugs");
  assert.equal(inputFor(p.fieldInputs, "views[1].buttons[0].task").value(), "/triage {key}");
  // Cancel closes a box without touching the draft.
  p.render(cx);
  handlers()["jira-set-view-1-json:on_click"]({}, cx);
  p.jsonEditors.get("views[1]").set_value("{}");
  p.render(cx);
  handlers()["jira-set-view-1-json-cancel:on_click"]({}, cx);
  assert.equal(p.jsonEditors.size, 0);
  assert.equal(p.draft.value.views[1].name, "Bugs");
});

test("dock-jira Tabs: moving your tabs keeps the open one open and Mine's override where it stands", async () => {
  const p = await tabsPage();
  handlers()["jira-set-builtin-mine-edit:on_click"]({}, cx); // views: a, b, mine
  p.render(cx);
  handlers()["jira-set-view-0-edit:on_click"]({}, cx);
  assert.equal(p.openView, 0);
  p.render(cx);
  handlers()["jira-set-view-0-down:on_click"]({}, cx);
  assert.deepEqual(p.draft.value.views.map((v) => v.id), ["b", "a", "mine"]);
  assert.equal(p.openView, 1); // still "a"
  for (const k of Object.keys(handlers())) delete handlers()[k];
  p.render(cx); // only this render's handlers
  assert.equal(handlers()["jira-set-view-1-down:on_click"], undefined); // the last of your tabs
  handlers()["jira-set-view-0-remove:on_click"]({}, cx);
  assert.deepEqual(ownViews(p.draft).map((o) => o.view.id), ["a"]);
  assert.equal(p.openView, 0); // "a" moved up one
});

test("dock-jira Tabs: group and severity — add, a level's colour and attention, remove", async () => {
  const p = await tabsPage();
  p.openView = 0;
  p.render(cx);
  assert.equal(handlers()["jira-set-view-0-group-severity:on_click"], undefined); // no severity block yet
  handlers()["jira-set-view-0-group-type:on_click"]({}, cx);
  assert.equal(p.draft.value.views[0].group, "type");
  p.render(cx);
  handlers()["jira-set-view-0-sev-add:on_click"]({}, cx);
  assert.deepEqual(p.draft.value.views[0].severity, { field: "", levels: [{ values: [], label: "", color: "red" }] });
  assert.ok(inputFor(p.fieldInputs, "views[0].severity.levels[0].values"));
  p.render(cx);
  handlers()["jira-set-view-0-sev-level-add:on_click"]({}, cx);
  p.render(cx);
  handlers()["jira-set-view-0-sev-level-1-color-purple:on_click"]({}, cx);
  handlers()["jira-set-view-0-sev-level-1-attention:on_click"]({}, cx);
  assert.equal(p.draft.value.views[0].severity.levels[1].color, "purple");
  assert.equal(p.draft.value.views[0].severity.levels[1].attention, true);
  p.render(cx);
  handlers()["jira-set-view-0-sev-level-1-up:on_click"]({}, cx);
  assert.equal(p.draft.value.views[0].severity.levels[0].color, "purple");
  p.render(cx);
  handlers()["jira-set-view-0-sev-level-0-attention:on_click"]({}, cx);
  assert.equal("attention" in p.draft.value.views[0].severity.levels[0], false);
  // The block's problems show at it.
  const [problem] = p.problemsAt("views[0].severity");
  assert.ok(problem);
  clearTexts(); p.render(cx);
  assert.ok(texts().includes(problem));
  handlers()["jira-set-view-0-group-severity:on_click"]({}, cx);
  p.render(cx);
  handlers()["jira-set-view-0-sev-remove:on_click"]({}, cx);
  assert.equal("severity" in p.draft.value.views[0], false);
  assert.equal("group" in p.draft.value.views[0], false); // "severity" needs the block
});

test("dock-jira Tabs: Test JQL shows the count or Jira's message; a stale answer is dropped", async () => {
  const p = await tabsPage();
  const asked = [];
  let answer;
  p.client = () => ({ search: (jql, opts) => { asked.push([jql, opts]); return new Promise((r) => { answer = r; }); } });
  p.openView = 0;
  p.render(cx);
  handlers()["jira-set-view-0-test:on_click"]({}, cx);
  assert.deepEqual(asked, [["project = SEC", { maxResults: 0, fields: ["key"] }]]);
  assert.equal(p.jqlTests.get("project = SEC"), "testing");
  answer({ ok: true, data: { total: 12 } }); await cx.last;
  assert.deepEqual(p.jqlTests.get("project = SEC"), { count: 12 });
  clearTexts(); p.render(cx);
  assert.ok(texts().includes("12 issues"));
  // A problem: its message.
  p.testJql(0, cx);
  answer({ ok: false, problem: { kind: "server", message: "Field 'x' does not exist.", hint: "" } }); await cx.last;
  clearTexts(); p.render(cx);
  assert.ok(texts().includes("Field 'x' does not exist."));
  // The JQL changed while it ran: the answer is dropped.
  p.testJql(0, cx);
  p.edit((d) => setAt(d, ["views", 0, "jql"], "project = OPS"), cx);
  answer({ ok: true, data: { total: 3 } }); await cx.last;
  assert.equal(p.jqlTests.get("project = SEC"), undefined);
  // Another test started meanwhile: the latest wins.
  p.testJql(0, cx);
  const first = answer; const firstTask = cx.last;
  p.testJql(1, cx);
  answer({ ok: true, data: { total: 5 } }); await cx.last;
  first({ ok: true, data: { total: 99 } }); await firstTask;
  assert.equal(p.jqlTests.get("project = OPS")?.count, 5);
});

test("dock-jira Tabs: a tab's own problems show at it, and its row says so when it's closed", async () => {
  const p = await tabsPage();
  handlers()["jira-set-view-add:on_click"]({}, cx); // a new tab has no JQL yet
  const i = p.openView;
  const [problem] = p.problemsAt(`views[${i}]`);
  assert.ok(problem);
  clearTexts(); p.render(cx);
  assert.ok(texts().includes(problem));
  handlers()[`jira-set-view-${i}-edit:on_click`]({}, cx); // closes it
  assert.equal(p.openView, null);
  clearTexts(); p.render(cx);
  assert.ok(texts().includes("Has problems: open it to see them"));
  assert.ok(texts().includes("Its options are in General"));
});

test("dock-jira Tabs: Save is off while a JSON box is open, and refuses if called anyway", async () => {
  const p = await page(TWO_VIEWS);
  p.command("settings", cx);
  p.settingsSection = "tabs";
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx); // Save would be on
  p.openView = 0;
  p.toggleJson("views[0]", ["views", 0], cx);
  p.jsonEditors.get("views[0]").set_value('{ "id": "a", "name": "Typed", "jql": "x" }');
  p.render(cx);
  assert.equal(handlers()["jira-save:on_click"], undefined);
  p.saveDraft(cx);
  assert.equal(p.formError, "Apply or close the JSON box first");
  assert.deepEqual(herdr.data.writes, []);
  assert.equal(p.jsonEditors.get("views[0]").value(), '{ "id": "a", "name": "Typed", "jql": "x" }');
});

test("dock-jira Tabs: a hand edit while a JSON box is open on a clean draft is a conflict; the box and its text stay", async () => {
  const p = await tabsPage();
  p.openView = 0;
  p.toggleJson("views[0]", ["views", 0], cx);
  const box = p.jsonEditors.get("views[0]");
  box.set_value("{ typed");
  assert.equal(p.draft.dirty, false);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, baseUrl: "https://j.example.com", checkTask: "by hand" }));
  await p.reloadSettings(cx);
  assert.equal(p.conflict, true);
  assert.equal(p.jsonEditors.get("views[0]"), box);
  assert.equal(box.released, undefined);
  assert.equal(box.value(), "{ typed");
});

test("dock-jira Tabs: Revert keeps the open tab only while the same tab stands at its place", async () => {
  const p = await tabsPage();
  p.openView = 1;
  p.edit((d) => setAt(d, ["startTask"], "changed"), cx);
  p.revertDraft(cx);
  assert.equal(p.openView, 1); // still "b"
  handlers()["jira-set-view-add:on_click"]({}, cx); // the new tab, at 2, is open
  assert.equal(p.openView, 2);
  p.revertDraft(cx); // the file has no third tab
  assert.equal(p.openView, null);
  p.openView = 1;
  p.edit((d) => setAt(d, ["views", 1, "id"], "renamed"), cx);
  p.revertDraft(cx); // "b" again at 1, but the open tab was "renamed"
  assert.equal(p.openView, null);
});

test("dock-jira Tabs: a round trip to another tab keeps an open JSON box's text on a clean draft", async () => {
  const p = await tabsPage();
  p.openView = 0;
  p.toggleJson("views[0]", ["views", 0], cx);
  const box = p.jsonEditors.get("views[0]");
  box.set_value("{ typed");
  assert.equal(p.draft.dirty, false);
  p.state("mine").fetchedAt = Date.now();
  p.showTab("mine", cx);
  p.openSettings(cx); // back through the Settings tab
  assert.equal(p.jsonEditors.get("views[0]"), box);
  assert.equal(box.released, undefined);
  assert.equal(box.value(), "{ typed");
  p.openSettings(cx); // the Settings tab clicked while on it
  assert.equal(p.jsonEditors.get("views[0]"), box);
});

test("dock-jira: opening Settings again keeps a typed token and the board search; a fresh draft clears them", async () => {
  const p = await page();
  p.tokenInput.set_value("left over");
  p.command("settings", cx); // no draft yet: a fresh one
  assert.equal(p.tokenInput.value(), "");
  p.tokenInput.set_value("new-token");
  p.boardInput.set_value("Tea");
  p.boardHits = [{ id: 7, name: "Team" }];
  p.openSettings(cx); // already shown
  assert.equal(p.tokenInput.value(), "new-token");
  assert.equal(p.boardInput.value(), "Tea");
  assert.deepEqual(p.boardHits, [{ id: 7, name: "Team" }]);
  // A clean draft opened from older text than the page has: opened afresh, the inputs cleared.
  p.draft = { ...p.draft, base: "older" };
  p.openSettings(cx);
  assert.equal(p.draft.base, FILE);
  assert.equal(p.tokenInput.value(), "");
  assert.equal(p.boardInput.value(), "");
  assert.equal(p.boardHits, null);
});

test("dock-jira Tabs: with a broken file the section is read-only", async () => {
  const p = await page("{ nope");
  p.command("settings", cx);
  p.settingsSection = "tabs";
  p.render(cx);
  assert.equal(handlers()["jira-set-view-add:on_click"], undefined);
  assert.equal(handlers()["jira-set-builtin-mine-edit:on_click"], undefined);
  p.toggleJson("views[0]", ["views", 0], cx);
  assert.equal(p.jsonEditors.has("views[0]"), false);
});

// ---- Start/Finish and Projects ----

const RULES_FILE = JSON.stringify({ v: 1, baseUrl: "https://j.example.com", actions: [{ type: "Bug", finish: "/fix {key}" }, { project: "SEC", start: "/s {key}" }], projects: { SEC: "~/sec" } });

async function sectionPage(section, fileText = RULES_FILE) {
  const p = await page(fileText);
  p.command("settings", cx);
  p.settingsSection = section;
  clearTexts(); p.render(cx);
  return p;
}

test("dock-jira Start/Finish: a rule's sub-task choice sets and clears the key; rules reorder", async () => {
  const p = await sectionPage("rules");
  assert.ok(texts().includes("The first rule that matches a ticket wins; a rule gives Start, Finish or both."));
  handlers()["jira-set-rule-0-subtask-yes:on_click"]({}, cx);
  assert.equal(p.draft.value.actions[0].subtask, true);
  p.render(cx);
  handlers()["jira-set-rule-0-subtask-no:on_click"]({}, cx);
  assert.equal(p.draft.value.actions[0].subtask, false);
  p.render(cx);
  handlers()["jira-set-rule-0-subtask-any:on_click"]({}, cx);
  assert.equal("subtask" in p.draft.value.actions[0], false);
  p.render(cx);
  handlers()["jira-set-rule-1-up:on_click"]({}, cx);
  assert.equal(p.draft.value.actions[0].project, "SEC");
  assert.equal(handlers()["jira-set-rule-0-up:on_click"], undefined);
});

test("dock-jira Start/Finish: add and remove rules, parent types as a list, JSON per rule, the lock", async () => {
  const p = await sectionPage("rules");
  handlers()["jira-set-rule-add:on_click"]({}, cx);
  assert.deepEqual(p.draft.value.actions[2], {});
  p.render(cx);
  p.edit((d) => setAt(d, ["actions", 2, "parentType"], ["Epic", "Story"]), cx);
  assert.equal(inputFor(p.fieldInputs, "actions[2].parentType").value(), "Epic, Story");
  handlers()["jira-set-rule-2-json:on_click"]({}, cx);
  const tips = {};
  const button = p.button.bind(p);
  p.button = (t, id, label, onClick, o = {}) => { tips[id] = o.tip; return button(t, id, label, onClick, o); };
  p.render(cx);
  assert.equal(p.jsonEditors.has("actions[2]"), true);
  assert.equal(tips["jira-set-rule-add"], "Apply or close the JSON box first");
  assert.equal(tips["jira-set-rule-0-remove"], "Apply or close the JSON box first");
  p.button = button;
  p.jsonEditors.get("actions[2]")._v = '{ "type": "Task", "start": "/go" }';
  p.applyJson("actions[2]", ["actions", 2], cx);
  p.render(cx);
  assert.equal(p.draft.value.actions[2].type, "Task");
  assert.equal(inputFor(p.fieldInputs, "actions[2].start").value(), "/go");
  handlers()["jira-set-rule-0-remove:on_click"]({}, cx);
  assert.equal(p.draft.value.actions.length, 2);
});

test("dock-jira Start/Finish: a rule's problem shows, and the section is read-only with a broken file", async () => {
  const p = await sectionPage("rules", JSON.stringify({ v: 1, actions: [{ type: "Bug" }] }));
  const [problem] = p.problemsAt("actions[0]");
  assert.ok(problem);
  assert.ok(texts().includes(problem));
  const broken = await sectionPage("rules", "{ nope");
  assert.equal(handlers()["jira-set-rule-add:on_click"], undefined);
  assert.equal(broken.draft.broken != null, true);
  const proj = await sectionPage("projects", "{ nope");
  assert.equal(handlers()["jira-set-project-add:on_click"], undefined);
});

test("dock-jira Projects: rows add, edit and remove; half-filled and duplicate rows show their problem", async () => {
  const p = await sectionPage("projects");
  assert.equal(inputFor(p.fieldInputs, "#projects[0].key").value(), "SEC");
  handlers()["jira-set-project-add:on_click"]({}, cx);
  assert.equal(p.draft.projects.length, 2);
  p.edit((d) => ({ ...d, projects: d.projects.map((r, i) => (i === 1 ? { key: "SEC", folder: "" } : r)) }), cx);
  clearTexts(); p.render(cx);
  const [problem] = p.problemsAt("projects[1]");
  assert.ok(problem);
  assert.ok(texts().includes(problem));
  assert.ok(texts().includes("Start work opens tickets of this project in that folder; ~ works."));
  handlers()["jira-set-project-1-remove:on_click"]({}, cx);
  assert.equal(p.draft.projects.length, 1);
});
