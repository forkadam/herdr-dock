import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPatch, applyPaths, sweepApplyFiles } from "../src/shared/k8s/apply.js";

const SETTINGS = { kubectl: "kubectl", timeoutSeconds: 10 };
const CLUSTER = { kubeconfig: "/k/cfg", context: "ctx", namespace: "ns1" };
const TEXT = "typed-VALUE-93f1";
const WHAT = { kind: "secret", namespace: "ns1", name: "s", key: "token", resourceVersion: "7", text: TEXT };
const STAMP = { ms: 1700000000000, n: 3 };
const FILE = "/home/app/herdr-dock/secrets/k8s-apply-1700000000000-3.json";

// A fake io recording every call in order. `on` answers an exec: (cmd, args) -> result | throws; undefined: exit 0.
function fakeIo(on = () => undefined, platform = "macos") {
  const calls = [];
  const files = new Map();
  return {
    calls, files, appHome: "/home/app", platform,
    async writeTextFile(path, text, expected) {
      calls.push({ op: "write", path, text, expected });
      if (expected === null && files.has(path)) throw new Error("exists");
      files.set(path, text);
    },
    async exec(cmd, args, opts) {
      const what = cmd === "node" ? (args[1].includes("mkdirSync") ? "mkdir" : args[1].includes("readdirSync") ? "sweep" : args[1].includes("unlinkSync") ? "rm" : "chmod") : "kubectl";
      calls.push({ op: what, cmd, args, opts });
      if (what === "rm") for (const p of args.slice(2)) files.delete(p);
      if (what === "mkdir" && args[4] && files.has(args[4]) && on(what, args) === undefined) return { code: 3, stdout: "", stderr: "" }; // the real script: the file is already there
      const r = on(what, args);
      if (r instanceof Error) throw r;
      if (what === "rm" && r) for (const p of args.slice(2)) files.set(p, "left");
      return r ?? { code: 0, stdout: what === "kubectl" ? "secret/s patched\n" : "", stderr: "" };
    },
  };
}
const ops = (io) => io.calls.map((c) => c.op);

test("applyPaths puts the file in the private secrets folder", () => {
  const p = applyPaths("/home/app/");
  assert.equal(p.secretsDir, "/home/app/herdr-dock/secrets");
  assert.equal(p.file(STAMP.ms, STAMP.n), FILE);
});

test("the patch file is written once, private, and deleted after kubectl", async () => {
  const io = fakeIo();
  assert.deepEqual(await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP), { ok: true });
  assert.deepEqual(ops(io), ["mkdir", "write", "chmod", "kubectl", "rm"]);
  const mk = io.calls[0];
  assert.deepEqual(mk.args.slice(2), ["/home/app/herdr-dock/secrets", "private", FILE]);
  const w = io.calls[1];
  assert.equal(w.path, FILE);
  assert.equal(w.expected, null);
  assert.deepEqual(JSON.parse(w.text), { metadata: { resourceVersion: "7" }, stringData: { token: TEXT } });
  assert.deepEqual(io.calls[2].args.slice(2), [FILE]);
  assert.deepEqual(io.calls[4].args.slice(2), [FILE]);
  assert.equal(io.files.size, 0);
});

test("kubectl gets the file's path and never the value", async () => {
  const io = fakeIo();
  await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  const k = io.calls.find((c) => c.op === "kubectl");
  assert.deepEqual(k.args, ["--kubeconfig", "/k/cfg", "--context", "ctx", "--request-timeout=10s", "patch", "secret", "s", "-n", "ns1", "--type", "merge", "--patch-file", FILE]);
  for (const c of io.calls) if (c.args) assert.ok(!JSON.stringify(c.args).includes(TEXT), `${c.op} argv holds the value`);
});

test("a config map's value goes in data", async () => {
  const io = fakeIo();
  await applyPatch(io, SETTINGS, CLUSTER, { ...WHAT, kind: "configmap", name: "web", key: "a.conf" }, STAMP);
  assert.deepEqual(JSON.parse(io.calls[1].text), { metadata: { resourceVersion: "7" }, data: { "a.conf": TEXT } });
  assert.equal(io.calls.find((c) => c.op === "kubectl").args[6], "configmap");
});

