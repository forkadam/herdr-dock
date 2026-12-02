// Loads dock-notes's real class against stubbed host modules: first run, the Settings tab's draft, Save, Cancel,
// the agent skill's Set up; the Notes tab's list, capture, autosave, conflicts, Preview, Delete and Open in Obsidian.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts } from "./fixtures/host-stubs.mjs";
import { notesSkillFiles, NOTES_SKILL_MARK } from "../src/shared/notes/skill.js";
import { NODE_LIST } from "../src/shared/notes/listing.js";
import { NODE_TRASH } from "../src/shared/notes/store.js";
import { dayOf, parseNote } from "../src/shared/notes/note.js";
import { obsidianOpenUrl } from "../src/shared/notes/obsidian.js";

const herdr = await import("herdr");
const { default: Notes } = await import("../src/mods/dock-notes/main.js");

// cx.timer.after is kept in cx.afters ({ ms, f, task }) so a test can see the autosave timer and fire it.
const cx = { spawn: (f) => { const p = f(cx); cx.tasks.push(p); cx.last = p; }, tasks: [], afters: [], notify() {}, stop_propagation() {},
  timer: { every() {}, after(ms, f) { const task = { cancelled: false, cancel() { this.cancelled = true; } }; cx.afters.push({ ms, f, task }); return task; } },
  focus_handle: () => ({ focus() {} }), sleep: async () => {} };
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
  assert.match(p.formMessage, /your edits are kept/);
  assert.equal(p.draft.dirty, true);
});

test("Cancel restores the loaded values and clears the message", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open", notesFolder: "N" }) });
  p.setField("notesFolder", "Other", cx);
  p.setField("vault", "/elsewhere", cx);
  p.formMessage = "x";
  const done = p.cancelSettings(cx);
  assert.equal(p.draft.notesFolder, "N");
  assert.equal(p.draft.vault, "/v/Open");
  assert.equal(p.draft.dirty, false);
  assert.equal(p.formMessage, null);
  assert.equal(p.inputs.notesFolder.value(), "N");
  await done;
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

const STALE_IO = (p, state) => {
  p.io = () => ({ appHome: "C:/home/app", home: "C:/home", platform: "macos", readTextFile: herdr.readTextFile, exec: OK,
    writeTextFile: async (path, text, expected) => { state.calls.push([path, text, expected]); if (state.stale) throw new Error("stale: changed"); } });
};

test("a stale Save re-reads the file, keeps the edits, and the next Save writes over the new text", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  const state = { stale: true, calls: [] };
  STALE_IO(p, state);
  p.setField("noteName", "{title}.md", cx);
  const disk = JSON.stringify({ v: 1, vault: "/v/Open", notesFolder: "Hand" });
  herdr.data.files.set(settingsPath, disk);
  await p.saveSettings(cx);
  assert.match(p.formMessage, /your edits are kept/);
  assert.equal(p.settingsText, disk);
  assert.equal(p.draft.noteName, "{title}.md");
  assert.equal(p.draft.dirty, true);
  state.stale = false;
  await p.saveSettings(cx);
  const last = state.calls.at(-1);
  assert.equal(last[2], disk);
  assert.equal(JSON.parse(last[1]).noteName, "{title}.md");
  assert.equal(JSON.parse(last[1]).notesFolder, "Hand");
  assert.equal(p.draft.dirty, false);
  assert.equal(p.formMessage, null);
});

test("Cancel after a stale Save shows the disk values", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  STALE_IO(p, { stale: true, calls: [] });
  p.setField("noteName", "{title}.md", cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, vault: "/v/Open", notesFolder: "Hand" }));
  await p.saveSettings(cx);
  await p.cancelSettings(cx);
  assert.equal(p.draft.notesFolder, "Hand");
  assert.equal(p.draft.noteName, "{date} {title}.md");
  assert.equal(p.draft.dirty, false);
  assert.equal(p.inputs.notesFolder.value(), "Hand");
});

test("a notes.json that stops parsing keeps the last good settings and shows the problem", async () => {
  const p = await page({ [settingsPath]: JSON.stringify({ v: 1, vault: "/v/Open" }) });
  herdr.data.files.set(settingsPath, "{ broken");
  await p.reloadSettings(cx);
  assert.equal(p.settings.vault, "/v/Open");
  assert.equal(p.resolved.ok, true);
  assert.equal(p.draft.vault, "/v/Open");
  assert.match(p.problem, /notes\.json/);
  p.tab = "settings";
  clearTexts();
  p.render(cx);
  assert.ok(texts().some((s) => /not valid JSON/.test(s)));
});

test("a first load with a bad file falls back to the defaults", async () => {
  const p = await page({ [settingsPath]: "{ broken" });
  assert.equal(p.settings.vault, "");
  assert.ok(p.problem);
  assert.equal(p.tab, "settings");
});

// ---- the Notes tab ----

const VAULT = "/v/Open";
const DIR = "/v/Open/Quick Notes";
const noteFile = (created, source, extra = "", body = "Hi\n") =>
  `---\ntype: quick-note\ncreated: ${created}\nsource: ${source}\n${extra}tags: [quick-note]\nrelated_notes: []\n---\n\n${body}`;
const settle = () => new Promise((r) => setImmediate(r));

