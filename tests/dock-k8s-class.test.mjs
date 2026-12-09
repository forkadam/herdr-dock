// Loads dock-k8s's real class against stubbed host modules: first run, the Settings tab's draft, Save, the conflict
// bar, Open k8s.json, and the Add cluster flow (default contexts, Choose file, a typed ~ path, finish).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts, bgs, clearBgs, scrolls } from "./fixtures/host-stubs.mjs";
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
function kubeFake(calls, { namespaces = "default team-a", nsCode = 0, nsStderr = "", fileContexts = "ctx-a\r\n\r\n" } = {}) {
  return async (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    if (cmd === "node") return { code: 0, stdout: "", stderr: "" };
    if (same(args, CONTEXTS)) return { code: 0, stdout: "dev\nstage\n", stderr: "" };
    if (same(args.slice(0, 4), CONTEXTS)) return { code: 0, stdout: fileContexts, stderr: "" };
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
  const { p, calls } = await page({}, { fileContexts: "ctx-a\nctx-b\n" });
  await p.startAdd(cx);
  herdr.data.pickFiles = ["/k/a.yaml"];
  await p.chooseKubeconfig(cx);
  assert.ok(calls.some((c) => same(c.args, ["config", "get-contexts", "-o", "name", "--kubeconfig", "/k/a.yaml"])));
  assert.equal(p.addFlow.step, "context");
  assert.equal(p.addFlow.kubeconfig, "/k/a.yaml");
  assert.deepEqual(p.addFlow.contexts, ["ctx-a", "ctx-b"]);
});

test("a file with several contexts says to pick one, and each row has an arrow", async () => {
  const { p } = await page({}, { fileContexts: "ctx-a\nctx-b\n" });
  await p.startAdd(cx);
  await p.useKubeconfig("/k/a.yaml", cx);
  assert.equal(p.addFlow.step, "context");
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Pick the context to add"));
  assert.ok(texts().includes("›"));
});

test("a file with one context opens its name and namespace at once", async () => {
  const { p, calls } = await page();
  await p.startAdd(cx);
  herdr.data.pickFiles = ["/k/a.yaml"];
  await p.chooseKubeconfig(cx);
  assert.equal(p.addFlow.step, "details");
  assert.equal(p.addFlow.context, "ctx-a");
  assert.equal(p.addFlow.kubeconfig, "/k/a.yaml");
  assert.deepEqual(p.addFlow.namespaces, ["default", "team-a"]);
  assert.ok(calls.some((c) => c.args.includes("namespaces") && c.args.includes("ctx-a")));
});

test("picking a context shows its name and namespace before kubectl answers", async () => {
  const { p } = await page();
  let release;
  const base = herdr.data.exec;
  herdr.data.exec = (cmd, args, opts) => (args.includes("namespaces")
    ? new Promise((r) => { release = () => r({ code: 0, stdout: "default team-a", stderr: "" }); })
    : base(cmd, args, opts));
  await p.startAdd(cx);
  const pending = p.pickContext("", "dev", cx);
  await new Promise((r) => setImmediate(r));
  assert.equal(p.addFlow.step, "details");
  assert.equal(p.addFlow.name, "dev");
  assert.deepEqual(p.addFlow.namespaces, []);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Asking the cluster for its namespaces…"));
  assert.ok(texts().includes("Add cluster"));
  release();
  await pending;
  assert.deepEqual(p.addFlow.namespaces, ["default", "team-a"]);
});

test("typing in the namespace box filters the list", async () => {
  const { p } = await page({}, { namespaces: "default team-a gitlab" });
  await p.startAdd(cx);
  await p.pickContext("", "dev", cx);
  p.setAddField("namespace", "git", cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("gitlab"));
  assert.ok(!texts().includes("team-a"));
  p.setAddField("namespace", "default", cx); // an exact name shows the whole list
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("team-a"));
});

test("Save with the Add box open saves nothing and says to add or cancel first", async () => {
  const { p } = await page();
  await p.startAdd(cx);
  await p.pickContext("", "dev", cx);
  await p.saveSettings(cx);
  assert.equal(herdr.data.writes.filter((x) => x[0] === settingsPath).length, 0);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Add or cancel the cluster first"));
  p.finishAdd(cx);
  await p.saveSettings(cx);
  assert.equal(herdr.data.writes.filter((x) => x[0] === settingsPath).length, 1);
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

// ---- Task 7: header, tables, Overview, the refresh loop and the badge ----

const BADGE = "dock.page.badge.dock-k8s";
const FLAGS = "--kubeconfig /k/a.yaml --context dev --request-timeout=15s";
const T0 = Date.parse("2026-06-01T12:00:00Z");
const RUN = "true|0|||||2026-01-01T00:00:01Z,";
const CRASH = "false|14|CrashLoopBackOff||||,";
// One pod line as the pods jsonpath prints it (eleven tab-separated fields).
const POD = (name, cs = RUN) => [name, "Running", "", "", "ReplicaSet/web-66b", "node-a", "2026-01-01T00:00:00Z", "", cs, "app", ""].join("\t");
const pods = (...lines) => lines.join("\n") + "\n";
const EVENTS = (...items) => JSON.stringify({ items });
const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
const settle = () => new Promise((r) => setImmediate(r));
const show = () => herdr.data.shared.set("dock.page.active", "dock-k8s");
const hide = () => herdr.data.shared.delete("dock.page.active");
// What a call asks for: "pods", "events", "deployments", "namespaces"; and its namespace.
const verbOf = (args) => args[args.indexOf("get") + 1];
const nsOf = (args) => (args.includes("-n") ? args[args.indexOf("-n") + 1] : null);

// A page with one saved cluster (namespace "team"), its namespaces loaded, the clock at T0. `answer(verb, ns, args)`
// gives each kubectl call's result (or a promise of it); `log` keeps every call's args joined by spaces.
async function k8sPage(answer = () => null, extra = {}) {
  resetHost();
  localStorage.clear();
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [{ id: "c1", name: "dev", kubeconfig: "/k/a.yaml", context: "dev", namespace: "team" }], ...extra }));
  const log = [];
  herdr.data.exec = async (cmd, args) => {
    log.push(args.join(" "));
    const verb = verbOf(args);
    const a = await answer(verb, nsOf(args), args);
    if (a) return a;
    if (verb === "pods") return ok(pods(POD("web-1")));
    if (verb === "events") return ok(EVENTS());
    if (verb === "namespaces") return ok("default other team");
    return ok("");
  };
  const p = new K8s(); p.init({}, cx);
  await p.load();
  herdr.data.checking = false;
  await p.loadNamespaces(cx);
  let clock = T0;
  p.now = () => clock;
  const advance = (ms) => { clock += ms; };
  return { p, log, advance };
}
const kubeCalls = (log) => log.filter((l) => !l.includes(" get namespaces "));

