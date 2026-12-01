// Loads dock-notes's real class against stubbed host modules: first run, the Settings tab's draft, Save, Cancel,
// the agent skill's Set up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts } from "./fixtures/host-stubs.mjs";
import { notesSkillFiles, NOTES_SKILL_MARK } from "../src/shared/notes/skill.js";

const herdr = await import("herdr");
const { default: Notes } = await import("../src/mods/dock-notes/main.js");

const cx = { spawn: (f) => { const p = f(cx); cx.tasks.push(p); cx.last = p; }, tasks: [], notify() {}, stop_propagation() {}, timer: { every() {} }, focus_handle: () => ({ focus() {} }), sleep: async () => {} };
const settingsPath = "C:/home/app/herdr-dock/notes.json";
const obsidianJson = "C:/home/Library/Application Support/obsidian/obsidian.json";
const VAULTS = JSON.stringify({ vaults: { a: { path: "/v/Old", ts: 1 }, b: { path: "/v/Open", ts: 2, open: true } } });
const OK = async () => ({ code: 0, stdout: "", stderr: "" });

async function page(files = {}) {
  resetHost();
  for (const [k, v] of Object.entries(files)) herdr.data.files.set(k, v);
  herdr.data.exec = OK;
  const p = new Notes(); p.init({}, cx);
  await p.load();
  herdr.data.checking = false;
  return p;
}

test("no settings: Settings is shown, with the vaults Obsidian knows (open one first)", async () => {
  const p = await page({ [obsidianJson]: VAULTS });
  assert.equal(p.tab, "settings");
  assert.deepEqual(p.vaults.map((v) => v.path), ["/v/Open", "/v/Old"]);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Open"));
  assert.ok(Object.keys(handlers()).includes("notes-vault-0:on_click"));
});

test("saved settings: the Notes tab is shown and the draft holds them", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  assert.equal(p.tab, "notes");
  assert.equal(p.resolved.ok, true);
  assert.equal(p.draft.vault, "/v/Open");
  assert.equal(p.draft.dirty, false);
});

test("picking the open vault then Save writes notes.json with that vault and the defaults", async () => {
  const p = await page({ [obsidianJson]: VAULTS });
  p.render(cx);
  handlers()["notes-vault-0:on_click"]({}, cx);
  assert.equal(p.draft.dirty, true);
  await p.saveSettings(cx);
  const w = herdr.data.writes.find((x) => x[0] === settingsPath);
  assert.ok(w);
  assert.deepEqual(JSON.parse(w[1]), { v: 1, vault: "/v/Open", notesFolder: "Quick Notes", todoFile: "Quick Notes/To-do.md", noteName: "{date} {title}.md" });
  assert.equal(w[2], null);
  assert.equal(p.draft.dirty, false);
  assert.equal(p.resolved.ok, true);
});

test("a todoFile outside the vault blocks Save with the problem text", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  p.setField("todoFile", "../x.md", cx);
  await p.saveSettings(cx);
  assert.match(p.formMessage, /todoFile must be inside the vault/);
  assert.equal(herdr.data.writes.length, 0);
  clearTexts();
  p.tab = "settings";
  p.render(cx);
  assert.ok(texts().some((s) => /todoFile must be inside the vault/.test(s)));
});

test("Save with no vault chosen says so and writes nothing", async () => {
  const p = await page();
  await p.saveSettings(cx);
  assert.ok(p.formMessage);
  assert.equal(herdr.data.writes.length, 0);
});

test("a stale notes.json shows saveNotesSettings's message", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  p.io = () => ({ appHome: "C:/home/app", home: "C:/home", platform: "macos", readTextFile: herdr.readTextFile, exec: OK, writeTextFile: async () => { throw new Error("stale: changed"); } });
  p.setField("noteName", "{title}.md", cx);
  await p.saveSettings(cx);
  assert.match(p.formMessage, /changed on disk meanwhile/);
  assert.equal(p.draft.dirty, true);
});

test("Cancel restores the loaded values and clears the message", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open", notesFolder: "N" }) });
  p.setField("notesFolder", "Other", cx);
  p.setField("vault", "/elsewhere", cx);
  p.formMessage = "x";
  p.cancelSettings(cx);
  assert.equal(p.draft.notesFolder, "N");
  assert.equal(p.draft.vault, "/v/Open");
  assert.equal(p.draft.dirty, false);
  assert.equal(p.formMessage, null);
  assert.equal(p.inputs.notesFolder.value(), "N");
});

test("Choose folder… takes the picked folder into the draft", async () => {
  const p = await page();
  herdr.data.pickFolder = "/picked";
  p.render(cx);
  handlers()["notes-choose-folder:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.draft.vault, "/picked");
  assert.equal(p.draft.dirty, true);
});

test("the Agents line reads each tool's skill; Set up runs the setup script through exec, then re-reads", async () => {
  const files = notesSkillFiles("C:/home");
  const p = await page({ [files[0].file]: `---\n${NOTES_SKILL_MARK}\n` });
  assert.deepEqual(p.agents.map((a) => a.installed), [true, false, false]);
  const calls = [];
  herdr.data.exec = async (c, a) => { calls.push([c, a]); herdr.data.files.set(files[1].file, `${NOTES_SKILL_MARK}\n`); return { code: 0, stdout: "", stderr: "" }; };
  p.tab = "settings";
  p.render(cx);
  handlers()["notes-setup:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(calls[0], ["node", ["C:/home/app/mods/dock-notes/herdr-notes-setup.mjs"]]);
  assert.deepEqual(p.agents.map((a) => a.installed), [true, true, false]);
  handlers()["notes-setup-remove:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(calls[1], ["node", ["C:/home/app/mods/dock-notes/herdr-notes-setup.mjs", "--remove"]]);
});

test("a failed Set up shows why", async () => {
  const p = await page();
  herdr.data.exec = async () => ({ code: 2, stdout: "", stderr: "boom" });
  p.tab = "settings";
  p.render(cx);
  handlers()["notes-setup:on_click"]({}, cx);
  await cx.last;
  assert.match(p.agentsMessage, /boom/);
});

test("a hand edit of notes.json is applied when the draft is clean, held back when it is dirty", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, vault: "/v/Open", notesFolder: "Hand" }));
  await p.reloadSettings(cx);
  assert.equal(p.draft.notesFolder, "Hand");
  p.setField("todoFile", "T.md", cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, vault: "/v/Open", notesFolder: "Hand2" }));
  await p.reloadSettings(cx);
  assert.equal(p.draft.notesFolder, "Hand");
  assert.equal(p.draft.todoFile, "T.md");
});

test("the tab row shows Notes, To-do and Settings, marking a dirty draft", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  clearTexts();
  p.render(cx);
  for (const s of ["Notes", "To-do", "Settings"]) assert.ok(texts().includes(s), s);
  p.setField("noteName", "x.md", cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Settings •"));
  handlers()["notes-tab-todo:on_click"]({}, cx);
  assert.equal(p.tab, "todo");
});
