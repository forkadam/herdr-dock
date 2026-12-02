import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NODE_LIST, parseListing, whenText } from "../src/shared/notes/listing.js";
import { NODE_TRASH, createNote, ensureFolder, listNotes, loadNotesSettings, saveNote, saveNotesSettings, trashNote, updateTodoFile } from "../src/shared/notes/store.js";
import { NOTES_DEFAULTS } from "../src/shared/notes/settings.js";

const now = new Date(2026, 11, 1, 18, 0);
const list = (files) => JSON.stringify({ ok: true, files });
const head = (extra) => `---\ntype: quick-note\n${extra}\n---\n\nbody`;

// A fake io backed by a Map; `reject` can force failures; exec is the real node so the -e scripts run for real.
function fakeIo(files = {}, opts = {}) {
  const map = new Map(Object.entries(files));
  const writes = [];
  const io = {
    appHome: "/app", home: "/home/me", platform: "linux", map, writes,
    async readTextFile(p) { return map.has(p) ? map.get(p) : null; },
    async writeTextFile(p, text, expected) {
      writes.push({ p, text, expected });
      if (opts.reject?.(p, expected, writes.length)) throw new Error(opts.rejectMessage ?? "stale: file changed");
      if (expected === null ? map.has(p) : map.get(p) !== expected) throw new Error("stale: file changed");
      map.set(p, text);
    },
    async exec(cmd, args) { return opts.exec ? opts.exec(cmd, args) : { code: 0, stdout: "", stderr: "" }; },
  };
  return io;
}
const realExec = async (cmd, args) => {
  try { return { code: 0, stdout: execFileSync(cmd, args, { encoding: "utf8" }), stderr: "" }; }
  catch (e) { return { code: e.status ?? 1, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? "") }; }
};

test("listing: missing folder", () => assert.deepEqual(parseListing(JSON.stringify({ ok: false, missing: true }), { todoName: "To-do.md", now }), { ok: false, missing: true }));

test("listing: excludes the to-do file, newest first, tags from header", () => {
  const r = parseListing(list([
    { name: "2026-11-01 Old.md", mtimeMs: new Date(2026, 10, 1).getTime(), size: 10, head: "plain" },
    { name: "To-do.md", mtimeMs: 5, size: 10, head: "- [ ] x" },
    { name: "2026-12-01 Agent.md", mtimeMs: 1, size: 10, head: head("created: 2026-12-01T14:02\nsource: agent\nrepo: herdr-dock") },
  ]), { todoName: "To-do.md", now });
  assert.equal(r.ok, true);
  assert.equal(r.notes.length, 2);
  assert.equal(r.notes[0].name, "2026-12-01 Agent.md");
  assert.equal(r.notes[0].title, "Agent");
  assert.equal(r.notes[0].source, "agent");
  assert.equal(r.notes[0].repo, "herdr-dock");
  assert.equal(r.notes[0].when, "today 14:02");
  assert.equal(r.notes[0].createdMs, new Date(2026, 11, 1, 14, 2).getTime());
  assert.equal(r.notes[1].source, null);
  assert.equal(r.notes[1].repo, null);
  assert.equal(r.notes[1].when, "Nov 1");
});

test("listing: > 1 MiB is tooBig", () => {
  const r = parseListing(list([
    { name: "a.md", mtimeMs: 1, size: 1048577, head: "" },
    { name: "b.md", mtimeMs: 2, size: 1048576, head: "" },
  ]), { todoName: "To-do.md", now });
  assert.equal(r.notes.find((n) => n.name === "a.md").tooBig, true);
  assert.equal(r.notes.find((n) => n.name === "b.md").tooBig, false);
});

test("listing: unparsable output and node errors", () => {
  assert.equal(parseListing("oops", { todoName: "t", now }).ok, false);
  const r = parseListing(JSON.stringify({ ok: false, missing: false, error: "EACCES" }), { todoName: "t", now });
  assert.deepEqual([r.ok, r.missing, r.error], [false, false, "EACCES"]);
});