test("shown: one tick refreshes pods then events for the default namespace", async () => {
  const { p, log } = await k8sPage();
  assert.equal(p.namespace, "team");
  p.tab = "pods";
  show();
  log.length = 0;
  p.tick(cx);
  await cx.last;
  assert.equal(log.length, 2);
  assert.ok(log[0].startsWith(`${FLAGS} get pods -n team -o jsonpath=`), log[0]);
  assert.equal(log[1], `${FLAGS} get events -n team -o json`);
  assert.deepEqual(p.rows.pods.map((x) => x.name), ["web-1"]);
  assert.equal(p.loadedAt, T0);
  assert.equal(p.error, null);
  assert.equal(p.busy, false);
  assert.equal(p.view, "c1|team|pods");
});

test("Overview's refresh is pods, deployments, events", async () => {
  const { p, log } = await k8sPage();
  assert.equal(p.tab, "overview");
  show();
  log.length = 0;
  p.tick(cx);
  await cx.last;
  assert.deepEqual(log.map((l) => l.split(" ")[6]), ["pods", "deployments", "events"]);
});

test("hidden: no refresh, and the 60 s check runs pods only", async () => {
  const { p, log, advance } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1", CRASH))) : null));
  log.length = 0;
  p.tick(cx);
  await settle();
  assert.equal(log.length, 1);
  assert.ok(log[0].includes(" get pods -n team "));
  assert.deepEqual(herdr.data.shared.get(BADGE), { count: 1, tone: "bad" });
  advance(30000);
  p.tick(cx);
  await settle();
  assert.equal(log.length, 1); // not yet
  advance(30000);
  p.tick(cx);
  await settle();
  assert.equal(log.length, 2);
  assert.ok(log.every((l) => l.includes(" get pods ")));
  assert.deepEqual(p.rows.pods, []); // the check feeds the badge only
});

test("hidden with check off clears the badge", async () => {
  const { p, log, advance } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1", CRASH))) : null), { checkHidden: false });
  show();
  p.tick(cx);
  await cx.last;
  assert.deepEqual(herdr.data.shared.get(BADGE), { count: 1, tone: "bad" });
  hide();
  log.length = 0;
  advance(1000);
  p.tick(cx);
  await settle();
  assert.equal(herdr.data.shared.get(BADGE), null);
  advance(120000);
  p.tick(cx);
  await settle();
  assert.equal(log.length, 0);
});

test("a tick during a refresh is skipped", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p, log, advance } = await k8sPage((verb) => (verb === "pods" ? gate.then(() => null) : null));
  p.tab = "pods";
  show();
  log.length = 0;
  p.tick(cx);
  const first = cx.last;
  await settle();
  assert.equal(p.busy, true);
  advance(11000); // a refresh is due again
  p.tick(cx);
  await settle();
  assert.equal(log.filter((l) => l.includes(" get pods ")).length, 1);
  release();
  await first;
  assert.equal(p.busy, false);
  advance(11000);
  p.tick(cx);
  await cx.last;
  assert.equal(log.filter((l) => l.includes(" get pods ")).length, 2);
});

