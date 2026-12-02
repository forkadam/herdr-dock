// src/mods/dock-notes/main.js
import { View, div as div5 } from "gpui-kit";
import { h_flex as h_flex5, v_flex as v_flex4, InputState } from "gpui-base";
import { appHome, checking, exec, home, pickFolder, readTextFile, setShared as setShared2, theme, watchFolder, window, writeTextFile } from "herdr";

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
function obsidianOpenUrl(absPath) {
  return "obsidian://open?path=" + encodeURIComponent(absPath);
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
  if (/[\\/]|\.\./.test(String(settings.noteName ?? ""))) return { ok: false, problem: "New note name can't contain folders" };
  const vault = expandHome(vaultRaw, home2);
  const join2 = (rel) => {
    const r = slashPath(rel).replace(/^\.?\/+/, "");
    return r === "" || r === "/" ? vault : vault.replace(/\/$/, "") + "/" + r;
  };
  const todoPath = join2(settings.todoFile);
  return { ok: true, vault, notesDir: join2(settings.notesFolder), todoPath, todoName: todoPath.split("/").pop() };
}

// src/shared/notes/note.js
var pad = (n) => String(n).padStart(2, "0");
function dayOf(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function stamp(date) {
  return `${dayOf(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function noteText({ created, source, repo, branch, body }) {
  const lines = ["---", "type: quick-note", `created: ${created}`, `source: ${source}`];
  if (repo) lines.push(`repo: ${repo}`);
  if (branch) lines.push(`branch: ${branch}`);
  lines.push("tags: [quick-note]", "related_notes: []", "---", "");
  const text = body ?? "";
  return `${lines.join("\n")}
${text === "" || text.endsWith("\n") ? text : `${text}
`}`;
}
function scalar(raw) {
  const v = raw.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) return v.slice(1, -1);
  return v;
}
function value(raw) {
  const v = raw.trim();
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    return inner === "" ? [] : inner.split(",").map(scalar);
  }
  return scalar(v);
}
function parseNote(text) {
  const src = text.replace(/^\uFEFF/, "");
  const lines = src.split("\n");
  if (lines[0].replace(/\r$/, "") !== "---") return { header: null, body: text };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].replace(/\r$/, "") === "---") {
      end = i;
      break;
    }
  }
  if (end < 0) return { header: null, body: text };
  const header = {};
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z0-9_-]+):(.*)$/.exec(line.replace(/\r$/, ""));
    if (m) header[m[1]] = value(m[2]);
  }
  let rest = lines.slice(end + 1);
  if (rest.length > 1 && rest[0].replace(/\r$/, "") === "") rest = rest.slice(1);
  return { header, body: rest.join("\n") };
}
var RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
function safeTitle(title) {
  let t = String(title ?? "").replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim();
  t = Array.from(t).slice(0, 120).join("").replace(/[. ]+$/, "");
  if (t === "") return "Untitled";
  return RESERVED.test(t) ? `_${t}` : t;
}
function noteFileName(pattern, { date, title }) {
  const name = pattern.replace(/\{date\}/g, () => dayOf(date)).replace(/\{title\}/g, () => safeTitle(title));
  return /\.md$/i.test(name) ? name : `${name}.md`;
}
function nextName(name, attempt) {
  if (attempt <= 1) return name;
  const m = /^(.*?)(\.md)?$/i.exec(name);
  return `${m[1]} ${attempt}${m[2] ?? ".md"}`;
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
  "try{const buf=Buffer.alloc(16384);const n=fs.readSync(fd,buf,0,buf.length,0);",
  "const m=/^---\\r?\\n(?:[\\s\\S]*?\\r?\\n)?---(?:\\r?\\n|$)/.exec(buf.toString('utf8',0,n).replace(/^\\uFEFF/,''));",
  "head=m?Array.from(m[0]).slice(0,4096).join(''):''}finally{fs.closeSync(fd)}",
  "files.push({name:e.name,mtimeMs:st.mtimeMs,size:st.size,head});",
  "}catch{}",
  "}",
  "console.log(JSON.stringify({ok:true,files}));",
  "}catch(e){",
  "console.log(JSON.stringify(e&&e.code==='ENOENT'?{ok:false,missing:true}:{ok:false,missing:false,error:String(e&&e.message||e)}));",
  "}"
].join("");
var MAX_NOTE_BYTES = 1048576;
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var pad2 = (n) => String(n).padStart(2, "0");
function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
function whenText(ms, now) {
  const d = new Date(ms);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const today = startOfDay(now);
  const day = startOfDay(d);
  if (day === today) return `today ${time}`;
  if (day === startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return `yesterday ${time}`;
  const date = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? date : `${date}, ${d.getFullYear()}`;
}
function parseListing(stdout, { todoName, now }) {
  let data;
  try {
    data = JSON.parse(String(stdout ?? "").trim().split("\n").pop());
  } catch {
    return { ok: false, missing: false, error: "couldn't read the folder listing" };
  }
  if (!data || data.ok !== true || !Array.isArray(data.files)) {
    return data?.error ? { ok: false, missing: Boolean(data.missing), error: String(data.error) } : { ok: false, missing: Boolean(data?.missing) };
  }
  const notes = [];
  for (const f of data.files) {
    if (f.name === todoName) continue;
    const { header } = parseNote(String(f.head ?? ""));
    const created = header?.created ? Date.parse(header.created) : NaN;
    const createdMs = Number.isNaN(created) ? f.mtimeMs : created;
    const source = header?.source === "me" || header?.source === "agent" ? header.source : null;
    notes.push({
      name: f.name,
      title: f.name.replace(/\.md$/i, "").replace(/^\d{4}-\d{2}-\d{2} /, ""),
      createdMs,
      when: whenText(createdMs, now),
      source,
      repo: header?.repo ? String(header.repo) : null,
      tooBig: f.size > MAX_NOTE_BYTES
    });
  }
  notes.sort((a, b) => b.createdMs - a.createdMs);
  return { ok: true, notes };
}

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
var msg = (e) => String(e?.message ?? e);
var join = (dir, name) => dir.replace(/\/+$/, "") + "/" + name;
var parentOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
function isStale(e, path) {
  let text = msg(e);
  const p = String(path ?? "");
  for (const x of [p, parentOf(p)]) {
    if (x === "") continue;
    text = text.split(x).join("").split(x.replace(/\//g, "\\")).join("");
  }
  return /stale/i.test(text);
}
async function ensureFolder(io, dir) {
  try {
    const r = await io.exec("node", ["-e", NODE_MKDIR, dir]);
    return r.code === 0 ? null : (r.stderr || `node exit ${r.code}`).trim();
  } catch (e) {
    return `couldn't run node: ${msg(e)}`;
  }
}
async function runJson(io, script, args) {
  try {
    const r = await io.exec("node", ["-e", script, ...args]);
    if (r.code !== 0) return { ok: false, error: (r.stderr || `node exit ${r.code}`).trim() };
    const line = String(r.stdout ?? "").trim().split("\n").pop();
    return JSON.parse(line);
  } catch (e) {
    return { ok: false, error: `couldn't run node: ${msg(e)}` };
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
    if (isStale(e, path)) throw e;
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
    if (isStale(e, paths.settingsPath)) return { ok: false, stale: true, error: "notes.json changed on disk meanwhile; reopen Settings and save again" };
    return { ok: false, error: `couldn't save: ${msg(e)}` };
  }
}
async function listNotes(io, notesDir, todoName) {
  const r = await io.exec("node", ["-e", NODE_LIST, notesDir]).catch((e) => ({ code: 1, stdout: "", stderr: msg(e) }));
  if (r.code !== 0) return { ok: false, missing: false, error: (r.stderr || `node exit ${r.code}`).trim() };
  return parseListing(r.stdout, { todoName, now: /* @__PURE__ */ new Date() });
}
async function createNote(io, { notesDir, pattern, title, body, source, repo, branch, now }) {
  const name = noteFileName(pattern, { date: now, title });
  const text = noteText({ created: stamp(now), source, repo, branch, body });
  let madeFolder = false;
  for (let attempt = 1; attempt <= 50; ) {
    const candidate = nextName(name, attempt);
    const path = join(notesDir, candidate);
    try {
      await io.writeTextFile(path, text, null);
      return { ok: true, path, name: candidate };
    } catch (e) {
      if (isStale(e, path)) {
        attempt++;
        continue;
      }
      if (madeFolder) return { ok: false, error: `couldn't save the note: ${msg(e)}` };
      madeFolder = true;
      const err = await ensureFolder(io, notesDir);
      if (err) return { ok: false, error: `couldn't create ${notesDir}: ${err}` };
    }
  }
  return { ok: false, error: "couldn't find a free file name" };
}
async function saveNote(io, path, text, expected) {
  try {
    await io.writeTextFile(path, text, expected);
    return { ok: true };
  } catch (e) {
    if (!isStale(e, path)) return { ok: false, error: `couldn't save the note: ${msg(e)}` };
    const diskText = await io.readTextFile(path).catch(() => null);
    return { ok: false, stale: true, diskText };
  }
}
async function trashNote(io, vault, path) {
  const r = await runJson(io, NODE_TRASH, [vault, path]);
  return r.ok === true ? { ok: true, to: r.to } : { ok: false, error: r.error || "couldn't move the note to the trash" };
}
async function updateTodoFile(io, todoPath, change) {
  let lastError = "That to-do changed in another app";
  let neverThere = true;
  for (let round = 0; round < 2; round++) {
    let readError = null;
    const raw = await io.readTextFile(todoPath).catch((e) => {
      readError = e;
      return null;
    });
    if (readError) return { ok: false, error: `couldn't read the to-do file: ${msg(readError)}` };
    if (raw !== null) neverThere = false;
    const next = change(raw ?? "");
    if (next === null) return { ok: false, gone: true, error: "That to-do changed in another app" };
    if (raw !== null && next === raw) return { ok: true, text: next };
    try {
      await io.writeTextFile(todoPath, next, raw);
      return { ok: true, text: next };
    } catch (e) {
      if (!isStale(e, todoPath)) return { ok: false, error: `couldn't save the to-do file: ${msg(e)}` };
      lastError = "The to-do file kept changing; try again";
    }
  }
  if (neverThere) return { ok: false, error: `Couldn't create ${todoPath}: something is already there (a broken link or a folder?)` };
  return { ok: false, error: lastError };
}

