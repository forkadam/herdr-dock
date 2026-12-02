// src/app/notes.js
import { chmodSync, lstatSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join as join2, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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

// src/shared/notes/settings.js
var NOTES_DEFAULTS = {
  v: 1,
  vault: "",
  notesFolder: "Quick Notes",
  todoFile: "Quick Notes/To-do.md",
  noteName: "{date} {title}.md"
};
function notesPaths(appHome) {
  const dir = slashPath(appHome) + "/herdr-dock";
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
function expandHome(p, home) {
  const s = slashPath(p);
  if (s === "~") return slashPath(home);
  if (s.startsWith("~/")) return slashPath(home) + s.slice(1);
  return s;
}
function insideVault(rel) {
  if (isAbsolutePath(rel)) return false;
  return !String(rel).replace(/\\/g, "/").split("/").includes("..");
}
function resolveNotes(settings, home) {
  const vaultRaw = String(settings.vault ?? "").trim();
  if (vaultRaw === "") return { ok: false, problem: "Choose a folder in Settings" };
  for (const key of ["notesFolder", "todoFile"]) {
    if (!insideVault(settings[key] ?? "")) return { ok: false, problem: `${key} must be inside the vault` };
  }
  if (/[\\/]|\.\./.test(String(settings.noteName ?? ""))) return { ok: false, problem: "New note name can't contain folders" };
  const vault = expandHome(vaultRaw, home);
  const join3 = (rel) => {
    const r = slashPath(rel).replace(/^\.?\/+/, "");
    return r === "" || r === "/" ? vault : vault.replace(/\/$/, "") + "/" + r;
  };
  const todoPath = join3(settings.todoFile);
  return { ok: true, vault, notesDir: join3(settings.notesFolder), todoPath, todoName: todoPath.split("/").pop() };
}

// src/shared/notes/todo.js
function addTodo(fileText, text, { agent } = {}) {
  const eol = fileText.includes("\r\n") ? "\r\n" : "\n";
  const clean = String(text).replace(/\r\n|\r|\n/g, " ");
  const lead = fileText === "" || /\n$/.test(fileText) ? "" : eol;
  return `${fileText}${lead}- [ ] ${clean}${agent ? " #agent" : ""}${eol}`;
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
async function loadNotesSettings(io) {
  const settingsText = await io.readTextFile(notesPaths(io.appHome).settingsPath).catch(() => null);
  const parsed = parseNotesSettings(settingsText);
  return {
    settings: parsed.settings,
    settingsText,
    problem: parsed.ok ? null : `herdr-dock/notes.json: ${parsed.error}; the page works from the defaults`
  };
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

// src/app/notes.js
var USAGE = `usage:
  notes add "<title>"   save a new note (the body is read from stdin when it is piped)
  notes todo "<text>"   add a to-do
  notes where           show the notes folder and the to-do file`;
var NOT_SET_UP = "Notes isn't set up: open the Notes page \u2192 Settings";
var REFUSED = /\b(EACCES|EPERM|EROFS)\b/;
var parentOf2 = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
var PLATFORMS = { darwin: "macos", win32: "windows" };
function resolveLink(path) {
  try {
    return realpathSync(path);
  } catch {
    return realpathSync.native(path);
  }
}
var isLink = (path) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};
function nodeIo({ appHome, home, platform, realpath = resolveLink }) {
  return {
    appHome,
    home,
    platform,
    async readTextFile(path) {
      try {
        return readFileSync(path, "utf8");
      } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
      }
    },
    async writeTextFile(path, text, expected) {
      if (expected === null) {
        try {
          writeFileSync(path, text, { flag: "wx" });
        } catch (e) {
          if (e.code === "EEXIST") throw new Error("stale");
          throw e;
        }
        return;
      }
      let current = null;
      try {
        current = readFileSync(path, "utf8");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      if (current !== expected) throw new Error("stale");
      let target = path;
      try {
        target = realpath(path);
      } catch {
        if (isLink(path)) throw new Error(`couldn't follow the link ${path}`);
      }
      const tmp = join2(dirname(target), `.${basename(target)}.${process.pid}.${Date.now()}.tmp`);
      try {
        writeFileSync(tmp, text, { flag: "wx" });
        try {
          chmodSync(tmp, statSync(target).mode & 4095);
        } catch {
        }
        renameSync(tmp, target);
      } catch (e) {
        try {
          unlinkSync(tmp);
        } catch {
        }
        if (typeof e?.message === "string") e.message = e.message.split(tmp).join(path).split(target).join(path);
        throw e;
      }
    },
    async exec(cmd, args) {
      const r = spawnSync(cmd === "node" ? process.execPath : cmd, args, { encoding: "utf8", windowsHide: true });
      if (r.error) throw r.error;
      return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    }
  };
}
var appHomeOf = (scriptUrl) => resolve(dirname(fileURLToPath(scriptUrl)), "..", "..");
function git(cwd, args) {
  try {
    const out = execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || void 0;
  } catch {
    return void 0;
  }
}
function readStdin() {
  if (process.stdin.isTTY) return "";
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}
var refusal = (text) => REFUSED.exec(String(text ?? ""))?.[1] ?? null;
async function main(argv, env = process.env, { out, err, cwd = process.cwd(), stdin = readStdin } = {}) {
  out = out ?? ((l) => console.log(l));
  err = err ?? ((l) => console.error(l));
  const [cmd, ...rest] = argv;
  const usage = () => {
    err(USAGE);
    return 1;
  };
  if (!["add", "todo", "where"].includes(cmd)) return usage();
  const arg = rest.join(" ").trim();
  if (cmd !== "where" && arg === "") return usage();
  const appHome = env.HERDR_APP_HOME || appHomeOf(import.meta.url);
  const io = nodeIo({ appHome, home: slashPath(homedir()), platform: PLATFORMS[process.platform] ?? "linux" });
  const { settings } = await loadNotesSettings(io);
  const r = resolveNotes(settings, io.home);
  if (!r.ok) {
    err(NOT_SET_UP);
    return 2;
  }
  const failed = (text) => {
    const code = refusal(text);
    if (code) {
      err(`The write was refused (${code}). Ask the person to allow it, then run the same command again.`);
      return 3;
    }
    err(String(text));
    return 1;
  };
  if (cmd === "where") {
    out(`notes: ${r.notesDir}`);
    out(`to-do: ${r.todoPath}`);
    return 0;
  }
  if (cmd === "add") {
    const folderErr2 = await ensureFolder(io, r.notesDir);
    if (folderErr2) return failed(folderErr2);
    const repoTop = git(cwd, ["rev-parse", "--show-toplevel"]);
    const body = String(await stdin()).replace(/^\uFEFF/, "");
    const res2 = await createNote(io, {
      notesDir: r.notesDir,
      pattern: settings.noteName,
      title: arg,
      body,
      source: "agent",
      repo: repoTop ? basename(repoTop) : void 0,
      branch: git(cwd, ["branch", "--show-current"]),
      now: /* @__PURE__ */ new Date()
    });
    if (!res2.ok) return failed(res2.error);
    out(res2.path);
    return 0;
  }
  const folderErr = await ensureFolder(io, parentOf2(r.todoPath));
  if (folderErr) return failed(folderErr);
  const res = await updateTodoFile(io, r.todoPath, (text) => addTodo(text, arg, { agent: true }));
  if (!res.ok) return failed(res.error);
  out(`added to ${r.todoPath}`);
  return 0;
}
var real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) {
  main(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  }).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
export {
  appHomeOf,
  main,
  nodeIo
};