test("a reply for the old namespace is dropped", async () => {
  const held = [];
  const { p } = await k8sPage((verb, ns) => (verb === "pods" ? new Promise((r) => held.push({ ns, r })) : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  const old = cx.last;
  await settle();
  assert.equal(held.length, 1);
  p.selectNamespace("other", cx);
  const next = cx.last;
  await settle();
  assert.equal(held.length, 2);
  assert.equal(held[1].ns, "other");
  held[0].r(ok(pods(POD("team-pod"))));
  await old;
  assert.equal(p.namespace, "other");
  assert.deepEqual(p.rows.pods, []);
  assert.equal(p.busy, true); // the refresh for "other" is still running
  held[1].r(ok(pods(POD("other-pod"))));
  await next;
  assert.deepEqual(p.rows.pods.map((x) => x.name), ["other-pod"]);
  assert.equal(p.busy, false);
  assert.equal(p.view, "c1|other|pods");
});

test("a superseded refresh with nothing after it lets the next tick run", async () => {
  const held = [];
  const { p, log, advance } = await k8sPage((verb) => (verb === "pods" ? new Promise((r) => held.push(r)) : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  const old = cx.last;
  await settle();
  p.showTab("settings", cx); // Settings refreshes nothing
  held[0](ok(pods(POD("web-1"))));
  await old;
  assert.deepEqual(p.rows.pods, []);
  assert.equal(p.busy, false);
  p.tab = "pods";
  advance(11000);
  log.length = 0;
  p.tick(cx);
  await settle();
  assert.equal(log.filter((l) => l.includes(" get pods ")).length, 1);
});

test("an error keeps the last rows and shows the message", async () => {
  let fail = false;
  const { p, advance } = await k8sPage((verb) => (fail && verb === "pods" ? { code: 1, stdout: "", stderr: "error: You must be logged in to the server (Unauthorized)" } : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  const before = p.rows.pods;
  assert.equal(before.length, 1);
  fail = true;
  advance(11000);
  p.tick(cx);
  await cx.last;
  assert.equal(p.rows.pods, before);
  assert.equal(p.error.kind, "unauthorized");
  assert.equal(p.loadedAt, T0);
  clearTexts();
  p.render(cx);
  assert.ok(texts().some((s) => /sign in/.test(s)), texts().join(" | "));
  assert.ok(texts().includes("stale · 11s ago"));
  assert.ok(texts().includes("web-1"));
});

test("events that aren't JSON keep the rows and say so", async () => {
  const { p } = await k8sPage((verb) => (verb === "events" ? ok("oops") : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  assert.deepEqual(p.error, { kind: "other", text: "events: not JSON", partial: true }); // the pods came: not stale
  assert.equal(p.busy, false);
});

test("an empty namespace says so", async () => {
  const { p } = await k8sPage((verb) => (verb === "pods" ? ok("") : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("No pods in team"), texts().join(" | "));
  assert.equal(herdr.data.shared.get(BADGE), null);
});

test("the header counts the pods, the last hour's warnings and the age", async () => {
  const recent = { type: "Warning", reason: "BackOff", involvedObject: { kind: "Pod", name: "api-1" }, message: "Back-off restarting", lastTimestamp: new Date(T0 - 60000).toISOString() };
  const old = { ...recent, lastTimestamp: new Date(T0 - 2 * 3600000).toISOString() };
  const { p, advance } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1", CRASH), POD("web-1"))) : verb === "events" ? ok(EVENTS(recent, old)) : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  advance(4000);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("2 pods"), texts().join(" | "));
  assert.ok(texts().includes("▲1"));
  assert.ok(texts().includes("4s ago"));
  assert.ok(Object.keys(handlers()).includes("k8s-refresh:on_click"));
  assert.ok(texts().includes("api-1"));
});

test("search filters by name", async () => {
  const { p } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1"), POD("web-1"))) : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  p.setSearch("API", cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("api-1"));
  assert.ok(!texts().includes("web-1"));
  assert.ok(texts().includes("1 pods"));
});

test("overview count click opens Pods filtered", async () => {
  const { p } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1", CRASH), POD("web-1"))) : null));
  show();
  p.tick(cx);
  await cx.last;
  clearTexts();
  p.render(cx);
  assert.ok(Object.keys(handlers()).includes("k8s-overview-crashLooping:on_click"));
  for (const key of ["Running", "Pending", "Failed", "Succeeded", "notReady"]) assert.ok(Object.keys(handlers()).includes(`k8s-overview-${key}:on_click`), key);
  handlers()["k8s-overview-crashLooping:on_click"]({}, cx);
  assert.equal(p.tab, "pods");
  assert.equal(p.podFilter, "crashLooping");
  await cx.last;
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("api-1"));
  assert.ok(!texts().includes("web-1"));
});

test("the namespace switch lists the cluster's namespaces, its default first", async () => {
  const { p } = await k8sPage();
  assert.deepEqual(p.namespaces, ["team", "default", "other"]);
  p.render(cx);
  handlers()["k8s-ns:on_click"]({}, cx);
  p.render(cx);
  assert.ok(Object.keys(handlers()).includes("k8s-ns-2:on_click"));
  handlers()["k8s-ns-2:on_click"]({}, cx);
  assert.equal(p.namespace, "other");
});

test("a cluster that may not list namespaces takes a typed one", async () => {
  const { p } = await k8sPage((verb) => (verb === "namespaces" ? { code: 1, stdout: "", stderr: 'Error from server (Forbidden): namespaces is forbidden: User "u" cannot list' } : null));
  assert.equal(p.nsTyped, true);
  assert.deepEqual(p.namespaces, ["team"]);
  p.inputs.namespace.set_value("typed-ns");
  p.inputs.namespace._on.submit({}, cx);
  assert.equal(p.namespace, "typed-ns");
});

test("the chosen namespace is remembered", async () => {
  const { p } = await k8sPage();
  p.selectNamespace("other", cx);
  await cx.last;
  assert.deepEqual(JSON.parse(localStorage.getItem("dock-k8s.view")), { cluster: "c1", ns: { c1: "other" } });
  const again = new K8s(); again.init({}, cx);
  await again.load();
  assert.equal(again.clusterId, "c1");
  assert.equal(again.namespace, "other");
});

test("badge: a crash looping pod gives tone bad", async () => {
  const { p } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1", CRASH), POD("web-1"))) : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  assert.deepEqual(herdr.data.shared.get(BADGE), { count: 1, tone: "bad" });
  assert.equal(p.rows.pods[0].name, "api-1"); // problems first
});

test("switching namespace on the Events tab clears the old badge", async () => {
  const { p } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1", CRASH))) : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  assert.deepEqual(herdr.data.shared.get(BADGE), { count: 1, tone: "bad" });
  p.tab = "events"; // Events' refresh asks for no pods, so nothing would set the badge again
  p.selectNamespace("other", cx);
  assert.equal(herdr.data.shared.get(BADGE), null);
  await cx.last;
  assert.equal(herdr.data.shared.get(BADGE), null);
});

test("removing the last cluster clears the badge", async () => {
  const { p, log, advance } = await k8sPage((verb) => (verb === "pods" ? ok(pods(POD("api-1", CRASH))) : null));
  show();
  p.tick(cx);
  await cx.last;
  assert.deepEqual(herdr.data.shared.get(BADGE), { count: 1, tone: "bad" });
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [] }));
  await p.reloadSettings(cx);
  assert.equal(p.clusterId, null);
  assert.equal(herdr.data.shared.get(BADGE), null);
  herdr.data.shared.set(BADGE, { count: 1, tone: "bad" }); // left by anything else: the tick clears it too
  log.length = 0;
  advance(11000);
  p.tick(cx);
  assert.equal(herdr.data.shared.get(BADGE), null);
  assert.equal(log.length, 0);
});

// ---- Task 8: the pod detail panel ----

// `kubectl get pod <name> -o json` for a pod whose one container was OOM killed and now crash loops.
const POD_JSON = (name) => JSON.stringify({
  metadata: { name, namespace: "team", ownerReferences: [{ kind: "ReplicaSet", name: "web-66b" }] },
  spec: { nodeName: "node-a", containers: [{ name: "app", image: "registry.example/app:1.2" }] },
  status: {
    podIP: "10.0.0.5", qosClass: "Burstable", startTime: "2026-06-01T10:00:00Z",
    conditions: [{ type: "Ready", status: "False", reason: "ContainersNotReady" }],
    containerStatuses: [{ name: "app", ready: false, restartCount: 14, state: { waiting: { reason: "CrashLoopBackOff" } },
      lastState: { terminated: { reason: "OOMKilled", exitCode: 137 } } }],
  },
});
const POD_EVENT = (name) => ({ type: "Warning", reason: "BackOff", involvedObject: { kind: "Pod", name }, message: `Back-off restarting ${name}`, count: 3, lastTimestamp: new Date(T0 - 120000).toISOString() });
const isPodEvents = (args) => args.includes("--field-selector");
// The pod's JSON and its events (by the pod named in the field selector), else k8sPage's defaults.
const detailAnswer = (verb, _ns, args) => {
  if (verb === "pod") return ok(POD_JSON(args[args.indexOf("pod") + 1]));
  if (verb === "events" && isPodEvents(args)) return ok(EVENTS(POD_EVENT(args[args.indexOf("--field-selector") + 1].split("involvedObject.name=")[1])));
  return null;
};

// A page on Pods with its rows loaded (web-1, api-1).
async function podsPage(answer = detailAnswer) {
  const r = await k8sPage((verb, ns, args) => answer(verb, ns, args) ?? (verb === "pods" ? ok(pods(POD("web-1"), POD("api-1"))) : null));
  r.p.tab = "pods";
  show();
  r.p.tick(cx);
  await cx.last;
  r.log.length = 0;
  return r;
}

test("clicking a pod loads its JSON and its events", async () => {
  const { p, log } = await podsPage();
  p.render(cx);
  handlers()["k8s-pod-web-1:on_click"]({}, cx);
  assert.equal(p.selected, "web-1");
  await cx.last;
  assert.deepEqual(log, [
    `${FLAGS} get pod web-1 -n team -o json`,
    `${FLAGS} get events -n team --field-selector involvedObject.kind=Pod,involvedObject.name=web-1 -o json`,
  ]);
  assert.equal(p.detail.loading, false);
  assert.equal(p.detail.error, null);
  assert.equal(p.detail.model.name, "web-1");
  assert.deepEqual(p.detail.events.map((e) => e.reason), ["BackOff"]);
  clearBgs();
  clearTexts();
  p.render(cx);
  assert.equal(bgs()["k8s-pod-web-1"], "selected"); // the pod's row stays highlighted
  assert.notEqual(bgs()["k8s-pod-api-1"], "selected");
  assert.ok(texts().includes("Back-off restarting web-1"), texts().join(" | "));
  assert.ok(!texts().includes("NODE")); // the table narrows: the panel shows owner and node
  assert.ok(Object.keys(handlers()).includes("k8s-detail-close:on_click"));
  assert.ok(Object.keys(handlers()).includes("k8s-detail-refresh:on_click"));
});

test("the panel shows containers and last termination", async () => {
  const { p } = await podsPage();
  await p.openPod("web-1", cx);
  clearTexts();
  p.render(cx);
  for (const s of ["ReplicaSet web-66b", "node-a", "10.0.0.5", "Burstable", "Ready", "ContainersNotReady", "app", "registry.example/app:1.2",
    "waiting", "CrashLoopBackOff", "14", "OOMKilled", "137"]) assert.ok(texts().includes(s), `${s} in ${texts().join(" | ")}`);
});

test("close drops the detail", async () => {
  const { p } = await podsPage();
  await p.openPod("web-1", cx);
  p.render(cx);
  handlers()["k8s-detail-close:on_click"]({}, cx);
  assert.equal(p.selected, null);
  assert.equal(p.detail, null);
  clearBgs();
  clearTexts();
  p.render(cx);
  assert.notEqual(bgs()["k8s-pod-web-1"], "selected");
  assert.ok(!texts().includes("OOMKilled"));
  assert.ok(!texts().includes("Burstable"));
  assert.ok(texts().includes("NODE")); // the table is full width again
});

test("switching namespace closes the panel, and a late reply is dropped", async () => {
  const held = [];
  const { p } = await podsPage((verb, ns, args) => (verb === "pod" ? new Promise((r) => held.push(r)) : detailAnswer(verb, ns, args)));
  const opening = p.openPod("web-1", cx);
  await settle();
  assert.equal(held.length, 1);
  assert.equal(p.detail.loading, true);
  p.selectNamespace("other", cx);
  assert.equal(p.selected, null);
  assert.equal(p.detail, null);
  held[0](ok(POD_JSON("web-1")));
  await opening;
  await settle();
  assert.equal(p.selected, null);
  assert.equal(p.detail, null);
});

test("a detail error shows in the panel, the table stays", async () => {
  const { p } = await podsPage((verb, ns, args) => (verb === "pod" ? ok("oops") : detailAnswer(verb, ns, args)));
  const rows = p.rows.pods;
  await p.openPod("web-1", cx);
  assert.equal(p.detail.error, "pod: not JSON");
  assert.equal(p.detail.loading, false);
  assert.equal(p.error, null);
  assert.equal(p.rows.pods, rows);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("pod: not JSON"), texts().join(" | "));
  assert.ok(texts().includes("web-1"));
  assert.ok(texts().includes("api-1"));
});

test("opening another pod while one loads: the newer wins", async () => {
  const held = [];
  const { p } = await podsPage((verb, ns, args) => (verb === "pod" && args.includes("web-1") ? new Promise((r) => held.push(r)) : detailAnswer(verb, ns, args)));
  const first = p.openPod("web-1", cx);
  await settle();
  await p.openPod("api-1", cx);
  assert.equal(p.detail.model.name, "api-1");
  held[0](ok(POD_JSON("web-1")));
  await first;
  assert.equal(p.selected, "api-1");
  assert.equal(p.detail.model.name, "api-1");
  assert.deepEqual(p.detail.events.map((e) => e.message), ["Back-off restarting api-1"]);
});

test("a tick doesn't re-fetch the detail; ⟳ reloads it", async () => {
  const { p, log, advance } = await podsPage();
  await p.openPod("web-1", cx);
  log.length = 0;
  advance(11000);
  p.tick(cx);
  await cx.last;
  assert.ok(log.length > 0);
  assert.ok(!log.some((l) => l.includes(" get pod ") || l.includes("--field-selector")), log.join("\n"));
  log.length = 0;
  p.render(cx);
  handlers()["k8s-detail-refresh:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(log, [
    `${FLAGS} get pod web-1 -n team -o json`,
    `${FLAGS} get events -n team --field-selector involvedObject.kind=Pod,involvedObject.name=web-1 -o json`,
  ]);
  assert.equal(p.detail.model.name, "web-1");
});

// ---- review fixes ----

const remembered = () => JSON.parse(localStorage.getItem("dock-k8s.view") ?? "null");
// Every task spawned since mark() has finished (earlier tests leave held ones pending).
const mark = () => cx.tasks.length;
const drain = async (from) => { for (let i = 0; i < 5; i++) { await Promise.all(cx.tasks.slice(from)); await settle(); } };

// F1: the namespace is remembered per cluster id; an id that now names another cluster starts fresh.
test("a removed cluster's id reused for a new one lands on the new cluster's default namespace", async () => {
  const { p, log, advance } = await k8sPage((verb, _ns, args) => (verb === "namespaces" ? ok(args.includes("dev") ? "team old-only" : "default other") : null));
  p.selectNamespace("old-only", cx);
  await cx.last;
  assert.deepEqual(p.namespaces, ["team", "old-only"]);
  p.removeCluster("c1", cx);
  await p.pickContext("", "new-ctx", cx);
  p.finishAdd(cx);
  assert.equal(p.draft.clusters[0].id, "c1"); // the only cluster: c1 again
  await p.saveSettings(cx);
  assert.equal(p.clusterId, "c1");
  assert.equal(p.namespace, "default");
  assert.deepEqual(p.namespaces, ["default"]);
  assert.equal(p.nsTyped, false);
  assert.notEqual(remembered()?.ns?.c1, "old-only");
  show();
  log.length = 0;
  advance(11000);
  const from = mark();
  p.tick(cx);
  await drain(from);
  assert.ok(log.some((l) => l.includes("--context new-ctx") && l.includes(" get namespaces ")), log.join("\n"));
  assert.ok(log.some((l) => l.includes("--context new-ctx") && l.includes(" get pods -n default ")), log.join("\n"));
  assert.ok(!log.some((l) => l.includes("old-only")), log.join("\n"));
  assert.deepEqual(p.namespaces, ["default", "other"]);
  clearTexts();
  p.render(cx);
  assert.ok(!texts().includes("No pods in old-only"));
});

test("a hand edit that changes the context under the same id resets the namespace", async () => {
  const { p } = await k8sPage();
  p.selectNamespace("other", cx);
  await cx.last;
  assert.equal(p.namespace, "other");
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [{ id: "c1", name: "dev", kubeconfig: "/k/a.yaml", context: "prod", namespace: "team2" }] }));
  await p.reloadSettings(cx);
  assert.equal(p.clusterId, "c1");
  assert.equal(p.namespace, "team2");
  assert.deepEqual(p.namespaces, ["team2"]);
  assert.equal(p.nsFor, null);
  assert.notEqual(remembered()?.ns?.c1, "other");
});

