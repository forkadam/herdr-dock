// Loads dock-jira's real class against stubbed host modules: the Settings tab's draft, its inputs, Save, Revert and
// the conflict bar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts } from "./fixtures/host-stubs.mjs";
import { canSave, openDraft, removeAt, setAt, toSettings } from "../src/shared/jira/settings-draft.js";
import { formatSettings } from "../src/shared/jira/settings.js";

const herdr = await import("herdr");
const { default: Jira } = await import("../src/mods/dock-jira/main.js");
const { syncInputs, inputFor } = await import("../src/mods/dock-jira/settings-inputs.js");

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
