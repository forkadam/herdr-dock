// src/mods/dock-notes/main.js
import { View, div as div3 } from "gpui-kit";
import { h_flex as h_flex3, v_flex as v_flex2, InputState } from "gpui-base";
import { appHome, checking, exec, home, pickFolder, readTextFile, theme, window, writeTextFile } from "herdr";

// src/shared/path.js
function slashPath(p) {
  let s = String(p).replace(/\\/g, "/");
  s = s.replace(/^([a-zA-Z]):/, (_, d) => d.toUpperCase() + ":");
  if (s.length > 1 && !/^[A-Z]:\/$/.test(s)) s = s.replace(/\/+$/, "");
  if (/^[A-Z]:$/.test(s)) s += "/";
  return s === "" ? "/" : s;
}
function isAbsolutePath(p) {
  return /^([a-zA-Z]:)?[\\/]/.test(String(p));
}

// src/shared/platform.js
function openUrlCommand(platform, url) {
  if (platform === "windows") return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
  if (platform === "macos") return { command: "open", args: [url] };
  return { command: "xdg-open", args: [url] };
}

// src/shared/notes/obsidian.js
function obsidianConfigPaths(platform, home2) {
  const h = slashPath(home2);
  if (platform === "macos") return [`${h}/Library/Application Support/obsidian/obsidian.json`];
  if (platform === "windows") return [`${h}/AppData/Roaming/obsidian/obsidian.json`];
  return [`${h}/.config/obsidian/obsidian.json`, `${h}/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json`];
}
function parseVaultList(text) {
  let data;
  try {
    data = JSON.parse(String(text ?? "").replace(/^﻿/, ""));
  } catch {
    return [];
  }
  const vaults = data && typeof data === "object" ? data.vaults : null;
  if (!vaults || typeof vaults !== "object") return [];
  return Object.values(vaults).filter((v) => v && typeof v.path === "string" && v.path !== "").map((v) => {
    const path = slashPath(v.path);
    return { path, name: path.split("/").pop() || path, open: v.open === true, ts: Number(v.ts) || 0 };
  }).sort((a, b) => Number(b.open) - Number(a.open) || b.ts - a.ts).map(({ path, name, open }) => ({ path, name, open }));
}

// src/shared/notes/skill.js
var NOTES_SKILL_MARK = "<!-- herdr-dock: dock-notes -->";
var NOTES_SKILL_DIR = "dock-notes";
function notesSkillFiles(home2) {
  const h = slashPath(home2);
  return [
    { name: "Claude Code", file: `${h}/.claude/skills/${NOTES_SKILL_DIR}/SKILL.md` },
    { name: "Codex", file: `${h}/.codex/skills/${NOTES_SKILL_DIR}/SKILL.md` },
    { name: "Antigravity", file: `${h}/.gemini/config/skills/${NOTES_SKILL_DIR}/SKILL.md` }
  ];
}
function isOurSkill(text) {
  if (typeof text !== "string") return false;
  return text.split(/\r?\n/).some((l, i) => i < 8 && l.trim() === NOTES_SKILL_MARK);
}