test("a hand edit that only renames the cluster keeps the namespace", async () => {
  const { p } = await k8sPage();
  p.selectNamespace("other", cx);
  await cx.last;
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, clusters: [{ id: "c1", name: "renamed", kubeconfig: "/k/a.yaml", context: "dev", namespace: "team" }] }));
  await p.reloadSettings(cx);
  assert.equal(p.namespace, "other");
  assert.equal(remembered().ns.c1, "other");
});

test("a saved Remove forgets the removed cluster's namespace", async () => {
  const { p } = await k8sPage();
  p.selectNamespace("other", cx);
  await cx.last;
  assert.equal(remembered().ns.c1, "other");
  p.removeCluster("c1", cx);
  await p.saveSettings(cx);
  assert.equal(p.clusterId, null);
  assert.equal(remembered().ns.c1, undefined);
});

// F2: init and sidecar containers in the panel.
test("the panel labels init and sidecar containers", async () => {
  const INIT_POD = JSON.stringify({
    metadata: { name: "web-1", namespace: "team" },
    spec: { initContainers: [{ name: "migrate", image: "img:init" }, { name: "proxy", image: "img:side", restartPolicy: "Always" }], containers: [{ name: "app", image: "img:app" }] },
    status: {
      initContainerStatuses: [
        { name: "migrate", ready: true, restartCount: 0, state: { terminated: { reason: "Completed", exitCode: 0 } } },
        { name: "proxy", ready: false, restartCount: 4, state: { waiting: { reason: "CrashLoopBackOff" } } },
      ],
      containerStatuses: [{ name: "app", ready: true, restartCount: 0, state: { running: {} } }],
    },
  });
  const { p } = await podsPage((verb, ns, args) => (verb === "pod" ? ok(INIT_POD) : detailAnswer(verb, ns, args)));
  await p.openPod("web-1", cx);
  clearTexts();
  p.render(cx);
  const t = texts();
  for (const s of ["migrate", "init", "proxy", "sidecar", "CrashLoopBackOff", "4", "Completed", "app"]) assert.ok(t.includes(s), `${s} in ${t.join(" | ")}`);
  assert.ok(t.indexOf("migrate") < t.indexOf("proxy") && t.indexOf("proxy") < t.lastIndexOf("app"), t.join(" | "));
  assert.ok(!t.includes("main"));
});