test("NODE_LIST on a real folder with spaces and non-ASCII", () => {
  const root = mkdtempSync(join(tmpdir(), "notes-list-"));
  const dir = join(root, "My Vault");
  mkdirSync(dir);
  writeFileSync(join(dir, "筆記.md"), "---\ncreated: 2026-12-01T10:00\n---\n" + "字".repeat(5000));
  writeFileSync(join(dir, "skip.txt"), "x");
  mkdirSync(join(dir, "folder.md"));
  const out = JSON.parse(execFileSync("node", ["-e", NODE_LIST, dir], { encoding: "utf8" }));
  assert.equal(out.ok, true);
  assert.equal(out.files.length, 1);
  assert.equal(out.files[0].name, "筆記.md");
  assert.equal(out.files[0].head, "---\ncreated: 2026-12-01T10:00\n---\n");
  assert.ok(out.files[0].size > 15000);
  const missing = JSON.parse(execFileSync("node", ["-e", NODE_LIST, join(root, "nope")], { encoding: "utf8" }));
  assert.deepEqual(missing, { ok: false, missing: true });
});

test("NODE_TRASH moves into <vault>/.trash and renames on clash", () => {
  const vault = mkdtempSync(join(tmpdir(), "notes-trash-"));
  mkdirSync(join(vault, "Quick Notes"));
  const a = join(vault, "Quick Notes", "筆記 a.md");
  writeFileSync(a, "one");
  const r1 = JSON.parse(execFileSync("node", ["-e", NODE_TRASH, vault, a], { encoding: "utf8" }));
  assert.equal(r1.ok, true);
  assert.equal(r1.to, join(vault, ".trash", "筆記 a.md"));
  assert.equal(existsSync(a), false);
  writeFileSync(a, "two");
  const r2 = JSON.parse(execFileSync("node", ["-e", NODE_TRASH, vault, a], { encoding: "utf8" }));
  assert.equal(r2.to, join(vault, ".trash", "筆記 a 2.md"));
  assert.deepEqual(readdirSync(join(vault, ".trash")).sort(), ["筆記 a 2.md", "筆記 a.md"]);
  assert.equal(readFileSync(r1.to, "utf8"), "one");
  const gone = JSON.parse(execFileSync("node", ["-e", NODE_TRASH, vault, a], { encoding: "utf8" }));
  assert.equal(gone.ok, false);
  const outside = JSON.parse(execFileSync("node", ["-e", NODE_TRASH, vault, join(tmpdir(), "x.md")], { encoding: "utf8" }));
  assert.equal(outside.ok, false);
});

test("trashNote and listNotes through io.exec", async () => {
  const vault = mkdtempSync(join(tmpdir(), "notes-io-"));
  mkdirSync(join(vault, "Q"));
  writeFileSync(join(vault, "Q", "n.md"), "hi");
  writeFileSync(join(vault, "Q", "To-do.md"), "- [ ] a");
  const io = fakeIo({}, { exec: realExec });
  const l = await listNotes(io, join(vault, "Q"), "To-do.md");
  assert.deepEqual(l.notes.map((n) => n.name), ["n.md"]);
  assert.deepEqual(await listNotes(io, join(vault, "none"), "To-do.md"), { ok: false, missing: true });
  const t = await trashNote(io, vault, join(vault, "Q", "n.md"));
  assert.equal(t.ok, true);
  assert.equal(existsSync(t.to), true);
  assert.equal((await trashNote(io, vault, join(vault, "Q", "n.md"))).ok, false);
  const broken = fakeIo({}, { exec: async () => ({ code: 1, stdout: "", stderr: "boom" }) });
  assert.deepEqual(await trashNote(broken, vault, "x"), { ok: false, error: "boom" });
});

test("ensureFolder reports node failures", async () => {
  assert.equal(await ensureFolder(fakeIo(), "/x"), null);
  assert.equal(await ensureFolder(fakeIo({}, { exec: async () => ({ code: 1, stdout: "", stderr: "EACCES\n" }) }), "/x"), "EACCES");
  assert.match(await ensureFolder(fakeIo({}, { exec: async () => { throw new Error("no node"); } }), "/x"), /no node/);
});

