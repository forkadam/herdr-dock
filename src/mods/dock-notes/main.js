// The Notes page: a tab row (Notes | To-do | Settings), the settings file (<app home>/herdr-dock/notes.json) with its
// draft, the agent skill's status, and the Notes tab: the notes in the folder, the capture box, and the open note with
// autosave (one write at a time, each expecting the text it last read or wrote, so a change made elsewhere is never
// overwritten), the conflict bar, Preview, Delete (to the vault's .trash) and Open in Obsidian. The To-do tab is drawn
// by a later task from the members here: tab, showTab, io(), settings, resolved, load(), reload(), draft, counts.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { appHome, checking, exec, home, pickFolder, readTextFile, setShared, theme, watchFolder, window, writeTextFile } from "herdr";
import { slashPath } from "../../shared/path.js";
import { openUrlCommand } from "../../shared/platform.js";
import { obsidianConfigPaths, obsidianOpenUrl, parseVaultList } from "../../shared/notes/obsidian.js";
import { isOurSkill, notesSkillFiles } from "../../shared/notes/skill.js";
import { NOTES_DEFAULTS, notesPaths, resolveNotes } from "../../shared/notes/settings.js";
import { createNote, listNotes, loadNotesSettings, saveNote, saveNotesSettings, trashNote, updateTodoFile } from "../../shared/notes/store.js";
import { addTodo, clearDone, openCount, parseTodos, toggleTodo } from "../../shared/notes/todo.js";
import { pageShown } from "../_page.js";
import { tabBar } from "./tabs.js";
import { settingsTab } from "./settings-tab.js";
import { makeNoteEditor, notesTab } from "./notes-tab.js";
import { todoTab } from "./todo-tab.js";

const MOD = "dock-notes";
const TICK_MS = 30000;
const REFRESH_MS = 60000; // the fallback when a folder watch is refused (Linux) or misses a change
const GONE_MS = 5000; // how long a "changed in another app" message shows before the list is read again
const BADGE_KEY = `dock.page.badge.${MOD}`;
const AUTOSAVE_MS = 1000; // after the last change
const SHOWN_MS = 500; // how often the page checks whether it was hidden (pending typing is saved then)
const FIELDS = ["vault", "notesFolder", "todoFile", "noteName"];
const TEXT_FIELDS = ["notesFolder", "todoFile", "noteName"];
const msg = (e) => String(e?.message ?? e);
const trimSlash = (p) => p.replace(/\/+$/, "");
const joinPath = (dir, name) => `${trimSlash(dir)}/${name}`;
const parentOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));