// A notes folder kept in herdr.data.files: NODE_LIST lists the .md files directly in a folder (state.missing: the
// folder isn't there; state.sizes[path]: a file's size), NODE_TRASH moves one into <vault>/.trash. Writes go through
// the page's io and land in the files only when `expected` still matches (the host's rule), else reject as stale;
// state.gate holds them.
async function notesPage(files = {}, opts = {}) {
  resetHost();
  globalThis.__markdown = [];
  cx.afters = [];
  const state = { execs: [], writes: [], missing: false, sizes: {}, gate: null, settings: { v: 1, vault: VAULT }, ...opts };
  herdr.data.files.set(settingsPath, JSON.stringify(state.settings));
  for (const [k, v] of Object.entries(files)) herdr.data.files.set(k, v);
  herdr.data.exec = async (c, a) => {
    state.execs.push([c, a]);
    if (c === "node" && a[1] === NODE_LIST) {
      if (state.missing) return { code: 0, stdout: JSON.stringify({ ok: false, missing: true }), stderr: "" };
      const dir = `${a[2]}/`;
      const list = [...herdr.data.files].filter(([k]) => k.startsWith(dir) && !k.slice(dir.length).includes("/") && /\.md$/i.test(k))
        .map(([k, v]) => ({ name: k.slice(dir.length), mtimeMs: 0, size: state.sizes[k] ?? v.length, head: v }));
      return { code: 0, stdout: JSON.stringify({ ok: true, files: list }), stderr: "" };
    }
    if (c === "node" && a[1] === NODE_TRASH) {
      const to = `${a[2]}/.trash/${a[3].split("/").pop()}`;
      herdr.data.files.set(to, herdr.data.files.get(a[3]));
      herdr.data.files.delete(a[3]);
      return { code: 0, stdout: JSON.stringify({ ok: true, to }), stderr: "" };
    }
    return OK();
  };
  const p = new Notes();
  p.init({}, cx);
  p.io = () => ({ appHome: "C:/home/app", home: "C:/home", platform: "macos", readTextFile: herdr.readTextFile, exec: herdr.exec,
    writeTextFile: async (path, text, expected) => {
      state.writes.push([path, text, expected]);
      if (state.gate) await state.gate;
      const now = herdr.data.files.has(path) ? herdr.data.files.get(path) : null;
      if (now !== expected) throw new Error("stale: the file changed");
      herdr.data.files.set(path, text);
    } });
  await p.load();
  herdr.data.checking = false;
  return { p, state };
}

const A = `${DIR}/2026-11-30 Alpha.md`;
const B = `${DIR}/2026-11-29 Beta.md`;
const A_TEXT = noteFile("2026-11-30T10:00", "me", "", "Alpha body\n");
const B_TEXT = noteFile("2026-11-29T09:00", "agent", "repo: herdr-dock\nbranch: main\n", "Beta body\n");

async function openA(files = {}, opts = {}) {
  const r = await notesPage({ [A]: A_TEXT, [B]: B_TEXT, ...files }, opts);
  r.p.render(cx);
  handlers()["notes-row-0:on_click"]({}, cx);
  await cx.last;
  assert.equal(r.p.selected, "2026-11-30 Alpha.md");
  return r;
}

test("notes: the list is newest first, with title, when and the me / agent · repo tag; the to-do file is left out", async () => {
  const { p } = await notesPage({ [A]: A_TEXT, [B]: B_TEXT, [`${DIR}/Plain.md`]: "no header\n", [`${DIR}/To-do.md`]: "- [ ] x\n", [`${DIR}/sub/Deep.md`]: "x" });
  assert.deepEqual(p.notes.map((n) => n.title), ["Alpha", "Beta", "Plain"]);
  assert.equal(p.counts.notes, 3);
  clearTexts();
  p.render(cx);
  for (const s of ["Alpha", "Beta", "Plain", "me", "agent · herdr-dock", p.notes[0].when, p.notes[1].when, "3"]) assert.ok(texts().includes(s), s);
});

test("notes: a to-do file outside the notes folder doesn't hide a note of the same name", async () => {
  const { p } = await notesPage({ [`${DIR}/To-do.md`]: "a note\n" }, { settings: { v: 1, vault: VAULT, todoFile: "To-do.md" } });
  assert.deepEqual(p.notes.map((n) => n.name), ["To-do.md"]);
});

test("notes: capture writes a `source: me` note named <today> <title>.md and opens it to edit", async () => {
  const { p, state } = await notesPage();
  p.mode = "preview";
  await p.capture("   ", cx);
  assert.equal(state.writes.length, 0);
  p.captureInput.set_value("Retry path");
  await p.capture("  Retry path ", cx);
  const name = `${dayOf(new Date())} Retry path.md`;
  const w = state.writes.find((x) => x[0] === `${DIR}/${name}`);
  assert.ok(w, "written");
  assert.equal(w[2], null);
  assert.equal(parseNote(w[1]).header.source, "me");
  assert.equal(p.selected, name);
  assert.equal(p.mode, "edit");
  assert.equal(p.editor.value(), w[1]);
  assert.deepEqual(p.notes.map((n) => n.name), [name]);
  assert.equal(p.counts.notes, 1);
  assert.equal(p.captureInput.value(), "");
});

test("notes: typing then flush() writes expecting the loaded text; nothing new is not written", async () => {
  const { p, state } = await openA();
  assert.equal(p.editor.value(), A_TEXT);
  p.editor.set_value(`${A_TEXT}more\n`);
  await p.flush();
  assert.deepEqual(state.writes.at(-1), [A, `${A_TEXT}more\n`, A_TEXT]);
  await p.flush();
  assert.equal(state.writes.length, 1);
  p.editor.set_value(`${A_TEXT}more and more\n`);
  await p.flush();
  assert.deepEqual(state.writes.at(-1), [A, `${A_TEXT}more and more\n`, `${A_TEXT}more\n`]);
});

test("notes: autosave runs 1000 ms after the last change", async () => {
  const { p, state } = await openA();
  p.editor.set_value("a");
  p.editor._on.change({}, cx);
  p.editor.set_value("ab");
  p.editor._on.change({}, cx);
  assert.equal(cx.afters.length, 2);
  assert.equal(cx.afters[1].ms, 1000);
  assert.equal(cx.afters[0].task.cancelled, true);
  assert.equal(state.writes.length, 0);
  cx.afters[1].f(cx);
  await cx.last;
  assert.deepEqual(state.writes.at(-1), [A, "ab", A_TEXT]);
});