// src/shared/notes/todo.js
var TASK = /^\s*[-*] \[( |x|X)\] /;
var BOX = /^(\s*[-*] \[)[ xX](\] )/;
var AGENT_TAG = / #agent$/;
function splitLines(text) {
  const out = [];
  const re = /([^\n]*?)(\r?\n|$)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === "") break;
    out.push({ body: m[1], eol: m[2] });
  }
  return out;
}
function parseLine(body, line) {
  const m = TASK.exec(body);
  if (!m) return null;
  const rest = body.slice(m[0].length);
  const agent = AGENT_TAG.test(rest);
  return { line, done: m[1] !== " ", text: agent ? rest.replace(AGENT_TAG, "") : rest, agent, raw: body };
}
function parseTodos(text) {
  const items = [];
  splitLines(text).forEach((l, i) => {
    const item = parseLine(l.body, i);
    if (item) items.push(item);
  });
  return items;
}
function toggleTodo(fileText, item, done) {
  const lines = splitLines(fileText);
  const at = lines.findIndex((l) => l.body === item.raw && TASK.test(l.body));
  if (at < 0) return null;
  lines[at].body = lines[at].body.replace(BOX, `$1${done ? "x" : " "}$2`);
  return lines.map((l) => l.body + l.eol).join("");
}
function addTodo(fileText, text, { agent } = {}) {
  const eol = fileText.includes("\r\n") ? "\r\n" : "\n";
  const clean = String(text).replace(/\r\n|\r|\n/g, " ");
  const lead = fileText === "" || /\n$/.test(fileText) ? "" : eol;
  return `${fileText}${lead}- [ ] ${clean}${agent ? " #agent" : ""}${eol}`;
}
function clearDone(fileText) {
  return splitLines(fileText).filter((l) => {
    const m = TASK.exec(l.body);
    return !(m && m[1] !== " ");
  }).map((l) => l.body + l.eol).join("");
}
function openCount(fileText) {
  return parseTodos(fileText).filter((t) => !t.done).length;
}