// F3: a namespace list that failed for any reason but Forbidden keeps the list menu and is asked again.
const UNAUTH = { code: 1, stdout: "", stderr: "error: You must be logged in to the server (Unauthorized)" };
const FORBIDDEN = { code: 1, stdout: "", stderr: 'Error from server (Forbidden): namespaces is forbidden: User "u" cannot list' };
const nsCalls = (log) => log.filter((l) => l.includes(" get namespaces ")).length;

test("a namespace list that failed (not Forbidden) keeps the list and is asked again after the next good refresh", async () => {
  let nsFail = true;
  const { p, log, advance } = await k8sPage((verb) => (verb === "namespaces" && nsFail ? UNAUTH : null));
  assert.equal(p.nsTyped, false);
  assert.deepEqual(p.namespaces, ["team"]);
  p.tab = "pods";
  show();
  log.length = 0;
  let from = mark();
  p.tick(cx);
  await drain(from);
  assert.equal(p.error, null); // the table refresh went through
  assert.deepEqual(p.rows.pods.map((x) => x.name), ["web-1"]);
  assert.equal(nsCalls(log), 1); // asked again after the good refresh (still failing)
  assert.equal(p.nsTyped, false);
  nsFail = false;
  log.length = 0;
  advance(11000);
  from = mark();
  p.tick(cx);
  await drain(from);
  assert.equal(nsCalls(log), 1);
  assert.deepEqual(p.namespaces, ["team", "default", "other"]);
  log.length = 0;
  advance(11000);
  from = mark();
  p.tick(cx);
  await drain(from);
  assert.equal(nsCalls(log), 0); // filled: not asked every refresh
});