test("createNote writes the header and retries a taken name", async () => {
  const when = new Date(2026, 11, 1, 14, 2);
  const io = fakeIo({ "/v/Q/2026-12-01 Idea.md": "taken" });
  const r = await createNote(io, { notesDir: "/v/Q/", pattern: "{date} {title}.md", title: "Idea", body: "text", source: "agent", repo: "r", branch: "b", now: when });
  assert.deepEqual([r.ok, r.name, r.path], [true, "2026-12-01 Idea 2.md", "/v/Q/2026-12-01 Idea 2.md"]);
  assert.equal(io.writes[0].expected, null);
  assert.match(io.map.get(r.path), /created: 2026-12-01T14:02\nsource: agent\nrepo: r\nbranch: b/);
  assert.equal(io.map.get("/v/Q/2026-12-01 Idea.md"), "taken");
});

test("createNote gives up after 50 names, and makes a missing folder once", async () => {
  const always = fakeIo({}, { reject: () => true });
  const r = await createNote(always, { notesDir: "/v/Q", pattern: "{title}", title: "t", body: "", source: "me", now });
  assert.equal(r.ok, false);
  assert.equal(always.writes.length, 50);
  let made = 0;
  const io = fakeIo({}, { reject: (p, e, n) => n === 1, rejectMessage: "ENOENT no folder", exec: async () => { made++; return { code: 0, stdout: "", stderr: "" }; } });
  const ok = await createNote(io, { notesDir: "/v/Q", pattern: "{title}", title: "t", body: "", source: "me", now });
  assert.deepEqual([ok.ok, ok.name, made], [true, "t.md", 1]);
  const bad = fakeIo({}, { reject: () => true, rejectMessage: "EACCES" });
  const f = await createNote(bad, { notesDir: "/v/Q", pattern: "{title}", title: "t", body: "", source: "me", now });
  assert.equal(f.ok, false);
  assert.match(f.error, /EACCES/);
});

test("saveNote: ok, stale with a fresh diskText, other errors", async () => {
  const io = fakeIo({ "/n.md": "disk" });
  assert.deepEqual(await saveNote(io, "/n.md", "new", "disk"), { ok: true });
  assert.equal(io.map.get("/n.md"), "new");
  assert.deepEqual(await saveNote(io, "/n.md", "x", "old"), { ok: false, stale: true, diskText: "new" });
  const bad = fakeIo({ "/n.md": "a" }, { reject: () => true, rejectMessage: "EROFS" });
  const r = await saveNote(bad, "/n.md", "x", "a");
  assert.equal(r.ok, false);
  assert.match(r.error, /EROFS/);
});

test("updateTodoFile re-applies after a stale write", async () => {
  const io = fakeIo({ "/t.md": "- [ ] a\n" });
  let first = true;
  const orig = io.writeTextFile;
  io.writeTextFile = async (p, text, expected) => {
    if (first) { first = false; io.map.set(p, "- [ ] a\n- [ ] agent line\n"); throw new Error("stale: changed"); }
    return orig(p, text, expected);
  };
  const r = await updateTodoFile(io, "/t.md", (t) => t.replace("- [ ] a", "- [x] a"));
  assert.equal(r.ok, true);
  assert.equal(io.map.get("/t.md"), "- [x] a\n- [ ] agent line\n");
  assert.equal(r.text, io.map.get("/t.md"));
});

test("updateTodoFile: missing file, vanished line, repeated stale, other error", async () => {
  const io = fakeIo();
  const r = await updateTodoFile(io, "/t.md", (t) => t + "- [ ] first\n");
  assert.equal(r.ok, true);
  assert.equal(io.writes[0].expected, null);
  assert.equal(io.map.get("/t.md"), "- [ ] first\n");
  const gone = await updateTodoFile(io, "/t.md", () => null);
  assert.deepEqual(gone, { ok: false, gone: true, error: "That to-do changed in another app" });
  const stale = fakeIo({ "/t.md": "a" }, { reject: () => true });
  const s = await updateTodoFile(stale, "/t.md", (t) => t + "b");
  assert.equal(s.ok, false);
  assert.equal(stale.writes.length, 2);
  const bad = fakeIo({ "/t.md": "a" }, { reject: () => true, rejectMessage: "EROFS" });
  assert.match((await updateTodoFile(bad, "/t.md", (t) => t + "b")).error, /EROFS/);
});