// src/mods/_page.js
import { setShared, shared } from "herdr";

// src/shared/panel.js
var PAGE_KEY = "dock.page.active";

// src/mods/_page.js
var pageShown = (myMod) => shared(PAGE_KEY) === myMod;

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

// src/mods/dock-notes/notes-tab.js
import { div as div3 } from "gpui-kit";
import { h_flex as h_flex3, v_flex as v_flex2, Input as Input2, Editor, EditorState, TextView } from "gpui-base";
var WARN2 = "#d29922";
var MAX_ROWS = 500;
var makeNoteEditor = (text) => EditorState.new({ language: "markdown", value: text, soft_wrap: true, line_numbers: false, folding: false });
var noteEditorElement = (state, t) => Editor.new(state).flex_1().min_h(0).w_full().bg(t.background).text_size(13);
function noteTag(row) {
  if (row.source === "me") return "me";
  if (row.source === "agent") return row.repo ? `agent \xB7 ${row.repo}` : "agent";
  return null;
}
function sourceLine(header) {
  return [header.source, header.repo, header.branch, header.created].filter((x) => typeof x === "string" && x !== "").join(" \xB7 ");
}
var dim = (t, text) => div3().text_size(12.5).text_color(t.dim).child(text);
function noteRow(page, t, row, i) {
  const on = page.selected === row.name;
  const tag = noteTag(row);
  return v_flex2().id(`notes-row-${i}`).flex_none().px(10).py(7).gap(3).rounded(7).cursor_pointer().when(on, (el) => el.bg(t.raised ?? t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).on_click((_e, cx) => page.run(cx, (cx2) => page.openNote(row.name, cx2))).child(div3().text_size(12.8).truncate().child(row.title)).child(h_flex3().gap(6).items_center().text_size(11).text_color(t.dim).child(div3().flex_none().child(row.when)).when(Boolean(tag), (el) => el.child(div3().min_w(0).truncate().px(5).rounded(4).border_1().border_color(t.border).child(tag))));
}
function listProblem(page, t) {
  const r = page.resolved;
  const text = !r.ok ? r.problem : page.listing?.missing ? `Folder not found: ${r.notesDir}` : page.listing ? `Couldn't list the notes: ${page.listing.error ?? "unknown error"}` : null;
  if (!text) return null;
  return v_flex2().p(10).gap(8).child(div3().text_size(12.5).text_color(WARN2).child(text)).child(h_flex3().child(page.button(t, "notes-go-settings", "Settings", (cx) => page.showTab("settings", cx))));
}
function listColumn(page, t) {
  const problem = listProblem(page, t);
  const rows = page.notes.slice(0, MAX_ROWS);
  return v_flex2().id("notes-list-column").w(280).flex_none().min_h(0).border_r(1).border_color(t.border).child(v_flex2().flex_none().p(10).gap(4).border_b(1).border_color(t.border).child(Input2.new(page.captureInput).h(32).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground)).when(Boolean(page.captureMessage), (el) => el.child(div3().text_size(11.5).text_color(t.blocked).child(page.captureMessage)))).child(v_flex2().id("notes-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(2).when(Boolean(problem), (el) => el.child(problem)).when(!problem && page.notes.length === 0, (el) => el.child(div3().p(10).child(dim(t, "No notes yet. Type a title above and press Enter.")))).children(rows.map((row, i) => noteRow(page, t, row, i))).when(page.notes.length > MAX_ROWS, (el) => el.child(div3().p(10).child(dim(t, `${page.notes.length - MAX_ROWS} older notes not shown; Obsidian has them all.`)))));
}
function modeButton(page, t, mode, label) {
  const on = page.mode === mode;
  return h_flex3().id(`notes-mode-${mode}`).h(26).px(10).items_center().rounded(6).text_size(12.5).cursor_pointer().when(on, (el) => el.bg(t.raised ?? t.selected).text_color(t.foreground)).when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover))).on_click((_e, cx) => page.setMode(mode, cx)).child(label);
}
function toolbar(page, t) {
  const note = page.note;
  const title = page.notes.find((n) => n.name === page.selected)?.title ?? page.selected.replace(/\.md$/i, "");
  return h_flex3().flex_none().h(44).px(14).gap(8).items_center().border_b(1).border_color(t.border).child(div3().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(title)).when(Boolean(page.writing), (el) => el.child(div3().flex_none().text_size(11.5).text_color(t.dim).child("Saving\u2026"))).when(Boolean(note && !note.tooBig && !note.readOnly), (el) => el.child(h_flex3().flex_none().gap(2).p(2).rounded(8).border_1().border_color(t.border).child(modeButton(page, t, "edit", "Edit")).child(modeButton(page, t, "preview", "Preview")))).when(Boolean(note) && page.vaults.length > 0, (el) => el.child(page.button(t, "notes-open-obsidian", "Open in Obsidian", (cx) => page.run(cx, (cx2) => page.openInObsidian(cx2))))).when(Boolean(note), (el) => el.child(page.button(t, "notes-delete", "Delete", (cx) => {
    page.confirmDelete = true;
    cx.notify();
  })));
}
function bar(t, id, text, buttons) {
  return h_flex3().id(id).flex_none().px(14).py(8).gap(8).items_center().border_b(1).border_color(WARN2).child(div3().flex_1().min_w(0).text_size(12.5).text_color(WARN2).child(text)).children(buttons);
}
function deleteBar(page, t) {
  return bar(t, "notes-delete-bar", "Move to the vault's .trash?", [
    page.button(t, "notes-delete-confirm", "Delete", (cx) => page.run(cx, (cx2) => page.deleteNote(cx2)), { primary: true }),
    page.button(t, "notes-delete-cancel", "Cancel", (cx) => {
      page.confirmDelete = false;
      cx.notify();
    })
  ]);
}
function conflictBar(page, t) {
  if (page.conflict.tooBig) {
    return bar(t, "notes-conflict", "Now too large to edit here (changed in another app); your typing can't be saved here, so copy it first", [
      page.button(t, "notes-use-theirs", "Use theirs", (cx) => page.run(cx, (cx2) => page.useTheirs(cx2)))
    ]);
  }
  const gone = page.conflict.diskText === null;
  return bar(t, "notes-conflict", gone ? "Deleted or moved in another app" : "Changed in another app", [
    page.button(t, "notes-use-theirs", gone ? "Discard" : "Use theirs", (cx) => page.run(cx, (cx2) => page.useTheirs(cx2))),
    page.button(t, "notes-keep-mine", gone ? "Keep mine (save it again)" : "Keep mine", (cx) => page.run(cx, (cx2) => page.keepMine(cx2)), { primary: true })
  ]);
}
function preview(page, t) {
  const { header, body } = parseNote(page.previewText);
  const line = header ? sourceLine(header) : "";
  return v_flex2().id("notes-preview").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14).gap(10).when(line !== "", (el) => el.child(div3().text_size(11.5).text_color(t.dim).child(line))).child(TextView.markdown("notes-preview-body", body).selectable(true));
}
function noteBody(page, t) {
  const note = page.note;
  if (!note) return div3().p(18).child(dim(t, "Opening\u2026"));
  if (note.readOnly) return v_flex2().p(18).gap(10).child(dim(t, note.readOnly));
  if (note.tooBig && !page.editor) return v_flex2().p(18).gap(10).child(dim(t, "Too large to edit here; Open in Obsidian"));
  if (page.mode === "preview" && !note.tooBig) return preview(page, t);
  return page.editor ? noteEditorElement(page.editor, t) : div3();
}
function notePane(page, t) {
  const messages = [page.saveError, page.noteMessage].filter(Boolean);
  const pane = v_flex2().id("notes-note").flex_1().min_w(0).min_h(0);
  if (!page.selected) {
    return pane.p(24).gap(8).children(messages.map((m) => div3().text_size(12.5).text_color(t.blocked).child(m))).child(dim(t, page.notes.length ? "Pick a note, or type a title on the left and press Enter." : "Type a title on the left and press Enter to start a note."));
  }
  return pane.child(toolbar(page, t)).when(page.confirmDelete, (el) => el.child(deleteBar(page, t))).when(Boolean(page.conflict), (el) => el.child(conflictBar(page, t))).children(messages.map((m) => div3().flex_none().px(14).py(6).text_size(12.5).text_color(t.blocked).child(m))).child(noteBody(page, t));
}
function notesTab(page, t) {
  return div3().id("notes-notes").flex().flex_row().flex_1().min_h(0).min_w(0).child(listColumn(page, t)).child(notePane(page, t));
}

