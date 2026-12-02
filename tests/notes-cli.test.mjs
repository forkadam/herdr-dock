import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, readdirSync, chmodSync, statSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeIo } from "../src/app/notes.js";

const SCRIPT = fileURLToPath(new URL("../src/app/notes.js", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "notes-cli-"));

function setup({ configured = true } = {}) {
  const appHome = tmp(), vault = tmp();
  mkdirSync(join(appHome, "herdr-dock"), { recursive: true });
  if (configured) writeFileSync(join(appHome, "herdr-dock", "notes.json"), JSON.stringify({ vault }));
  return { appHome, vault };
}
function run(args, { appHome, cwd = tmp(), input = "" }) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd, input, encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: appHome },
  });
}
const git = (cwd, ...a) => execFileSync("git", a, { cwd, stdio: "ignore" });

test("add writes a note with source: agent and no repo/branch outside a git repo", () => {
  const s = setup();
  const r = run(["add", "Idea"], { ...s, input: "the body text\n" });
  assert.equal(r.status, 0, r.stderr);
  const path = r.stdout.trim();
  assert.ok(path.startsWith(join(s.vault, "Quick Notes")) || path.startsWith(s.vault), path);
  const text = readFileSync(path, "utf8");
  assert.match(text, /source: agent/);
  assert.match(text, /the body text/);
  assert.doesNotMatch(text, /^repo:/m);
  assert.doesNotMatch(text, /^branch:/m);
});

test("add records repo and branch from a git cwd", () => {
  const s = setup();
  const repo = join(tmp(), "my-repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "feature-x");
  const r = run(["add", "In repo"], { ...s, cwd: repo });
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(r.stdout.trim(), "utf8");
  assert.match(text, /repo: my-repo/);
  assert.match(text, /branch: feature-x/);
  assert.match(text, /source: agent/);
});

test("todo appends an #agent line and leaves a ticked line alone", () => {
  const s = setup();
  mkdirSync(join(s.vault, "Quick Notes"), { recursive: true });
  const file = join(s.vault, "Quick Notes", "To-do.md");
  writeFileSync(file, "- [x] done thing\n");
  const r = run(["todo", "buy milk"], s);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `added to ${file}`);
  assert.equal(readFileSync(file, "utf8"), "- [x] done thing\n- [ ] buy milk #agent\n");
});

test("todo creates the to-do file when it is missing", () => {
  const s = setup();
  const r = run(["todo", "first"], s);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(s.vault, "Quick Notes", "To-do.md"), "utf8"), "- [ ] first #agent\n");
});

test("where prints both paths", () => {
  const s = setup();
  const r = run(["where"], s);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines[0], `notes: ${s.vault}/Quick Notes`);
  assert.equal(lines[1], `to-do: ${s.vault}/Quick Notes/To-do.md`);
});

test("no settings: exit 2 with the set-up message", () => {
  const s = setup({ configured: false });
  for (const args of [["add", "x"], ["todo", "x"], ["where"]]) {
    const r = run(args, s);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr + r.stdout, /Notes isn't set up: open the Notes page → Settings/);
  }
});

test("unknown command or missing argument: exit 1 with usage", () => {
  const s = setup();
  for (const args of [[], ["bogus"], ["add"], ["todo"]]) {
    const r = run(args, s);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr + r.stdout, /usage/i);
  }
});

test("a read-only notes folder: exit 3 with the refused message", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const s = setup();
  const dir = join(s.vault, "Quick Notes");
  mkdirSync(dir);
  chmodSync(dir, 0o500);
  try {
    for (const args of [["add", "Nope"], ["todo", "nope"], ["add", "Stale cache fix"]]) {
      const r = run(args, s);
      assert.equal(r.status, 3, `${args[0]}: ${r.stderr}`);
      assert.match(r.stderr + r.stdout, /The write was refused \((EACCES|EPERM|EROFS)\)\. Ask the person to allow it, then run the same command again\./);
    }
  } finally { chmodSync(dir, 0o700); }
});

test("nodeIo.writeTextFile: wx for null, stale on mismatch, codes kept", async () => {
  const dir = tmp();
  const io = nodeIo({ appHome: dir, home: dir, platform: "linux" });
  const f = join(dir, "a.md");
  await io.writeTextFile(f, "one", null);
  await assert.rejects(io.writeTextFile(f, "two", null), (e) => e.message === "stale");
  await assert.rejects(io.writeTextFile(f, "two", "other"), (e) => e.message === "stale");
  await io.writeTextFile(f, "two", "one");
  assert.equal(await io.readTextFile(f), "two");
  assert.equal(await io.readTextFile(join(dir, "missing")), null);
  await assert.rejects(io.writeTextFile(join(dir, "no", "such", "x.md"), "t", null), (e) => e.code === "ENOENT");
  assert.equal(io.platform, "linux");
  const r = await io.exec(process.execPath, ["-e", "console.log('hi')"]);
  assert.deepEqual([r.code, r.stdout.trim()], [0, "hi"]);
});