test("the file is deleted when kubectl fails", async () => {
  const io = fakeIo((what) => (what === "kubectl" ? { code: 1, stdout: "", stderr: 'Error from server (Forbidden): secrets "s" is forbidden' } : undefined));
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.equal(r.ok, false);
  assert.equal(r.error.kind, "forbidden");
  assert.equal(ops(io).at(-1), "rm");
  assert.equal(io.files.size, 0);
});

test("the file is deleted when exec rejects", async () => {
  const io = fakeIo((what) => (what === "kubectl" ? new Error("timed out") : undefined));
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.equal(r.ok, false);
  assert.equal(r.error.kind, "timeout");
  assert.equal(ops(io).at(-1), "rm");
  assert.equal(io.files.size, 0);
});

test("a Conflict comes back as kind conflict", async () => {
  const io = fakeIo((what) => (what === "kubectl" ? { code: 1, stdout: "", stderr: 'Error from server (Conflict): Operation cannot be fulfilled on secrets "s": the object has been modified; please apply' } : undefined));
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.deepEqual(r, { ok: false, error: { kind: "conflict", text: "s changed on the cluster since it was read" } });
});

test("a chmod failure deletes the file and never calls kubectl", async () => {
  const io = fakeIo((what) => (what === "chmod" ? { code: 1, stdout: "", stderr: "EPERM" } : undefined));
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.equal(r.ok, false);
  assert.equal(r.error.kind, "file");
  assert.deepEqual(ops(io), ["mkdir", "write", "chmod", "rm"]);
  assert.equal(io.files.size, 0);
  assert.ok(!r.error.text.includes(TEXT));
});

test("a folder that can't be made private writes nothing", async () => {
  const io = fakeIo((what) => (what === "mkdir" ? new Error("no node") : undefined));
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.equal(r.error.kind, "file");
  assert.deepEqual(ops(io), ["mkdir"]);
});

test("a file already there under the change's name is left alone, and nothing is written", async () => {
  const io = fakeIo();
  io.files.set(FILE, "older");
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.equal(r.error.kind, "file");
  assert.match(r.error.text, /already there/);
  assert.deepEqual(ops(io), ["mkdir"]); // not ours: never written over, never deleted
  assert.equal(io.files.get(FILE), "older");
  assert.equal(r.leftover, undefined);
});

test("a write that fails part-way deletes what it left", async () => {
  const io = fakeIo();
  io.writeTextFile = async (path) => { io.calls.push({ op: "write", path }); io.files.set(path, '{"metadata"'); throw new Error("disk full"); };
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.equal(r.error.kind, "file");
  assert.deepEqual(ops(io), ["mkdir", "write", "rm"]);
  assert.deepEqual(io.calls[2].args.slice(2), [FILE]);
  assert.equal(io.files.size, 0);
  assert.equal(r.leftover, undefined);
});

test("a part-written file that can't be deleted is reported with the path", async () => {
  const io = fakeIo((what) => (what === "rm" ? { code: 1, stdout: "", stderr: "EBUSY" } : undefined));
  io.writeTextFile = async (path) => { io.calls.push({ op: "write", path }); io.files.set(path, "{"); throw new Error("disk full"); };
  const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  assert.equal(r.error.kind, "file");
  assert.equal(r.leftover, FILE);
  assert.ok(!ops(io).includes("kubectl"));
});

test("every node helper call has a 10 s limit", async () => {
  const io = fakeIo();
  await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
  await sweepApplyFiles(io);
  const nodes = io.calls.filter((c) => c.cmd === "node");
  assert.deepEqual(nodes.map((c) => c.op), ["mkdir", "chmod", "rm", "sweep"]);
  for (const c of nodes) assert.deepEqual(c.opts, { timeout: 10000 }, c.op);
});

test("the mkdir script says when the file is already there (run for real)", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "k8s-apply-mk-"));
  try {
    let script = null;
    await applyPatch({ appHome: home, platform: "macos", writeTextFile: async () => {}, exec: async (_c, args) => { script ??= args[1]; return { code: 0, stdout: "", stderr: "" }; } }, SETTINGS, CLUSTER, WHAT, STAMP);
    const dir = path.join(home, "herdr-dock", "secrets");
    const file = path.join(dir, "k8s-apply-1-1.json");
    assert.equal(spawnSync(process.execPath, ["-e", script, dir, "private", file]).status, 0);
    fs.writeFileSync(file, "x");
    assert.equal(spawnSync(process.execPath, ["-e", script, dir, "private", file]).status, 3);
    assert.equal(fs.readFileSync(file, "utf8"), "x");
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("a failed delete is reported with the path", async () => {
  for (const fail of [{ code: 1, stdout: "", stderr: "EBUSY" }, new Error("no node")]) {
    const io = fakeIo((what) => (what === "rm" ? fail : undefined));
    const r = await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP);
    assert.equal(r.ok, true);
    assert.equal(r.leftover, FILE);
  }
});

