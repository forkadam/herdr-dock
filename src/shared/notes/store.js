// The Notes page's and the agent command's store, with the file calls handed in (no host or Node imports):
// io = { appHome, home, platform, readTextFile, writeTextFile(path, text, expected), exec }. writeTextFile replaces a
// file only if it still holds `expected` (null: it must not exist yet), rejecting with /stale/i otherwise (see isStale),
// and may not create folders, so folders are made and notes moved with node (`node -e SCRIPT args…`, one JSON line out).
import { formatNotesSettings, notesPaths, parseNotesSettings, resolveNotes } from "./settings.js";
import { NODE_LIST, parseListing } from "./listing.js";
import { nextName, noteFileName, noteText, stamp } from "./note.js";

const NODE_MKDIR = "const fs=require('fs');fs.mkdirSync(process.argv[1],{recursive:true})";
export const NODE_TRASH = [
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
  "}catch(e){out({ok:false,error:String(e&&e.message||e)})}",
].join("");

const msg = (e) => String(e?.message ?? e);
const join = (dir, name) => dir.replace(/\/+$/, "") + "/" + name;
const parentOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));

// Whether a failed write of `path` was refused as stale. The file's path and its folder's (slash and backslash forms)
// are taken out of the message first, so a note or folder named "Stale …" isn't mistaken for one.
export function isStale(e, path) {
  let text = msg(e);
  const p = String(path ?? "");
  for (const x of [p, parentOf(p)]) {
    if (x === "") continue;
    text = text.split(x).join("").split(x.replace(/\//g, "\\")).join("");
  }
  return /stale/i.test(text);
}

// -> error text, or null when the folder exists now
export async function ensureFolder(io, dir) {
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

// -> { settings, settingsText (null: no file), problem (null, or why the file was ignored) }
export async function loadNotesSettings(io) {
  const settingsText = await io.readTextFile(notesPaths(io.appHome).settingsPath).catch(() => null);
  const parsed = parseNotesSettings(settingsText);
  return {
    settings: parsed.settings,
    settingsText,
    problem: parsed.ok ? null : `herdr-dock/notes.json: ${parsed.error}; the page works from the defaults`,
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

// Saves the settings file (herdr-dock/ made if needed) after making the notes folder and the to-do file's folder.
// `expectedText`: the text it was loaded from (null: no file yet), so an edit made elsewhere isn't overwritten.
export async function saveNotesSettings(io, settings, expectedText) {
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

export async function listNotes(io, notesDir, todoName) {
  const r = await io.exec("node", ["-e", NODE_LIST, notesDir]).catch((e) => ({ code: 1, stdout: "", stderr: msg(e) }));
  if (r.code !== 0) return { ok: false, missing: false, error: (r.stderr || `node exit ${r.code}`).trim() };
  return parseListing(r.stdout, { todoName, now: new Date() });
}

// New note, never replacing a file: a taken name gets " 2", " 3" … (up to 50).
export async function createNote(io, { notesDir, pattern, title, body, source, repo, branch, now }) {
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
      if (isStale(e, path)) { attempt++; continue; }
      if (madeFolder) return { ok: false, error: `couldn't save the note: ${msg(e)}` };
      madeFolder = true;
      const err = await ensureFolder(io, notesDir);
      if (err) return { ok: false, error: `couldn't create ${notesDir}: ${err}` };
    }
  }
  return { ok: false, error: "couldn't find a free file name" };
}

export async function saveNote(io, path, text, expected) {
  try {
    await io.writeTextFile(path, text, expected);
    return { ok: true };
  } catch (e) {
    if (!isStale(e, path)) return { ok: false, error: `couldn't save the note: ${msg(e)}` };
    const diskText = await io.readTextFile(path).catch(() => null);
    return { ok: false, stale: true, diskText };
  }
}

export async function trashNote(io, vault, path) {
  const r = await runJson(io, NODE_TRASH, [vault, path]);
  return r.ok === true ? { ok: true, to: r.to } : { ok: false, error: r.error || "couldn't move the note to the trash" };
}

// Reads the to-do file (missing: ""), applies change(text) and writes it back; one re-read and re-apply after a stale
// write. change -> null means the line is gone. A file that can't be read is never written.
export async function updateTodoFile(io, todoPath, change) {
  let lastError = "That to-do changed in another app";
  let neverThere = true; // every read found no file, yet creating it was refused: something else is at the path
  for (let round = 0; round < 2; round++) {
    let readError = null; // a missing file reads as null; a throw is a file that is there but can't be read
    const raw = await io.readTextFile(todoPath).catch((e) => { readError = e; return null; });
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