test("a failed namespace list shows the default and the current namespace; ⟳ asks again", async () => {
  let nsFail = false;
  const { p, log } = await k8sPage((verb) => (verb === "namespaces" && nsFail ? UNAUTH : null));
  p.selectNamespace("other", cx);
  await cx.last;
  nsFail = true;
  await p.loadNamespaces(cx);
  assert.equal(p.nsTyped, false);
  assert.deepEqual(p.namespaces, ["team", "other"]);
  p.render(cx);
  handlers()["k8s-ns:on_click"]({}, cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Couldn't list this cluster's namespaces; ⟳ asks again"), texts().join(" | "));
  assert.ok(Object.keys(handlers()).includes("k8s-ns-1:on_click"));
  p.toggleMenu(null, cx);
  nsFail = false;
  p.tab = "pods";
  show();
  log.length = 0;
  p.render(cx);
  const from = mark();
  handlers()["k8s-refresh:on_click"]({}, cx);
  await drain(from);
  assert.equal(nsCalls(log), 1);
  assert.deepEqual(p.namespaces, ["team", "default", "other"]);
});

test("a Forbidden namespace list gives the typed input and isn't asked again every refresh", async () => {
  const { p, log, advance } = await k8sPage((verb) => (verb === "namespaces" ? FORBIDDEN : null));
  assert.equal(p.nsTyped, true);
  p.tab = "pods";
  show();
  log.length = 0;
  for (let i = 0; i < 3; i++) {
    advance(11000);
    const from = mark();
    p.tick(cx);
    await drain(from);
  }
  assert.equal(p.error, null);
  assert.equal(nsCalls(log), 0);
  assert.equal(p.nsTyped, true);
});

// F4: Add says why kubectl's contexts couldn't be listed.
test("Add when kubectl can't start says kubectl wasn't found, not that it listed no contexts", async () => {
  const { p } = await page();
  herdr.data.exec = async () => { throw new Error("spawn kubectl ENOENT"); };
  await p.startAdd(cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("kubectl not found at kubectl (Settings → kubectl path)"), texts().join(" | "));
  assert.ok(!texts().includes("kubectl listed no contexts"));
  assert.ok(Object.keys(handlers()).includes("k8s-add-file:on_click"));
});

test("Add when kubectl lists no contexts still says so", async () => {
  const { p } = await page();
  herdr.data.exec = async () => ({ code: 0, stdout: "\n", stderr: "" });
  await p.startAdd(cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("kubectl listed no contexts"), texts().join(" | "));
});

// F5: Edit per cluster.
const TWO = JSON.stringify({ v: 1, clusters: [
  { id: "c1", name: "dev", kubeconfig: "", context: "dev", namespace: "default" },
  { id: "c2", name: "stage", kubeconfig: "/k/s.yaml", context: "stage-ctx", namespace: "web", note: "kept" },
] });

async function editing(id = "c2") {
  const r = await page({ [settingsPath]: TWO });
  r.p.showTab("settings", cx);
  r.p.render(cx);
  handlers()[`k8s-cluster-edit-${id}:on_click`]({}, cx);
  await cx.last;
  return r;
}

test("Edit opens the box prefilled with that cluster", async () => {
  const { p, calls } = await editing();
  assert.deepEqual({ ...p.addFlow, namespaces: undefined }, { step: "details", kubeconfig: "/k/s.yaml", context: "stage-ctx", name: "stage", namespace: "web", namespaces: undefined });
  assert.deepEqual(p.addFlow.namespaces, ["default", "team-a"]);
  assert.deepEqual(calls.at(-1).args.slice(0, 4), ["--kubeconfig", "/k/s.yaml", "--context", "stage-ctx"]);
  assert.equal(p.inputs.clusterName.value(), "stage");
  assert.equal(p.inputs.clusterNamespace.value(), "web");
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Edit cluster"), texts().join(" | "));
  assert.ok(Object.keys(handlers()).includes("k8s-add-change:on_click"));
  assert.ok(Object.keys(handlers()).includes("k8s-cluster-remove-c2:on_click"));
});

test("finishing an Edit keeps the id and the position", async () => {
  const { p } = await editing();
  p.setAddField("name", "stage-2", cx);
  p.setAddNamespace("team-a", cx);
  p.finishAdd(cx);
  assert.equal(p.formMessage, null);
  assert.equal(p.addFlow, null);
  assert.equal(p.draft.clusters.length, 2);
  assert.deepEqual(p.draft.clusters[1], { id: "c2", name: "stage-2", kubeconfig: "/k/s.yaml", context: "stage-ctx", namespace: "team-a", note: "kept" });
  assert.deepEqual(p.draft.clusters[0], { id: "c1", name: "dev", kubeconfig: "", context: "dev", namespace: "default" });
  assert.equal(p.draft.dirty, true);
});

test("an Edit can't take another cluster's name, but keeps its own", async () => {
  const { p } = await editing();
  p.setAddField("name", "dev", cx);
  p.finishAdd(cx);
  assert.match(p.formMessage, /already named dev/);
  assert.equal(p.draft.clusters[1].name, "stage");
  p.setAddField("name", "stage", cx);
  p.finishAdd(cx);
  assert.equal(p.formMessage, null);
  assert.equal(p.addFlow, null);
  assert.equal(p.draft.dirty, false); // nothing changed
});

test("Cancel leaves the edited cluster as it was", async () => {
  const { p } = await editing();
  p.setAddField("name", "other", cx);
  p.render(cx);
  handlers()["k8s-add-cancel:on_click"]({}, cx);
  assert.equal(p.addFlow, null);
  assert.equal(p.draft.clusters[1].name, "stage");
  assert.equal(p.draft.dirty, false);
  await p.startAdd(cx); // Add after an Edit adds
  await p.pickContext("", "dev", cx);
  p.setAddField("name", "third", cx);
  p.finishAdd(cx);
  assert.deepEqual(p.draft.clusters.map((c) => c.id), ["c1", "c2", "c3"]);
});

test("Edit, change the context, Save: the page starts on the new default namespace", async () => {
  const { p } = await k8sPage((verb, _ns, args) => (verb === "namespaces" ? ok(args.includes("prod-ctx") ? "default apps" : "default other team") : null));
  p.selectNamespace("other", cx);
  await cx.last;
  await p.startEdit("c1", cx);
  assert.equal(p.addFlow.context, "dev");
  await p.changeContext(cx);
  assert.equal(p.addFlow.step, "source");
  await p.pickContext("", "prod-ctx", cx);
  assert.equal(p.addFlow.name, "dev"); // the edited cluster's name stays
  p.setAddNamespace("apps", cx);
  p.finishAdd(cx);
  assert.deepEqual(p.draft.clusters, [{ id: "c1", name: "dev", kubeconfig: "", context: "prod-ctx", namespace: "apps" }]);
  await p.saveSettings(cx);
  assert.equal(p.clusterId, "c1");
  assert.equal(p.namespace, "apps");
  assert.deepEqual(p.namespaces, ["apps"]);
  assert.equal(p.nsFor, null);
  assert.notEqual(remembered()?.ns?.c1, "other");
});

test("Edit that only renames, Save: the namespace shown stays", async () => {
  const { p } = await k8sPage();
  p.selectNamespace("other", cx);
  await cx.last;
  await p.startEdit("c1", cx);
  p.setAddField("name", "dev-renamed", cx);
  p.finishAdd(cx);
  await p.saveSettings(cx);
  assert.equal(p.cluster().name, "dev-renamed");
  assert.equal(p.namespace, "other");
});

// F6: a failed hidden check doesn't keep the old count.
test("a hidden check that fails clears the badge", async () => {
  let fail = false;
  const { p, advance } = await k8sPage((verb) => (verb === "pods" ? (fail ? UNAUTH : ok(pods(POD("api-1", CRASH)))) : null));
  show();
  p.tick(cx);
  await cx.last;
  assert.deepEqual(herdr.data.shared.get(BADGE), { count: 1, tone: "bad" });
  hide();
  fail = true;
  advance(60000);
  const from = mark();
  p.tick(cx);
  await drain(from);
  assert.equal(herdr.data.shared.get(BADGE), null);
});

// F7: refreshSeconds 0 and timeoutSeconds 0, written by hand.
test("hand-edited 0 s refresh and timeout: refreshes 3 s apart, each call with a 1 s timeout", async () => {
  const { p, log, advance } = await k8sPage(() => null, { refreshSeconds: 0, timeoutSeconds: 0 });
  p.tab = "pods";
  show();
  log.length = 0;
  const fulls = () => log.filter((l) => l.includes(" get pods ")).length;
  for (let i = 0; i < 4; i++) {
    const from = mark();
    p.tick(cx);
    await drain(from);
    advance(1000);
  }
  assert.equal(fulls(), 2); // at 0 s and 3 s
  assert.ok(log.length > 0 && log.every((l) => l.includes("--request-timeout=1s")), log.join("\n"));
});

// Residual fix: every cluster whose target changed forgets its namespace, not only the shown one; an empty or missing
// k8s.json forgets nothing.
const TWO_K = [
  { id: "c1", name: "dev", kubeconfig: "/k/a.yaml", context: "dev", namespace: "team" },
  { id: "c2", name: "two", kubeconfig: "/k/a.yaml", context: "dev", namespace: "team" },
];
async function twoPage() {
  const r = await k8sPage(() => null, { clusters: TWO_K });
  r.p.selectCluster("c2", cx);
  r.p.selectNamespace("old-only", cx);
  r.p.selectCluster("c1", cx);
  await settle();
  assert.deepEqual(remembered(), { cluster: "c1", ns: { c1: "team", c2: "old-only" } });
  return r;
}

test("a cluster not shown, removed and replaced under its id, forgets its namespace", async () => {
  const { p } = await twoPage();
  p.removeCluster("c2", cx);
  await p.pickContext("", "new-ctx", cx);
  p.finishAdd(cx);
  assert.deepEqual(p.draft.clusters.map((c) => `${c.id}:${c.context}`), ["c1:dev", "c2:new-ctx"]);
  await p.saveSettings(cx);
  assert.equal(remembered().ns.c2, undefined);
  assert.equal(remembered().ns.c1, "team");
  p.selectCluster("c2", cx);
  assert.equal(p.namespace, "default");
  await settle();
});

test("a cluster not shown whose context an Edit changes forgets its namespace", async () => {
  const { p } = await twoPage();
  await p.startEdit("c2", cx);
  await p.changeContext(cx);
  await p.pickContext("", "new-ctx", cx);
  p.setAddNamespace("default", cx);
  p.finishAdd(cx);
  await p.saveSettings(cx);
  assert.equal(remembered().ns.c2, undefined);
  p.selectCluster("c2", cx);
  assert.equal(p.cluster().context, "new-ctx");
  assert.equal(p.namespace, "default");
  await settle();
});

test("an empty or missing k8s.json for a moment forgets no namespace", async () => {
  const { p } = await twoPage();
  p.selectCluster("c2", cx);
  p.selectNamespace("other", cx);
  await settle();
  const before = remembered();
  assert.deepEqual(before, { cluster: "c2", ns: { c1: "team", c2: "other" } });
  const good = JSON.stringify({ v: 1, clusters: TWO_K });
  for (const gap of ["", "  \n", null]) {
    if (gap === null) herdr.data.files.delete(settingsPath);
    else herdr.data.files.set(settingsPath, gap);
    await p.reloadSettings(cx);
    assert.equal(p.clusterId, null);
    assert.deepEqual(remembered(), before, `after ${JSON.stringify(gap)}`);
    herdr.data.files.set(settingsPath, good);
    await p.reloadSettings(cx);
    assert.equal(p.clusterId, "c2");
    assert.equal(p.namespace, "other");
  }
});

// Commands (`herdr-app do dock-k8s.<name>`, or a key in keys.json): the tabs, the pods one by one, close, refresh.
test("command tab-<id> shows that tab, an unknown one does nothing", async () => {
  const { p } = await k8sPage();
  p.command("tab-events", cx);
  assert.equal(p.tab, "events");
  p.command("tab-settings", cx);
  assert.equal(p.tab, "settings");
  p.command("tab-nope", cx);
  assert.equal(p.tab, "settings");
});

test("commands next and prev open the pods in table order on Pods, close closes the panel", async () => {
  const { p } = await podsPage();
  const order = p.rows.pods.map((x) => x.name);
  p.command("next", cx);
  assert.equal(p.selected, order[0]);
  await cx.last;
  assert.equal(p.detail.model.name, order[0]);
  p.command("next", cx);
  assert.equal(p.selected, order[1]);
  p.command("next", cx); // stays on the last
  assert.equal(p.selected, order[1]);
  p.command("prev", cx);
  assert.equal(p.selected, order[0]);
  assert.deepEqual(scrolls(), [0, 1, 0]); // each pod opened is brought into view (its row's index in the table)
  p.command("close", cx);
  assert.equal(p.selected, null);
  p.tab = "events";
  p.command("next", cx); // only on Pods
  assert.equal(p.selected, null);
});

test("with the panel open the table keeps NAME and STATUS only (the panel shows the rest)", async () => {
  const { p } = await podsPage();
  await p.openPod("web-1", cx);
  clearTexts();
  p.render(cx);
  for (const gone of ["READY", "RESTARTS", "OWNER", "NODE", "AGE"]) assert.ok(!texts().includes(gone), gone);
  assert.ok(texts().includes("NAME") && texts().includes("STATUS"));
});

// The pod table keeps the columns that fit the measured width (k8s-main's on_size_change), dropping NODE, OWNER, AGE,
// RESTARTS, READY in that order; the panel takes 400 of it.
const podTitles = (p) => { clearTexts(); p.render(cx); return ["NAME", "READY", "STATUS", "RESTARTS", "OWNER", "NODE", "AGE"].filter((x) => texts().includes(x)); };

test("a wide page keeps every pod column, also beside the open panel", async () => {
  const { p } = await podsPage();
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 1400, height: 900 }, cx);
  assert.deepEqual(podTitles(p), ["NAME", "READY", "STATUS", "RESTARTS", "OWNER", "NODE", "AGE"]);
  await p.openPod("web-1", cx);
  assert.deepEqual(podTitles(p), ["NAME", "READY", "STATUS", "RESTARTS", "OWNER", "NODE", "AGE"]); // 1000 left
});

