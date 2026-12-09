import { test } from "node:test";
import assert from "node:assert/strict";
import { loadK8sSettings, saveK8sSettings } from "../src/shared/k8s/store.js";
import { K8S_DEFAULTS, formatK8sSettings } from "../src/shared/k8s/settings.js";

const PATH = "/app/herdr-dock/k8s.json";

function fakeIo(files = {}, { stale = false } = {}) {
  const map = new Map(Object.entries(files));
  const writes = [];
  const execs = [];
  return {
    map, writes, execs,
    appHome: "/app",
    readTextFile: async (p) => { if (!map.has(p)) throw new Error("ENOENT"); return map.get(p); },
    writeTextFile: async (p, text, expected) => {
      writes.push({ p, text, expected });
      if (stale) throw new Error("stale");
      map.set(p, text);
    },
    exec: async (cmd, args) => { execs.push([cmd, args]); return { code: 0, stdout: "", stderr: "" }; },
  };
}

test("no file: defaults and settingsText null", async () => {
  const r = await loadK8sSettings(fakeIo());
  assert.deepEqual(r, { settings: K8S_DEFAULTS, settingsText: null, problem: null });
});

test("broken file: defaults, problem names herdr-dock/k8s.json, the file is never written", async () => {
  const io = fakeIo({ [PATH]: "{" });
  const r = await loadK8sSettings(io);
  assert.deepEqual(r.settings, K8S_DEFAULTS);
  assert.equal(r.settingsText, "{");
  assert.match(r.problem, /^herdr-dock\/k8s\.json: .*; the page works from the defaults$/);
  const s = await saveK8sSettings(io, K8S_DEFAULTS, r.settingsText);
  assert.equal(s.ok, false);
  assert.equal(io.writes.length, 0);
});

test("save writes formatted JSON expecting the text it read", async () => {
  const old = formatK8sSettings(K8S_DEFAULTS);
  const io = fakeIo({ [PATH]: old });
  const next = { ...K8S_DEFAULTS, refreshSeconds: 20 };
  const r = await saveK8sSettings(io, next, old);
  assert.deepEqual(r, { ok: true, text: formatK8sSettings(next) });
  assert.equal(io.writes.length, 1);
  assert.equal(io.writes[0].p, PATH);
  assert.equal(io.writes[0].expected, old);
  assert.equal(io.map.get(PATH), formatK8sSettings(next));
});

test("save with no file expects null", async () => {
  const io = fakeIo();
  await saveK8sSettings(io, K8S_DEFAULTS, null);
  assert.equal(io.writes[0].expected, null);
});

test("save makes the folder with node first", async () => {
  const io = fakeIo();
  await saveK8sSettings(io, K8S_DEFAULTS, null);
  const [cmd, args] = io.execs[0];
  assert.equal(cmd, "node");
  assert.equal(args[0], "-e");
  assert.match(args[1], /mkdirSync/);
  assert.equal(args[2], "/app/herdr-dock");
});

test("a stale write says so and keeps nothing", async () => {
  const io = fakeIo({}, { stale: true });
  const r = await saveK8sSettings(io, K8S_DEFAULTS, null);
  assert.equal(r.ok, false);
  assert.equal(r.stale, true);
  assert.match(r.error, /changed on disk/);
  assert.equal(io.map.size, 0);
});

test("save refuses what checkK8sSettings refuses, writing nothing", async () => {
  const io = fakeIo();
  const r = await saveK8sSettings(io, { ...K8S_DEFAULTS, refreshSeconds: 1 }, null);
  assert.equal(r.ok, false);
  assert.match(r.error, /at least 3/);
  assert.equal(io.writes.length, 0);
  assert.equal(io.execs.length, 0);
});