test("loadNotesSettings: defaults, saved file, broken file", async () => {
  const none = await loadNotesSettings(fakeIo());
  assert.deepEqual([none.settings, none.settingsText, none.problem], [NOTES_DEFAULTS, null, null]);
  const ok = await loadNotesSettings(fakeIo({ "/app/herdr-dock/notes.json": '{"vault":"/v"}' }));
  assert.equal(ok.settings.vault, "/v");
  const bad = await loadNotesSettings(fakeIo({ "/app/herdr-dock/notes.json": "{nope" }));
  assert.match(bad.problem, /notes\.json/);
  assert.equal(bad.settingsText, "{nope");
  assert.equal(bad.settings.vault, "");
});

test("saveNotesSettings: folders, file, stale, problems", async () => {
  const made = [];
  const exec = async (c, a) => { made.push(a[a.length - 1]); return { code: 0, stdout: "", stderr: "" }; };
  const settings = { ...NOTES_DEFAULTS, vault: "~/Vault" };
  const io = fakeIo({}, { exec });
  const r = await saveNotesSettings(io, settings, null);
  assert.equal(r.ok, true);
  assert.deepEqual(made, ["/home/me/Vault/Quick Notes", "/home/me/Vault/Quick Notes"]);
  assert.equal(io.map.get("/app/herdr-dock/notes.json"), r.text);
  const stale = await saveNotesSettings(io, settings, '{"old":1}');
  assert.equal(stale.ok, false);
  assert.equal(stale.stale, true);
  const none = fakeIo({}, { exec });
  assert.deepEqual(await saveNotesSettings(none, NOTES_DEFAULTS, null), { ok: false, error: "Choose a folder in Settings" });
  assert.equal(none.writes.length, 0);
  assert.match((await saveNotesSettings(io, settings, "{nope")).error, /valid JSON/);
  // herdr-dock/ missing: the first write fails, the folder is made, the second succeeds
  const made2 = [];
  const io2 = fakeIo({}, { reject: (p, e, n) => n === 1, rejectMessage: "ENOENT", exec: async (c, a) => { made2.push(a[a.length - 1]); return { code: 0, stdout: "", stderr: "" }; } });
  assert.equal((await saveNotesSettings(io2, settings, null)).ok, true);
  assert.equal(made2[made2.length - 1], "/app/herdr-dock");
  const failing = fakeIo({}, { exec: async () => ({ code: 1, stdout: "", stderr: "EACCES" }) });
  const f = await saveNotesSettings(failing, settings, null);
  assert.equal(f.ok, false);
  assert.equal(failing.writes.length, 0);
});

test("whenText", () => {
  assert.equal(whenText(new Date(2026, 11, 1, 14, 2).getTime(), new Date(2026, 11, 1, 18)), "today 14:02");
  assert.equal(whenText(new Date(2026, 10, 30, 9, 10).getTime(), new Date(2026, 11, 1, 18)), "yesterday 09:10");
  assert.equal(whenText(new Date(2026, 10, 29, 9, 10).getTime(), new Date(2026, 11, 1, 18)), "Nov 29");
  assert.equal(whenText(new Date(2025, 10, 29, 9, 10).getTime(), new Date(2026, 11, 1, 18)), "Nov 29, 2025");
});

