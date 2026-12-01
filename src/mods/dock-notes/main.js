// The Notes page: a tab row (Notes | To-do | Settings), the settings file (<app home>/herdr-dock/notes.json) with its
// draft, and the agent skill's status. The Notes and To-do tabs are drawn by later tasks from the members here:
// tab, showTab, io(), settings, resolved, load(), reload(), draft, counts.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { appHome, checking, exec, home, pickFolder, readTextFile, theme, window, writeTextFile } from "herdr";
import { slashPath } from "../../shared/path.js";
import { openUrlCommand } from "../../shared/platform.js";
import { obsidianConfigPaths, parseVaultList } from "../../shared/notes/obsidian.js";
import { isOurSkill, notesSkillFiles } from "../../shared/notes/skill.js";
import { NOTES_DEFAULTS, notesPaths, resolveNotes } from "../../shared/notes/settings.js";
import { loadNotesSettings, saveNotesSettings } from "../../shared/notes/store.js";
import { tabBar } from "./tabs.js";
import { settingsTab } from "./settings-tab.js";

const TICK_MS = 30000;
const FIELDS = ["vault", "notesFolder", "todoFile", "noteName"];
const TEXT_FIELDS = ["notesFolder", "todoFile", "noteName"];
const msg = (e) => String(e?.message ?? e);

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
    // Host calls: made here and in event handlers, never in render.
    this.inputs = {};
    for (const key of TEXT_FIELDS) {
      this.inputs[key] = InputState.new({ placeholder: NOTES_DEFAULTS[key] });
      this.inputs[key].on("change", (_e, cx) => this.setField(key, this.inputs[key].value(), cx));
    }

    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.load();
      cx.notify();
    });
    cx.timer.every(TICK_MS, (cx) => cx.spawn(async (cx) => this.reloadSettings(cx)));
  }

  io() {
    return { appHome: slashPath(appHome()), home: slashPath(home()), platform: window()?.platform, readTextFile, writeTextFile, exec };
  }

  showTab(id, cx) {
    this.tab = id;
    cx.notify();
  }

  // Settings, the vault list and the agents' status; the first-run page (no vault yet) opens on Settings.
  async load() {
    const first = this.settings === null;
    this.applyLoaded(await loadNotesSettings(this.io()));
    await this.loadVaults();
    await this.loadAgents();
    if (first && !this.settings.vault) this.tab = "settings";
    await this.reload();
  }

  // The notes and the to-do file again (the Notes and To-do tabs fill this in).
  async reload() {}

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
    await this.reload();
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
    await this.reload();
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
        await this.reload();
      } else if (s.stale) {
        // Read the file as it is now, keeping the edits: the next Save replaces that text.
        // Only the fields the person changed are kept; the rest follow the file.
        const old = this.settings;
        const edits = Object.fromEntries(FIELDS.filter((k) => this.draft[k] !== old[k]).map((k) => [k, this.draft[k]]));
        this.applyLoaded(await loadNotesSettings(this.io()));
        Object.assign(this.draft, edits);
        for (const key of TEXT_FIELDS) if (this.inputs[key].value() !== this.draft[key]) this.inputs[key].set_value(this.draft[key]);
        this.draft.dirty = FIELDS.some((k) => this.draft[k] !== this.settings[k]);
        await this.reload();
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

  // Set up / Remove: the setup script shipped with this mod, then the status read again.
  runSetup(remove, cx) {
    if (this.setupBusy) return;
    this.setupBusy = true;
    this.agentsMessage = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const script = `${slashPath(appHome())}/mods/dock-notes/herdr-notes-setup.mjs`;
        const r = await exec("node", remove ? [script, "--remove"] : [script], { timeout: 30000 });
        if (r.code !== 0) this.agentsMessage = (r.stderr || r.stdout || `exit ${r.code}`).trim();
      } catch (e) {
        this.agentsMessage = `couldn't run node: ${msg(e)}`;
      } finally {
        this.setupBusy = false;
        await this.loadAgents();
        cx.notify();
      }
    });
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
      .child(this.tab === "settings" ? settingsTab(this, t) : div().flex_1().min_h(0).p(24).text_size(13).text_color(t.dim)
        .child(this.tab === "todo" ? "To-do: coming next." : "Notes: coming next."));
  }
}

function pick(o) {
  return Object.fromEntries(FIELDS.map((k) => [k, o[k]]));
}