test("run through a symlink it still runs main (no silent success)", { skip: process.platform === "win32" }, () => {
  const s = setup({ configured: false });
  const link = join(tmp(), "notes-link.js");
  symlinkSync(SCRIPT, link);
  const go = (args) => spawnSync(process.execPath, [link, ...args], { encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: s.appHome } });
  const where = go(["where"]);
  assert.equal(where.status, 2);
  assert.match(where.stderr, /Notes isn't set up/);
  const bogus = go(["bogus"]);
  assert.equal(bogus.status, 1);
  assert.match(bogus.stderr, /usage/i);
});

test("M1: nodeIo replaces a file by renaming a temp file over it, keeping the expected check and the mode", { skip: process.platform === "win32" }, async () => {
  const dir = tmp();
  const io = nodeIo({ appHome: dir, home: dir, platform: "linux" });
  const f = join(dir, "To-do.md");
  writeFileSync(f, "- [ ] a\n");
  chmodSync(f, 0o640);
  const before = statSync(f).ino;
  await io.writeTextFile(f, "- [ ] a\n- [ ] b\n", "- [ ] a\n");
  assert.equal(readFileSync(f, "utf8"), "- [ ] a\n- [ ] b\n");
  assert.notEqual(statSync(f).ino, before); // a new file renamed into place: a reader never sees half of it
  assert.equal(statSync(f).mode & 0o777, 0o640);
  assert.deepEqual(readdirSync(dir), ["To-do.md"]); // no temp file left
  await assert.rejects(io.writeTextFile(f, "x", "- [ ] a\n"), (e) => e.message === "stale");
  assert.deepEqual(readdirSync(dir), ["To-do.md"]);
});

test("a read-only folder with a writable to-do file named Stale: exit 3, not a stale retry", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const s = setup();
  writeFileSync(join(s.appHome, "herdr-dock", "notes.json"), JSON.stringify({ vault: s.vault, todoFile: "Quick Notes/Stale list.md" }));
  const dir = join(s.vault, "Quick Notes");
  mkdirSync(dir);
  writeFileSync(join(dir, "Stale list.md"), "- [ ] a\n");
  chmodSync(dir, 0o500);
  try {
    const r = run(["todo", "b"], s);
    assert.equal(r.status, 3, r.stderr);
  } finally { chmodSync(dir, 0o700); }
});

test("nodeIo: replacing a symlinked file writes through to the target and keeps the link", async () => {
  const realDir = tmp();
  const linkDir = tmp();
  const real = join(realDir, "real.md");
  const link = join(linkDir, "link.md");
  writeFileSync(real, "a\n");
  symlinkSync(real, link);
  const io = nodeIo({ appHome: tmp(), home: tmp(), platform: "macos" });
  await io.writeTextFile(link, "b\n", "a\n");
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readFileSync(real, "utf8"), "b\n");
  assert.deepEqual(readdirSync(realDir).filter((n) => n.endsWith(".tmp")), []);
  assert.deepEqual(readdirSync(linkDir).filter((n) => n.endsWith(".tmp")), []);
});

test("nodeIo: a dangling symlink is stale, never replaced by a file", async () => {
  const dir = tmp();
  const link = join(dir, "link.md");
  symlinkSync(join(dir, "missing.md"), link);
  const io = nodeIo({ appHome: tmp(), home: tmp(), platform: "macos" });
  await assert.rejects(io.writeTextFile(link, "x", ""), { message: "stale" });
  await assert.rejects(io.writeTextFile(link, "x", null), { message: "stale" });
  assert.ok(lstatSync(link).isSymbolicLink());
});

test("add drops a BOM at the start of the body", () => {
  const s = setup();
  const r = run(["add", "Bom"], { ...s, input: "﻿body é 中\n" });
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(r.stdout.trim(), "utf8");
  assert.ok(!text.includes("﻿"));
  assert.match(text, /\n\nbody é 中\n$/);
});

test("nodeIo: when the link can't be resolved, the write fails and the link stays", async () => {
  const dir = tmp();
  const real = join(dir, "real.md");
  const link = join(dir, "link.md");
  writeFileSync(real, "a\n");
  symlinkSync(real, link);
  const io = nodeIo({ appHome: tmp(), home: tmp(), platform: "windows", realpath: () => { throw new Error("EISDIR"); } });
  await assert.rejects(io.writeTextFile(link, "b", "a\n"), /couldn't follow the link/);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readFileSync(real, "utf8"), "a\n");
});

test("todo on a to-do file it isn't allowed to read exits 3 (ask the person)", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const s = setup();
  const dir = join(s.vault, "Quick Notes");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "To-do.md");
  writeFileSync(file, "- [ ] mine\n");
  chmodSync(file, 0o000);
  try {
    const r = run(["todo", "x"], s);
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /refused \(EACCES\)/);
  } finally { chmodSync(file, 0o644); }
  assert.equal(readFileSync(file, "utf8"), "- [ ] mine\n");
});