// I2: "stale" in a file or folder name is not a stale write.
test("a refused write on a path containing \"Stale\" is not treated as stale", async () => {
  const refusing = (message) => {
    const io = fakeIo();
    io.writeTextFile = async (p, text, expected) => { io.writes.push({ p, text, expected }); throw new Error(message(p)); };
    return io;
  };
  const dir = "/v/Stale notes/Q";
  const c = await createNote(refusing((p) => `EACCES: permission denied, open '${p}'`), { notesDir: dir, pattern: "{title}", title: "Stale cache fix", body: "", source: "agent", now });
  assert.equal(c.ok, false);
  assert.match(c.error, /EACCES/);
  const win = await createNote(refusing((p) => `EPERM: operation not permitted, open '${p.replaceAll("/", "\\")}'`), { notesDir: "C:/v/Stale", pattern: "{title}", title: "Stale", body: "", source: "agent", now });
  assert.match(win.error, /EPERM/);
  const folder = await saveNote(refusing((p) => `EROFS: read-only file system, open '${p.slice(0, p.lastIndexOf("/"))}'`), `${dir}/Stale.md`, "x", "a");
  assert.deepEqual([folder.ok, folder.stale], [false, undefined]);
  assert.match(folder.error, /EROFS/);
  const todo = await updateTodoFile(refusing((p) => `EACCES: permission denied, open '${p}'`), "/v/Stale/To-do.md", (t) => t + "x");
  assert.match(todo.error, /EACCES/);
  // a real stale answer is still stale, whatever the path
  const stale = await saveNote(refusing(() => "stale"), `${dir}/Stale.md`, "x", "a");
  assert.equal(stale.stale, true);
});

// I3: the listing carries each note's header only, never its body.
test("NODE_LIST head is the header block only; a long body leaves it short and parseListing reads the same", async () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-head-"));
  const header = "---\ncreated: 2026-12-01T10:00\nsource: agent\nrepo: r\n---\n";
  writeFileSync(join(dir, "long.md"), header + "\n" + "字".repeat(20000));
  writeFileSync(join(dir, "crlf.md"), "\uFEFF---\r\nsource: me\r\n---\r\nbody\r\n");
  writeFileSync(join(dir, "plain.md"), "no header here\n---\nnot one\n---\n");
  const out = JSON.parse(execFileSync("node", ["-e", NODE_LIST, dir], { encoding: "utf8" }));
  const heads = Object.fromEntries(out.files.map((f) => [f.name, f.head]));
  assert.equal(heads["long.md"], header);
  assert.equal(heads["crlf.md"], "---\r\nsource: me\r\n---\r\n");
  assert.equal(heads["plain.md"], "");
  const l = await listNotes(fakeIo({}, { exec: realExec }), dir, "To-do.md");
  const byName = Object.fromEntries(l.notes.map((n) => [n.name, n]));
  assert.deepEqual([byName["long.md"].source, byName["long.md"].repo, byName["long.md"].createdMs], ["agent", "r", new Date(2026, 11, 1, 10, 0).getTime()]);
  assert.equal(byName["crlf.md"].source, "me");
  assert.equal(byName["plain.md"].source, null);
});

test("updateTodoFile: a missing file whose create is refused twice says something is in the way", async () => {
  const io = fakeIo();
  io.writeTextFile = async (_p, _text, expected) => {
    assert.equal(expected, null);
    throw new Error("stale");
  };
  const r = await updateTodoFile(io, "/v/To-do.md", (t) => t + "- [ ] x\n");
  assert.equal(r.ok, false);
  assert.equal(r.error, "Couldn't create /v/To-do.md: something is already there (a broken link or a folder?)");
});

test("updateTodoFile: a to-do file that can't be read says so (with the error) and is never written", async () => {
  const io = fakeIo();
  io.readTextFile = async () => { throw new Error("EACCES: permission denied, open '/v/To-do.md'"); };
  let wrote = false;
  io.writeTextFile = async () => { wrote = true; };
  const r = await updateTodoFile(io, "/v/To-do.md", (t) => t + "- [ ] x\n");
  assert.equal(r.ok, false);
  assert.equal(r.error, "couldn't read the to-do file: EACCES: permission denied, open '/v/To-do.md'");
  assert.equal(wrote, false);
});
