// Loads dock-k8s's real class against stubbed host modules: first run, the Settings tab's draft, Save, the conflict
// bar, Open k8s.json, and the Add cluster flow (default contexts, Choose file, a typed ~ path, finish).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts } from "./fixtures/host-stubs.mjs";
import { parseConfig, DEFAULT_CONFIG } from "../src/shared/config.js";

const herdr = await import("herdr");
const { default: K8s } = await import("../src/mods/dock-k8s/main.js");

const cx = { spawn: (f) => { const p = f(cx); cx.tasks.push(p); cx.last = p; }, tasks: [], afters: [], notify() {}, stop_propagation() {},
  timer: { every() {}, after(ms, f) { const task = { cancelled: false, cancel() { this.cancelled = true; } }; cx.afters.push({ ms, f, task }); return task; } },
  focus_handle: () => ({ focus() {} }), sleep: async () => {} };
const settingsPath = "C:/home/app/herdr-dock/k8s.json";
const CONTEXTS = ["config", "get-contexts", "-o", "name"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// exec answers: kubectl get-contexts (default kubeconfig: "dev\nstage\n"; with --kubeconfig: "ctx-a\n"), namespaces,
// and node (the folder Save makes); every call is kept in `calls`.
function kubeFake(calls, { namespaces = "default team-a", nsCode = 0, nsStderr = "" } = {}) {
  return async (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    if (cmd === "node") return { code: 0, stdout: "", stderr: "" };
    if (same(args, CONTEXTS)) return { code: 0, stdout: "dev\nstage\n", stderr: "" };
    if (same(args.slice(0, 4), CONTEXTS)) return { code: 0, stdout: "ctx-a\r\n\r\n", stderr: "" };
    if (args.includes("namespaces")) return { code: nsCode, stdout: nsCode === 0 ? namespaces : "", stderr: nsStderr };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
}

async function page(files = {}, fake = {}) {
  resetHost();
  for (const [k, v] of Object.entries(files)) herdr.data.files.set(k, v);
  const calls = [];
  herdr.data.exec = kubeFake(calls, fake);
  const p = new K8s(); p.init({}, cx);
  await p.load();
  herdr.data.checking = false;
  return { p, calls };
}

const ONE = JSON.stringify({ v: 1, clusters: [{ id: "c1", name: "dev", kubeconfig: "", context: "dev", namespace: "default" }] });

test("no settings: Settings is shown", async () => {
  const { p } = await page();
  assert.equal(p.tab, "settings");
  assert.equal(p.settingsText, null);
  assert.deepEqual(p.draft.clusters, []);
  assert.equal(p.draft.dirty, false);
  clearTexts();
  p.render(cx);
  assert.ok(Object.keys(handlers()).includes("k8s-add:on_click"));
  assert.ok(Object.keys(handlers()).includes("k8s-save:on_click"));
  assert.ok(Object.keys(handlers()).includes("k8s-tab-pods:on_click"));
});

test("saved clusters: the page opens on Overview, on the first cluster", async () => {
  const { p } = await page({ [settingsPath]: ONE });
  assert.equal(p.tab, "overview");
  assert.equal(p.clusterId, "c1");
  assert.equal(p.namespace, "default");
  p.render(cx);
  handlers()["k8s-tab-settings:on_click"]({}, cx);
  assert.equal(p.tab, "settings");
});

test("Add lists kubectl's default contexts", async () => {
  const { p, calls } = await page();
  await p.startAdd(cx);
  assert.deepEqual(calls.at(-1).args, CONTEXTS);
  assert.equal(calls.at(-1).cmd, "kubectl");
  assert.equal(calls.at(-1).opts.timeout, 20000);
  assert.equal(p.addFlow.step, "source");
  assert.deepEqual(p.addFlow.contexts, ["dev", "stage"]);
  p.render(cx);
  assert.ok(Object.keys(handlers()).includes("k8s-add-ctx-0:on_click"));
  assert.ok(Object.keys(handlers()).includes("k8s-add-file:on_click"));
});

test("Add with no kubectl still offers Choose file (an empty list)", async () => {
  const { p } = await page();
  herdr.data.exec = async () => { throw new Error("spawn kubectl ENOENT"); };
  await p.startAdd(cx);
  assert.equal(p.addFlow.step, "source");
  assert.deepEqual(p.addFlow.contexts, []);
  p.render(cx);
  assert.ok(Object.keys(handlers()).includes("k8s-add-file:on_click"));
});

test("Choose file runs get-contexts for that file", async () => {
  const { p, calls } = await page();
  await p.startAdd(cx);
  herdr.data.pickFiles = ["/k/a.yaml"];
  await p.chooseKubeconfig(cx);
  assert.ok(calls.some((c) => same(c.args, ["config", "get-contexts", "-o", "name", "--kubeconfig", "/k/a.yaml"])));
  assert.equal(p.addFlow.step, "context");
  assert.equal(p.addFlow.kubeconfig, "/k/a.yaml");
  assert.deepEqual(p.addFlow.contexts, ["ctx-a"]);
});

test("a typed ~ path is expanded", async () => {
  const { p, calls } = await page();
  await p.startAdd(cx);
  await p.useKubeconfig("~/.kube/b.yaml", cx);
  assert.ok(calls.some((c) => same(c.args, ["config", "get-contexts", "-o", "name", "--kubeconfig", "C:/home/.kube/b.yaml"])));
  assert.equal(p.addFlow.kubeconfig, "C:/home/.kube/b.yaml");
});

test("a kubeconfig kubectl can't read shows why", async () => {
  const { p } = await page();
  await p.startAdd(cx);
  herdr.data.exec = async () => ({ code: 1, stdout: "", stderr: "error: stat /k/none.yaml: no such file or directory" });
  await p.useKubeconfig("/k/none.yaml", cx);
  assert.equal(p.addFlow.step, "source");
  assert.match(p.formMessage, /kubeconfig not found: \/k\/none\.yaml/);
});

test("picking a context lists its namespaces through kubectlArgs, with default pre-filled", async () => {
  const { p, calls } = await page();
  await p.startAdd(cx);
  await p.useKubeconfig("/k/a.yaml", cx);
  await p.pickContext("/k/a.yaml", "ctx-a", cx);
  const ns = calls.at(-1).args;
  assert.deepEqual(ns.slice(0, 5), ["--kubeconfig", "/k/a.yaml", "--context", "ctx-a", "--request-timeout=15s"]);
  assert.equal(p.addFlow.step, "details");
  assert.equal(p.addFlow.name, "ctx-a");
  assert.equal(p.addFlow.namespace, "default");
  assert.deepEqual(p.addFlow.namespaces, ["default", "team-a"]);
});

test("a context that may not list namespaces takes a typed namespace", async () => {
  const { p } = await page({}, { nsCode: 1, nsStderr: 'Error from server (Forbidden): namespaces is forbidden: User "u" cannot list' });
  await p.startAdd(cx);
  await p.pickContext("", "dev", cx);
  assert.equal(p.addFlow.step, "details");
  assert.deepEqual(p.addFlow.namespaces, []);
  assert.equal(p.addFlow.namespace, "default");
  assert.equal(p.formMessage, null);
});

test("finish adds the cluster to the draft, not the file", async () => {
  const { p } = await page();
  await p.startAdd(cx);
  p.render(cx);
  handlers()["k8s-add-ctx-1:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.addFlow.step, "details");
  p.finishAdd(cx);
  assert.deepEqual(p.draft.clusters[0], { id: "c1", name: "stage", kubeconfig: "", context: "stage", namespace: "default" });
  assert.equal(p.draft.dirty, true);
  assert.equal(p.addFlow, null);
  assert.equal(herdr.data.writes.length, 0);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Settings •"));
});

test("Save writes k8s.json with the cluster", async () => {
  const { p } = await page();
  await p.startAdd(cx);
  await p.pickContext("", "dev", cx);
  p.finishAdd(cx);
  await p.saveSettings(cx);
  const w = herdr.data.writes.filter((x) => x[0] === settingsPath);
  assert.equal(w.length, 1);
  assert.equal(w[0][2], null);
  assert.deepEqual(JSON.parse(w[0][1]), {
    v: 1, clusters: [{ id: "c1", name: "dev", kubeconfig: "", context: "dev", namespace: "default" }],
    refreshSeconds: 10, checkHidden: true, logLines: 200, timeoutSeconds: 15, kubectl: "kubectl",
  });
  assert.equal(p.draft.dirty, false);
  assert.equal(p.settingsText, w[0][1]);
});

test("Save keeps keys it doesn't know", async () => {
  const { p } = await page({ [settingsPath]: JSON.stringify({ v: 1, clusters: [], later: { x: 1 } }) });
  p.setField("refreshSeconds", "20", cx);
  await p.saveSettings(cx);
  const w = herdr.data.writes.find((x) => x[0] === settingsPath);
  assert.deepEqual(JSON.parse(w[1]).later, { x: 1 });
  assert.equal(JSON.parse(w[1]).refreshSeconds, 20);
});

test("Save refuses refreshSeconds 2 and writes nothing", async () => {
  const { p } = await page();
  p.setField("refreshSeconds", "2", cx);
  assert.equal(p.draft.dirty, true);
  await p.saveSettings(cx);
  assert.match(p.formMessage, /at least 3/);
  assert.equal(herdr.data.writes.length, 0);
});

test("Check while hidden toggles in the draft; Revert brings the file back", async () => {
  const { p } = await page({ [settingsPath]: ONE });
  p.showTab("settings", cx);
  p.render(cx);
  handlers()["k8s-check-hidden:on_click"]({}, cx);
  assert.equal(p.draft.checkHidden, false);
  assert.equal(p.draft.dirty, true);
  p.render(cx);
  handlers()["k8s-revert:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.draft.checkHidden, true);
  assert.equal(p.draft.dirty, false);
});

test("the file changed while the draft is clean: the draft follows it", async () => {
  const { p } = await page({ [settingsPath]: ONE });
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [], refreshSeconds: 30 }));
  await p.reloadSettings(cx);
  assert.equal(p.conflict, false);
  assert.equal(p.draft.refreshSeconds, 30);
  assert.deepEqual(p.draft.clusters, []);
});

test("the file changed while the draft is dirty shows the conflict bar; Load file drops the draft", async () => {
  const { p } = await page({ [settingsPath]: ONE });
  p.showTab("settings", cx);
  p.setField("timeoutSeconds", "30", cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [], refreshSeconds: 30 }));
  await p.reloadSettings(cx);
  assert.equal(p.conflict, true);
  assert.equal(p.draft.timeoutSeconds, 30); // the edit is still there
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("k8s.json changed outside this form"));
  assert.ok(Object.keys(handlers()).includes("k8s-conflict-keep:on_click"));
  handlers()["k8s-conflict-load:on_click"]({}, cx);
  await cx.last;
  assert.equal(p.conflict, false);
  assert.equal(p.draft.dirty, false);
  assert.equal(p.draft.timeoutSeconds, 15);
  assert.equal(p.draft.refreshSeconds, 30);
  assert.deepEqual(p.draft.clusters, []);
});