test("Windows skips chmod", async () => {
  const io = fakeIo(() => undefined, "windows");
  assert.deepEqual(await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP), { ok: true });
  assert.deepEqual(ops(io), ["mkdir", "write", "kubectl", "rm"]);
});

test("a bad key or kind writes nothing", async () => {
  const io = fakeIo();
  assert.equal((await applyPatch(io, SETTINGS, CLUSTER, { ...WHAT, key: "a b" }, STAMP)).error.kind, "file");
  assert.equal((await applyPatch(io, SETTINGS, CLUSTER, { ...WHAT, resourceVersion: "" }, STAMP)).error.kind, "file");
  assert.deepEqual(ops(io), []);
});

test("sweepApplyFiles deletes leftovers and survives a missing folder", async () => {
  const io = fakeIo((what) => (what === "sweep" ? { code: 0, stdout: "2\n", stderr: "" } : undefined));
  assert.equal(await sweepApplyFiles(io), 2);
  assert.deepEqual(io.calls[0].args.slice(2), ["/home/app/herdr-dock/secrets"]);
  assert.equal(await sweepApplyFiles(fakeIo(() => new Error("no node"))), 0);
  assert.equal(await sweepApplyFiles(fakeIo(() => ({ code: 1, stdout: "", stderr: "x" }))), 0);
});

test("the sweep script deletes only k8s-apply files (run for real in a temp folder)", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "k8s-apply-"));
  try {
    for (const f of ["k8s-apply-1-1.json", "k8s-apply-2-9.json", "k8s-apply-3-1.json", "k8s-apply-4-1.json", "jira-work.token", "k8s-apply-x.txt"]) fs.writeFileSync(path.join(dir, f), "x");
    const minsAgo = (m) => new Date(Date.now() - m * 60000);
    for (const f of ["k8s-apply-1-1.json", "k8s-apply-2-9.json", "jira-work.token", "k8s-apply-x.txt"]) fs.utimesSync(path.join(dir, f), minsAgo(60), minsAgo(60));
    fs.utimesSync(path.join(dir, "k8s-apply-3-1.json"), minsAgo(9), minsAgo(9)); // another window's write may still be using it
    let script = null;
    await sweepApplyFiles({ appHome: "/h", exec: async (_c, args) => { script = args[1]; return { code: 0, stdout: "0", stderr: "" }; } });
    assert.equal(execFileSync(process.execPath, ["-e", script, dir]).toString().trim(), "2");
    assert.deepEqual(fs.readdirSync(dir).sort(), ["jira-work.token", "k8s-apply-3-1.json", "k8s-apply-4-1.json", "k8s-apply-x.txt"]); // younger than 10 minutes: kept
    assert.equal(execFileSync(process.execPath, ["-e", script, path.join(dir, "missing")]).toString().trim(), "0");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the delete and chmod scripts work for real", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "k8s-apply-home-"));
  try {
    fs.mkdirSync(path.join(home, "herdr-dock"));
    let modeAtKubectl = null;
    let dirMode = null;
    const io = {
      appHome: home, platform: process.platform === "win32" ? "windows" : "macos",
      writeTextFile: async (p, text) => fs.writeFileSync(p, text, { flag: "wx" }),
      exec: async (cmd, args) => {
        if (cmd === "node") { execFileSync(process.execPath, args); return { code: 0, stdout: "", stderr: "" }; }
        const file = args.at(-1);
        modeAtKubectl = fs.statSync(file).mode & 0o777;
        dirMode = fs.statSync(path.dirname(file)).mode & 0o777;
        return { code: 0, stdout: "", stderr: "" };
      },
    };
    assert.deepEqual(await applyPatch(io, SETTINGS, CLUSTER, WHAT, STAMP), { ok: true });
    if (process.platform !== "win32") { assert.equal(modeAtKubectl, 0o600); assert.equal(dirMode, 0o700); }
    assert.deepEqual(fs.readdirSync(path.join(home, "herdr-dock", "secrets")), []);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