test("notes: one write at a time; typing during a write is saved after it, expecting what it wrote", async () => {
  const { p, state } = await openA();
  let open;
  state.gate = new Promise((r) => { open = r; });
  p.editor.set_value("A");
  const first = p.flush();
  await settle();
  p.editor.set_value("AB");
  const second = p.flush();
  await settle();
  assert.equal(state.writes.length, 1);
  state.gate = null;
  open();
  await first;
  await second;
  assert.deepEqual(state.writes.map((w) => w.slice(1)), [["A", A_TEXT], ["AB", "A"]]);
  assert.equal(herdr.data.files.get(A), "AB");
});

test("notes: a stale save with the typing undone meanwhile takes the disk text silently", async () => {
  const { p, state } = await openA();
  let open;
  state.gate = new Promise((r) => { open = r; });
  p.editor.set_value("mine");
  const f = p.flush();
  await settle();
  herdr.data.files.set(A, "theirs");
  p.editor.set_value(A_TEXT);
  state.gate = null;
  open();
  await f;
  assert.equal(p.conflict, null);
  assert.equal(p.editor.value(), "theirs");
  await p.flush();
  assert.equal(state.writes.length, 1);
});

test("notes: a stale save with typing keeps it and shows the conflict bar; Keep mine writes expecting the disk text", async () => {
  const { p, state } = await openA();
  herdr.data.files.set(A, "theirs");
  p.editor.set_value("mine");
  await p.flush();
  assert.deepEqual(p.conflict, { diskText: "theirs" });
  assert.equal(p.editor.value(), "mine");
  assert.equal(herdr.data.files.get(A), "theirs");
  clearTexts();
  p.render(cx);
  for (const s of ["Changed in another app", "Use theirs", "Keep mine"]) assert.ok(texts().includes(s), s);
  const n = state.writes.length;
  await p.flush(); // nothing is written while the bar is up
  assert.equal(state.writes.length, n);
  handlers()["notes-keep-mine:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(state.writes.at(-1), [A, "mine", "theirs"]);
  assert.equal(p.conflict, null);
  assert.equal(herdr.data.files.get(A), "mine");
});

test("notes: Use theirs puts the disk text in the editor and writes nothing", async () => {
  const { p, state } = await openA();
  herdr.data.files.set(A, "theirs");
  p.editor.set_value("mine");
  await p.flush();
  const n = state.writes.length;
  await p.useTheirs(cx);
  assert.equal(p.conflict, null);
  assert.equal(p.editor.value(), "theirs");
  await p.flush();
  assert.equal(state.writes.length, n);
});

test("notes: a note deleted or moved elsewhere while typing keeps the typing; Keep mine saves it again", async () => {
  const { p, state } = await openA();
  herdr.data.files.delete(A);
  p.editor.set_value("mine");
  await p.flush();
  assert.deepEqual(p.conflict, { diskText: null });
  assert.equal(p.editor.value(), "mine");
  clearTexts();
  p.render(cx);
  for (const s of ["Deleted or moved in another app", "Keep mine (save it again)", "Discard"]) assert.ok(texts().includes(s), s);
  await p.keepMine(cx);
  assert.deepEqual(state.writes.at(-1), [A, "mine", null]);
  assert.equal(herdr.data.files.get(A), "mine");
  assert.equal(p.conflict, null);
});

test("notes: Discard on a gone note closes it", async () => {
  const { p } = await openA();
  herdr.data.files.delete(A);
  p.editor.set_value("mine");
  await p.flush();
  const editor = p.editor;
  p.render(cx);
  handlers()["notes-use-theirs:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.selected, null);
  assert.equal(p.editor, null);
  assert.equal(editor.released, true);
  assert.deepEqual(p.notes.map((n) => n.title), ["Beta"]);
});

test("notes: reload() re-reads the open note: silently with nothing unsaved, the conflict bar with typing", async () => {
  const { p, state } = await openA();
  herdr.data.files.set(A, "edited in Obsidian");
  await p.reload();
  assert.equal(p.editor.value(), "edited in Obsidian");
  assert.equal(p.conflict, null);
  p.editor.set_value("typing");
  herdr.data.files.set(A, "edited again");
  await p.reload();
  assert.deepEqual(p.conflict, { diskText: "edited again" });
  assert.equal(p.editor.value(), "typing");
  assert.equal(state.writes.length, 0);
});

test("notes: switching notes saves the open one first and releases its editor; a conflict keeps it open", async () => {
  const { p, state } = await openA();
  const first = p.editor;
  p.editor.set_value("A typed");
  p.render(cx);
  handlers()["notes-row-1:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(state.writes.at(-1), [A, "A typed", A_TEXT]);
  assert.equal(first.released, true);
  assert.equal(p.selected, "2026-11-29 Beta.md");
  assert.equal(p.editor.value(), B_TEXT);
  herdr.data.files.set(B, "theirs");
  p.editor.set_value("B typed");
  p.render(cx);
  handlers()["notes-row-0:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.selected, "2026-11-29 Beta.md");
  assert.equal(p.editor.value(), "B typed");
  assert.ok(p.conflict);
});

test("notes: leaving the tab or the page saves pending typing", async () => {
  const { p, state } = await openA();
  p.editor.set_value("one");
  p.showTab("todo", cx);
  await cx.last;
  assert.deepEqual(state.writes.at(-1), [A, "one", A_TEXT]);
  p.showTab("notes", cx);
  herdr.data.shared.set("dock.page.active", "dock-notes");
  p.watchShown(cx);
  p.editor.set_value("two");
  herdr.data.shared.set("dock.page.active", null);
  p.watchShown(cx);
  await cx.last;
  assert.deepEqual(state.writes.at(-1), [A, "two", "one"]);
});

test("notes: a note over 1 MiB opens read-only and is never written", async () => {
  const { p, state } = await openA({}, { sizes: { [A]: 2 * 1048576 } });
  assert.equal(p.editor, null);
  await p.flush();
  assert.equal(state.writes.length, 0);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Too large to edit here; Open in Obsidian"));
});

test("notes: a missing notes folder says so, with a way to Settings", async () => {
  const { p } = await notesPage({}, { missing: true });
  assert.equal(p.counts.notes, null);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes(`Folder not found: ${DIR}`));
  handlers()["notes-go-settings:on_click"]({}, cx);
  assert.equal(p.tab, "settings");
});

test("notes: Delete asks first, then moves the note to the vault's .trash through exec", async () => {
  const { p, state } = await openA();
  const trashed = () => state.execs.filter(([c, a]) => c === "node" && a[1] === NODE_TRASH);
  p.render(cx);
  handlers()["notes-delete:on_click"]({}, cx);
  assert.equal(p.confirmDelete, true);
  assert.equal(trashed().length, 0);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Move to the vault's .trash?"));
  handlers()["notes-delete-cancel:on_click"]({}, cx);
  assert.equal(p.confirmDelete, false);
  assert.equal(trashed().length, 0);
  p.editor.set_value("last words");
  handlers()["notes-delete:on_click"]({}, cx);
  p.render(cx);
  handlers()["notes-delete-confirm:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(trashed().map(([, a]) => a.slice(2)), [[VAULT, A]]);
  assert.equal(herdr.data.files.get(`${VAULT}/.trash/2026-11-30 Alpha.md`), "last words");
  assert.equal(p.selected, null);
  assert.deepEqual(p.notes.map((n) => n.title), ["Beta"]);
});

test("notes: Preview shows the body as Markdown with one dim source line instead of the header", async () => {
  const { p } = await notesPage({ [B]: B_TEXT });
  p.render(cx);
  handlers()["notes-row-0:on_click"]({}, cx);
  await cx.last;
  p.render(cx);
  handlers()["notes-mode-preview:on_click"]({}, cx);
  assert.equal(p.mode, "preview");
  clearTexts();
  globalThis.__markdown = [];
  p.render(cx);
  assert.deepEqual(globalThis.__markdown, ["Beta body\n"]);
  assert.ok(texts().some((s) => /agent · herdr-dock · main/.test(s)));
});

test("notes: Open in Obsidian only with Obsidian's vault list; it opens the obsidian:// link", async () => {
  const { p, state } = await openA();
  assert.equal(handlers()["notes-open-obsidian:on_click"], undefined);
  p.vaults = [{ path: VAULT, name: "Open", open: true }];
  p.render(cx);
  handlers()["notes-open-obsidian:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(state.execs.at(-1), ["open", [obsidianOpenUrl(A)]]);
});

// ---- notes that grow past what Herdr reads (1 MiB) ----

const BIG = "é".repeat(524288); // 1 MiB in UTF-8 though only 524288 characters: bytes are what count

test("notes: a read of 1 MiB or more opens read-only even when the listing said small", async () => {
  const { p, state } = await notesPage({ [A]: BIG }, { sizes: { [A]: 10 } });
  assert.equal(p.notes[0].tooBig, false);
  await p.openNote("2026-11-30 Alpha.md", cx);
  assert.equal(p.selected, "2026-11-30 Alpha.md");
  assert.equal(p.editor, null);
  assert.equal(p.note.tooBig, true);
  await p.flush();
  assert.equal(state.writes.length, 0);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Too large to edit here; Open in Obsidian"));
});

test("notes: a note grown past 1 MiB (the listing says so) turns read-only on reload() and is never written", async () => {
  const { p, state } = await openA();
  const editor = p.editor;
  state.sizes[A] = 2 * 1048576;
  await p.reload();
  assert.equal(p.editor, null);
  assert.equal(editor.released, true);
  assert.equal(p.note.tooBig, true);
  await p.flush();
  assert.equal(state.writes.length, 0);
});

test("notes: a note that grew past 1 MiB while typing keeps the typing, shows the bar, and never writes", async () => {
  const { p, state } = await openA();
  p.editor.set_value("typing");
  state.sizes[A] = 2 * 1048576;
  await p.reload();
  assert.equal(p.conflict?.tooBig, true);
  assert.equal(p.editor.value(), "typing");
  clearTexts();
  p.render(cx);
  assert.ok(texts().some((s) => /too large to edit here/i.test(s)));
  assert.equal(handlers()["notes-keep-mine:on_click"], undefined);
  await p.flush();
  await p.keepMine(cx);
  p.editor._on.change({}, cx);
  assert.equal(state.writes.length, 0);
  // Opening another note doesn't drop the typing either.
  await p.openNote("2026-11-29 Beta.md", cx);
  assert.equal(p.editor.value(), "typing");
  const editor = p.editor;
  await p.useTheirs(cx);
  assert.equal(p.editor, null);
  assert.equal(editor.released, true);
  assert.equal(p.note.tooBig, true);
  assert.equal(state.writes.length, 0);
});

test("notes: a re-read of 1 MiB or more turns the open note read-only (nothing unsaved)", async () => {
  const { p, state } = await openA({}, { sizes: { [A]: 10 } });
  herdr.data.files.set(A, BIG);
  await p.reload();
  assert.equal(p.editor, null);
  assert.equal(p.note.tooBig, true);
  await p.flush();
  assert.equal(state.writes.length, 0);
});

test("notes: a stale save that finds 1 MiB or more on disk keeps the typing and never writes it", async () => {
  const { p, state } = await openA({}, { sizes: { [A]: 10 } });
  herdr.data.files.set(A, BIG);
  p.editor.set_value("typing");
  await p.flush();
  assert.equal(state.writes.length, 1); // the refused one
  assert.equal(p.conflict?.tooBig, true);
  assert.equal(p.editor.value(), "typing");
  await p.keepMine(cx);
  await p.flush();
  assert.equal(state.writes.length, 1);
  assert.equal(herdr.data.files.get(A), BIG);
});

// ---- the To-do tab, the badge and live updates ----

const TODO = `${DIR}/To-do.md`;
const badge = () => herdr.shared("dock.page.badge.dock-notes");

test("todo: reload reads the file in order, counts the open ones and sets the badge (null at zero)", async () => {
  const { p } = await notesPage({ [TODO]: "- [x] done one\n- [ ] first\n- [ ] second #agent\n" });
  assert.deepEqual(p.todos.map((x) => [x.text, x.done, x.agent]), [["done one", true, false], ["first", false, false], ["second", false, true]]);
  assert.equal(p.counts.todo, 2);
  assert.equal(badge(), 2);
  herdr.data.files.set(TODO, "- [x] a\n");
  await p.reload();
  assert.equal(p.counts.todo, 0);
  assert.equal(badge(), null);
});

test("todo: add writes `- [ ] x` to the to-do path and clears the box; with no file it is created (expected null)", async () => {
  const { p, state } = await notesPage();
  await p.addTodoItem("   ", cx);
  assert.equal(state.writes.length, 0);
  p.todoInput.set_value("Buy milk");
  await p.addTodoItem("  Buy milk ", cx);
  assert.deepEqual(state.writes[0], [TODO, "- [ ] Buy milk\n", null]);
  assert.equal(p.todoInput.value(), "");
  assert.equal(badge(), 1);
  assert.deepEqual(p.todos.map((x) => x.text), ["Buy milk"]);
});

test("todo: toggle writes the ticked line, and an undo unticks it", async () => {
  const { p, state } = await notesPage({ [TODO]: "- [ ] one\n- [ ] two\n" });
  await p.toggle(p.todos[1], cx);
  assert.equal(state.writes.at(-1)[1], "- [ ] one\n- [x] two\n");
  assert.equal(badge(), 1);
  await p.toggle(p.todos[1], cx);
  assert.equal(state.writes.at(-1)[1], "- [ ] one\n- [ ] two\n");
  assert.equal(badge(), 2);
});

test("todo: a stale write is retried on the fresh file and keeps a line an agent added meanwhile", async () => {
  const { p, state } = await notesPage({ [TODO]: "- [ ] one\n" });
  const item = p.todos[0];
  herdr.data.files.set(TODO, "- [ ] one\n- [ ] from agent #agent\n");
  // the page's read now returns the new text, but make the first write stale by changing the file after the read
  const read = p.io().readTextFile;
  let reads = 0;
  const io = p.io();
  p.io = () => ({ ...io, readTextFile: async (path) => { const t = await read(path); if (path === TODO && reads++ === 0) herdr.data.files.set(TODO, `${t}- [ ] late #agent\n`); return t; } });
  await p.toggle(item, cx);
  assert.equal(herdr.data.files.get(TODO), "- [x] one\n- [ ] from agent #agent\n- [ ] late #agent\n");
  assert.equal(state.writes.length, 2);
  assert.equal(p.todos.length, 3);
});

test("todo: Clear done removes the done lines and only those", async () => {
  const { p } = await notesPage({ [TODO]: "- [x] a\n- [ ] b\nnotes\n- [x] c\n" });
  await p.clearDoneItems(cx);
  assert.equal(herdr.data.files.get(TODO), "- [ ] b\nnotes\n");
  assert.equal(badge(), 1);
});

test("todo: a line that went shows its error, then after 5 s the list is read again; other errors change nothing else", async () => {
  const { p } = await notesPage({ [TODO]: "- [ ] one\n" });
  const item = p.todos[0];
  herdr.data.files.set(TODO, "- [ ] different\n");
  cx.afters = [];
  await p.toggle(item, cx);
  assert.match(p.todoMessage, /changed in another app/);
  assert.deepEqual(p.todos.map((x) => x.text), ["one"]); // not reloaded yet
  const after = cx.afters.find((a) => a.ms === 5000);
  assert.ok(after);
  after.f(cx);
  await settle();
  assert.equal(p.todoMessage, null);
  assert.deepEqual(p.todos.map((x) => x.text), ["different"]);
  // a failing write: its message, the list stays
  const io = p.io();
  p.io = () => ({ ...io, writeTextFile: async () => { throw new Error("disk full"); } });
  await p.toggle(p.todos[0], cx);
  assert.match(p.todoMessage, /disk full/);
  assert.deepEqual(p.todos.map((x) => x.text), ["different"]);
});

test("todo: the tab draws open items, then done ones dimmed, the agent tag and Clear done", async () => {
  const { p } = await notesPage({ [TODO]: "- [x] finished\n- [ ] open one\n- [ ] by agent #agent\n" });
  p.tab = "todo";
  clearTexts();
  p.render(cx);
  const t = texts();
  assert.ok(t.indexOf("open one") < t.indexOf("finished"));
  assert.ok(t.includes("agent"));
  assert.ok(Object.keys(handlers()).includes("todo-clear-done:on_click"));
  handlers()["todo-row-0:on_click"]({}, cx);
  await cx.last;
  assert.equal(herdr.data.files.get(TODO), "- [x] finished\n- [x] open one\n- [ ] by agent #agent\n");
  herdr.data.files.set(TODO, "- [ ] x\n");
  await p.reload();
  for (const k of Object.keys(handlers())) delete handlers()[k];
  p.render(cx);
  assert.ok(!Object.keys(handlers()).includes("todo-clear-done:on_click"));
});

// A watchFolder double: each call is kept with a way to fire it (resolve with paths) and cancel() resolves with [].
function watchDouble() {
  const calls = [];
  herdr.data.watchFolder = (dir) => {
    let resolve;
    const w = new Promise((r) => { resolve = r; });
    const call = { dir, fire: (paths) => resolve(paths), cancelled: false };
    w.cancel = () => { call.cancelled = true; resolve([]); };
    calls.push(call);
    return w;
  };
  return calls;
}

test("todo: the notes folder is watched, a change reloads, and the loop watches again", async () => {
  const calls = watchDouble();
  const { p } = await notesPage({ [TODO]: "- [ ] one\n" });
  await p.reload(cx);
  assert.deepEqual(calls.map((c) => c.dir), [DIR]);
  herdr.data.files.set(TODO, "- [ ] one\n- [ ] two\n");
  calls[0].fire([TODO]);
  await settle(); await settle(); await settle();
  assert.equal(p.todos.length, 2);
  assert.equal(calls.length, 2); // watching again
  p.close(cx);
  assert.equal(calls[1].cancelled, true);
  await settle();
  assert.equal(calls.length, 2); // no restart after close
});

test("todo: a to-do file in another folder is watched too; a settings change restarts both", async () => {
  const calls = watchDouble();
  const { p } = await notesPage({}, { settings: { v: 1, vault: VAULT, todoFile: "Other/Tasks.md" } });
  await p.reload(cx);
  assert.deepEqual(calls.map((c) => c.dir).sort(), [DIR, "/v/Open/Other"].sort());
  p.settings = { ...p.settings, todoFile: "Quick Notes/To-do.md" };
  p.resolved = { ...p.resolved, ok: true, todoPath: TODO, todoName: "To-do.md" };
  await p.reload(cx);
  assert.equal(calls.filter((c) => c.cancelled).length, 2);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].dir, DIR);
});

test("todo: a refused watch ends its loop without a crash", async () => {
  herdr.data.watchFolder = () => Promise.reject(new Error("too many files"));
  const { p } = await notesPage();
  await p.reload(cx);
  await settle();
  assert.equal(p.watches.length, 0);
});

test("todo: the page becoming shown reloads", async () => {
  const { p } = await notesPage({ [TODO]: "- [ ] one\n" });
  herdr.data.files.set(TODO, "- [ ] one\n- [ ] two\n");
  herdr.data.shared.set("dock.page.active", "dock-notes");
  p.shown = false;
  p.watchShown(cx);
  await settle(); await settle();
  assert.equal(p.todos.length, 2);
});

test("todo: a failed read keeps the list, count and badge and shows the error; the next good read clears it", async () => {
  const { p } = await notesPage({ [TODO]: "- [ ] one\n" });
  const io = p.io();
  p.io = () => ({ ...io, readTextFile: async () => { throw new Error("EIO"); } });
  await p.reload();
  assert.match(p.todoMessage, /couldn't read the to-do file: EIO/);
  assert.deepEqual(p.todos.map((x) => x.text), ["one"]);
  assert.equal(p.counts.todo, 1);
  assert.equal(badge(), 1);
  p.io = () => io;
  await p.reload();
  assert.equal(p.todoMessage, null);
});

test("todo: a watch that resolves [] is armed again by the next reload", async () => {
  const calls = watchDouble();
  const { p } = await notesPage({ [TODO]: "- [ ] one\n" });
  await p.reload(cx);
  assert.equal(calls.length, 1);
  calls[0].fire([]);
  await settle(); await settle();
  assert.equal(calls.length, 1); // no tight loop
  await p.reload(cx);
  assert.equal(calls.length, 2);
  p.close(cx);
});

// ---- final review fixes ----

test("C1: an editor that doesn't hold the note's text opens the note read-only, and nothing is ever written", async () => {
  const base = await import("gpui-base");
  const real = base.EditorState.new;
  base.EditorState.new = (o) => ({ ...real(o), value: () => "", released: false, release() { this.released = true; return true; } });
  let r;
  try {
    r = await notesPage({ [A]: A_TEXT, [B]: B_TEXT });
    await r.p.openNote("2026-11-30 Alpha.md", cx);
  } finally { base.EditorState.new = real; }
  const { p, state } = r;
  assert.equal(p.selected, "2026-11-30 Alpha.md");
  assert.equal(p.editor, null);
  assert.ok(p.note.readOnly);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("This editor didn't load the note's text; opened read-only — Open in Obsidian"));
  await p.flush();
  p.showTab("todo", cx);
  await cx.last;
  p.showTab("notes", cx);
  await p.close(cx);
  assert.equal(await p.writeNote(p.note, "x"), false);
  await p.openNote("2026-11-29 Beta.md", cx);
  assert.equal(state.writes.length, 0);
});

// An editor whose set_value is ignored: value() keeps giving back the old text.
const EDITOR_FAILED_TEXT = "This editor didn't load the note's text; opened read-only — Open in Obsidian";
function deafToSetValue(editor) {
  editor.set_value = () => {};
  editor.released = false;
  editor.release = function () { this.released = true; return true; };
  return editor;
}

test("C1 set_value: a changed-elsewhere note the editor won't take turns read-only, and the old text is never written", async () => {
  const { p, state } = await openA();
  const editor = deafToSetValue(p.editor);
  herdr.data.files.set(A, "theirs");
  await p.rereadNote();
  assert.equal(p.editor, null);
  assert.equal(editor.released, true);
  assert.equal(p.note.readOnly, EDITOR_FAILED_TEXT);
  assert.equal(p.note.disk, null);
  await p.flush();
  p.showTab("todo", cx);
  await cx.last;
  assert.equal(state.writes.length, 0);
  assert.equal(herdr.data.files.get(A), "theirs");
});

test("C1 set_value: Use theirs with an editor that won't take the text turns read-only, and Keep mine's text is never written", async () => {
  const { p, state } = await openA();
  herdr.data.files.set(A, "theirs");
  p.editor.set_value("mine");
  await p.flush();
  assert.deepEqual(p.conflict, { diskText: "theirs" });
  const editor = deafToSetValue(p.editor);
  await p.useTheirs(cx);
  assert.equal(p.conflict, null);
  assert.equal(p.editor, null);
  assert.equal(editor.released, true);
  assert.equal(p.note.readOnly, EDITOR_FAILED_TEXT);
  await p.flush();
  p.showTab("todo", cx);
  await cx.last;
  assert.equal(state.writes.length, 1); // only the refused first try
  assert.equal(herdr.data.files.get(A), "theirs");
});

test("I1: the folder watch is armed through reload(cx) (no kept cx), and a failing arm never blocks the listing", async () => {
  const calls = watchDouble();
  const { p } = await notesPage({ [A]: A_TEXT });
  assert.equal("rootCx" in p, false);
  await p.reload(cx);
  assert.deepEqual(calls.map((c) => c.dir), [DIR]);
  p.close(cx);
  const broken = { ...cx, spawn: () => { throw new Error("no spawn"); } };
  const logged = [];
  const log = console.log;
  console.log = (...a) => logged.push(a.join(" "));
  try {
    herdr.data.files.set(B, B_TEXT);
    p.watchKey = "";
    await p.reload(broken);
  } finally { console.log = log; }
  assert.deepEqual(p.notes.map((n) => n.title), ["Alpha", "Beta"]);
  assert.equal(p.watchKey, ""); // armed again by the next reload
  assert.ok(logged.some((l) => /^dock-notes: /.test(l)));
});

test("I5: close() saves pending typing at once", async () => {
  const { p, state } = await openA();
  p.editor.set_value("typed just now");
  p.editor._on.change({}, cx);
  const timer = cx.afters.at(-1).task;
  await p.close(cx);
  assert.equal(timer.cancelled, true);
  assert.deepEqual(state.writes.at(-1), [A, "typed just now", A_TEXT]);
});

test("F1: a task that throws shows its message in the current tab and still redraws", async () => {
  const { p } = await notesPage();
  let notified = 0;
  const c = { ...cx, spawn: (f) => { c.last = f(c); }, notify: () => { notified++; } };
  const logged = [];
  const log = console.log;
  console.log = (...a) => logged.push(a.join(" "));
  try {
    p.tab = "notes";
    p.run(c, async () => { throw new Error("host said no"); });
    await c.last;
    assert.equal(p.noteMessage, "host said no");
    p.tab = "todo";
    p.run(c, async () => { throw new Error("todo said no"); });
    await c.last;
    assert.equal(p.todoMessage, "todo said no");
    p.tab = "settings";
    p.run(c, async () => { throw new Error("settings said no"); });
    await c.last;
    assert.equal(p.formMessage, "settings said no");
  } finally { console.log = log; }
  assert.equal(notified, 3);
  assert.deepEqual(logged, ["dock-notes: host said no", "dock-notes: todo said no", "dock-notes: settings said no"]);
});

test("F2: a read within 4 bytes of 1 MiB counts as cut short (read-only); 5 bytes under is editable", async () => {
  const near = "a".repeat(1048576 - 4);
  const under = "a".repeat(1048576 - 5);
  const r1 = await notesPage({ [A]: near }, { sizes: { [A]: 10 } });
  await r1.p.openNote("2026-11-30 Alpha.md", cx);
  assert.equal(r1.p.note.tooBig, true);
  assert.equal(r1.p.editor, null);
  const r2 = await notesPage({ [A]: under }, { sizes: { [A]: 10 } });
  await r2.p.openNote("2026-11-30 Alpha.md", cx);
  assert.equal(r2.p.note.tooBig, false);
  assert.equal(r2.p.editor.value(), under);
});

test("M6: a Set up that changed nothing shows the script's output", async () => {
  const p = await page();
  herdr.data.exec = async () => ({ code: 0, stdout: "skill: no C:/home/.claude; Claude Code skipped\nskill: no C:/home/.codex; Codex skipped\n", stderr: "" });
  p.tab = "settings";
  p.render(cx);
  handlers()["notes-setup:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.agentsMessage, "skill: no C:/home/.claude; Claude Code skipped\nskill: no C:/home/.codex; Codex skipped");
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes(p.agentsMessage));
});

// ---- CRLF notes ----

const A_CRLF = A_TEXT.replace(/\n/g, "\r\n");

// Opens Alpha (holding `text`) with an editor that, like some editors, keeps only "\n" line endings.
async function openWithLfEditor(text) {
  const base = await import("gpui-base");
  const real = base.EditorState.new;
  const lf = (v) => String(v ?? "").replace(/\r\n/g, "\n");
  base.EditorState.new = (o) => {
    const e = real({ ...o, value: lf(o?.value) });
    const set = e.set_value;
    e.set_value = function (v) { set.call(this, lf(v)); };
    return e;
  };
  let r;
  try {
    r = await notesPage({ [A]: text, [B]: B_TEXT });
    await r.p.openNote("2026-11-30 Alpha.md", cx);
  } finally { base.EditorState.new = real; }
  return r;
}

test("CRLF: an LF note in an editor that hands back \\r\\n is saved as LF, not turned into CRLF", async () => {
  const base = await import("gpui-base");
  const real = base.EditorState.new;
  const crlf = (v) => String(v ?? "").replace(/\r?\n/g, "\r\n");
  base.EditorState.new = (o) => {
    const e = real({ ...o, value: crlf(o?.value) });
    const set = e.set_value;
    e.set_value = function (v) { set.call(this, crlf(v)); };
    return e;
  };
  let r;
  try {
    r = await notesPage({ [A]: A_TEXT, [B]: B_TEXT });
    await r.p.openNote("2026-11-30 Alpha.md", cx);
  } finally { base.EditorState.new = real; }
  const { p } = r;
  assert.equal(p.note.readOnly, null);
  p.editor.set_value("x\ny\n");
  await p.flush();
  assert.equal(herdr.data.files.get(A), "x\ny\n");
  assert.equal(p.unsaved(), false);
});

test("CRLF: a CRLF note opens editable in an editor that keeps only \\n, with nothing unsaved", async () => {
  const { p, state } = await openWithLfEditor(A_CRLF);
  assert.notEqual(p.editor, null);
  assert.equal(p.note.readOnly, null);
  assert.equal(p.unsaved(), false);
  await p.flush();
  assert.equal(state.writes.length, 0);
});

test("CRLF: typing in a CRLF note is saved with \\r\\n line endings", async () => {
  const { p } = await openWithLfEditor(A_CRLF);
  p.editor.set_value("x\ny\n");
  await p.flush();
  assert.equal(herdr.data.files.get(A), "x\r\ny\r\n");
  assert.equal(p.unsaved(), false);
});

test("CRLF: a mixed-ending note saves typing (written with \\r\\n), never an endless stale", async () => {
  const { p, state } = await openWithLfEditor("a\r\nb\n");
  p.editor.set_value("a\nb\nc\n");
  await p.flush();
  assert.equal(herdr.data.files.get(A), "a\r\nb\r\nc\r\n");
  assert.equal(state.writes.length, 1);
});

test("CRLF: an editor that keeps \\r\\n is unchanged", async () => {
  const { p } = await openA({ [A]: A_CRLF });
  assert.equal(p.note.readOnly, null);
  p.editor.set_value("q\r\n");
  await p.flush();
  assert.equal(herdr.data.files.get(A), "q\r\n");
});

test("F1: a task that fails after a tab switch shows its message on the tab it started from", async () => {
  const { p } = await notesPage();
  const c = { ...cx, spawn: (f) => { c.last = f(c); }, notify() {} };
  const log = console.log;
  console.log = () => {};
  try {
    p.tab = "todo";
    p.run(c, async () => { p.tab = "notes"; throw new Error("todo said no"); });
    await c.last;
  } finally { console.log = log; }
  assert.equal(p.todoMessage, "todo said no");
  assert.equal(p.noteMessage, null);
});

test("M6: a Set up that only rewrote installed skills shows no output", async () => {
  const files = notesSkillFiles("C:/home");
  const p = await page({ [files[0].file]: `---\n${NOTES_SKILL_MARK}\n` });
  herdr.data.exec = async () => ({ code: 0, stdout: `wrote skill for Claude Code: ${files[0].file}\n`, stderr: "" });
  p.tab = "settings";
  p.render(cx);
  handlers()["notes-setup:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(p.agents.map((a) => a.installed), [true, false, false]);
  assert.equal(p.agentsMessage, null);
});

test("M6: a reinstall that rewrote one skill shows why another tool was skipped", async () => {
  const files = notesSkillFiles("C:/home");
  const p = await page({ [files[0].file]: `---\n${NOTES_SKILL_MARK}\n` });
  herdr.data.exec = async () => ({ code: 0, stdout: `wrote skill for Claude Code: ${files[0].file}\nskill: no C:/home/.codex; Codex skipped\n`, stderr: "" });
  p.tab = "settings";
  p.render(cx);
  handlers()["notes-setup:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.agentsMessage, "skill: no C:/home/.codex; Codex skipped");
});

test("CRLF: a CRLF note changed elsewhere is reloaded quietly, with nothing unsaved and nothing written", async () => {
  const { p, state } = await openWithLfEditor(A_CRLF);
  herdr.data.files.set(A, "n\r\new\r\n");
  await p.rereadNote();
  assert.equal(p.conflict, null);
  assert.equal(p.editor.value(), "n\new\n");
  assert.equal(p.unsaved(), false);
  await p.flush();
  assert.equal(state.writes.length, 0);
});

test("CRLF: with typing, a change elsewhere raises the bar; Use theirs takes it with nothing written", async () => {
  const { p, state } = await openWithLfEditor(A_CRLF);
  p.editor.set_value("mine\n");
  herdr.data.files.set(A, "theirs\r\n");
  await p.rereadNote();
  assert.deepEqual(p.conflict, { diskText: "theirs\r\n" });
  await p.useTheirs(cx);
  assert.equal(p.conflict, null);
  assert.equal(p.editor.value(), "theirs\n");
  assert.equal(p.unsaved(), false);
  await p.flush();
  assert.equal(state.writes.length, 0);
});

test("CRLF: Keep mine writes the typing over the change, in \\r\\n", async () => {
  const { p } = await openWithLfEditor(A_CRLF);
  p.editor.set_value("mine\n");
  herdr.data.files.set(A, "theirs\r\n");
  await p.rereadNote();
  await p.keepMine(cx);
  assert.equal(herdr.data.files.get(A), "mine\r\n");
  assert.equal(p.unsaved(), false);
});

test("CRLF: closing the page writes pending typing in \\r\\n", async () => {
  const { p } = await openWithLfEditor(A_CRLF);
  p.editor.set_value("c\n");
  await p.close(cx);
  assert.equal(herdr.data.files.get(A), "c\r\n");
});

// Opens Alpha (holding `text`) with an editor that turns every "\r\n" and lone "\r" into "\n".
async function openWithNewlineEditor(text) {
  const base = await import("gpui-base");
  const real = base.EditorState.new;
  const nl = (v) => String(v ?? "").replace(/\r\n?/g, "\n");
  base.EditorState.new = (o) => {
    const e = real({ ...o, value: nl(o?.value) });
    const set = e.set_value;
    e.set_value = function (v) { set.call(this, nl(v)); };
    return e;
  };
  let r;
  try {
    r = await notesPage({ [A]: text, [B]: B_TEXT });
    await r.p.openNote("2026-11-30 Alpha.md", cx);
  } finally { base.EditorState.new = real; }
  return r;
}

test("CR: a classic-Mac (\\r-only) note opens editable, with nothing unsaved and nothing written", async () => {
  const { p, state } = await openWithNewlineEditor("a\rb\r");
  assert.notEqual(p.editor, null);
  assert.equal(p.note.readOnly, null);
  assert.equal(p.unsaved(), false);
  await p.flush();
  assert.equal(state.writes.length, 0);
});

test("CR: typing in a classic-Mac note is saved with \\r line endings", async () => {
  const { p } = await openWithNewlineEditor("a\rb\r");
  p.editor.set_value("a\nb\nc\n");
  await p.flush();
  assert.equal(herdr.data.files.get(A), "a\rb\rc\r");
  assert.equal(p.unsaved(), false);
});

test("CR: an LF note with one stray \\r is saved with \\n, not turned into a classic-Mac file", async () => {
  const { p } = await openWithNewlineEditor("a\nb\rc\n");
  p.editor.set_value("a\nb\nc\nd\n");
  await p.flush();
  assert.equal(herdr.data.files.get(A), "a\nb\nc\nd\n");
});