test("Keep editing hides the bar; a Save over the changed file is refused", async () => {
  const { p } = await page({ [settingsPath]: ONE });
  p.showTab("settings", cx);
  p.setField("timeoutSeconds", "30", cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [] }));
  await p.reloadSettings(cx);
  p.render(cx);
  handlers()["k8s-conflict-keep:on_click"]({}, cx);
  assert.equal(p.conflict, false);
  assert.equal(p.draft.timeoutSeconds, 30);
  herdr.data.writeGate = Promise.reject(new Error("stale: the file changed"));
  herdr.data.writeGate.catch(() => {});
  await p.saveSettings(cx);
  assert.equal(p.conflict, true);
  assert.match(p.formMessage, /changed on disk/);
});

test("Keep editing: the bar stays down until the file changes again", async () => {
  const { p } = await page({ [settingsPath]: ONE });
  p.setField("timeoutSeconds", "30", cx);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [] }));
  await p.reloadSettings(cx);
  p.conflict = false; // Keep editing
  await p.reloadSettings(cx);
  assert.equal(p.conflict, false);
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [], refreshSeconds: 40 }));
  await p.reloadSettings(cx);
  assert.equal(p.conflict, true);
});

test("Remove takes a cluster out of the draft", async () => {
  const { p } = await page({ [settingsPath]: ONE });
  p.showTab("settings", cx);
  p.render(cx);
  handlers()["k8s-cluster-remove-c1:on_click"]({}, cx);
  assert.deepEqual(p.draft.clusters, []);
  assert.equal(p.draft.dirty, true);
});