test("a narrow page drops NODE and OWNER; beside the panel only NAME and STATUS stay", async () => {
  const { p } = await podsPage();
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 680, height: 900 }, cx);
  assert.deepEqual(podTitles(p), ["NAME", "READY", "STATUS", "RESTARTS", "AGE"]);
  await p.openPod("web-1", cx);
  assert.deepEqual(podTitles(p), ["NAME", "STATUS"]); // 280 left
  handlers()["k8s-main:on_size_change"]({ width: 1000, height: 900 }, cx);
  assert.deepEqual(podTitles(p), ["NAME", "READY", "STATUS", "RESTARTS", "AGE"]); // 600 left
});

test("a narrow page's Events table drops TYPE and COUNT so MESSAGE keeps room; a wide one keeps all", async () => {
  const { p } = await podsPage();
  p.tab = "events";
  const titles = () => { clearTexts(); p.render(cx); return ["TYPE", "REASON", "OBJECT", "MESSAGE", "COUNT", "LAST SEEN"].filter((x) => texts().includes(x)); };
  assert.equal(titles().length, 6); // not measured yet
  handlers()["k8s-main:on_size_change"]({ width: 680, height: 900 }, cx);
  assert.deepEqual(titles(), ["REASON", "OBJECT", "MESSAGE", "LAST SEEN"]);
  handlers()["k8s-main:on_size_change"]({ width: 1400, height: 900 }, cx);
  assert.equal(titles().length, 6);
});