// src/mods/dock-notes/todo-tab.js
import { div as div4 } from "gpui-kit";
import { h_flex as h_flex4, v_flex as v_flex3, Input as Input3 } from "gpui-base";
var WARN3 = "#d29922";
function todoRow(page, t, item, i) {
  return h_flex4().id(`todo-row-${i}`).flex_none().px(10).py(7).gap(10).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).when(item.done, (el) => el.opacity(0.5)).on_click((_e, cx) => page.run(cx, (cx2) => page.toggle(item, cx2))).child(h_flex4().id(`todo-box-${i}`).w(16).h(16).flex_none().items_center().justify_center().rounded(4).border_1().border_color(t.muted).when(item.done, (el) => el.bg(t.solid).text_color(t.solid_foreground).text_size(11).child("\u2713"))).child(div4().flex_1().min_w(0).text_size(13).child(item.text)).when(item.agent, (el) => el.child(div4().flex_none().px(5).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.dim).child("agent")));
}
function todoTab(page, t) {
  const r = page.resolved;
  const open = page.todos.filter((x) => !x.done);
  const done = page.todos.filter((x) => x.done);
  const rows = [...open, ...done];
  const header = v_flex3().flex_none().p(12).gap(6).border_b(1).border_color(t.border).child(Input3.new(page.todoInput).h(32).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground)).when(Boolean(page.todoMessage), (el) => el.child(div4().text_size(11.5).text_color(t.blocked).child(page.todoMessage)));
  if (!r.ok) {
    return v_flex3().id("todo-tab").flex_1().min_h(0).min_w(0).p(24).gap(8).child(div4().text_size(12.5).text_color(WARN3).child(r.problem)).child(h_flex4().child(page.button(t, "todo-go-settings", "Settings", (cx) => page.showTab("settings", cx))));
  }
  return v_flex3().id("todo-tab").flex_1().min_h(0).min_w(0).child(header).child(v_flex3().id("todo-list").flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(2).when(page.todoLoaded && rows.length === 0, (el) => el.child(div4().p(10).text_size(12.5).text_color(t.dim).child("Nothing to do. Type one above and press Enter."))).children(rows.map((item, i) => todoRow(page, t, item, i))).when(done.length > 0, (el) => el.child(h_flex4().flex_none().p(8).child(page.button(t, "todo-clear-done", "Clear done", (cx) => page.run(cx, (cx2) => page.clearDoneItems(cx2)))))));
}