// src/shared/notes/settings.js
var NOTES_DEFAULTS = {
  v: 1,
  vault: "",
  notesFolder: "Quick Notes",
  todoFile: "Quick Notes/To-do.md",
  noteName: "{date} {title}.md"
};
function notesPaths(appHome2) {
  const dir = slashPath(appHome2) + "/herdr-dock";
  return { dir, settingsPath: dir + "/notes.json" };
}
function parseNotesSettings(text) {
  const fail = (error) => ({ ok: false, error, settings: { ...NOTES_DEFAULTS } });
  const src = String(text ?? "").replace(/^﻿/, "");
  if (src.trim() === "") return { ok: true, settings: { ...NOTES_DEFAULTS } };
  let data;
  try {
    data = JSON.parse(src);
  } catch (e) {
    return fail(`notes.json is not valid JSON: ${e.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return fail("notes.json must be a JSON object");
  for (const key of Object.keys(NOTES_DEFAULTS)) {
    if (key in data && typeof data[key] !== typeof NOTES_DEFAULTS[key]) {
      return fail(`${key} must be a ${typeof NOTES_DEFAULTS[key]}`);
    }
  }
  return { ok: true, settings: { ...NOTES_DEFAULTS, ...data } };
}
function formatNotesSettings(settings) {
  return JSON.stringify(settings, null, 2) + "\n";
}
function expandHome(p, home2) {
  const s = slashPath(p);
  if (s === "~") return slashPath(home2);
  if (s.startsWith("~/")) return slashPath(home2) + s.slice(1);
  return s;
}
function insideVault(rel) {
  if (isAbsolutePath(rel)) return false;
  return !String(rel).replace(/\\/g, "/").split("/").includes("..");
}
function resolveNotes(settings, home2) {
  const vaultRaw = String(settings.vault ?? "").trim();
  if (vaultRaw === "") return { ok: false, problem: "Choose a folder in Settings" };
  for (const key of ["notesFolder", "todoFile"]) {
    if (!insideVault(settings[key] ?? "")) return { ok: false, problem: `${key} must be inside the vault` };
  }
  const vault = expandHome(vaultRaw, home2);
  const join = (rel) => {
    const r = slashPath(rel).replace(/^\.?\/+/, "");
    return r === "" || r === "/" ? vault : vault.replace(/\/$/, "") + "/" + r;
  };
  const todoPath = join(settings.todoFile);
  return { ok: true, vault, notesDir: join(settings.notesFolder), todoPath, todoName: todoPath.split("/").pop() };
}

// src/shared/notes/listing.js
var NODE_LIST = [
  "const fs=require('fs'),path=require('path');",
  "const dir=process.argv[1];",
  "try{",
  "const files=[];",
  "for(const e of fs.readdirSync(dir,{withFileTypes:true})){",
  "if(!/\\.md$/i.test(e.name))continue;",
  "const p=path.join(dir,e.name);",
  "try{",
  "const st=fs.statSync(p);if(!st.isFile())continue;",
  "const fd=fs.openSync(p,'r');let head='';",
  "try{const buf=Buffer.alloc(16384);const n=fs.readSync(fd,buf,0,buf.length,0);head=Array.from(buf.toString('utf8',0,n)).slice(0,4096).join('')}finally{fs.closeSync(fd)}",
  "files.push({name:e.name,mtimeMs:st.mtimeMs,size:st.size,head});",
  "}catch{}",
  "}",
  "console.log(JSON.stringify({ok:true,files}));",
  "}catch(e){",
  "console.log(JSON.stringify(e&&e.code==='ENOENT'?{ok:false,missing:true}:{ok:false,missing:false,error:String(e&&e.message||e)}));",
  "}"
].join("");

// src/shared/notes/store.js
var NODE_MKDIR = "const fs=require('fs');fs.mkdirSync(process.argv[1],{recursive:true})";
var NODE_TRASH = [
  "const fs=require('fs'),path=require('path');",
  "const out=(o)=>console.log(JSON.stringify(o));",
  "try{",
  "const vault=path.resolve(process.argv[1]),src=path.resolve(process.argv[2]);",
  "const rel=path.relative(vault,src);",
  "if(rel===''||rel.startsWith('..')||path.isAbsolute(rel)){out({ok:false,error:'That note is outside the vault'});process.exit(0)}",
  "if(!fs.existsSync(src)){out({ok:false,error:'That note is already gone',missing:true});process.exit(0)}",
  "const dir=path.join(vault,'.trash');fs.mkdirSync(dir,{recursive:true});",
  "const base=path.basename(src),m=/^(.*?)(\\.md)?$/i.exec(base);",
  "let to=path.join(dir,base);",
  "for(let i=2;fs.existsSync(to);i++)to=path.join(dir,m[1]+' '+i+(m[2]||''));",
  "fs.renameSync(src,to);out({ok:true,to});",
  "}catch(e){out({ok:false,error:String(e&&e.message||e)})}"
].join("");
var isStale = (e) => /stale/i.test(String(e?.message ?? e));
var msg = (e) => String(e?.message ?? e);
var parentOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
async function ensureFolder(io, dir) {
  try {
    const r = await io.exec("node", ["-e", NODE_MKDIR, dir]);
    return r.code === 0 ? null : (r.stderr || `node exit ${r.code}`).trim();
  } catch (e) {
    return `couldn't run node: ${msg(e)}`;
  }
}
async function loadNotesSettings(io) {
  const settingsText = await io.readTextFile(notesPaths(io.appHome).settingsPath).catch(() => null);
  const parsed = parseNotesSettings(settingsText);
  return {
    settings: parsed.settings,
    settingsText,
    problem: parsed.ok ? null : `herdr-dock/notes.json: ${parsed.error}; the page works from the defaults`
  };
}
async function writeWithFolder(io, path, text, expected, makeDir) {
  try {
    await io.writeTextFile(path, text, expected);
  } catch (e) {
    if (isStale(e)) throw e;
    const err = await ensureFolder(io, makeDir);
    if (err) throw new Error(`couldn't create ${makeDir}: ${err}`);
    await io.writeTextFile(path, text, expected);
  }
}
async function saveNotesSettings(io, settings, expectedText) {
  const r = resolveNotes(settings, io.home);
  if (!r.ok) return { ok: false, error: r.problem };
  if (typeof expectedText === "string" && !parseNotesSettings(expectedText).ok) {
    return { ok: false, error: "notes.json isn't valid JSON; fix it first" };
  }
  for (const dir of [r.notesDir, parentOf(r.todoPath)]) {
    const err = await ensureFolder(io, dir);
    if (err) return { ok: false, error: `couldn't create ${dir}: ${err}` };
  }
  const paths = notesPaths(io.appHome);
  const text = formatNotesSettings(settings);
  try {
    await writeWithFolder(io, paths.settingsPath, text, expectedText ?? null, paths.dir);
    return { ok: true, text };
  } catch (e) {
    if (isStale(e)) return { ok: false, stale: true, error: "notes.json changed on disk meanwhile; reopen Settings and save again" };
    return { ok: false, error: `couldn't save: ${msg(e)}` };
  }
}

// src/mods/dock-notes/tabs.js
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
var TABS = [
  { id: "notes", name: "Notes" },
  { id: "todo", name: "To-do" }
];
function tabBar(page, t) {
  const raise = (el, on) => on ? el.bg(t.raised ?? t.selected).text_color(t.foreground) : el.text_color(t.muted).hover((s) => s.bg(t.hover));
  const tab = (x) => {
    const count = page.counts[x.id];
    return raise(h_flex().id(`notes-tab-${x.id}`).h(28).px(10).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer(), page.tab === x.id).on_click((_e, cx) => page.showTab(x.id, cx)).child(div().child(x.name)).when(typeof count === "number", (el) => el.child(div().text_size(11).text_color(t.dim).child(String(count))));
  };
  const settings = raise(h_flex().id("notes-tab-settings").h(28).px(10).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer(), page.tab === "settings").on_click((_e, cx) => page.showTab("settings", cx)).child(page.draft.dirty ? "Settings \u2022" : "Settings");
  return div().id("notes-tabs").flex().flex_row().flex_none().h(40).px(12).gap(4).items_center().overflow_x_scrollbar().border_b(1).border_color(t.border).children(TABS.map(tab)).child(div().flex_none().w(1).h(20).mx(4).bg(t.border)).child(settings);
}

// src/mods/dock-notes/settings-tab.js
import { div as div2 } from "gpui-kit";
import { h_flex as h_flex2, v_flex, Input } from "gpui-base";
var WARN = "#d29922";
var input = (t, state) => Input.new(state).h(34).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground);
function labelled(t, label, hint, body) {
  return v_flex().gap(4).child(div2().text_size(12.5).font_semibold().child(label)).child(body).when(Boolean(hint), (el) => el.child(div2().text_size(11.5).text_color(t.dim).child(hint)));
}
function vaultRow(page, t, v, i) {
  const on = page.draft.vault === v.path;
  return h_flex2().id(`notes-vault-${i}`).px(10).py(6).gap(8).items_center().rounded(7).cursor_pointer().border_1().border_color(on ? t.accent : t.border).when(on, (el) => el.bg(t.raised ?? t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).on_click((_e, cx) => page.setField("vault", v.path, cx)).child(div2().text_size(12.5).font_semibold().child(v.name)).child(div2().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(v.path)).when(v.open, (el) => el.child(div2().text_size(11).text_color(t.accent).child("open in Obsidian")));
}
function vaultSection(page, t) {
  const v = page.draft.vault;
  return labelled(t, "Vault", "Notes are kept in a folder inside it. Pick one Obsidian knows, or any folder.", v_flex().gap(6).children(page.vaults.map((x, i) => vaultRow(page, t, x, i))).child(h_flex2().gap(8).items_center().child(page.button(t, "notes-choose-folder", "Choose folder\u2026", (cx) => page.chooseFolder(cx))).child(div2().flex_1().min_w(0).truncate().text_size(12).text_color(v ? t.muted : t.dim).child(v ? `Chosen: ${v}` : "No folder chosen yet"))));
}
function agentsSection(page, t) {
  const installed = page.agents.some((a) => a.installed);
  return labelled(t, "Agents", "Installs a skill that tells an agent how to add a note or a to-do. It changes none of the tool's settings.", v_flex().gap(6).children(page.agents.map((a) => div2().text_size(12.5).text_color(a.installed ? t.foreground : t.muted).child(`${a.name}: ${a.installed ? "installed" : a.other ? "a different dock-notes skill is there (left alone)" : "not installed"}`))).child(h_flex2().gap(8).child(page.button(t, "notes-setup", page.setupBusy ? "Working\u2026" : "Set up", (cx) => page.runSetup(false, cx), { enabled: !page.setupBusy })).child(page.button(t, "notes-setup-remove", "Remove", (cx) => page.runSetup(true, cx), { enabled: !page.setupBusy && installed }))).when(Boolean(page.agentsMessage), (el) => el.child(div2().text_size(11.5).text_color(WARN).child(page.agentsMessage))));
}
function settingsTab(page, t) {
  const first = !page.settings?.vault;
  return v_flex().id("notes-settings").flex_1().min_w(0).min_h(0).overflow_y_scrollbar().py(24).px(24).child(v_flex().w_full().max_w(640).gap(18).child(div2().text_size(18).font_semibold().child(first ? "Set up Notes" : "Settings")).when(Boolean(page.problem), (el) => el.child(div2().text_size(11.5).text_color(WARN).child(page.problem))).child(vaultSection(page, t)).child(labelled(t, "Notes folder", "Inside the vault; made on Save if it is missing.", input(t, page.inputs.notesFolder))).child(labelled(t, "To-do file", "Inside the vault.", input(t, page.inputs.todoFile))).child(labelled(t, "New note name", "{date} is YYYY-MM-DD; {title} is what you typed.", input(t, page.inputs.noteName))).child(agentsSection(page, t)).child(h_flex2().gap(8).items_center().child(page.button(t, "notes-save", page.saving ? "Saving\u2026" : "Save", (cx) => page.saveSettings(cx), { primary: true, enabled: !page.saving })).child(page.button(t, "notes-cancel", "Cancel", (cx) => page.cancelSettings(cx), { enabled: page.draft.dirty && !page.saving })).child(page.button(t, "notes-open-json", "Open notes.json", (cx) => page.openSettingsFile(cx)))).when(Boolean(page.formMessage), (el) => el.child(div2().text_size(12.5).text_color(t.blocked).child(page.formMessage))));
}

// src/mods/dock-notes/main.js
var TICK_MS = 3e4;
var FIELDS = ["vault", "notesFolder", "todoFile", "noteName"];
var TEXT_FIELDS = ["notesFolder", "todoFile", "noteName"];
var msg2 = (e) => String(e?.message ?? e);
var Notes = class extends View {
  init(_props, cx) {
    this.tab = "notes";
    this.settings = null;
    this.settingsText = null;
    this.problem = null;
    this.resolved = { ok: false, problem: "Choose a folder in Settings" };
    this.draft = { ...pick(NOTES_DEFAULTS), dirty: false };
    this.counts = { notes: null, todo: null };
    this.vaults = [];
    this.agents = [];
    this.agentsMessage = null;
    this.setupBusy = false;
    this.formMessage = null;
    this.saving = false;
    this.inputs = {};
    for (const key of TEXT_FIELDS) {
      this.inputs[key] = InputState.new({ placeholder: NOTES_DEFAULTS[key] });
      this.inputs[key].on("change", (_e, cx2) => this.setField(key, this.inputs[key].value(), cx2));
    }
    if (checking()) return;
    cx.spawn(async (cx2) => {
      await this.load();
      cx2.notify();
    });
    cx.timer.every(TICK_MS, (cx2) => cx2.spawn(async (cx3) => this.reloadSettings(cx3)));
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
  async reload() {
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
    await this.reload();
    cx.notify();
  }
  // ---- the draft ----
  setField(key, value, cx) {
    if (!FIELDS.includes(key)) return;
    this.draft[key] = value;
    if (TEXT_FIELDS.includes(key) && this.inputs[key].value() !== value) this.inputs[key].set_value(value);
    this.draft.dirty = FIELDS.some((k) => this.draft[k] !== this.settings[k]);
    this.formMessage = null;
    cx.notify();
  }
  chooseFolder(cx) {
    cx.spawn(async (cx2) => {
      let folder = null;
      try {
        folder = await pickFolder({ prompt: "Notes folder" });
      } catch (e) {
        this.formMessage = `The folder dialog failed: ${msg2(e)}`;
      }
      if (folder) this.setField("vault", slashPath(folder), cx2);
      cx2.notify();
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
    cx.spawn(async () => {
      await exec(c.command, c.args).catch(() => null);
    });
  }
  // ---- the agents' skill ----
  // Set up / Remove: the setup script shipped with this mod, then the status read again.
  runSetup(remove, cx) {
    if (this.setupBusy) return;
    this.setupBusy = true;
    this.agentsMessage = null;
    cx.notify();
    cx.spawn(async (cx2) => {
      try {
        const script = `${slashPath(appHome())}/mods/dock-notes/herdr-notes-setup.mjs`;
        const r = await exec("node", remove ? [script, "--remove"] : [script], { timeout: 3e4 });
        if (r.code !== 0) this.agentsMessage = (r.stderr || r.stdout || `exit ${r.code}`).trim();
      } catch (e) {
        this.agentsMessage = `couldn't run node: ${msg2(e)}`;
      } finally {
        this.setupBusy = false;
        await this.loadAgents();
        cx2.notify();
      }
    });
  }
  // ---- drawing ----
  button(t, id, label, onClick, { primary = false, enabled = true, tip } = {}) {
    return h_flex3().id(id).h(28).px(12).flex_none().items_center().rounded(7).text_size(12.5).when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground)).when(!primary, (el) => el.border_1().border_color(t.border).text_color(t.foreground)).when(enabled, (el) => el.cursor_pointer().on_click((_e, cx) => onClick(cx)).hover((s) => primary ? s.opacity(0.9) : s.bg(t.hover))).when(!enabled, (el) => el.opacity(0.45)).when(Boolean(tip), (el) => el.tooltip(tip)).child(label);
  }
  render() {
    const t = theme();
    return v_flex2().id("dock-notes").size_full().min_h(0).bg(t.background).text_color(t.foreground).child(tabBar(this, t)).child(this.tab === "settings" ? settingsTab(this, t) : div3().flex_1().min_h(0).p(24).text_size(13).text_color(t.dim).child(this.tab === "todo" ? "To-do: coming next." : "Notes: coming next."));
  }
};
function pick(o) {
  return Object.fromEntries(FIELDS.map((k) => [k, o[k]]));
}
export {
  Notes as default
};