// Herdr's readTextFile returns at most 1 MiB, so text that long may be cut short: such a note is shown read-only and
// never written. Bytes are counted by hand (UTF-8), stopping at the limit; TextEncoder may not exist in Herdr.
// A read cut in the middle of a character decodes a few bytes short of the limit, so anything within CUT_MARGIN of it
// counts as cut too.
const MAX_NOTE_BYTES = 1048576;
const CUT_MARGIN = 4; // the longest UTF-8 character
const CUT_BYTES = MAX_NOTE_BYTES - CUT_MARGIN;
function tooBigText(text) {
  if (typeof text !== "string" || text.length * 3 < CUT_BYTES) return false;
  let n = 0;
  for (let i = 0; i < text.length && n < CUT_BYTES; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n >= CUT_BYTES;
}

// Whether the open note may be written: not too large, not opened read-only (an editor that didn't load its text).
const editable = (note) => Boolean(note && !note.tooBig && !note.readOnly);
// The editor's text against the disk's, line endings aside (an editor may turn "\r\n" or a classic-Mac "\r" into "\n").
const lf = (text) => text.replace(/\r\n?/g, "\n");
const sameText = (a, b) => a === b || (typeof a === "string" && typeof b === "string" && lf(a) === lf(b));
// `text` in the line endings of `disk`: "\r\n" throughout when the file has any "\r\n", "\r" for a classic-Mac file (a
// "\r" and no "\n" at all), else "\n" (a stray "\r" in an LF file doesn't make it classic Mac).
const eolOf = (disk) => (typeof disk !== "string" ? "\n" : disk.includes("\r\n") ? "\r\n" : disk.includes("\r") && !disk.includes("\n") ? "\r" : "\n");
const toEol = (text, disk) => lf(text).replace(/\n/g, eolOf(disk));
const EDITOR_FAILED = "This editor didn't load the note's text; opened read-only — Open in Obsidian";

export default class Notes extends View {
  init(_props, cx) {
    this.tab = "notes"; // "notes" | "todo" | "settings"
    this.settings = null; // the loaded notes.json (with the defaults filled in); null before load()
    this.settingsText = null; // its text (null: no file), what Save is checked against
    this.problem = null; // notes.json couldn't be read as it is: why
    this.resolved = { ok: false, problem: "Choose a folder in Settings" }; // resolveNotes(settings): the folders in use
    this.draft = { ...pick(NOTES_DEFAULTS), dirty: false };
    this.counts = { notes: null, todo: null }; // the tabs' numbers (the Notes and To-do tabs set them)
    this.vaults = []; // Obsidian's vaults, newest first, the open one first
    this.agents = []; // [{ name, file, installed, other }] per tool
    this.agentsMessage = null;
    this.setupBusy = false;
    this.formMessage = null; // under Save / Cancel: why Save refused
    this.saving = false;
    // The Notes tab.
    this.notes = []; // NoteRow[], newest first
    this.listing = null; // listNotes's result when it failed ({ ok: false, missing, error }); null when listed
    this.selected = null; // the open note's file name
    this.note = null; // the open note: { name, path, tooBig, readOnly, disk }; disk is its text as last read or written (what
    // the next save expects); readOnly: why it is shown without an editor and never written (null: editable)
    this.editor = null; // its editor state (makeNoteEditor); null for a tooBig or readOnly note
    this.mode = "edit"; // "edit" | "preview"
    this.previewText = ""; // the text Preview shows (taken from the editor when Preview is picked)
    this.conflict = null; // { diskText, tooBig? }: the note changed (diskText) or went (null) on disk while it had unsaved
    // typing; tooBig: it grew past 1 MiB, so the typing can't be saved here (no Keep mine)
    this.confirmDelete = false;
    this.noteMessage = null; // above the note: why a switch, delete or open didn't happen
    this.saveError = null; // the last save's error (kept until a save works)
    this.captureMessage = null;
    this.writing = null; // the note write in flight: one at a time
    this.saveTimer = null; // autosave, AUTOSAVE_MS after the last change
    this.openSeq = 0; // the latest openNote; an older one that finishes later gives way
    this.shown = false; // whether the page was shown at the last check
    // The To-do tab.
    this.todos = []; // parseTodos items of the to-do file
    this.todoLoaded = false; // whether the file was read (so "nothing to do" isn't drawn before)
    this.todoMessage = null;
    this.watchGen = 0; // bumped to stop the folder watches
    this.watches = []; // the pending watchFolder handles
    this.watchKey = ""; // the folders watched
    // Host calls: made here and in event handlers, never in render.
    this.inputs = {};
    for (const key of TEXT_FIELDS) {
      this.inputs[key] = InputState.new({ placeholder: NOTES_DEFAULTS[key] });
      this.inputs[key].on("change", (_e, cx) => this.setField(key, this.inputs[key].value(), cx));
    }
    this.captureInput = InputState.new({ placeholder: "New note: a title, then Enter" });
    this.captureInput.on("submit", (_e, cx) => {
      const title = this.captureInput.value();
      this.run(cx, (cx) => this.capture(title, cx));
    });
    this.todoInput = InputState.new({ placeholder: "New to-do, then Enter" });
    this.todoInput.on("submit", (_e, cx) => {
      const text = this.todoInput.value();
      this.run(cx, (cx) => this.addTodoItem(text, cx));
    });

    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.load(cx);
      cx.notify();
    });
    cx.timer.every(TICK_MS, (cx) => cx.spawn(async (cx) => this.reloadSettings(cx)));
    cx.timer.every(SHOWN_MS, (cx) => this.watchShown(cx));
    cx.timer.every(REFRESH_MS, (cx) => this.run(cx, (cx) => this.reload(cx)));
  }

  // The host closes this copy: the folder watches stop, and typing the autosave hasn't written yet is written now
  // (best effort: the host gives close a short time; a write already in flight is left to finish on its own).
  async close(_cx) {
    this.stopWatching();
    this.saveTimer?.cancel();
    this.saveTimer = null;
    const note = this.note;
    if (this.writing || this.conflict || !editable(note) || !this.editor) return;
    const text = this.editor.value();
    if (!sameText(text, note.disk)) await this.writeNote(note, text);
  }

  // Runs f(cx) as a task (a click or a key can't await), then redraws. A throw is logged and shown on the tab the task
  // started from, even when another tab is showing by then.
  run(cx, f) {
    const tab = this.tab;
    cx.spawn(async (cx) => {
      try {
        await f(cx);
      } catch (e) {
        console.log(`dock-notes: ${msg(e)}`);
        this.showError(msg(e), tab);
      }
      cx.notify();
    });
  }

  // A tab's message line (the current tab's by default).
  showError(text, tab = this.tab) {
    if (tab === "notes") this.noteMessage = text;
    else if (tab === "todo") this.todoMessage = text;
    else this.formMessage = text;
  }

  io() {
    return { appHome: slashPath(appHome()), home: slashPath(home()), platform: window()?.platform, readTextFile, writeTextFile, exec };
  }

  // Leaving the Notes tab saves the open note's typing now.
  showTab(id, cx) {
    if (this.tab === "notes" && id !== "notes") this.run(cx, () => this.flush());
    this.tab = id;
    cx.notify();
  }

  // The page hidden (another page or the terminal shown): the open note's typing is saved now.
  watchShown(cx) {
    const shown = pageShown(MOD);
    if (this.shown && !shown) this.run(cx, () => this.flush());
    if (!this.shown && shown) this.run(cx, (cx) => this.reload(cx));
    this.shown = shown;
  }

  // Settings, the vault list and the agents' status; the first-run page (no vault yet) opens on Settings. cx (the
  // caller's) arms the folder watches; without one (tests) nothing is watched.
  async load(cx) {
    const first = this.settings === null;
    this.applyLoaded(await loadNotesSettings(this.io()));
    await this.loadVaults();
    await this.loadAgents();
    if (first && !this.settings.vault) this.tab = "settings";
    await this.reload(cx);
  }

  // The notes and the to-do file again; the folder watches follow the settings (armed with the caller's cx).
  async reload(cx) {
    this.syncWatching(cx);
    await this.reloadNotes();
    await this.reloadTodos();
  }

  // A file that doesn't parse after a good load keeps the last good settings (the tabs keep their folder) and shows
  // why; only the first load falls back to the defaults.
  applyLoaded(loaded) {
    this.settingsText = loaded.settingsText;
    this.problem = loaded.problem;
    if (loaded.problem && this.settings !== null) return;
    this.settings = loaded.settings;
    this.resolved = resolveNotes(this.settings, home());
    this.resetDraft();
  }

  // The draft and its inputs from the loaded settings.
  resetDraft() {
    this.draft = { ...pick(this.settings), dirty: false };
    for (const key of TEXT_FIELDS) if (this.inputs[key].value() !== this.draft[key]) this.inputs[key].set_value(this.draft[key]);
  }

  async loadVaults() {
    const io = this.io();
    this.vaults = [];
    for (const path of obsidianConfigPaths(io.platform, io.home)) {
      const text = await readTextFile(path).catch(() => null);
      if (text === null) continue;
      this.vaults = parseVaultList(text);
      return;
    }
  }

  async loadAgents() {
    this.agents = await Promise.all(notesSkillFiles(home()).map(async (s) => {
      const text = await readTextFile(s.file).catch(() => null);
      return { name: s.name, file: s.file, installed: isOurSkill(text), other: text !== null && !isOurSkill(text) };
    }));
  }

  // Re-reads notes.json: its changes show when the draft has no unsaved edits (otherwise the file stays as Save will
  // check it, and a Save over a changed file is refused as stale).
  async reloadSettings(cx) {
    if (!this.settings || this.draft.dirty || this.saving) return;
    const text = await readTextFile(notesPaths(slashPath(appHome())).settingsPath).catch(() => null);
    if (text === this.settingsText || this.draft.dirty) return;
    this.applyLoaded(await loadNotesSettings(this.io()));
    await this.reload(cx);
    cx.notify();
  }

  // ---- the draft ----

  setField(key, value, cx) {
    if (!FIELDS.includes(key)) return;
    this.draft[key] = value;
    if (TEXT_FIELDS.includes(key) && this.inputs[key].value() !== value) this.inputs[key].set_value(value); // typing already says it
    this.draft.dirty = FIELDS.some((k) => this.draft[k] !== this.settings[k]);
    this.formMessage = null;
    cx.notify();
  }

  chooseFolder(cx) {
    cx.spawn(async (cx) => {
      let folder = null;
      try { folder = await pickFolder({ prompt: "Notes folder" }); } catch (e) { this.formMessage = `The folder dialog failed: ${msg(e)}`; }
      if (folder) this.setField("vault", slashPath(folder), cx);
      cx.notify();
    });
  }

  // The loaded values at once, then the file read again so what shows is what is on disk.
  async cancelSettings(cx) {
    this.resetDraft();
    this.formMessage = null;
    cx.notify();
    this.applyLoaded(await loadNotesSettings(this.io()));
    await this.reload(cx);
    cx.notify();
  }

  async saveSettings(cx) {
    if (this.saving) return;
    const next = { ...this.settings, ...pick(this.draft) };
    const r = resolveNotes(next, home());
    if (!r.ok) {
      this.formMessage = next.vault.trim() === "" ? "Choose a vault or a folder first" : r.problem;
      cx.notify();
      return;
    }
    this.saving = true;
    this.formMessage = null;
    cx.notify();
    try {
      const s = await saveNotesSettings(this.io(), next, this.settingsText);
      if (s.ok) {
        this.settings = next;
        this.settingsText = s.text;
        this.problem = null;
        this.resolved = r;
        this.resetDraft();
        await this.reload(cx);
      } else if (s.stale) {
        // Read the file as it is now, keeping the edits: the next Save replaces that text.
        // Only the fields the person changed are kept; the rest follow the file.
        const old = this.settings;
        const edits = Object.fromEntries(FIELDS.filter((k) => this.draft[k] !== old[k]).map((k) => [k, this.draft[k]]));
        this.applyLoaded(await loadNotesSettings(this.io()));
        Object.assign(this.draft, edits);
        for (const key of TEXT_FIELDS) if (this.inputs[key].value() !== this.draft[key]) this.inputs[key].set_value(this.draft[key]);
        this.draft.dirty = FIELDS.some((k) => this.draft[k] !== this.settings[k]);
        await this.reload(cx);
        this.formMessage = "notes.json changed on disk; your edits are kept. Save again to replace it, or Cancel to load it";
      } else this.formMessage = s.error;
    } finally {
      this.saving = false;
      cx.notify();
    }
  }

  openSettingsFile(cx) {
    if (this.settingsText === null) {
      this.formMessage = "notes.json doesn't exist yet; Save first";
      cx.notify();
      return;
    }
    const c = openUrlCommand(this.io().platform, notesPaths(slashPath(appHome())).settingsPath);
    cx.spawn(async () => { await exec(c.command, c.args).catch(() => null); });
  }

  // ---- the agents' skill ----

  // Set up / Remove: the setup script shipped with this mod, then the status read again. A Set up that changed no
  // tool's status shows the script's reasons (no tool folder found, a skill that isn't ours), never its "wrote skill"
  // lines: a plain reinstall says nothing more than the Agents line.
  runSetup(remove, cx) {
    if (this.setupBusy) return;
    this.setupBusy = true;
    this.agentsMessage = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const before = statusOf(this.agents);
      let said = null; // a Set up's output
      try {
        const script = `${slashPath(appHome())}/mods/dock-notes/herdr-notes-setup.mjs`;
        const r = await exec("node", remove ? [script, "--remove"] : [script], { timeout: 30000 });
        if (r.code !== 0) this.agentsMessage = (r.stderr || r.stdout || `exit ${r.code}`).trim();
        else if (!remove) said = (r.stdout || r.stderr).trim();
      } catch (e) {
        this.agentsMessage = `couldn't run node: ${msg(e)}`;
      } finally {
        this.setupBusy = false;
        await this.loadAgents();
        const reasons = (said ?? "").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("wrote skill ")).join("\n");
        if (reasons && statusOf(this.agents) === before) this.agentsMessage = reasons;
        cx.notify();
      }
    });
  }

  // ---- the Notes tab ----

  // The notes folder listed again (the to-do file left out only when it is in that folder, so a note of the same name
  // elsewhere still shows), then the open note re-read.
  async reloadNotes() {
    const r = this.resolved;
    if (!r.ok) {
      this.notes = [];
      this.listing = null;
      this.counts.notes = null;
      return;
    }
    const todoName = parentOf(r.todoPath) === trimSlash(r.notesDir) ? r.todoName : null;
    const l = await listNotes(this.io(), r.notesDir, todoName);
    if (this.resolved !== r) return; // the settings changed meanwhile; their reload follows
    this.listing = l.ok ? null : l;
    this.notes = l.ok ? l.notes : [];
    this.counts.notes = l.ok ? l.notes.length : null;
    const note = this.note;
    if (editable(note) && this.notes.some((n) => n.tooBig && joinPath(r.notesDir, n.name) === note.path)) this.grewTooBig(note);
    await this.rereadNote();
  }

  // The open note's text on disk, when it changed: shown at once when nothing is unsaved (a gone note closes), the
  // conflict bar when there is typing. Skipped while a write is in flight (that write's own check covers it).
  async rereadNote() {
    const note = this.note;
    if (!editable(note) || this.writing || this.conflict) return;
    const before = note.disk;
    let text;
    try { text = await this.io().readTextFile(note.path); } catch { return; }
    if (this.note !== note || !editable(note) || this.writing || this.conflict || note.disk !== before || text === before) return;
    this.diskChanged(note, text);
  }

  // The open note's text on disk is `text` (null: gone), not what it was. Nothing unsaved: shown at once (a gone note
  // closes). Typing equal to it: it counts as saved. Other typing: kept, with the conflict bar. 1 MiB or more: grewTooBig.
  diskChanged(note, text) {
    if (tooBigText(text)) {
      this.grewTooBig(note);
      return;
    }
    const current = this.editor.value();
    if (sameText(current, note.disk)) {
      if (text === null) this.closeNote();
      else { note.disk = text; this.setEditorText(text); }
    } else if (sameText(text, current)) note.disk = text;
    else this.conflict = { diskText: text };
  }

  // The open note is now too large to edit here: read-only at once when nothing is unsaved; with typing, the typing stays
  // in the editor (to copy) under a bar with no Keep mine. Either way it is never written again.
  grewTooBig(note) {
    if (this.unsaved()) {
      note.tooBig = true;
      this.conflict = { diskText: null, tooBig: true };
    } else this.becomeTooBig(note);
  }

  becomeTooBig(note) {
    this.saveTimer?.cancel();
    this.saveTimer = null;
    this.editor?.release?.();
    this.editor = null;
    this.conflict = null;
    this.previewText = "";
    note.tooBig = true;
    note.disk = null;
  }

  // Whether the open note has typing not yet on disk.
  unsaved() {
    return Boolean(editable(this.note) && this.editor && !sameText(this.editor.value(), this.note.disk));
  }

  // Shows the disk's `text` in the editor. An editor that doesn't take it would have its old text saved over the
  // change: the note turns read-only instead (as openNote does) and is never written.
  setEditorText(text) {
    if (!sameText(this.editor.value(), text)) this.editor.set_value(text);
    if (!sameText(this.editor.value(), text)) {
      this.saveTimer?.cancel();
      this.saveTimer = null;
      this.editor.release?.();
      this.editor = null;
      this.conflict = null;
      this.previewText = "";
      this.note.readOnly = EDITOR_FAILED;
      this.note.disk = null;
      return;
    }
    if (this.mode === "preview") this.previewText = text;
  }

  // Drops the open note (its typing must be saved or given up first).
  closeNote() {
    this.saveTimer?.cancel();
    this.saveTimer = null;
    this.editor?.release?.();
    this.editor = null;
    this.note = null;
    this.selected = null;
    this.conflict = null;
    this.confirmDelete = false;
    this.saveError = null;
    this.previewText = "";
  }

  // Opens a note of the list. The open one is saved first; one that can't be (a conflict, a failed write) stays open.
  async openNote(name, cx) {
    const seq = ++this.openSeq;
    const r = this.resolved;
    if (!r.ok) return;
    const path = joinPath(r.notesDir, name);
    if (this.note?.path === path) return;
    if (this.note) {
      await this.flush();
      if (seq !== this.openSeq) return;
      if (this.conflict || this.unsaved()) {
        this.noteMessage = this.conflict ? "Use theirs or Keep mine before opening another note" : "This note isn't saved yet, so it stays open";
        return;
      }
    }
    const row = this.notes.find((n) => n.name === name);
    this.closeNote();
    this.noteMessage = null;
    this.selected = name;
    if (row?.tooBig) {
      this.note = { name, path, tooBig: true, readOnly: null, disk: null };
      return;
    }
    const text = await this.io().readTextFile(path).catch(() => null);
    if (seq !== this.openSeq) return;
    if (text === null) {
      this.selected = null;
      this.noteMessage = `Couldn't read ${name}; it may have been moved or deleted`;
      await this.reloadNotes();
      return;
    }
    if (tooBigText(text)) {
      this.note = { name, path, tooBig: true, readOnly: null, disk: null };
      return;
    }
    // An editor that doesn't give back the text it was made with would have its own text saved over the note: the note
    // is shown read-only instead and never written.
    const editor = makeNoteEditor(text);
    if (!sameText(editor.value(), text)) {
      editor.release?.();
      this.note = { name, path, tooBig: false, readOnly: EDITOR_FAILED, disk: null };
      return;
    }
    this.note = { name, path, tooBig: false, readOnly: null, disk: text };
    this.editor = editor;
    this.editor.on("change", (_e, cx) => this.edited(cx));
    if (this.mode === "preview") this.previewText = text;
  }

  // The capture box: a new `source: me` note, opened to edit.
  async capture(title, cx) {
    const t = String(title ?? "").trim();
    if (t === "") return;
    const r = this.resolved;
    if (!r.ok) {
      this.captureMessage = r.problem;
      return;
    }
    this.captureMessage = null;
    const c = await createNote(this.io(), { notesDir: r.notesDir, pattern: this.settings.noteName, title: t, body: "", source: "me", now: new Date() });
    if (!c.ok) {
      this.captureMessage = c.error;
      return;
    }
    this.captureInput.set_value("");
    await this.reloadNotes();
    this.mode = "edit";
    await this.openNote(c.name, cx);
    if (this.selected === c.name) this.editor?.focus();
  }

  // The editor's change event: autosave AUTOSAVE_MS after the last one.
  edited(cx) {
    if (!editable(this.note)) return;
    this.saveTimer?.cancel();
    this.saveTimer = cx.timer.after(AUTOSAVE_MS, (cx) => {
      this.saveTimer = null;
      this.run(cx, () => this.flush());
    });
  }

  // Saves the open note's typing now. One write at a time: typing that arrives during a write is written after it,
  // expecting what it wrote. Nothing is written for a tooBig or readOnly note, while the conflict bar is up, or again after a
  // failed write until the next call.
  async flush() {
    this.saveTimer?.cancel();
    this.saveTimer = null;
    for (;;) {
      while (this.writing) await this.writing;
      const note = this.note;
      if (!editable(note) || !this.editor || this.conflict) return;
      const text = this.editor.value();
      if (sameText(text, note.disk)) return;
      const write = this.writeNote(note, text);
      this.writing = write;
      let ok = false;
      try { ok = await write; } finally { this.writing = null; }
      if (!ok) return;
    }
  }

  // -> true when written. A stale write (changed or gone on disk) takes the disk text when nothing is unsaved against
  // it, else raises the conflict bar with the typing kept; a gone note (diskText null) always raises it.
  async writeNote(note, text) {
    if (!editable(note)) return false;
    const out = toEol(text, note.disk); // the file keeps its own line endings
    const r = await saveNote(this.io(), note.path, out, note.disk);
    if (r.ok) {
      note.disk = out;
      this.saveError = null;
      return true;
    }
    if (!r.stale) {
      this.saveError = r.error;
      return false;
    }
    if (this.note !== note || !editable(note)) return false;
    if (r.diskText === null) this.conflict = { diskText: null }; // gone: the typing is kept, never taken as ""
    else this.diskChanged(note, r.diskText);
    return false;
  }

  // Keep mine: the typing written over what is on disk now (re-created when the note went).
  async keepMine(_cx) {
    if (!this.conflict || this.conflict.tooBig || !editable(this.note)) return;
    this.note.disk = this.conflict.diskText;
    this.conflict = null;
    this.noteMessage = null;
    await this.flush();
  }

  // Use theirs: the disk text in the editor; Discard (the note went): the note closed.
  async useTheirs(_cx) {
    const c = this.conflict;
    if (!c || !this.note) return;
    this.conflict = null;
    this.noteMessage = null;
    if (c.tooBig) {
      this.becomeTooBig(this.note);
      return;
    }
    if (c.diskText === null) {
      this.closeNote();
      await this.reloadNotes();
      return;
    }
    this.note.disk = c.diskText;
    this.setEditorText(c.diskText);
  }

  setMode(mode, cx) {
    if (mode === "preview") this.previewText = this.editor?.value() ?? "";
    this.mode = mode;
    cx.notify();
  }

  // After the inline confirm: the latest typing saved, then the note moved into <vault>/.trash.
  async deleteNote(_cx) {
    const note = this.note;
    const r = this.resolved;
    this.confirmDelete = false;
    if (!note || !r.ok) return;
    await this.flush();
    if (this.note !== note) return;
    if (this.conflict || this.unsaved()) {
      this.noteMessage = "The latest typing isn't saved, so the note wasn't moved";
      return;
    }
    const t = await trashNote(this.io(), r.vault, note.path);
    if (!t.ok) {
      this.noteMessage = t.error;
      return;
    }
    if (this.note === note) this.closeNote();
    await this.reloadNotes();
  }

  // obsidian://open?path=… with the platform's opener, after saving the typing so Obsidian shows it.
  async openInObsidian(_cx) {
    const note = this.note;
    if (!note || this.vaults.length === 0) return;
    await this.flush();
    const io = this.io();
    const c = openUrlCommand(io.platform, obsidianOpenUrl(note.path));
    const r = await io.exec(c.command, c.args).catch((e) => ({ code: 1, stderr: msg(e) }));
    this.noteMessage = r.code === 0 ? null : `Couldn't open Obsidian: ${(r.stderr || `exit ${r.code}`).trim()}`;
  }

  // ---- the To-do tab ----

  // The to-do file read again (a missing file is an empty list); the tab's count and the Pages badge follow.
  async reloadTodos() {
    const r = this.resolved;
    if (!r.ok) {
      this.todos = [];
      this.todoLoaded = false;
      this.setTodoCount(null);
      return;
    }
    let text;
    try { text = await this.io().readTextFile(r.todoPath); } catch (e) {
      if (this.resolved === r) this.todoMessage = `couldn't read the to-do file: ${msg(e)}`; // a failure isn't "missing": the list stays
      return;
    }
    if (this.resolved !== r) return; // the settings changed meanwhile; their reload follows
    if (this.todoMessage?.startsWith("couldn't read")) this.todoMessage = null;
    this.applyTodoText(text ?? "");
  }

  applyTodoText(text) {
    this.todos = parseTodos(text);
    this.todoLoaded = true;
    this.setTodoCount(openCount(text));
  }

  setTodoCount(n) {
    this.counts.todo = n;
    setShared(BADGE_KEY, n || null);
  }

  // Writes the to-do file through change(text) (the file is created when absent). A line that changed or went meanwhile
  // shows its message for GONE_MS, then the list is read again; any other failure shows its message and changes nothing.
  async changeTodos(change, cx) {
    const r = this.resolved;
    if (!r.ok) {
      this.todoMessage = r.problem;
      return false;
    }
    const u = await updateTodoFile(this.io(), r.todoPath, change);
    if (u.ok) {
      this.todoMessage = null;
      this.applyTodoText(u.text);
      return true;
    }
    this.todoMessage = u.error;
    if (u.gone) {
      cx.timer.after(GONE_MS, (cx) => {
        this.todoMessage = null;
        this.run(cx, () => this.reloadTodos());
      });
    }
    return false;
  }

  async addTodoItem(text, cx) {
    const t = String(text ?? "").trim();
    if (t === "") return;
    if (await this.changeTodos((file) => addTodo(file, t, { agent: false }), cx)) this.todoInput.set_value("");
  }

  async toggle(item, cx) {
    await this.changeTodos((file) => toggleTodo(file, item, !item.done), cx);
  }

  async clearDoneItems(cx) {
    await this.changeTodos((file) => clearDone(file), cx);
  }

  // ---- live updates ----

  stopWatching() {
    this.watchGen++;
    for (const w of this.watches) { try { w.cancel(); } catch { /* already settled */ } }
    this.watches = [];
    this.watchKey = "";
  }

  // The notes folder, and the to-do file's folder when that is elsewhere; restarted only when they change. cx is the
  // caller's (none: nothing is armed). A failure to arm is logged and never stops the listing; the next reload retries.
  syncWatching(cx) {
    const r = this.resolved;
    const dirs = r.ok ? [...new Set([trimSlash(r.notesDir), parentOf(r.todoPath)])] : [];
    const key = dirs.join("\n");
    if (!cx || key === this.watchKey) return;
    try {
      this.stopWatching();
      this.watchKey = key;
      const gen = this.watchGen;
      for (const dir of dirs) cx.spawn(async (cx) => this.watchLoop(dir, gen, cx));
    } catch (e) {
      console.log(`dock-notes: couldn't watch the notes folder: ${msg(e)}`);
      this.stopWatching();
    }
  }

  // A loop ended on its own (refused or empty): the next reload arms the watches again.
  watchEnded(gen) {
    if (gen === this.watchGen) this.watchKey = "";
  }

  // One folder: each change reloads. A refused watch (an error) or an empty answer that wasn't a cancel ends the loop;
  // the REFRESH_MS timer covers it.
  async watchLoop(dir, gen, cx) {
    while (gen === this.watchGen) {
      let changed;
      try {
        const w = watchFolder(dir);
        this.watches.push(w);
        try { changed = await w; } finally { this.watches = this.watches.filter((x) => x !== w); }
      } catch { this.watchEnded(gen); return; }
      if (gen !== this.watchGen) return;
      if (!Array.isArray(changed) || changed.length === 0) { this.watchEnded(gen); return; }
      await this.reload(cx);
      cx.notify();
    }
  }

  // ---- drawing ----

  button(t, id, label, onClick, { primary = false, enabled = true, tip } = {}) {
    return h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(7).text_size(12.5)
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (el) => el.border_1().border_color(t.border).text_color(t.foreground))
      .when(enabled, (el) => el.cursor_pointer().on_click((_e, cx) => onClick(cx)).hover((s) => (primary ? s.opacity(0.9) : s.bg(t.hover))))
      .when(!enabled, (el) => el.opacity(0.45))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(label);
  }

  render() {
    const t = theme();
    return v_flex().id("dock-notes").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(tabBar(this, t))
      .child(this.tab === "settings" ? settingsTab(this, t)
        : this.tab === "notes" ? notesTab(this, t)
        : todoTab(this, t));
  }
}

function pick(o) {
  return Object.fromEntries(FIELDS.map((k) => [k, o[k]]));
}

// The agents' skill status as one comparable string.
function statusOf(agents) {
  return agents.map((a) => `${a.name}:${a.installed}:${a.other}`).join("\n");
}