// ---- the Phase 1 review's minor items ----
const FORBID_EVENTS = { code: 1, stdout: "", stderr: 'Error from server (Forbidden): events is forbidden: User "u" cannot list resource "events"' };

test("a failed events call leaves fresh pods fresh: the error shows, the header doesn't say stale", async () => {
  const { p } = await k8sPage((verb) => (verb === "events" ? FORBID_EVENTS : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  assert.equal(p.rows.pods.length, 1);
  assert.equal(p.loadedAt, T0); // the pods came now
  assert.equal(p.error.kind, "forbidden");
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("0s ago"), texts().join(" | "));
  assert.ok(!texts().some((s) => s.startsWith("stale")));
  assert.ok(texts().some((s) => s.startsWith("events: no permission")), texts().join(" | "));
});

test("on the Events tab a failed events call is stale", async () => {
  const { p } = await k8sPage((verb) => (verb === "events" ? FORBID_EVENTS : null));
  p.tab = "events";
  show();
  p.tick(cx);
  await cx.last;
  assert.equal(p.loadedAt, null);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("stale"));
});

test("a namespace the cluster doesn't list says so in place of 'No pods'", async () => {
  const { p } = await k8sPage((verb, ns) => (verb === "pods" && ns === "gone" ? ok("") : null));
  p.tab = "pods";
  show();
  p.selectNamespace("gone", cx);
  await cx.last;
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("gone isn't a namespace on this cluster; pick another"), texts().join(" | "));
  p.selectNamespace("other", cx); // listed: the plain line
  await cx.last;
  p.rows.pods = [];
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("No pods in other"));
});

test("after 'signed out' the page stops asking by itself until ⟳ or a switch", async () => {
  let fail = true;
  const { p, log, advance } = await k8sPage((verb) => (fail && verb === "pods" ? UNAUTH : null));
  p.tab = "pods";
  show();
  p.tick(cx);
  await cx.last;
  assert.equal(p.error.kind, "unauthorized");
  log.length = 0;
  advance(60000);
  p.tick(cx);
  await cx.last;
  assert.deepEqual(kubeCalls(log), []); // no sign-in helper started every refresh
  clearTexts();
  p.render(cx);
  assert.ok(texts().some((s) => /then press ⟳/.test(s)), texts().join(" | "));
  fail = false;
  p.refreshNow(cx);
  await cx.last;
  assert.equal(p.error, null);
  advance(11000);
  log.length = 0;
  p.tick(cx);
  await cx.last;
  assert.ok(kubeCalls(log).length > 0); // back to refreshing by itself
});

test("hidden: after 'signed out' the badge check stops too", async () => {
  const { p, log, advance } = await k8sPage((verb) => (verb === "pods" ? UNAUTH : null));
  hide();
  advance(61000);
  p.tick(cx);
  await cx.last;
  log.length = 0;
  advance(61000);
  p.tick(cx);
  await cx.last;
  assert.deepEqual(kubeCalls(log), []);
});

test("picking the namespace or cluster already shown starts no second refresh", async () => {
  const { p, log } = await podsPage();
  p.selectNamespace("team", cx);
  p.selectCluster("c1", cx);
  await cx.last;
  assert.deepEqual(kubeCalls(log), []);
  assert.equal(p.rows.pods.length, 2); // the rows stay
});

test("a selected pod that's gone from the list says so in its panel", async () => {
  let gone = false;
  const { p, advance } = await podsPage((verb, ns, args) => detailAnswer(verb, ns, args) ?? (verb === "pods" && gone ? ok(pods(POD("api-1"))) : null));
  await p.openPod("web-1", cx);
  clearTexts();
  p.render(cx);
  assert.ok(!texts().includes("This pod is gone from the namespace"));
  gone = true;
  advance(11000);
  p.tick(cx);
  await cx.last;
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("This pod is gone from the namespace"), texts().join(" | "));
  assert.equal(p.selected, "web-1"); // the panel stays, to read
});

test("the Events table draws at most 300 rows and says how many there are", async () => {
  const many = Array.from({ length: 320 }, (_, i) => POD_EVENT(`p-${i}`));
  const { p } = await k8sPage((verb) => (verb === "events" ? ok(EVENTS(...many)) : null));
  p.tab = "events";
  show();
  p.tick(cx);
  await cx.last;
  p.render(cx);
  assert.ok(Object.keys(handlers()).length >= 0);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Showing 300 of 320 events; search by name to narrow them"), texts().slice(-8).join(" | "));
});