// src/mods/dock-notes/main.js
var MOD = "dock-notes";
var TICK_MS = 3e4;
var REFRESH_MS = 6e4;
var GONE_MS = 5e3;
var BADGE_KEY = `dock.page.badge.${MOD}`;
var AUTOSAVE_MS = 1e3;
var SHOWN_MS = 500;
var FIELDS = ["vault", "notesFolder", "todoFile", "noteName"];
var TEXT_FIELDS = ["notesFolder", "todoFile", "noteName"];
var msg2 = (e) => String(e?.message ?? e);
var trimSlash = (p) => p.replace(/\/+$/, "");
var joinPath = (dir, name) => `${trimSlash(dir)}/${name}`;
var parentOf2 = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
var MAX_NOTE_BYTES2 = 1048576;
var CUT_MARGIN = 4;
var CUT_BYTES = MAX_NOTE_BYTES2 - CUT_MARGIN;
function tooBigText(text) {
  if (typeof text !== "string" || text.length * 3 < CUT_BYTES) return false;
  let n = 0;
  for (let i = 0; i < text.length && n < CUT_BYTES; i++) {
    const c = text.charCodeAt(i);
    if (c < 128) n += 1;
    else if (c < 2048) n += 2;
    else if (c >= 55296 && c <= 56319 && (text.charCodeAt(i + 1) & 64512) === 56320) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n >= CUT_BYTES;
}
var editable = (note) => Boolean(note && !note.tooBig && !note.readOnly);
var lf = (text) => text.replace(/\r\n?/g, "\n");
var sameText = (a, b) => a === b || typeof a === "string" && typeof b === "string" && lf(a) === lf(b);
var eolOf = (disk) => typeof disk !== "string" ? "\n" : disk.includes("\r\n") ? "\r\n" : disk.includes("\r") && !disk.includes("\n") ? "\r" : "\n";
var toEol = (text, disk) => lf(text).replace(/\n/g, eolOf(disk));
var EDITOR_FAILED = "This editor didn't load the note's text; opened read-only \u2014 Open in Obsidian";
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
    this.notes = [];
    this.listing = null;
    this.selected = null;
    this.note = null;
    this.editor = null;
    this.mode = "edit";
    this.previewText = "";
    this.conflict = null;
    this.confirmDelete = false;
    this.noteMessage = null;
    this.saveError = null;
    this.captureMessage = null;
    this.writing = null;
    this.saveTimer = null;
    this.openSeq = 0;
    this.shown = false;
    this.todos = [];
    this.todoLoaded = false;
    this.todoMessage = null;
    this.watchGen = 0;
    this.watches = [];
    this.watchKey = "";
    this.inputs = {};
    for (const key of TEXT_FIELDS) {
      this.inputs[key] = InputState.new({ placeholder: NOTES_DEFAULTS[key] });
      this.inputs[key].on("change", (_e, cx2) => this.setField(key, this.inputs[key].value(), cx2));
    }
    this.captureInput = InputState.new({ placeholder: "New note: a title, then Enter" });
    this.captureInput.on("submit", (_e, cx2) => {
      const title = this.captureInput.value();
      this.run(cx2, (cx3) => this.capture(title, cx3));
    });
    this.todoInput = InputState.new({ placeholder: "New to-do, then Enter" });
    this.todoInput.on("submit", (_e, cx2) => {
      const text = this.todoInput.value();
      this.run(cx2, (cx3) => this.addTodoItem(text, cx3));
    });
    if (checking()) return;
    cx.spawn(async (cx2) => {
      await this.load(cx2);
      cx2.notify();
    });
    cx.timer.every(TICK_MS, (cx2) => cx2.spawn(async (cx3) => this.reloadSettings(cx3)));
    cx.timer.every(SHOWN_MS, (cx2) => this.watchShown(cx2));
    cx.timer.every(REFRESH_MS, (cx2) => this.run(cx2, (cx3) => this.reload(cx3)));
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
    cx.spawn(async (cx2) => {
      try {
        await f(cx2);
      } catch (e) {
        console.log(`dock-notes: ${msg2(e)}`);
        this.showError(msg2(e), tab);
      }
      cx2.notify();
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
    if (!this.shown && shown) this.run(cx, (cx2) => this.reload(cx2));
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
  setField(key, value2, cx) {
    if (!FIELDS.includes(key)) return;
    this.draft[key] = value2;
    if (TEXT_FIELDS.includes(key) && this.inputs[key].value() !== value2) this.inputs[key].set_value(value2);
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
    cx.spawn(async () => {
      await exec(c.command, c.args).catch(() => null);
    });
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
    cx.spawn(async (cx2) => {
      const before = statusOf(this.agents);
      let said = null;
      try {
        const script = `${slashPath(appHome())}/mods/dock-notes/herdr-notes-setup.mjs`;
        const r = await exec("node", remove ? [script, "--remove"] : [script], { timeout: 3e4 });
        if (r.code !== 0) this.agentsMessage = (r.stderr || r.stdout || `exit ${r.code}`).trim();
        else if (!remove) said = (r.stdout || r.stderr).trim();
      } catch (e) {
        this.agentsMessage = `couldn't run node: ${msg2(e)}`;
      } finally {
        this.setupBusy = false;
        await this.loadAgents();
        const reasons = (said ?? "").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("wrote skill ")).join("\n");
        if (reasons && statusOf(this.agents) === before) this.agentsMessage = reasons;
        cx2.notify();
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
    const todoName = parentOf2(r.todoPath) === trimSlash(r.notesDir) ? r.todoName : null;
    const l = await listNotes(this.io(), r.notesDir, todoName);
    if (this.resolved !== r) return;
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
    try {
      text = await this.io().readTextFile(note.path);
    } catch {
      return;
    }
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
      else {
        note.disk = text;
        this.setEditorText(text);
      }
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
    const editor = makeNoteEditor(text);
    if (!sameText(editor.value(), text)) {
      editor.release?.();
      this.note = { name, path, tooBig: false, readOnly: EDITOR_FAILED, disk: null };
      return;
    }
    this.note = { name, path, tooBig: false, readOnly: null, disk: text };
    this.editor = editor;
    this.editor.on("change", (_e, cx2) => this.edited(cx2));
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
    const c = await createNote(this.io(), { notesDir: r.notesDir, pattern: this.settings.noteName, title: t, body: "", source: "me", now: /* @__PURE__ */ new Date() });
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
    this.saveTimer = cx.timer.after(AUTOSAVE_MS, (cx2) => {
      this.saveTimer = null;
      this.run(cx2, () => this.flush());
    });
  }
  // Saves the open note's typing now. One write at a time: typing that arrives during a write is written after it,
  // expecting what it wrote. Nothing is written for a tooBig or readOnly note, while the conflict bar is up, or again after a
  // failed write until the next call.
  async flush() {
    this.saveTimer?.cancel();
    this.saveTimer = null;
    for (; ; ) {
      while (this.writing) await this.writing;
      const note = this.note;
      if (!editable(note) || !this.editor || this.conflict) return;
      const text = this.editor.value();
      if (sameText(text, note.disk)) return;
      const write = this.writeNote(note, text);
      this.writing = write;
      let ok = false;
      try {
        ok = await write;
      } finally {
        this.writing = null;
      }
      if (!ok) return;
    }
  }
  // -> true when written. A stale write (changed or gone on disk) takes the disk text when nothing is unsaved against
  // it, else raises the conflict bar with the typing kept; a gone note (diskText null) always raises it.
  async writeNote(note, text) {
    if (!editable(note)) return false;
    const out = toEol(text, note.disk);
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
    if (r.diskText === null) this.conflict = { diskText: null };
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
    const r = await io.exec(c.command, c.args).catch((e) => ({ code: 1, stderr: msg2(e) }));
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
    try {
      text = await this.io().readTextFile(r.todoPath);
    } catch (e) {
      if (this.resolved === r) this.todoMessage = `couldn't read the to-do file: ${msg2(e)}`;
      return;
    }
    if (this.resolved !== r) return;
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
    setShared2(BADGE_KEY, n || null);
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
      cx.timer.after(GONE_MS, (cx2) => {
        this.todoMessage = null;
        this.run(cx2, () => this.reloadTodos());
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
    for (const w of this.watches) {
      try {
        w.cancel();
      } catch {
      }
    }
    this.watches = [];
    this.watchKey = "";
  }
  // The notes folder, and the to-do file's folder when that is elsewhere; restarted only when they change. cx is the
  // caller's (none: nothing is armed). A failure to arm is logged and never stops the listing; the next reload retries.
  syncWatching(cx) {
    const r = this.resolved;
    const dirs = r.ok ? [.../* @__PURE__ */ new Set([trimSlash(r.notesDir), parentOf2(r.todoPath)])] : [];
    const key = dirs.join("\n");
    if (!cx || key === this.watchKey) return;
    try {
      this.stopWatching();
      this.watchKey = key;
      const gen = this.watchGen;
      for (const dir of dirs) cx.spawn(async (cx2) => this.watchLoop(dir, gen, cx2));
    } catch (e) {
      console.log(`dock-notes: couldn't watch the notes folder: ${msg2(e)}`);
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
        try {
          changed = await w;
        } finally {
          this.watches = this.watches.filter((x) => x !== w);
        }
      } catch {
        this.watchEnded(gen);
        return;
      }
      if (gen !== this.watchGen) return;
      if (!Array.isArray(changed) || changed.length === 0) {
        this.watchEnded(gen);
        return;
      }
      await this.reload(cx);
      cx.notify();
    }
  }
  // ---- drawing ----
  button(t, id, label, onClick, { primary = false, enabled = true, tip } = {}) {
    return h_flex5().id(id).h(28).px(12).flex_none().items_center().rounded(7).text_size(12.5).when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground)).when(!primary, (el) => el.border_1().border_color(t.border).text_color(t.foreground)).when(enabled, (el) => el.cursor_pointer().on_click((_e, cx) => onClick(cx)).hover((s) => primary ? s.opacity(0.9) : s.bg(t.hover))).when(!enabled, (el) => el.opacity(0.45)).when(Boolean(tip), (el) => el.tooltip(tip)).child(label);
  }
  render() {
    const t = theme();
    return v_flex4().id("dock-notes").size_full().min_h(0).bg(t.background).text_color(t.foreground).child(tabBar(this, t)).child(this.tab === "settings" ? settingsTab(this, t) : this.tab === "notes" ? notesTab(this, t) : todoTab(this, t));
  }
};
function pick(o) {
  return Object.fromEntries(FIELDS.map((k) => [k, o[k]]));
}
function statusOf(agents) {
  return agents.map((a) => `${a.name}:${a.installed}:${a.other}`).join("\n");
}
export {
  Notes as default
};