test("Open k8s.json before any save says so", async () => {
  const { p } = await page();
  p.render(cx);
  handlers()["k8s-open-json:on_click"]({}, cx);
  assert.equal(p.formMessage, "k8s.json doesn't exist yet; Save first");
});

test("Open k8s.json opens the file once it exists", async () => {
  const { p, calls } = await page({ [settingsPath]: ONE });
  p.openSettingsFile(cx);
  await cx.last;
  assert.deepEqual(calls.at(-1), { cmd: "open", args: [settingsPath], opts: undefined });
});

test("a broken k8s.json is shown and never saved over", async () => {
  const { p } = await page({ [settingsPath]: "{ nope" });
  assert.match(p.problem, /not valid JSON/);
  clearTexts();
  p.render(cx);
  assert.ok(texts().some((s) => /not valid JSON/.test(s)));
  p.setField("refreshSeconds", "20", cx);
  await p.saveSettings(cx);
  assert.equal(herdr.data.writes.length, 0);
  assert.match(p.formMessage, /fix it first/);
});

test("dock-k8s can only be placed in pages", () => {
  const c = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  c.regions.left.features.push({ mod: "dock-k8s" });
  assert.match(parseConfig(JSON.stringify(c)).error, /dock-k8s can only be placed in regions\.pages/);
  const ok = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  ok.regions.pages.features.push({ mod: "dock-k8s" });
  assert.equal(parseConfig(JSON.stringify(ok)).ok, true);
});
