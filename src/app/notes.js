// notes: the command an agent runs to put something in the person's notes (herdr-dock Notes page).
//   notes add "<title>"   new note (body from stdin when piped); prints the file's path
//   notes todo "<text>"   adds a line to the to-do file, tagged #agent
//   notes where           prints the notes folder and the to-do file
// Bundled into mods/dock-notes/notes.mjs. Exit codes: 0 ok, 1 usage, 2 Notes isn't set up, 3 the write was refused.
import { chmodSync, lstatSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { slashPath } from "../shared/path.js";
import { parseNotesSettings, resolveNotes } from "../shared/notes/settings.js";
import { addTodo } from "../shared/notes/todo.js";
import { createNote, ensureFolder, loadNotesSettings, updateTodoFile } from "../shared/notes/store.js";

const USAGE = `usage:
  notes add "<title>"   save a new note (the body is read from stdin when it is piped)
  notes todo "<text>"   add a to-do
  notes where           show the notes folder and the to-do file`;
const NOT_SET_UP = "Notes isn't set up: open the Notes page → Settings";
const REFUSED = /\b(EACCES|EPERM|EROFS)\b/;
const parentOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));

const PLATFORMS = { darwin: "macos", win32: "windows" };

// A path's real file: node's JS realpath, then the OS's (the JS one fails on some Windows virtual drives).
function resolveLink(path) {
  try { return realpathSync(path); } catch { return realpathSync.native(path); }
}
const isLink = (path) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };

// The io the store works through, backed by node's fs. Exported for tests. Its own stale refusals throw exactly
// "stale". A replace is written to a temp file in the same folder and renamed over the file, so a reader (the page,
// Obsidian) never sees half of it. realpath (tests) resolves a link to its file.
export function nodeIo({ appHome, home, platform, realpath = resolveLink }) {
  return {
    appHome, home, platform,
    async readTextFile(path) {
      try { return readFileSync(path, "utf8"); } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
      }
    },
    async writeTextFile(path, text, expected) {
      if (expected === null) {
        try { writeFileSync(path, text, { flag: "wx" }); } catch (e) {
          if (e.code === "EEXIST") throw new Error("stale");
          throw e;
        }
        return;
      }
      let current = null;
      try { current = readFileSync(path, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
      if (current !== expected) throw new Error("stale");
      // A symlinked file (a to-do file linked from elsewhere) is replaced at its target, so the link stays a link.
      let target = path;
      try { target = realpath(path); } catch {
        if (isLink(path)) throw new Error(`couldn't follow the link ${path}`); // never replaced by a plain file
      }
      const tmp = join(dirname(target), `.${basename(target)}.${process.pid}.${Date.now()}.tmp`);
      try {
        writeFileSync(tmp, text, { flag: "wx" });
        try { chmodSync(tmp, statSync(target).mode & 0o7777); } catch { /* keep the default mode */ }
        renameSync(tmp, target);
      } catch (e) {
        try { unlinkSync(tmp); } catch { /* never made, or already renamed */ }
        if (typeof e?.message === "string") e.message = e.message.split(tmp).join(path).split(target).join(path); // the file's path, as the store expects
        throw e;
      }
    },
    async exec(cmd, args) {
      const r = spawnSync(cmd === "node" ? process.execPath : cmd, args, { encoding: "utf8", windowsHide: true });
      if (r.error) throw r.error;
      return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    },
  };
}

// The app home for a script at <home>/mods/dock-notes/notes.mjs.
export const appHomeOf = (scriptUrl) => resolve(dirname(fileURLToPath(scriptUrl)), "..", "..");

function git(cwd, args) {
  try {
    const out = execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || undefined;
  } catch { return undefined; }
}

function readStdin() {
  if (process.stdin.isTTY) return "";
  try { return readFileSync(0, "utf8"); } catch { return ""; }
}

const refusal = (text) => REFUSED.exec(String(text ?? ""))?.[1] ?? null;

export async function main(argv, env = process.env, { out, err, cwd = process.cwd(), stdin = readStdin } = {}) {
  out = out ?? ((l) => console.log(l));
  err = err ?? ((l) => console.error(l));
  const [cmd, ...rest] = argv;
  const usage = () => { err(USAGE); return 1; };
  if (!["add", "todo", "where"].includes(cmd)) return usage();
  const arg = rest.join(" ").trim();
  if (cmd !== "where" && arg === "") return usage();

  const appHome = env.HERDR_APP_HOME || appHomeOf(import.meta.url);
  const io = nodeIo({ appHome, home: slashPath(homedir()), platform: PLATFORMS[process.platform] ?? "linux" });
  const { settings } = await loadNotesSettings(io);
  const r = resolveNotes(settings, io.home);
  if (!r.ok) { err(NOT_SET_UP); return 2; }

  const failed = (text) => {
    const code = refusal(text);
    if (code) { err(`The write was refused (${code}). Ask the person to allow it, then run the same command again.`); return 3; }
    err(String(text));
    return 1;
  };

  if (cmd === "where") {
    out(`notes: ${r.notesDir}`);
    out(`to-do: ${r.todoPath}`);
    return 0;
  }

  if (cmd === "add") {
    const folderErr = await ensureFolder(io, r.notesDir);
    if (folderErr) return failed(folderErr);
    const repoTop = git(cwd, ["rev-parse", "--show-toplevel"]);
    const body = String(await stdin()).replace(/^\uFEFF/, ""); // a BOM some shells put first
    const res = await createNote(io, {
      notesDir: r.notesDir, pattern: settings.noteName, title: arg, body, source: "agent",
      repo: repoTop ? basename(repoTop) : undefined, branch: git(cwd, ["branch", "--show-current"]), now: new Date(),
    });
    if (!res.ok) return failed(res.error);
    out(res.path);
    return 0;
  }

  const folderErr = await ensureFolder(io, parentOf(r.todoPath));
  if (folderErr) return failed(folderErr);
  const res = await updateTodoFile(io, r.todoPath, (text) => addTodo(text, arg, { agent: true }));
  if (!res.ok) return failed(res.error);
  out(`added to ${r.todoPath}`);
  return 0;
}

// Run directly, also through a symlink (node reports the real path in import.meta.url, argv[1] keeps the link).
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) {
  main(process.argv.slice(2), process.env).then((code) => { process.exitCode = code; }).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
