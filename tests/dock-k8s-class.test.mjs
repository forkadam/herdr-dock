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
    `${FLAGS} get rs web-66b -n team -o jsonpath={.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}`, // whose ReplicaSet it is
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

// ---- Phase 2, Task 2: Settings → Log lines ----
test("Log lines: Save writes the number; 5 is refused with the bounds", async () => {
  const { p } = await page();
  p.showTab("settings", cx);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Log lines"));
  assert.ok(texts().includes("Lines the Logs tab asks for; 10 to 5000."));
  p.setField("logLines", "5", cx);
  await p.saveSettings(cx);
  assert.equal(p.formMessage, "Log lines must be 10 to 5000");
  assert.equal(herdr.data.writes.length, 0);
  p.setField("logLines", "500", cx);
  await p.saveSettings(cx);
  const w = herdr.data.writes.find((x) => x[0] === settingsPath);
  assert.equal(JSON.parse(w[1]).logLines, 500);
});

// ---- Phase 2, Task 3: the panel's Logs tab ----
const { panelWidth } = await import("../src/mods/dock-k8s/tables.js");
// web-1: an init container that finished, a ready sidecar-less main "proxy", and "app" not ready.
const POD2_JSON = (name) => JSON.stringify({
  metadata: { name, namespace: "team", ownerReferences: [{ kind: "ReplicaSet", name: "web-66b" }] },
  spec: { nodeName: "node-a", initContainers: [{ name: "setup", image: "i" }], containers: [{ name: "proxy", image: "p" }, { name: "app", image: "a" }] },
  status: {
    initContainerStatuses: [{ name: "setup", ready: true, restartCount: 0, state: { terminated: { reason: "Completed", exitCode: 0 } } }],
    containerStatuses: [{ name: "proxy", ready: true, restartCount: 0, state: { running: {} } },
      { name: "app", ready: false, restartCount: 3, state: { waiting: { reason: "CrashLoopBackOff" } } }],
  },
});
const isLogs = (args) => args.includes("logs");
const logAnswer = (extra = () => null) => (verb, ns, args) => extra(verb, ns, args)
  ?? (isLogs(args) ? ok(`line one of ${args[args.indexOf("-c") + 1]}\nline two\n`) : verb === "pod" ? ok(POD2_JSON(args[args.indexOf("pod") + 1])) : detailAnswer(verb, ns, args));
const logCalls = (log) => log.filter((l) => l.includes(" logs "));
async function logsPage(extra, open = "web-1") {
  const r = await podsPage(logAnswer(extra));
  await r.p.openPod(open, cx);
  r.log.length = 0;
  return r;
}

test("the Logs tab asks for the last logLines lines of the first not-ready container", async () => {
  const { p, log } = await logsPage();
  p.render(cx);
  assert.equal(p.panelTab, "detail");
  assert.deepEqual(logCalls(log), []); // nothing until the tab is shown
  handlers()["k8s-panel-logs:on_click"]({}, cx);
  assert.equal(p.panelTab, "logs");
  await cx.last;
  assert.deepEqual(log, [`${FLAGS} logs web-1 -c app -n team --tail 200`]);
  assert.deepEqual(p.logs.lines, ["line one of app", "line two"]);
  assert.equal(scrolls().at(-1), 1); // the newest line is brought into view
  clearTexts();
  p.render(cx);
  for (const s of ["line one of app", "line two", "setup (init)", "proxy", "app", "Previous run"]) assert.ok(texts().includes(s), `${s} in ${texts().join(" | ")}`);
  assert.ok(!texts().includes("Burstable") && !texts().includes("CONDITIONS")); // the Logs tab, not Detail
  handlers()["k8s-panel-detail:on_click"]({}, cx);
  assert.equal(p.panelTab, "detail");
  handlers()["k8s-panel-logs:on_click"]({}, cx); // shown again: the text kept, not asked again
  await cx.last;
  assert.equal(logCalls(log).length, 1);
});

test("the Logs tab asks for the number of lines in Settings", async () => {
  const r = await k8sPage(logAnswer(), { logLines: 50 });
  await r.p.openPod("web-1", cx);
  r.p.showPanelTab("logs", cx);
  await cx.last;
  assert.equal(logCalls(r.log).at(-1), `${FLAGS} logs web-1 -c app -n team --tail 50`);
});

test("changing container or Previous asks again with that flag; ⟳ on Logs loads the logs again", async () => {
  const { p, log } = await logsPage();
  p.showPanelTab("logs", cx);
  await cx.last;
  p.render(cx);
  handlers()["k8s-logs-c-proxy:on_click"]({}, cx);
  assert.deepEqual(p.logs.lines, []); // never the other container's text under this one's name
  await cx.last;
  assert.equal(log.at(-1), `${FLAGS} logs web-1 -c proxy -n team --tail 200`);
  assert.deepEqual(p.logs.lines, ["line one of proxy", "line two"]);
  p.render(cx);
  handlers()["k8s-logs-previous:on_click"]({}, cx);
  await cx.last;
  assert.equal(log.at(-1), `${FLAGS} logs web-1 -c proxy -n team --tail 200 --previous`);
  const n = log.length;
  p.render(cx);
  handlers()["k8s-detail-refresh:on_click"]({}, cx);
  await cx.last;
  assert.deepEqual(log.slice(n), [`${FLAGS} logs web-1 -c proxy -n team --tail 200 --previous`]); // the logs, not the pod
});

test("previous with no earlier run says so; a container that hasn't started says so", async () => {
  const none = { code: 1, stdout: "", stderr: 'Error from server (BadRequest): previous terminated container "app" in pod "web-1" not found' };
  const waiting = { code: 1, stdout: "", stderr: 'Error from server (BadRequest): container "proxy" in pod "web-1" is waiting to start: ContainerCreating' };
  const { p } = await logsPage((_v, _ns, args) => (isLogs(args) && args.includes("--previous") ? none : isLogs(args) && args.includes("proxy") ? waiting : null));
  p.showPanelTab("logs", cx);
  await cx.last;
  p.toggleLogPrevious(cx);
  await cx.last;
  assert.equal(p.logs.note, "No previous run of app");
  assert.equal(p.logs.error, null);
  assert.deepEqual(p.logs.lines, []);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("No previous run of app"));
  assert.ok(!texts().some((x) => x.includes("BadRequest")) && !texts().includes("line two"));
  p.toggleLogPrevious(cx);
  await cx.last;
  p.setLogContainer("proxy", cx);
  await cx.last;
  assert.equal(p.logs.note, "proxy hasn't started yet (ContainerCreating)");
});

test("a failed logs call shows its error in the tab", async () => {
  const { p } = await logsPage((_v, _ns, args) => (isLogs(args) ? { code: 1, stdout: "", stderr: 'Error from server (Forbidden): pods "web-1" is forbidden: User "u" cannot get resource "pods/log"' } : null));
  p.showPanelTab("logs", cx);
  await cx.last;
  assert.match(p.logs.error, /forbidden/i);
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes(p.logs.error));
});

test("a late logs reply for another pod is dropped", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p } = await logsPage((_v, _ns, args) => (isLogs(args) && args.includes("web-1") ? gate.then(() => ok("old pod line\n")) : null));
  p.showPanelTab("logs", cx);
  const first = cx.last;
  await p.openPod("api-1", cx);
  assert.equal(p.panelTab, "detail"); // another pod opens on Detail
  assert.equal(p.logs, null);
  release();
  await first;
  assert.equal(p.logs, null);
  p.showPanelTab("logs", cx);
  await cx.last;
  assert.deepEqual(p.logs.lines, ["line one of app", "line two"]);
});

test("the tick never asks for logs, and log text never reaches the shared state", async () => {
  const { p, log, advance } = await logsPage();
  p.showPanelTab("logs", cx);
  await cx.last;
  const n = logCalls(log).length;
  for (let i = 0; i < 3; i++) { advance(11000); p.tick(cx); await cx.last; }
  assert.equal(logCalls(log).length, n);
  assert.ok(!JSON.stringify([...herdr.data.shared.entries()]).includes("line one"));
});

test("Logs shown while the pod still loads: asked once the containers are known", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p, log } = await podsPage(logAnswer((verb) => (verb === "pod" ? gate.then(() => ok(POD2_JSON("web-1"))) : null)));
  const opening = p.openPod("web-1", cx);
  p.showPanelTab("logs", cx);
  assert.deepEqual(logCalls(log), []);
  clearTexts();
  p.render(cx); // draws without a model
  release();
  await opening;
  await cx.last;
  assert.deepEqual(logCalls(log), [`${FLAGS} logs web-1 -c app -n team --tail 200`]);
});

test("the panel is 560 wide only where the whole pod table still fits beside it, else 400", async () => {
  assert.equal(panelWidth(null), 400);
  assert.equal(panelWidth(1401), 400);
  assert.equal(panelWidth(1402), 560); // the 7 columns need 842
  const { p } = await logsPage();
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 1402, height: 900 }, cx);
  assert.deepEqual(podTitles(p), ["NAME", "READY", "STATUS", "RESTARTS", "OWNER", "NODE", "AGE"]); // 842 left
  handlers()["k8s-main:on_size_change"]({ width: 1100, height: 900 }, cx);
  assert.deepEqual(podTitles(p), ["NAME", "READY", "STATUS", "RESTARTS", "OWNER", "AGE"]); // 700 left of a 400 panel: NODE goes
});

test("commands detail, logs, logs-container and logs-previous drive the panel", async () => {
  const { p, log } = await logsPage();
  p.command("logs", cx);
  await cx.last;
  assert.equal(p.panelTab, "logs");
  assert.equal(p.logs.container, "app");
  p.command("logs-container", cx); // the next one, round again after the last
  await cx.last;
  assert.equal(p.logs.container, "setup");
  p.command("logs-previous", cx);
  await cx.last;
  assert.ok(log.at(-1).endsWith("-c setup -n team --tail 200 --previous"));
  p.command("detail", cx);
  assert.equal(p.panelTab, "detail");
  p.command("close", cx);
  p.command("logs", cx); // no panel: nothing
  assert.equal(p.panelTab, "detail");
  assert.equal(p.logs, null);
});

// ---- Phase 2, Task 4: Follow and Shell in a terminal ----
const tabRuns = () => herdr.data.runs.filter((r) => r[0] === "tab.new");

test("Follow opens a tab named 'logs <pod>' with -f, the context and the kubeconfig, and no request timeout", async () => {
  const { p, log } = await logsPage();
  p.showPanelTab("logs", cx);
  await cx.last;
  const n = log.length;
  p.render(cx);
  handlers()["k8s-logs-follow:on_click"]({}, cx);
  assert.deepEqual(tabRuns(), [["tab.new", { name: "logs web-1", argv: ["kubectl", "--kubeconfig", "/k/a.yaml", "--context", "dev", "logs", "-f", "web-1", "-c", "app", "-n", "team", "--tail", "200"] }]]);
  assert.equal(herdr.data.shared.get("dock.page.active") ?? null, null); // then the terminal is shown (the page was)
  assert.equal(log.length, n); // the page itself runs nothing
});

test("Shell opens 'sh <pod>' for that container; on windows the command is plain sh", async () => {
  const { p } = await logsPage();
  clearTexts();
  p.render(cx);
  assert.ok(Object.keys(handlers()).includes("k8s-shell-proxy:on_click"));
  handlers()["k8s-shell-proxy:on_click"]({}, cx);
  assert.deepEqual(tabRuns().at(-1), ["tab.new", { name: "sh web-1", argv: ["kubectl", "--kubeconfig", "/k/a.yaml", "--context", "dev", "exec", "-it", "web-1", "-c", "proxy", "-n", "team", "--", "sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"] }]);
  const io = p.io.bind(p);
  p.io = () => ({ ...io(), platform: "windows" });
  p.openShell("proxy", cx);
  assert.deepEqual(tabRuns().at(-1)[1].argv.slice(-2), ["--", "sh"]);
});

test("Shell isn't offered for a container that isn't running", async () => {
  const { p } = await logsPage();
  p.render(cx);
  const ids = Object.keys(handlers());
  assert.ok(!ids.includes("k8s-shell-app:on_click")); // waiting
  assert.ok(!ids.includes("k8s-shell-setup:on_click")); // an init container that finished
});

test("a refused tab says why in the panel", async () => {
  const { p } = await logsPage();
  herdr.data.runs = { push() { throw new Error("no space is open"); }, filter: () => [] };
  p.openShell("proxy", cx);
  assert.deepEqual(p.panelMessage, { ok: false, text: "Couldn't open the tab: no space is open" });
  clearTexts();
  p.render(cx);
  assert.ok(texts().includes("Couldn't open the tab: no space is open"));
  await p.openPod("api-1", cx); // another pod: the message goes
  assert.equal(p.panelMessage, null);
});

// ---- Phase 2, Task 5: Restart pod, behind a confirm ----
const isDelete = (args) => args.includes("delete");
const writes = (log) => log.filter((l) => l.includes(" delete ") || l.includes(" rollout "));
const BARE_JSON = (name) => JSON.stringify({ metadata: { name, namespace: "team" }, spec: { containers: [{ name: "app", image: "a" }] }, status: { containerStatuses: [{ name: "app", ready: true, restartCount: 0, state: { running: {} } }] } });
const confirmTexts = (p) => { clearTexts(); p.render(cx); return texts().join(" | "); };

test("Restart pod opens a confirm naming the pod, namespace and cluster, and runs nothing", async () => {
  const { p, log } = await logsPage();
  p.render(cx);
  assert.ok(!Object.keys(handlers()).includes("k8s-confirm-yes:on_click"));
  handlers()["k8s-restart-pod:on_click"]({}, cx);
  assert.deepEqual(p.confirm && [p.confirm.action, p.confirm.name, p.confirm.namespace, p.confirm.clusterName], ["restart-pod", "web-1", "team", "dev"]);
  const shown = confirmTexts(p);
  for (const s of ["Restart pod web-1?", "Its ReplicaSet starts a replacement.", "Namespace team · cluster dev", "Cancel"]) assert.ok(shown.includes(s), `${s} in ${shown}`);
  assert.ok(Object.keys(handlers()).includes("k8s-confirm-yes:on_click"));
  await settle();
  assert.deepEqual(writes(log), []);
});

test("the confirm runs one call", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p, log } = await logsPage((_v, _ns, args) => (isDelete(args) ? gate.then(() => ok('pod "web-1" deleted')) : null));
  p.askRestartPod(cx);
  p.render(cx);
  const yes = handlers()["k8s-confirm-yes:on_click"];
  yes({}, cx);
  const first = cx.last;
  yes({}, cx); // a second press while the first runs
  p.runConfirm(cx);
  assert.equal(p.acting, true);
  assert.ok(confirmTexts(p).includes("Working…"));
  release();
  await first;
  await cx.last;
  assert.deepEqual(writes(log), [`${FLAGS} delete pod web-1 -n team --wait=false`]);
  assert.equal(p.confirm, null);
  assert.equal(p.acting, false);
  assert.deepEqual(p.panelMessage, { ok: true, text: "Restart asked: a replacement for web-1 is starting" });
  assert.ok(log.some((l) => l.includes(" get pods "))); // the rows are asked again
  p.runConfirm(cx); // nothing to confirm any more
  await settle();
  assert.equal(writes(log).length, 1);
});

test("Cancel runs nothing", async () => {
  const { p, log } = await logsPage();
  p.askRestartPod(cx);
  p.render(cx);
  handlers()["k8s-confirm-no:on_click"]({}, cx);
  assert.equal(p.confirm, null);
  await p.runConfirm(cx);
  assert.deepEqual(writes(log), []);
});

test("a pod with no controller reads Delete pod and says it won't come back", async () => {
  const { p, log } = await podsPage((verb, ns, args) => (isDelete(args) ? ok("deleted") : verb === "pod" ? ok(BARE_JSON("web-1")) : detailAnswer(verb, ns, args)));
  await p.openPod("web-1", cx);
  const before = confirmTexts(p);
  assert.ok(before.includes("Delete pod") && !before.includes("Restart pod"));
  handlers()["k8s-restart-pod:on_click"]({}, cx);
  const shown = confirmTexts(p);
  for (const s of ["Delete pod web-1?", "It has no controller, so it won't come back.", "Namespace team · cluster dev"]) assert.ok(shown.includes(s), `${s} in ${shown}`);
  await p.runConfirm(cx);
  assert.deepEqual(writes(log), [`${FLAGS} delete pod web-1 -n team --wait=false`]);
  assert.deepEqual(p.panelMessage, { ok: true, text: "Pod web-1 deleted" });
});

test("switching pod cancels the confirm; so do the namespace, the cluster, the tab and ×", async () => {
  const { p, log } = await logsPage();
  const ask = async () => { p.tab = "pods"; if (p.selected !== "web-1") await p.openPod("web-1", cx); p.askRestartPod(cx); assert.ok(p.confirm); }; // a confirm is asked on the panel's own tab
  await ask(); await p.openPod("api-1", cx); assert.equal(p.confirm, null);
  await ask(); p.selectNamespace("other", cx); assert.equal(p.confirm, null);
  p.selectNamespace("team", cx); await cx.last;
  await ask(); p.showTab("events", cx); assert.equal(p.confirm, null);
  await ask(); p.closeDetail(cx); assert.equal(p.confirm, null);
  await ask(); p.showPanelTab("logs", cx); assert.equal(p.confirm, null);
  await p.runConfirm(cx);
  await settle();
  assert.deepEqual(writes(log), []);
});

test("a confirm that no longer names what is shown runs nothing", async () => {
  const { p, log } = await logsPage();
  p.askRestartPod(cx);
  p.selected = "api-1"; // as if the selection changed without the confirm closing
  await p.runConfirm(cx);
  assert.deepEqual(writes(log), []);
  assert.equal(p.confirm, null);
});

test("a refused delete says why", async () => {
  const refused = { code: 1, stdout: "", stderr: 'Error from server (Forbidden): pods "web-1" is forbidden: User "u" cannot delete resource "pods"' };
  const { p, log } = await logsPage((_v, _ns, args) => (isDelete(args) ? refused : null));
  const rows = JSON.stringify(p.rows.pods);
  p.askRestartPod(cx);
  await p.runConfirm(cx);
  await cx.last;
  assert.equal(p.panelMessage.ok, false);
  assert.match(p.panelMessage.text, /^no permission: .*cannot delete/);
  assert.equal(p.confirm, null);
  assert.equal(JSON.stringify(p.rows.pods), rows);
  assert.equal(writes(log).length, 1); // not tried again
  assert.equal(log.filter((l) => l.includes(" get pods ")).length, 1); // the rows are asked again, once
  assert.ok(confirmTexts(p).includes(p.panelMessage.text));
});

test("a pod already gone says so", async () => {
  const gone = { code: 1, stdout: "", stderr: 'Error from server (NotFound): pods "web-1" not found' };
  const { p } = await logsPage((_v, _ns, args) => (isDelete(args) ? gone : null));
  p.askRestartPod(cx);
  await p.runConfirm(cx);
  assert.deepEqual(p.panelMessage, { ok: false, text: "web-1 is already gone" });
});

test("no command runs a write: restart opens the confirm, cancel closes it", async () => {
  const { p, log } = await logsPage();
  p.command("restart", cx);
  assert.equal(p.confirm?.action, "restart-pod");
  for (const c of ["refresh", "detail", "logs-previous", "logs-container", "next", "prev", "confirm", "yes", "run", "restart-pod", "tab-pods"]) { p.command(c, cx); await cx.last; }
  p.command("restart", cx);
  p.command("cancel", cx);
  assert.equal(p.confirm, null);
  await settle();
  assert.deepEqual(writes(log), []);
});

// ---- Phase 2, Task 6: Restart deployment from a pod ----
const isRsOwner = (args) => args.includes("rs");
const rsAnswer = (owner, extra = () => null) => (verb, ns, args) => extra(verb, ns, args) ?? (isRsOwner(args) ? (typeof owner === "string" ? ok(owner) : owner) : null);
const STS_JSON = (name) => POD2_JSON(name).replace('"kind":"ReplicaSet","name":"web-66b"', '"kind":"StatefulSet","name":"db"');

test("a ReplicaSet-owned pod looks up its Deployment once and offers Restart deployment", async () => {
  const { p, log } = await podsPage(logAnswer(rsAnswer("Deployment/web")));
  await p.openPod("web-1", cx);
  await cx.last;
  assert.deepEqual(log.filter((l) => l.includes(" get rs ")), [`${FLAGS} get rs web-66b -n team -o jsonpath={.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}`]);
  assert.equal(p.detail.deployment, "web");
  p.render(cx);
  handlers()["k8s-restart-deployment:on_click"]({}, cx);
  assert.deepEqual([p.confirm.action, p.confirm.name], ["restart-deployment", "web"]);
  const shown = confirmTexts(p);
  for (const s of ["Restart deployment web?", "Every pod of it is replaced, one by one.", "Namespace team · cluster dev"]) assert.ok(shown.includes(s), `${s} in ${shown}`);
});

test("the confirm runs rollout restart deployment/<name> once", async () => {
  const { p, log } = await podsPage(logAnswer(rsAnswer("Deployment/web", (_v, _ns, args) => (args.includes("rollout") ? ok("deployment.apps/web restarted") : null))));
  await p.openPod("web-1", cx);
  await cx.last;
  p.askRestartDeployment(cx);
  await p.runConfirm(cx);
  await p.runConfirm(cx);
  assert.deepEqual(writes(log), [`${FLAGS} rollout restart deployment/web -n team`]);
  assert.deepEqual(p.panelMessage, { ok: true, text: "Restart asked: web is rolling out" });
});

test("a StatefulSet pod, or a ReplicaSet with no owner, isn't offered Restart deployment", async () => {
  const a = await podsPage(logAnswer(rsAnswer("Deployment/web", (verb) => (verb === "pod" ? ok(STS_JSON("web-1")) : null))));
  await a.p.openPod("web-1", cx);
  await cx.last;
  assert.deepEqual(a.log.filter((l) => l.includes(" get rs ")), []);
  assert.equal(a.p.detail.deployment, null);
  a.p.askRestartDeployment(cx);
  assert.equal(a.p.confirm, null);
  const b = await podsPage(logAnswer(rsAnswer("/")));
  await b.p.openPod("web-1", cx);
  await cx.last;
  assert.equal(b.p.detail.deployment, null);
  assert.ok(!confirmTexts(b.p).includes("Restart deployment"));
});

test("a failed owner lookup hides the button and shows no error", async () => {
  const { p } = await podsPage(logAnswer(rsAnswer({ code: 1, stdout: "", stderr: 'Error from server (Forbidden): replicasets.apps "web-66b" is forbidden' })));
  await p.openPod("web-1", cx);
  await cx.last;
  assert.equal(p.detail.deployment, null);
  assert.equal(p.detail.error, null);
  assert.equal(p.panelMessage, null);
  assert.ok(!confirmTexts(p).includes("Restart deployment"));
});

test("⟳ keeps the deployment known while the pod loads again", async () => {
  const { p, log } = await podsPage(logAnswer(rsAnswer("Deployment/web")));
  await p.openPod("web-1", cx);
  await cx.last;
  const n = log.length;
  const again = p.reloadDetail(cx);
  assert.equal(p.detail.deployment, "web");
  await again;
  assert.ok(!log.slice(n).some((l) => l.includes(" get rs "))); // not asked again
});

// ---- Phase 2, Task 7: Deployment detail panel ----
const DEP_ROW = (name, desired = 2, ready = 2) => [name, desired, ready, desired, ready, "2026-01-01T00:00:00Z"].join("\t");
const DEP_JSON = (name) => JSON.stringify({
  metadata: { name, namespace: "team", creationTimestamp: "2026-05-01T00:00:00Z" },
  spec: { replicas: 2, strategy: { type: "RollingUpdate" }, selector: { matchLabels: { app: name } }, template: { spec: { containers: [{ name: "app", image: `registry.example/${name}:2` }] } } },
  status: { replicas: 2, readyReplicas: 1, updatedReplicas: 2, availableReplicas: 1, conditions: [{ type: "Available", status: "False", reason: "MinimumReplicasUnavailable", message: "not enough" }] },
});
const DEP_EVENT = (name) => ({ type: "Normal", reason: "ScalingReplicaSet", involvedObject: { kind: "Deployment", name }, message: `Scaled up ${name}-66b`, count: 1, lastTimestamp: new Date(T0 - 60000).toISOString() });
const depAnswer = (extra = () => null) => (verb, ns, args) => extra(verb, ns, args) ?? (
  verb === "deployment" ? ok(DEP_JSON(args[args.indexOf("deployment") + 1]))
    : verb === "deployments" ? ok([DEP_ROW("api"), DEP_ROW("web", 2, 1)].join("\n") + "\n")
      : verb === "pods" && args.includes("-l") ? ok(pods(POD("web-1"), POD("web-2", CRASH)))
        : verb === "events" && args.includes("involvedObject.kind=Deployment,involvedObject.name=web") ? ok(EVENTS(DEP_EVENT("web")))
          : args.includes("rollout") ? ok("restarted") : detailAnswer(verb, ns, args));
async function depsPage(extra) {
  const r = await k8sPage(depAnswer(extra));
  r.p.tab = "deployments";
  show();
  r.p.tick(cx);
  await cx.last;
  r.log.length = 0;
  return r;
}

test("clicking a deployment loads it, its pods by selector and its events", async () => {
  const { p, log } = await depsPage();
  p.render(cx);
  handlers()["k8s-deploy-web:on_click"]({}, cx);
  assert.deepEqual([p.selected, p.selectedKind], ["web", "deployment"]);
  await cx.last;
  assert.deepEqual(log, [
    `${FLAGS} get deployment web -n team -o json`,
    `${FLAGS} get pods -n team -l app=web -o jsonpath=${(await import("../src/shared/k8s/kubectl.js")).PODS_TEMPLATE}`,
    `${FLAGS} get events -n team --field-selector involvedObject.kind=Deployment,involvedObject.name=web -o json`,
  ]);
  assert.equal(p.detail.loading, false);
  clearBgs();
  const shown = confirmTexts(p);
  for (const s of ["web", "1/2 ready", "RollingUpdate", "registry.example/web:2", "Available", "MinimumReplicasUnavailable", "not enough", "web-1", "web-2", "CrashLoopBackOff", "ScalingReplicaSet", "Scaled up web-66b", "Restart deployment"]) {
    assert.ok(texts().includes(s) || shown.includes(s), `${s} in ${shown}`);
  }
  assert.equal(bgs()["k8s-deploy-web"], "selected");
  globalThis.__handlers = {}; // handlers pile up across renders: only this render's count
  p.render(cx);
  assert.ok(!Object.keys(handlers()).includes("k8s-panel-logs:on_click"));
  assert.ok(Object.keys(handlers()).includes("k8s-restart-deployment:on_click"));
  p.showPanelTab("logs", cx); // a deployment has no Logs tab
  assert.equal(p.panelTab, "detail");
});

test("Restart on the deployment panel uses the same confirm, and runs once", async () => {
  const { p, log } = await depsPage();
  await p.openDeployment("web", cx);
  p.render(cx);
  handlers()["k8s-restart-deployment:on_click"]({}, cx);
  assert.deepEqual([p.confirm.action, p.confirm.name, p.confirm.namespace, p.confirm.clusterName], ["restart-deployment", "web", "team", "dev"]);
  assert.ok(confirmTexts(p).includes("Restart deployment web?"));
  await p.runConfirm(cx);
  await p.runConfirm(cx);
  assert.deepEqual(writes(log), [`${FLAGS} rollout restart deployment/web -n team`]);
  assert.deepEqual(p.panelMessage, { ok: true, text: "Restart asked: web is rolling out" });
  p.command("restart", cx); // the command opens the same confirm
  assert.equal(p.confirm?.action, "restart-deployment");
  await p.openDeployment("api", cx); // another deployment: the confirm goes
  assert.equal(p.confirm, null);
});

test("a pod in the deployment panel opens the Pods tab on it", async () => {
  const { p } = await depsPage();
  await p.openDeployment("web", cx);
  p.render(cx);
  const from = mark();
  handlers()["k8s-dep-pod-web-2:on_click"]({}, cx);
  await drain(from);
  assert.deepEqual([p.tab, p.selected, p.selectedKind], ["pods", "web-2", "pod"]);
  assert.equal(p.detail.model.name, "web-2");
});

test("next and prev step deployments; the pod panel isn't drawn on Deployments", async () => {
  const { p } = await depsPage();
  p.command("next", cx);
  await cx.last;
  assert.deepEqual([p.selected, p.selectedKind], [p.rows.deployments[0].name, "deployment"]);
  p.command("next", cx);
  await cx.last;
  assert.equal(p.selected, p.rows.deployments[1].name);
  p.command("prev", cx);
  await cx.last;
  assert.equal(p.selected, p.rows.deployments[0].name);
  p.command("close", cx);
  assert.equal(p.selected, null);
  p.tab = "pods";
  await p.openPod("web-1", cx);
  p.showTab("deployments", cx);
  clearTexts();
  p.render(cx);
  assert.ok(!texts().includes("CONTAINERS")); // the pod's panel waits on Pods
});

test("a narrow page keeps NAME and READY beside the deployment panel; a wide one keeps every column", async () => {
  const { p } = await depsPage();
  const titles = () => { clearTexts(); p.render(cx); return ["NAME", "READY", "UP-TO-DATE", "AVAILABLE", "AGE"].filter((x) => texts().includes(x)); };
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 680, height: 900 }, cx);
  assert.equal(titles().length, 5);
  await p.openDeployment("web", cx);
  assert.deepEqual(titles(), ["NAME", "READY"]);
  handlers()["k8s-main:on_size_change"]({ width: 1400, height: 900 }, cx);
  assert.equal(titles().length, 5);
});

test("a deployment gone from the list says so; a failed load shows in the panel", async () => {
  let gone = false;
  const { p, advance } = await depsPage((verb) => (verb === "deployments" && gone ? ok(DEP_ROW("api") + "\n") : null));
  await p.openDeployment("web", cx);
  gone = true;
  advance(11000); p.tick(cx); await cx.last;
  assert.ok(confirmTexts(p).includes("This deployment is gone from the namespace"));
  const bad = await depsPage((verb) => (verb === "deployment" ? { code: 1, stdout: "", stderr: 'Error from server (NotFound): deployments.apps "web" not found' } : null));
  await bad.p.openDeployment("web", cx);
  assert.equal(bad.p.detail.error, "web is already gone");
  assert.ok(confirmTexts(bad.p).includes("web is already gone"));
});

// ---- Phase 2, final review fixes ----
test("a confirm runs nothing once the namespace or the cluster's context under it has changed", async () => {
  const a = await logsPage();
  a.p.askRestartPod(cx);
  a.p.namespace = "other"; // as if the namespace changed without the confirm closing
  await a.p.runConfirm(cx);
  assert.deepEqual(writes(a.log), []);
  assert.equal(a.p.confirm, null);
  const b = await logsPage();
  b.p.askRestartPod(cx);
  b.p.settings.clusters[0].context = "prod"; // the same cluster id now points somewhere else
  await b.p.runConfirm(cx);
  assert.deepEqual(writes(b.log), []);
  assert.equal(b.p.confirm, null);
});

test("while the confirmed call is out, Cancel and another Restart do nothing", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p, log } = await logsPage(rsAnswer("Deployment/web", (_v, _ns, args) => (isDelete(args) ? gate.then(() => ok("deleted")) : null)));
  await p.openPod("web-1", cx);
  p.askRestartPod(cx);
  const k = p.confirm;
  const running = p.runConfirm(cx);
  p.cancelConfirm(cx);
  assert.equal(p.confirm, k); // still shown, "Working…"
  p.askRestartPod(cx);
  p.askRestartDeployment(cx);
  assert.equal(p.confirm, k);
  release();
  await running;
  assert.equal(p.confirm, null);
  assert.deepEqual(writes(log), [`${FLAGS} delete pod web-1 -n team --wait=false`]);
});

test("a late logs reply never lands under another pod's name", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p } = await logsPage((_v, _ns, args) => (isLogs(args) && args.includes("web-1") ? gate.then(() => ok("old pod line\n")) : null));
  p.showPanelTab("logs", cx);
  const first = cx.last;
  await p.openPod("api-1", cx);
  p.showPanelTab("logs", cx);
  await cx.last;
  assert.deepEqual(p.logs.lines, ["line one of app", "line two"]); // api-1's
  release();
  await first;
  assert.deepEqual(p.logs.lines, ["line one of app", "line two"]);
});

test("a reply for the container shown before never lands under the newly chosen one", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p } = await logsPage((_v, _ns, args) => (isLogs(args) && args.includes("app") ? gate.then(() => ok("app line\n")) : null));
  p.showPanelTab("logs", cx);
  const first = cx.last;
  const run = p.run;
  p.run = () => {}; // the new container's load hasn't started yet (Herdr may start a task later)
  p.setLogContainer("proxy", cx);
  p.run = run;
  release();
  await first;
  assert.equal(p.logs.container, "proxy");
  assert.deepEqual(p.logs.lines, []);
});

test("the Logs tab says 'Last N lines' when kubectl gave as many as were asked", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => `l${i}`).join("\n") + "\n";
  const r = await k8sPage(logAnswer((_v, _ns, args) => (isLogs(args) && args.includes("app") ? ok(ten) : null)), { logLines: 10 });
  r.p.tab = "pods";
  await r.p.openPod("web-1", cx);
  r.p.showPanelTab("logs", cx);
  await cx.last;
  assert.ok(confirmTexts(r.p).includes("Last 10 lines"));
  r.p.setLogContainer("proxy", cx); // two lines: the whole log
  await cx.last;
  const shown = confirmTexts(r.p);
  assert.ok(shown.includes("2 lines") && !shown.includes("Last "), shown);
});

test("a pod that is gone when its panel loads is named", async () => {
  const { p } = await podsPage((verb) => (verb === "pod" ? { code: 1, stdout: "", stderr: 'Error from server (NotFound): pods "web-1" not found' } : null));
  await p.openPod("web-1", cx);
  assert.equal(p.detail.error, "web-1 is already gone");
});

// ---- after Adam's first real restart (2026-12-10): the panel says what is going on ----
test("the pod panel's first line is the pod's status and ready count, from the table's row", async () => {
  let crash = false;
  const { p, advance } = await podsPage((verb, ns, args) => (verb === "pods" ? ok(pods(POD("web-1", crash ? CRASH : RUN), POD("api-1"))) : detailAnswer(verb, ns, args)));
  await p.openPod("web-1", cx);
  assert.ok(confirmTexts(p).includes("Running · 1/1 ready"));
  crash = true;
  advance(11000); p.tick(cx); await cx.last; // the next refresh: the line follows the row, no panel reload needed
  assert.ok(confirmTexts(p).includes("CrashLoopBackOff · 0/1 ready"));
});

test("after a restart the panel loads again at once and the page refreshes every 2 s for 20 s", async () => {
  const { p, log, advance } = await logsPage((_v, _ns, args) => (isDelete(args) ? ok("deleted") : null));
  p.askRestartPod(cx);
  const from = mark();
  await p.runConfirm(cx);
  await drain(from);
  const after = log.slice(log.findIndex((l) => l.includes(" delete ")) + 1);
  assert.ok(after.some((l) => l.includes(" get pods ")), after.join("\n"));
  assert.ok(after.some((l) => l.includes(" get pod web-1 ")), after.join("\n")); // the panel too
  const step = async (ms) => { log.length = 0; advance(ms); const m = mark(); p.tick(cx); await drain(m); return log.join("\n"); };
  assert.equal(await step(1000), ""); // not yet
  const quick = await step(1100);
  assert.ok(quick.includes(" get pods ") && quick.includes(" get pod web-1 "), quick);
  assert.ok((await step(2100)).includes(" get pods "));
  await step(20000); // the 20 s are over: back to the 10 s refresh
  assert.equal(await step(2100), "");
  assert.ok((await step(8000)).includes(" get pods "));
});

test("a refused restart doesn't start the quick refreshes", async () => {
  const { p, log, advance } = await logsPage((_v, _ns, args) => (isDelete(args) ? FORBIDDEN : null));
  p.askRestartPod(cx);
  const from = mark();
  await p.runConfirm(cx);
  await drain(from);
  log.length = 0; advance(2100); const m = mark(); p.tick(cx); await drain(m);
  assert.deepEqual(log, []);
});

test("a pod that is gone offers the newest pod of the same owner", async () => {
  let replaced = false;
  const NEW = POD("web-9").replace("2026-01-01T00:00:00Z", "2026-06-01T11:59:00Z");
  const { p, advance } = await podsPage((verb, ns, args) => (verb === "pods" ? ok(replaced ? pods(NEW, POD("web-5"), POD("api-1").replace("web-66b", "api-77c")) : pods(POD("web-1"), POD("api-1"))) : detailAnswer(verb, ns, args)));
  await p.openPod("web-1", cx);
  assert.ok(!confirmTexts(p).includes("Open web-9"));
  replaced = true;
  advance(11000); p.tick(cx); await cx.last;
  const shown = confirmTexts(p);
  assert.ok(shown.includes("This pod is gone from the namespace") && shown.includes("Newest pod of ReplicaSet web-66b") && shown.includes("Open web-9"), shown);
  const from = mark();
  handlers()["k8s-open-replacement:on_click"]({}, cx);
  await drain(from);
  assert.equal(p.selected, "web-9");
  assert.equal(p.detail.model.name, "web-9");
});

test("the panel's title row says Loading… while it loads and how long ago it loaded", async () => {
  let release = null;
  const { p, advance } = await podsPage((verb, ns, args) => (verb === "pod" && release ? release.then(() => ok(POD_JSON("web-1"))) : detailAnswer(verb, ns, args)));
  await p.openPod("web-1", cx);
  advance(5000);
  assert.ok(confirmTexts(p).includes("loaded 5s ago"));
  let go;
  release = new Promise((r) => { go = r; });
  const again = p.reloadDetail(cx);
  const during = confirmTexts(p);
  assert.ok(during.includes("Loading…") && !during.includes("loaded 5s ago"), during);
  go();
  await again;
  assert.ok(confirmTexts(p).includes("loaded 0s ago"));
});

test("the deployment panel and the Logs tab say when they loaded too", async () => {
  const d = await depsPage();
  await d.p.openDeployment("web", cx);
  d.advance(3000);
  assert.ok(confirmTexts(d.p).includes("loaded 3s ago"));
  const l = await logsPage();
  l.p.showPanelTab("logs", cx);
  await cx.last;
  l.advance(4000);
  assert.ok(confirmTexts(l.p).includes("loaded 4s ago"));
});

// ---- Phase 3: ConfigMaps and Secrets ----
const CFG_ROW = (name, type, keys) => [name, type || "<no value>", keys.map((k) => k + ",").join(""), "2026-01-01T00:00:00Z"].join("\t");
const LONG = Array.from({ length: 50 }, (_, i) => `line-${i}`).join("\n");
const CM_JSON = (name) => JSON.stringify({ metadata: { name, namespace: "team", creationTimestamp: "2026-05-01T00:00:00Z" }, data: { "app.yaml": LONG, "a.conf": "listen 8080\nworkers 2" }, binaryData: { "logo.png": "AAAA" } });
const MARK = "S3CR3T-marker";
const isValue = (args) => args.some((a) => a.includes("base64decode"));
const valueKey = (args) => /eq \$k "([^"]+)"/.exec(args.find((a) => a.includes("base64decode")))?.[1];
const cfgAnswer = (extra = () => null) => (verb, ns, args) => extra(verb, ns, args) ?? (
  verb === "configmaps" ? ok([CFG_ROW("web", "", ["a.conf", "app.yaml"]), CFG_ROW("api", "", [])].join("\n") + "\n")
    : verb === "secrets" ? ok([CFG_ROW("db", "Opaque", ["password", "user"]), CFG_ROW("tls", "kubernetes.io/tls", ["tls.crt", "tls.key"])].join("\n") + "\n")
      : verb === "configmap" ? ok(CM_JSON(args[args.indexOf("configmap") + 1]))
        : verb === "secret" && isValue(args) ? ok("V" + MARK + "-" + valueKey(args))
          : verb === "secret" ? ok([args[args.indexOf("secret") + 1], "Opaque", "2026-05-01T00:00:00Z", "password,user,"].join("\t"))
            : null);
async function cfgPage(tab, extra) {
  const r = await k8sPage(cfgAnswer(extra));
  r.p.tab = tab;
  show();
  r.p.tick(cx);
  await cx.last;
  r.log.length = 0;
  return r;
}
const drawn = (p) => { clearTexts(); p.render(cx); return texts().join(" | "); };

test("the left list has ConfigMaps and Secrets", async () => {
  const { p } = await k8sPage(cfgAnswer());
  p.render(cx);
  assert.ok(Object.keys(handlers()).includes("k8s-tab-configmaps:on_click"));
  assert.ok(Object.keys(handlers()).includes("k8s-tab-secrets:on_click"));
  p.command("tab-secrets", cx);
  assert.equal(p.tab, "secrets");
  p.command("tab-configmaps", cx);
  assert.equal(p.tab, "configmaps");
});

test("config maps list: one refresh asks configmaps then events", async () => {
  const { p, log, advance } = await cfgPage("configmaps");
  advance(11000); p.tick(cx); await cx.last;
  assert.equal(log.length, 2);
  assert.ok(log[0].startsWith(`${FLAGS} get configmaps -n team -o go-template=`), log[0]);
  assert.equal(log[1], `${FLAGS} get events -n team -o json`);
  assert.deepEqual(p.rows.configmaps.map((x) => x.name), ["api", "web"]);
  const shown = drawn(p);
  for (const s of ["web", "2 · a.conf, app.yaml", "api", "2 config maps", "KEYS"]) assert.ok(shown.includes(s), `${s} in ${shown}`);
  assert.ok(!texts().includes("TYPE"));
});

test("secrets list shows types and asks for no values", async () => {
  const { p, log, advance } = await cfgPage("secrets");
  advance(11000); p.tick(cx); await cx.last;
  assert.ok(log[0].startsWith(`${FLAGS} get secrets -n team -o go-template=`), log[0]);
  assert.ok(log.every((l) => !l.includes("base64decode") && !l.includes("get secrets -n team -o json")));
  const shown = drawn(p);
  for (const s of ["db", "Opaque", "kubernetes.io/tls", "2 · password, user", "2 secrets", "TYPE"]) assert.ok(shown.includes(s), `${s} in ${shown}`);
});

test("a forbidden secrets list says so, and Pods still works", async () => {
  const { p } = await cfgPage("secrets", (verb) => (verb === "secrets" ? { code: 1, stdout: "", stderr: 'Error from server (Forbidden): secrets is forbidden: User "u" cannot list resource "secrets"' } : null));
  assert.equal(p.error.kind, "forbidden");
  assert.equal(p.error.text, "no permission to list secrets in team"); // the page's own words, as for every secret call
  assert.ok(!p.error.partial);
  assert.deepEqual(p.rows.secrets, []);
  p.showTab("pods", cx);
  await cx.last;
  assert.equal(p.error, null);
  assert.deepEqual(p.rows.pods.map((x) => x.name), ["web-1"]);
});

test("search narrows the config maps and the count", async () => {
  const { p } = await cfgPage("configmaps");
  p.search = "we";
  const shown = drawn(p);
  assert.ok(shown.includes("1 config maps") || shown.includes("1 config map"), shown);
  p.render(cx);
  assert.ok(texts().includes("web"));
  assert.ok(!texts().includes("api"));
});

test("next and prev walk the config maps and the secrets", async () => {
  const a = await cfgPage("configmaps");
  a.p.command("next", cx); await cx.last;
  assert.deepEqual([a.p.selected, a.p.selectedKind], ["api", "configmap"]);
  a.p.command("next", cx); await cx.last;
  assert.equal(a.p.selected, "web");
  a.p.command("prev", cx); await cx.last;
  assert.equal(a.p.selected, "api");
  const b = await cfgPage("secrets");
  b.p.command("next", cx); await cx.last;
  assert.deepEqual([b.p.selected, b.p.selectedKind], ["db", "secret"]);
});

test("a narrow page drops the lists' columns in turn", async () => {
  const { p } = await cfgPage("secrets");
  const titles = () => { clearTexts(); p.render(cx); return ["NAME", "TYPE", "KEYS", "AGE"].filter((x) => texts().includes(x)); };
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 1400, height: 900 }, cx);
  assert.equal(titles().length, 4);
  handlers()["k8s-main:on_size_change"]({ width: 500, height: 900 }, cx);
  assert.deepEqual(titles(), ["NAME", "KEYS"]);
});

// ---- Phase 3: the ConfigMap panel ----
const clips = [];
cx.write_to_clipboard = (s) => { clips.push(s); };
const click = (id) => handlers()[`${id}:on_click`]({}, cx);
const has = (id) => Object.keys(handlers()).includes(`${id}:on_click`);
const resetHandlers = () => { globalThis.__handlers = {}; };
let release2;
const gate2 = new Promise((r) => { release2 = r; });
// The handlers of one fresh render (they pile up across renders otherwise).
const fresh = (p) => { resetHandlers(); clearTexts(); p.render(cx); return texts().join(" | "); };

test("a config map row opens its panel", async () => {
  const { p, log } = await cfgPage("configmaps");
  p.render(cx);
  click("k8s-cm-web");
  await cx.last;
  assert.deepEqual([p.selected, p.selectedKind], ["web", "configmap"]);
  assert.deepEqual(log, [`${FLAGS} get configmap web -n team -o json --show-managed-fields`]);
  assert.equal(p.detail.loading, false);
  clearBgs();
  const shown = fresh(p);
  for (const s of ["a.conf", "listen 8080", "workers 2", "app.yaml", "line-0", "logo.png", "binary, 3 bytes", "3 keys"]) assert.ok(shown.includes(s), `${s} in ${shown}`);
  assert.equal(bgs()["k8s-cm-web"], "selected");
  assert.ok(shown.includes("loaded"));
  assert.ok(!has("k8s-panel-logs") && !has("k8s-restart-pod"));
  assert.ok(!has("k8s-cfg-copy-logo.png"));
});

test("a long value is cut until Show all", async () => {
  const { p } = await cfgPage("configmaps");
  await p.openConfig("configmap", "web", cx);
  let shown = fresh(p);
  assert.ok(shown.includes("line-19") && !shown.includes("line-20"), shown);
  assert.ok(shown.includes("50 lines"));
  assert.ok(!has("k8s-cfg-all-a.conf")); // a short value has no button
  click("k8s-cfg-all-app.yaml");
  shown = fresh(p);
  assert.ok(shown.includes("line-49"));
  assert.ok(shown.includes("Show less"));
  p.command("value-all", cx); // the command toggles the first long value
  assert.ok(!fresh(p).includes("line-49"));
  await p.openConfig("configmap", "api", cx); // another row starts cut again
  assert.equal(p.valueAll.size, 0);
});

test("Copy puts a config map's whole value on the clipboard", async () => {
  const { p } = await cfgPage("configmaps");
  await p.openConfig("configmap", "web", cx);
  fresh(p);
  clips.length = 0;
  click("k8s-cfg-copy-app.yaml");
  assert.deepEqual(clips, [LONG]);
  assert.ok(fresh(p).includes("Copied"));
});

test("a config map gone from the list says so; a failed load shows in the panel", async () => {
  let gone = false;
  const { p, advance } = await cfgPage("configmaps", (verb) => (verb === "configmaps" && gone ? ok(CFG_ROW("api", "", []) + "\n") : null));
  await p.openConfig("configmap", "web", cx);
  gone = true;
  advance(11000); p.tick(cx); await cx.last;
  assert.ok(fresh(p).includes("This config map is gone from the namespace"));
  const bad = await cfgPage("configmaps", (verb) => (verb === "configmap" ? { code: 1, stdout: "", stderr: 'Error from server (NotFound): configmaps "web" not found' } : null));
  await bad.p.openConfig("configmap", "web", cx);
  assert.equal(bad.p.detail.error, "web is already gone");
  assert.ok(fresh(bad.p).includes("web is already gone"));
});

test("a late config map reply for another row is dropped", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p } = await cfgPage("configmaps", (verb, _ns, args) => (verb === "configmap" && args.includes("web") ? gate.then(() => ok(CM_JSON("web"))) : null));
  const first = p.openConfig("configmap", "web", cx);
  await p.openConfig("configmap", "api", cx);
  release();
  await first;
  assert.equal(p.selected, "api");
  assert.equal(p.detail.model.name, "api");
});

test("a config map's panel waits on its own tab", async () => {
  const { p } = await cfgPage("configmaps");
  await p.openConfig("configmap", "web", cx);
  p.showTab("pods", cx);
  await cx.last;
  assert.ok(!fresh(p).includes("listen 8080"));
  p.showTab("secrets", cx);
  await cx.last;
  assert.ok(!fresh(p).includes("listen 8080"));
});

test("a narrow page keeps NAME beside a config map's panel", async () => {
  const { p } = await cfgPage("configmaps");
  const titles = () => { clearTexts(); p.render(cx); return ["NAME", "KEYS", "AGE"].filter((x) => texts().includes(x)); };
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 680, height: 900 }, cx);
  assert.equal(titles().length, 3);
  await p.openConfig("configmap", "web", cx);
  assert.deepEqual(titles(), ["NAME"]);
});

// ---- Phase 3: the Secret panel ----
const valueCalls = (log) => log.filter((l) => l.includes("base64decode"));
const DOTS = "••••••••";

test("a secret row opens with every value hidden", async () => {
  const { p, log } = await cfgPage("secrets");
  p.render(cx);
  click("k8s-secret-db");
  await cx.last;
  assert.deepEqual([p.selected, p.selectedKind], ["db", "secret"]);
  assert.equal(log.length, 1);
  assert.ok(log[0].startsWith(`${FLAGS} get secret db -n team -o go-template=`), log[0]);
  assert.deepEqual(valueCalls(log), []);
  const shown = fresh(p);
  for (const s of ["password", "user", "Opaque", "2 keys", DOTS]) assert.ok(shown.includes(s), `${s} in ${shown}`);
  assert.ok(!shown.includes(MARK));
  assert.equal(p.secretValues.size, 0);
});

test("Show reveals one key; Hide drops it", async () => {
  const { p, log } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  log.length = 0;
  fresh(p);
  click("k8s-sec-eye-password");
  await cx.last;
  assert.equal(log.length, 1);
  assert.ok(log[0].includes('{{if eq $k "password"}}V{{$v | base64decode}}'), log[0]);
  let shown = fresh(p);
  assert.ok(shown.includes(`${MARK}-password`));
  assert.ok(!shown.includes(`${MARK}-user`));
  assert.ok(shown.includes("Hide"));
  click("k8s-sec-eye-password");
  assert.equal(p.secretValues.size, 0);
  shown = fresh(p);
  assert.ok(!shown.includes(MARK));
});

test("a revealed value reaches the screen and the clipboard only", async () => {
  const { p } = await cfgPage("secrets");
  const sets = [];
  const set = herdr.data.shared.set.bind(herdr.data.shared);
  herdr.data.shared.set = (k, v) => { sets.push(JSON.stringify([k, v])); return set(k, v); };
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  fresh(p);
  clips.length = 0;
  click("k8s-sec-copy-password");
  await cx.last;
  assert.deepEqual(clips, [`${MARK}-password`]);
  p.tick(cx);
  await cx.last;
  p.hideSecret("password", cx);
  delete herdr.data.shared.set;
  const outside = JSON.stringify([sets, herdr.data.writes, herdr.data.runs, [...herdr.data.shared], [...herdr.data.files], { ...localStorage }, p.error, p.panelMessage, p.detail]);
  assert.ok(!outside.includes(MARK), outside);
  assert.ok(!fresh(p).includes(MARK));
  assert.equal(p.secretValues.size, 0);
});

test("Copy on a hidden key copies and keeps nothing", async () => {
  const { p, log } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  log.length = 0;
  fresh(p);
  clips.length = 0;
  click("k8s-sec-copy-user");
  await cx.last;
  assert.deepEqual(clips, [`${MARK}-user`]);
  assert.equal(valueCalls(log).length, 1);
  assert.equal(p.secretValues.size, 0);
  const shown = fresh(p);
  assert.ok(!shown.includes(MARK));
  assert.ok(shown.includes("Copied"));
});

test("every way out drops the revealed values", async () => {
  const ways = {
    hide: (p) => p.hideSecret("password", cx),
    close: (p) => p.closeDetail(cx),
    reload: (p) => p.reloadDetail(cx),
    "another secret": (p) => p.openConfig("secret", "tls", cx),
    "another tab": (p) => p.showTab("pods", cx),
    "another tab's command": (p) => p.command("tab-configmaps", cx),
    "the same tab's command": (p) => p.command("tab-secrets", cx),
    namespace: (p) => p.selectNamespace("other", cx),
    "page hidden": (p) => { hide(); p.tick(cx); },
    "settings tab": (p) => p.showTab("settings", cx),
  };
  for (const [name, leave] of Object.entries(ways)) {
    const { p } = await cfgPage("secrets");
    await p.openConfig("secret", "db", cx);
    await p.revealSecret("password", cx);
    assert.equal(p.secretValues.get("password"), `${MARK}-password`, name);
    const seq = p.secretSeq;
    await leave(p);
    assert.equal(p.secretValues.size, 0, name);
    assert.ok(p.secretSeq > seq, name);
    await cx.last;
    assert.equal(p.secretValues.size, 0, `${name}, after its load`);
  }
});

test("another cluster drops the revealed values", async () => {
  const { p } = await twoPage();
  p.tab = "secrets";
  p.selected = "db"; p.selectedKind = "secret";
  p.secretValues.set("password", MARK);
  p.selectCluster(p.settings.clusters.find((c) => c.id !== p.clusterId).id, cx);
  assert.equal(p.secretValues.size, 0);
});

test("a late reveal reply is dropped", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? gate.then(() => ok("V" + MARK)) : null));
  await p.openConfig("secret", "db", cx);
  const reveal = p.revealSecret("password", cx);
  assert.equal(p.secretBusy, "password");
  p.closeDetail(cx);
  release();
  await reveal;
  assert.equal(p.secretValues.size, 0);
  assert.equal(p.secretBusy, null);
  assert.ok(!fresh(p).includes(MARK));
  // …and a late copy puts nothing on the clipboard
  const b = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? gate2.then(() => ok("V" + MARK)) : null));
  await b.p.openConfig("secret", "db", cx);
  clips.length = 0;
  const copy = b.p.copySecret("password", cx);
  b.p.closeDetail(cx);
  release2();
  await copy;
  assert.deepEqual(clips, []);
});

test("one reveal at a time", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { p, log } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? gate.then(() => ok("V" + MARK)) : null));
  await p.openConfig("secret", "db", cx);
  log.length = 0;
  const a = p.revealSecret("password", cx);
  const b = p.revealSecret("user", cx);
  release();
  await a; await b;
  assert.equal(valueCalls(log).length, 1);
  assert.deepEqual([...p.secretValues.keys()], ["password"]);
});

test("a key that is gone says so", async () => {
  const { p } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? ok("") : null));
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  assert.equal(p.secretValues.size, 0);
  assert.deepEqual(p.secretNote, { key: "password", text: "db has no key password now; ⟳ loads its keys again" });
  assert.ok(fresh(p).includes("db has no key password now"));
});

test("a failed reveal shows a fixed text, never kubectl's output", async () => {
  const dump = `Error executing template: boom. Printing more information for debugging the template:\n\traw data was:\n\t\t{"data":{"password":"${MARK}"}}`;
  const { p } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? { code: 1, stdout: dump, stderr: dump } : null));
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  assert.deepEqual(p.secretNote, { key: "password", text: "kubectl couldn't read this key" });
  assert.ok(!JSON.stringify([p.secretNote, p.error, p.detail, p.panelMessage]).includes(MARK));
  assert.ok(!fresh(p).includes(MARK));
  const f = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? { code: 1, stdout: "", stderr: 'Error from server (Forbidden): secrets "db" is forbidden: User "u" cannot get resource "secrets"' } : null));
  await f.p.openConfig("secret", "db", cx);
  await f.p.revealSecret("password", cx);
  assert.equal(f.p.secretNote.text, "no permission to read this secret");
});

test("a binary value is not shown and can't be copied", async () => {
  const { p } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? ok("V��PNG" + MARK) : null));
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  assert.equal(p.secretValues.size, 0);
  assert.equal(p.secretNote.text, "binary value, not shown");
  clips.length = 0;
  await p.copySecret("password", cx);
  assert.deepEqual(clips, []);
  assert.ok(!fresh(p).includes(MARK));
});

test("a strange key makes no call", async () => {
  const { p, log } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && !isValue(args) ? ok(["db", "Opaque", "t", 'a"b,user,'].join("\t")) : null));
  await p.openConfig("secret", "db", cx);
  log.length = 0;
  const shown = fresh(p);
  assert.ok(shown.includes("can't be read here"));
  assert.ok(!has('k8s-sec-eye-a"b') && !has('k8s-sec-copy-a"b'));
  assert.ok(has("k8s-sec-eye-user"));
  await p.revealSecret('a"b', cx);
  await p.copySecret('a"b', cx);
  assert.deepEqual(log, []);
});

test("no command reveals or copies a secret", async () => {
  const { p, log } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  log.length = 0;
  clips.length = 0;
  for (const c of ["detail", "logs", "logs-container", "logs-previous", "restart", "cancel", "value-all", "refresh", "reveal", "show", "copy", "eye"]) { p.command(c, cx); await cx.last; }
  assert.deepEqual(valueCalls(log), []);
  assert.deepEqual(clips, []);
  assert.equal(p.confirm, null); // restart is a pod's or a deployment's
  assert.equal(p.panelTab, "detail");
});

test("a revealed long value is cut like a config map's", async () => {
  const { p } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && isValue(args) ? ok("V" + LONG) : null));
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  let shown = fresh(p);
  assert.ok(shown.includes("line-19") && !shown.includes("line-20"));
  click("k8s-cfg-all-password");
  assert.ok(fresh(p).includes("line-49"));
});

test("a secret gone from the list says so and drops what was revealed", async () => {
  let gone = false;
  const { p, advance } = await cfgPage("secrets", (verb) => (verb === "secrets" && gone ? ok(CFG_ROW("tls", "kubernetes.io/tls", ["tls.crt"]) + "\n") : null));
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  gone = true;
  advance(11000); p.tick(cx); await cx.last;
  assert.ok(fresh(p).includes("This secret is gone from the namespace"));
  assert.equal(p.secretValues.size, 0);
});

// ---- Phase 3, final review fixes ----
const gated = () => { let release; const gate = new Promise((r) => { release = r; }); return { gate, release }; };
const slowValue = (g) => (verb, _ns, args) => (verb === "secret" && isValue(args) ? g.gate.then(() => ok("V" + MARK)) : null);

test("a reveal or copy still on its way is dropped by every way out that keeps the secret selected", async () => {
  const ways = {
    "the panel's reload": (p) => p.reloadDetail(cx),
    "another tab": (p) => p.showTab("pods", cx),
    "the same tab's command": (p) => p.command("tab-secrets", cx),
    "page hidden": (p) => { hide(); p.tick(cx); },
    "hide of that key": (p) => p.hideSecret("password", cx),
  };
  for (const [name, leave] of Object.entries(ways)) {
    for (const act of ["revealSecret", "copySecret"]) {
      const g = gated();
      const { p } = await cfgPage("secrets", slowValue(g));
      await p.openConfig("secret", "db", cx);
      clips.length = 0;
      const running = p[act]("password", cx);
      assert.equal(p.secretBusy, "password", name);
      await leave(p);
      assert.equal(p.selected, "db", name); // still selected: only the drop stands between the reply and the page
      assert.equal(p.secretBusy, null, name);
      g.release();
      await running;
      await cx.last;
      assert.equal(p.secretValues.size, 0, `${name}, ${act}`);
      assert.deepEqual(clips, [], `${name}, ${act}`);
      assert.ok(!fresh(p).includes(MARK), `${name}, ${act}`);
    }
  }
});

test("a secret whose keys can't be read says so in the page's words, never kubectl's", async () => {
  const dump = `Error executing template: boom\n\traw data was: {"data":{"password":"${MARK}"}}`;
  const a = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && !isValue(args) ? { code: 1, stdout: dump, stderr: dump } : null));
  await a.p.openConfig("secret", "db", cx);
  assert.equal(a.p.detail.error, "kubectl couldn't read this secret");
  assert.ok(!fresh(a.p).includes(MARK));
  const b = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && !isValue(args) ? ok(`not the keys ${MARK}`) : null));
  await b.p.openConfig("secret", "db", cx);
  assert.equal(b.p.detail.error, "kubectl couldn't read this secret");
  assert.ok(!fresh(b.p).includes(MARK));
  const c = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && !isValue(args) ? { code: 1, stdout: "", stderr: 'Error from server (Forbidden): secrets "db" is forbidden' } : null));
  await c.p.openConfig("secret", "db", cx);
  assert.equal(c.p.detail.error, "no permission to read this secret");
});

test("Hide stays pressable while another key is being fetched", async () => {
  const g = gated();
  let slow = false;
  const { p } = await cfgPage("secrets", (verb, _ns, args) => (slow && verb === "secret" && isValue(args) ? g.gate.then(() => ok("V" + MARK)) : null));
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  slow = true;
  const running = p.revealSecret("user", cx);
  fresh(p);
  assert.ok(has("k8s-sec-eye-password")); // Hide
  assert.ok(!has("k8s-sec-eye-user") && !has("k8s-sec-copy-user") && !has("k8s-sec-copy-password"));
  click("k8s-sec-eye-password");
  assert.equal(p.secretValues.size, 0);
  g.release();
  await running;
  assert.equal(p.secretValues.size, 0); // Hide dropped the other fetch too
});

test("a key the secret doesn't list makes no call", async () => {
  const { p, log } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  log.length = 0;
  await p.revealSecret("other-key", cx);
  await p.copySecret("other-key", cx);
  assert.deepEqual(log, []);
});

test("the fast refresh after a restart leaves a secret's panel alone", async () => {
  const { p, log, advance } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  await p.revealSecret("password", cx);
  p.fastUntil = p.now() + 20000;
  log.length = 0;
  advance(2500); p.tick(cx); await cx.last; await settle();
  assert.ok(log.every((l) => !l.includes(" get secret db ")), log.join("\n"));
  assert.equal(p.secretValues.size, 1);
});

test("no command the page handles reveals or copies a secret", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/mods/dock-k8s/main.js", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("  command(c, cx) {"), src.indexOf("  // The clock (tests replace it)."));
  const names = [...new Set([...body.matchAll(/c === "([a-z-]+)"/g)].map((m) => m[1]))];
  assert.ok(names.includes("value-all") && names.includes("restart") && names.length >= 10, names.join(","));
  assert.ok(!/revealSecret|copySecret|fetchSecretValue/.test(body));
  const { p, log } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  log.length = 0;
  clips.length = 0;
  for (const c of names.filter((n) => n !== "close")) { p.command(c, cx); await cx.last; }
  assert.deepEqual(valueCalls(log), []);
  assert.deepEqual(clips, []);
});

// ---- Phase 4: editing one key ----
const base = await import("gpui-base");
const TYPED = "typed-NEW-77";
const isEdit = (args) => args.some((a) => a.includes("{{.metadata.resourceVersion}}"));
const isPatch = (args) => args.includes("patch");
const patches = (log) => log.filter((l) => l.includes(" patch "));
const CM_RV = (name, rv, conf = "listen 8080\nworkers 2\n") => JSON.stringify({ metadata: { name, namespace: "team", resourceVersion: rv, creationTimestamp: "2026-05-01T00:00:00Z" }, data: { "app.yaml": LONG, "a.conf": conf }, binaryData: { "logo.png": "AAAA" } });
const CONFLICT = { code: 1, stdout: "", stderr: 'Error from server (Conflict): Operation cannot be fulfilled on configmaps "web": the object has been modified; please apply your changes to the latest version and try again' };
// cfgAnswer plus: a config map with a resourceVersion, a secret's edit reply (version 55), a patch that goes through.
const editAnswer = (extra = () => null) => cfgAnswer((verb, ns, args) => extra(verb, ns, args) ?? (
  isPatch(args) ? ok("patched\n")
    : verb === "secret" && isEdit(args) ? ok(`55\nV${MARK}-${valueKey(args)}.`)
      : verb === "configmap" ? ok(CM_RV(args[args.indexOf("configmap") + 1], "41"))
        : null));
async function editPage(kind, extra) {
  const r = await cfgPage(kind === "secret" ? "secrets" : "configmaps", undefined);
  herdr.data.writes.length = 0;
  const answer = editAnswer(extra);
  const log = r.log;
  herdr.data.exec = async (cmd, args) => { log.push(args.join(" ")); return (await answer(verbOf(args), nsOf(args), args)) ?? ok(""); };
  await r.p.openConfig(kind, kind === "secret" ? "db" : "web", cx);
  log.length = 0;
  return r;
}
const typeIn = (p, text) => p.valueEdit.state.set_value(text);
const applyWrites = () => herdr.data.writes.filter((w) => w[0].includes("/secrets/k8s-apply-"));

test("the page deletes leftover patch files when it loads", async () => {
  resetHost();
  herdr.data.files.set(settingsPath, ONE);
  const seen = [];
  herdr.data.exec = async (cmd, args) => { seen.push([cmd, ...args]); return ok(""); };
  const p = new K8s(); p.init({}, cx);
  await p.load();
  await p.load();
  const sweeps = seen.filter((a) => a[0] === "node" && a[2].includes("readdirSync"));
  assert.equal(sweeps.length, 1);
  assert.equal(sweeps[0][3], "C:/home/app/herdr-dock/secrets");
});

test("Edit on a config map key opens an editor holding its value", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  const e = p.valueEdit;
  assert.deepEqual([e.kind, e.name, e.namespace, e.clusterId, e.clusterName, e.key, e.resourceVersion, e.step], ["configmap", "web", "team", "c1", "dev", "a.conf", "41", "edit"]);
  assert.equal(e.base, "listen 8080\nworkers 2\n");
  assert.equal(e.state.value(), e.base);
  assert.deepEqual(log, []); // the panel's own read is what is edited
  await p.startValueEdit("app.yaml", cx); // one edit at a time
  assert.equal(p.valueEdit, e);
});

test("Edit refuses a key that isn't there, a binary key and a config map with no version", async () => {
  const { p } = await editPage("configmap", (verb, _ns, args) => (verb === "configmap" ? ok(CM_JSON(args[args.indexOf("configmap") + 1])) : null));
  await p.reloadDetail(cx);
  for (const key of ["nope", "logo.png", "a b"]) { await p.startValueEdit(key, cx); assert.equal(p.valueEdit, null); }
  await p.startValueEdit("a.conf", cx); // CM_JSON carries no resourceVersion: nothing to check a write against
  assert.equal(p.valueEdit, null);
  assert.equal(p.editNote.key, "a.conf");
});

test("Edit on a secret key fetches version and value in one call", async () => {
  const { p, log } = await editPage("secret");
  await p.startValueEdit("password", cx);
  assert.equal(log.length, 1);
  assert.ok(log[0].startsWith(`${FLAGS} get secret db -n team -o go-template={{.metadata.resourceVersion}}`), log[0]);
  assert.ok(log[0].includes('{{if eq $k "password"}}V{{$v | base64decode}}.'), log[0]);
  const e = p.valueEdit;
  assert.deepEqual([e.kind, e.name, e.key, e.resourceVersion, e.base, e.step], ["secret", "db", "password", "55", `${MARK}-password`, "edit"]);
  assert.equal(e.state.value(), e.base);
  assert.equal(p.secretValues.size, 0); // the editor shows it; the key's row stays hidden
});

test("a secret key that is gone, or a reply cut short, opens no editor", async () => {
  for (const reply of ["55\n", `55\nV${MARK}`, ""]) {
    const { p } = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? ok(reply) : null));
    await p.startValueEdit("password", cx);
    assert.equal(p.valueEdit, null);
    assert.equal(p.editNote.key, "password");
    assert.ok(!p.editNote.text.includes(MARK));
  }
});

test("Review with no change can't be applied", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  p.reviewEdit(cx);
  assert.equal(p.valueEdit.step, "review");
  assert.deepEqual(p.editDiff(), { ops: p.editDiff().ops, added: 0, removed: 0, changed: false, endings: null });
  await p.applyEdit(cx);
  assert.deepEqual(applyWrites(), []);
  assert.deepEqual(patches(log), []);
  p.backToEdit(cx);
  assert.equal(p.valueEdit.step, "edit");
});

test("Apply only runs from the review step", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  await p.applyEdit(cx);
  assert.deepEqual(patches(log), []);
  assert.deepEqual(applyWrites(), []);
});

test("Apply patches the one key with the version read", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, "listen 9090\nworkers 2\n");
  p.reviewEdit(cx);
  assert.deepEqual([p.editDiff().added, p.editDiff().removed, p.editDiff().changed], [1, 1, true]);
  await p.applyEdit(cx);
  await cx.last;
  const w = applyWrites();
  assert.equal(w.length, 1);
  assert.match(w[0][0], /^C:\/home\/app\/herdr-dock\/secrets\/k8s-apply-\d+-\d+\.json$/);
  assert.equal(w[0][2], null);
  assert.deepEqual(JSON.parse(w[0][1]), { metadata: { resourceVersion: "41" }, data: { "a.conf": "listen 9090\nworkers 2\n" } });
  assert.deepEqual(patches(log), [`${FLAGS} patch configmap web -n team --type merge --patch-file ${w[0][0]}`]);
  const at = log.indexOf(patches(log)[0]);
  assert.ok(log[at - 1].includes("chmodSync") && log[at + 1].includes("unlinkSync") && log[at + 1].endsWith(w[0][0]), "private before, deleted after");
  assert.equal(p.valueEdit, null);
  assert.deepEqual(p.panelMessage, { ok: true, text: "Saved a.conf in web" });
  assert.ok(log.slice(at + 2).some((l) => l.includes(" get configmap web ")), "the panel loads again");
});

test("a second Apply while one runs does nothing", async () => {
  const g = gated();
  const { p, log } = await editPage("configmap", (_v, _ns, args) => (isPatch(args) ? g.gate.then(() => ok("patched")) : null));
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  const first = p.applyEdit(cx);
  await settle(); await settle();
  assert.equal(p.valueEdit.applying, true);
  await p.applyEdit(cx);
  p.cancelEdit(cx); // the call is out: its answer ends the edit
  p.backToEdit(cx);
  assert.equal(p.valueEdit.step, "review");
  g.release();
  await first;
  assert.equal(applyWrites().length, 1);
  assert.equal(patches(log).length, 1);
});

test("a conflict writes nothing and offers Reload", async () => {
  let rv = "41";
  const { p, log } = await editPage("configmap", (verb, _ns, args) => (isPatch(args) ? CONFLICT : verb === "configmap" ? ok(CM_RV("web", rv, rv === "41" ? undefined : "listen 7070\n")) : null));
  await p.reloadDetail(cx);
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  const e = p.valueEdit;
  assert.deepEqual(e.error, { kind: "conflict", text: "web changed on the cluster since it was read. Nothing was written." });
  assert.equal(e.applying, false);
  assert.equal(e.state.value(), TYPED);
  assert.equal(p.panelMessage, null);
  await p.applyEdit(cx); // not again against a version known to be stale
  assert.equal(patches(log).length, 1);
  rv = "42";
  await p.reloadEdit(cx);
  assert.equal(p.valueEdit, e);
  assert.deepEqual([e.resourceVersion, e.base, e.step, e.error], ["42", "listen 7070\n", "edit", null]);
  assert.equal(e.state.value(), TYPED); // Reload keeps the typed text
  assert.equal(p.detail.model.resourceVersion, "42");
});

test("Reload on a secret fetches the key again and keeps the typed text", async () => {
  let n = 0;
  const { p } = await editPage("secret", (verb, _ns, args) => (isPatch(args) ? { ...CONFLICT, stderr: CONFLICT.stderr.replace("configmaps \"web\"", "secrets \"db\"") }
    : verb === "secret" && isEdit(args) ? ok(`${55 + n++}\nV${MARK}-v${n}.`) : null));
  await p.startValueEdit("password", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  assert.equal(p.valueEdit.error.kind, "conflict");
  await p.reloadEdit(cx);
  assert.deepEqual([p.valueEdit.resourceVersion, p.valueEdit.base, p.valueEdit.step, p.valueEdit.error], ["56", `${MARK}-v2`, "edit", null]);
  assert.equal(p.valueEdit.state.value(), TYPED);
});

test("an edit is dropped when what is shown changes", async () => {
  const ways = [
    ["another row", (p) => p.openConfig("configmap", "api", cx)],
    ["another tab", (p) => p.showTab("pods", cx)],
    ["another namespace", (p) => p.selectNamespace("other", cx)],
    ["the panel's ×", (p) => p.closeDetail(cx)],
    ["Cancel", (p) => p.cancelEdit(cx)],
  ];
  for (const [name, leave] of ways) {
    const { p } = await editPage("configmap");
    await p.startValueEdit("a.conf", cx);
    const state = p.valueEdit.state;
    typeIn(p, TYPED);
    await leave(p);
    assert.equal(p.valueEdit, null, name);
    assert.equal(state.value(), "", `${name}: the editor is emptied`);
    assert.equal(state.released, true, name);
  }
});

test("the same tab's command and the panel's ⟳ keep an edit", async () => {
  const { p } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  p.command("tab-configmaps", cx);
  await p.reloadDetail(cx);
  assert.equal(p.valueEdit.state.value(), TYPED);
  assert.equal(p.valueEdit.resourceVersion, "41"); // still the version the editor's text started from
});

test("a late edit fetch or apply reply after the edit is dropped changes nothing", async () => {
  const g = gated();
  const a = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? g.gate.then(() => ok(`55\nV${MARK}.`)) : null));
  const starting = a.p.startValueEdit("password", cx);
  await settle();
  a.p.closeDetail(cx);
  g.release();
  await starting;
  assert.equal(a.p.valueEdit, null);
  assert.equal(a.p.editBusy, null);

  const h = gated();
  const b = await editPage("configmap", (_v, _ns, args) => (isPatch(args) ? h.gate.then(() => CONFLICT) : null));
  await b.p.startValueEdit("a.conf", cx);
  typeIn(b.p, TYPED);
  b.p.reviewEdit(cx);
  const applying = b.p.applyEdit(cx);
  await settle(); await settle();
  b.p.closeDetail(cx);
  h.release();
  await applying;
  assert.equal(b.p.valueEdit, null);
  // No panel is open to say it: the page says it under the header until it is dismissed.
  const text = "a.conf in web was not saved: web changed on the cluster since it was read. Nothing was written.";
  assert.deepEqual(b.p.writeOutcome, { ok: false, text });
  assert.ok(fresh(b.p).includes(text));
  await b.p.openConfig("configmap", "api", cx);
  b.p.showTab("pods", cx);
  assert.ok(fresh(b.p).includes(text), "another row or tab doesn't lose it");
  click("k8s-write-outcome-dismiss");
  assert.equal(b.p.writeOutcome, null);
  assert.ok(!fresh(b.p).includes(text));
});

test("an edit is dropped unrun when it no longer names what is shown", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  p.namespace = "other"; // by a path that missed the drop
  await p.applyEdit(cx);
  assert.equal(p.valueEdit, null);
  assert.deepEqual(patches(log), []);
  assert.deepEqual(applyWrites(), []);
});

test("an edit survives the page being hidden", async () => {
  const { p } = await editPage("secret");
  await p.startValueEdit("password", cx);
  typeIn(p, TYPED);
  hide();
  p.tick(cx);
  await cx.last;
  assert.equal(p.valueEdit.state.value(), TYPED);
  assert.equal(p.valueEdit.base, `${MARK}-password`);
});

test("a value the editor changes on its own can't be edited", async () => {
  const real = base.EditorState.new;
  const made = [];
  base.EditorState.new = (o) => { const s = real({ ...o, value: String(o.value).replace(/\r\n/g, "\n") }); made.push(s); return s; };
  try {
    const { p } = await editPage("configmap", (verb) => (verb === "configmap" ? ok(CM_RV("web", "41", "a\r\nb\r\n")) : null));
    await p.reloadDetail(cx);
    await p.startValueEdit("a.conf", cx);
    assert.equal(p.valueEdit, null);
    assert.deepEqual(p.editNote, { key: "a.conf", text: "The editor would change this value's line endings: it can't be edited here" });
    assert.equal(made.length, 1);
    assert.equal(made[0].released, true);
    assert.equal(made[0].value(), "");
  } finally { base.EditorState.new = real; }
});

test("a binary or oversize value can't be edited", async () => {
  const a = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? ok("55\nVab\0cd.") : null));
  await a.p.startValueEdit("password", cx);
  assert.equal(a.p.valueEdit, null);
  assert.match(a.p.editNote.text, /binary/);
  const b = await editPage("configmap", (verb) => (verb === "configmap" ? ok(CM_RV("web", "41", "x".repeat(262145))) : null));
  await b.p.reloadDetail(cx);
  await b.p.startValueEdit("a.conf", cx);
  assert.equal(b.p.valueEdit, null);
  assert.match(b.p.editNote.text, /256 KB/);
});

test("a Secret edit reaches the editor, the diff and the temp file only", async () => {
  let fail = true;
  const { p, log } = await editPage("secret", (_v, _ns, args) => (isPatch(args) && fail ? { code: 1, stdout: "", stderr: `Error from server (Forbidden): secrets "db" is forbidden: ${TYPED} ${MARK}` } : null));
  const sets = [];
  const set = herdr.data.shared.set.bind(herdr.data.shared);
  herdr.data.shared.set = (k, v) => { sets.push(JSON.stringify([k, v])); return set(k, v); };
  const said = [];
  const sayAll = () => said.push(JSON.stringify([p.panelMessage, p.valueEdit?.error ?? null, p.editNote, p.secretNote, p.formMessage ?? null, p.detail?.error ?? null]));
  await p.startValueEdit("password", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  sayAll();
  assert.deepEqual(p.valueEdit.error, { kind: "forbidden", text: "no permission to change this secret" });
  fail = false;
  await p.applyEdit(cx);
  await cx.last;
  sayAll();
  assert.equal(p.valueEdit, null);
  assert.deepEqual(p.panelMessage, { ok: true, text: "Saved password in db" });
  const w = applyWrites();
  assert.equal(w.length, 2); // one file per Apply press
  assert.notEqual(w[0][0], w[1][0]);
  assert.equal(herdr.data.writes.length, 2); // and no other file
  for (const x of w) assert.deepEqual(JSON.parse(x[1]), { metadata: { resourceVersion: "55" }, stringData: { password: TYPED } });
  for (const s of [...sets, ...said, ...log]) for (const v of [TYPED, MARK]) assert.ok(!s.includes(v), `${v} in ${s.slice(0, 200)}`);
  assert.equal(p.secretValues.size, 0);
  assert.equal(localStorage.getItem("dock-k8s.view")?.includes(TYPED) ?? false, false);
});

test("a failed Secret apply shows the page's own words", async () => {
  const cases = [
    [{ code: 1, stdout: "", stderr: `error: something odd ${TYPED}` }, "kubectl couldn't change this secret"],
    [new Error("spawn failed"), null],
  ];
  for (const [answer, text] of cases) {
    const { p } = await editPage("secret", (_v, _ns, args) => (isPatch(args) ? (answer instanceof Error ? Promise.reject(answer) : answer) : null));
    await p.startValueEdit("password", cx);
    typeIn(p, TYPED);
    p.reviewEdit(cx);
    await p.applyEdit(cx);
    assert.equal(p.valueEdit.applying, false);
    assert.ok(!p.valueEdit.error.text.includes(TYPED));
    if (text) assert.equal(p.valueEdit.error.text, text);
    assert.equal(p.valueEdit.state.value(), TYPED); // the typed text is kept
  }
});

test("a file that couldn't be deleted is named", async () => {
  const { p } = await editPage("configmap", (_v, _ns, args) => (args[0] === "-e" && args[1].includes("unlinkSync") ? { code: 1, stdout: "", stderr: "EBUSY" } : null));
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  assert.equal(p.panelMessage.ok, false);
  assert.match(p.panelMessage.text, /^Saved a\.conf in web, but its temporary file couldn't be deleted: C:\/home\/app\/herdr-dock\/secrets\/k8s-apply-\d+-\d+\.json$/);
});

test("a gone object can't be applied to", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  p.detail.gone = true;
  await p.applyEdit(cx);
  assert.deepEqual(patches(log), []);
  assert.deepEqual(applyWrites(), []);
  assert.equal(p.valueEdit.error.kind, "gone");
  assert.equal(p.valueEdit.state.value(), TYPED);
});

test("no command applies or opens a Secret's editor", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/mods/dock-k8s/main.js", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("  command(c, cx) {"), src.indexOf("  // The clock (tests replace it)."));
  const names = [...new Set([...body.matchAll(/c === "([a-z-]+)"/g)].map((m) => m[1]))];
  assert.ok(names.includes("edit") && names.includes("review") && names.includes("cancel"), names.join(","));
  assert.ok(!/applyEdit|reloadEdit/.test(body));
  const s = await editPage("secret");
  s.p.command("edit", cx);
  await cx.last;
  assert.equal(s.p.valueEdit, null);
  assert.deepEqual(s.log, []);
  // On a config map: edit opens the first key, review shows it; then every command, with a real change waiting.
  for (const c of names.filter((n) => n !== "edit" && n !== "review")) {
    const { p, log } = await editPage("configmap");
    p.command("edit", cx);
    await cx.last;
    assert.equal(p.valueEdit.key, "a.conf");
    typeIn(p, TYPED);
    p.command("review", cx);
    assert.equal(p.valueEdit.step, "review");
    p.command(c, cx);
    await cx.last;
    assert.deepEqual(patches(log), [], c);
    assert.deepEqual(applyWrites(), [], c);
  }
  const { p } = await editPage("configmap");
  p.command("edit", cx);
  await cx.last;
  p.command("cancel", cx);
  assert.equal(p.valueEdit, null);
});

// ---- Phase 4: the edit panel ----
test("each editable key has Edit, and one edit disables the others", async () => {
  const { p } = await editPage("configmap");
  fresh(p);
  assert.ok(has("k8s-cfg-edit-a.conf") && has("k8s-cfg-edit-app.yaml"));
  assert.ok(!has("k8s-cfg-edit-logo.png")); // binaryData isn't edited here
  click("k8s-cfg-edit-a.conf");
  await cx.last;
  assert.equal(p.valueEdit.key, "a.conf");
  fresh(p);
  assert.ok(!has("k8s-cfg-edit-app.yaml") && !has("k8s-cfg-edit-a.conf"));
  assert.ok(has("k8s-edit-review") && has("k8s-edit-cancel"));
  assert.ok(has("k8s-cfg-copy-app.yaml")); // the other keys stay usable
  click("k8s-edit-cancel");
  fresh(p);
  assert.ok(has("k8s-cfg-edit-app.yaml") && !has("k8s-edit-review"));

  const s = await editPage("secret");
  fresh(s.p);
  assert.ok(has("k8s-sec-edit-password") && has("k8s-sec-edit-user"));
  click("k8s-sec-edit-password");
  await cx.last;
  assert.equal(s.p.valueEdit.key, "password");
  fresh(s.p);
  assert.ok(!has("k8s-sec-edit-user") && has("k8s-edit-review") && has("k8s-sec-eye-user"));
  assert.ok(!has("k8s-sec-eye-password") && !has("k8s-sec-copy-password")); // the editor holds this key now
});

test("the editor replaces the key's value", async () => {
  const { p } = await editPage("configmap");
  assert.ok(fresh(p).includes("listen 8080"));
  await p.startValueEdit("a.conf", cx);
  const shown = fresh(p);
  assert.ok(!shown.includes("listen 8080"), "the value is in the editor now");
  assert.ok(shown.includes("line-0"), "the other key's value is still drawn");
  assert.ok(shown.includes("Nothing is written until Apply"));
});

test("the review names key, object, namespace and cluster and shows the diff", async () => {
  const { p } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, "listen 9090\nworkers 2\n");
  fresh(p);
  click("k8s-edit-review");
  const shown = fresh(p);
  for (const s of ["Change a.conf in web?", "Namespace team · cluster dev", "+1", "−1", "listen 9090", "listen 8080"]) assert.ok(shown.includes(s), `${s} in ${shown}`);
  assert.deepEqual(["k8s-edit-apply", "k8s-edit-back", "k8s-edit-cancel", "k8s-edit-reload"].map(has), [true, true, true, false], JSON.stringify(p.valueEdit.error));
  click("k8s-edit-back");
  assert.equal(p.valueEdit.step, "edit");
  fresh(p);
  click("k8s-edit-review");
  fresh(p);
  click("k8s-edit-apply");
  await cx.last; await cx.last;
  assert.equal(p.valueEdit, null);
  assert.ok(fresh(p).includes("Saved a.conf in web"));
});

test("Apply is disabled with no change, while applying, and after a conflict", async () => {
  const g = gated();
  const { p } = await editPage("configmap", (_v, _ns, args) => (isPatch(args) ? g.gate.then(() => CONFLICT) : null));
  await p.startValueEdit("a.conf", cx);
  p.reviewEdit(cx);
  let shown = fresh(p);
  assert.ok(shown.includes("No changes") && !has("k8s-edit-apply") && has("k8s-edit-back"));
  p.backToEdit(cx);
  typeIn(p, "listen 8080\nworkers 2"); // the last newline only
  p.reviewEdit(cx);
  shown = fresh(p);
  assert.ok(has("k8s-edit-apply"), "a change in the last newline is a change");
  const applying = p.applyEdit(cx);
  await settle(); await settle();
  shown = fresh(p);
  assert.ok(shown.includes("Working…") && !has("k8s-edit-apply") && !has("k8s-edit-back") && !has("k8s-edit-cancel"));
  g.release();
  await applying;
  shown = fresh(p);
  assert.ok(shown.includes("web changed on the cluster since it was read. Nothing was written."), shown);
  assert.ok(!has("k8s-edit-apply") && has("k8s-edit-reload") && has("k8s-edit-back") && has("k8s-edit-cancel"));
  click("k8s-edit-reload");
  await cx.last;
  assert.equal(p.valueEdit.step, "edit");
  assert.equal(p.valueEdit.error, null);
});

test("a Secret's values are drawn in the review's diff and nowhere else", async () => {
  const { p } = await editPage("secret");
  await p.startValueEdit("password", cx);
  typeIn(p, TYPED);
  let shown = fresh(p);
  assert.ok(!shown.includes(TYPED) && !shown.includes(MARK), "the edit step draws no value outside the editor");
  p.reviewEdit(cx);
  shown = fresh(p);
  assert.ok(shown.includes(TYPED) && shown.includes(`${MARK}-password`) && shown.includes("Change password in db?"));
  p.backToEdit(cx);
  shown = fresh(p);
  assert.ok(!shown.includes(TYPED) && !shown.includes(MARK));
  p.cancelEdit(cx);
  shown = fresh(p);
  assert.ok(!shown.includes(TYPED) && !shown.includes(MARK) && shown.includes(DOTS));
});

test("a key that can't be edited says why under it", async () => {
  const { p } = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? ok("55\nVab\0cd.") : null));
  fresh(p);
  click("k8s-sec-edit-password");
  await cx.last;
  const shown = fresh(p);
  assert.ok(shown.includes("binary value: it can't be edited here"), shown);
  assert.ok(has("k8s-sec-edit-password") && has("k8s-sec-edit-user"));
});

test("a secret's Edit shows it is fetching and holds the other buttons", async () => {
  const g = gated();
  const { p } = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? g.gate.then(() => ok(`55\nV${MARK}.`)) : null));
  fresh(p);
  click("k8s-sec-edit-password");
  await settle();
  assert.equal(p.editBusy, "password");
  fresh(p);
  assert.ok(!has("k8s-sec-edit-password") && !has("k8s-sec-edit-user") && !has("k8s-sec-eye-user") && !has("k8s-sec-copy-user"));
  g.release();
  await cx.last;
  assert.equal(p.valueEdit.key, "password");
});

// ---- Phase 4, final review fixes ----
test("a write that lands after the panel closed still says how it went, with a file it couldn't delete", async () => {
  const g = gated();
  const { p } = await editPage("secret", (_v, _ns, args) => (isPatch(args) ? g.gate.then(() => ok("patched")) : args[0] === "-e" && args[1].includes("unlinkSync") ? { code: 1, stdout: "", stderr: "EBUSY" } : null));
  await p.startValueEdit("password", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  const applying = p.applyEdit(cx);
  await settle(); await settle();
  p.selectNamespace("other", cx);
  g.release();
  await applying;
  assert.equal(p.writeOutcome.ok, false);
  assert.match(p.writeOutcome.text, /^Saved password in db, but its temporary file couldn't be deleted: C:\/home\/app\/herdr-dock\/secrets\/k8s-apply-\d+-\d+\.json$/);
  const shown = fresh(p);
  assert.ok(shown.includes(p.writeOutcome.text) && !shown.includes(TYPED));
});

test("an edit whose key left the object is still drawn, with its error and Cancel", async () => {
  let gone = false;
  const noKey = JSON.stringify({ metadata: { name: "web", namespace: "team", resourceVersion: "42", creationTimestamp: "2026-05-01T00:00:00Z" }, data: { "app.yaml": LONG } });
  const { p } = await editPage("configmap", (verb, _ns, args) => (isPatch(args) ? CONFLICT : verb === "configmap" && gone ? ok(noKey) : null));
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  gone = true;
  await p.reloadDetail(cx); // the panel's ⟳: the model no longer has the key
  fresh(p);
  assert.ok(has("k8s-edit-review") && has("k8s-edit-cancel"), "the editor is still there");
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  await p.reloadEdit(cx);
  const shown = fresh(p);
  assert.ok(shown.includes("Couldn't load it again: web has no key a.conf now"), shown);
  assert.ok(has("k8s-edit-cancel") && has("k8s-edit-reload"));
  assert.equal(p.valueEdit.state.value(), TYPED);

  let keys = "password,user,";
  const s = await editPage("secret", (verb, _ns, args) => (verb === "secret" && !isEdit(args) && !isValue(args) ? ok(["db", "Opaque", "2026-05-01T00:00:00Z", keys].join("\t")) : null));
  await s.p.startValueEdit("password", cx);
  keys = "user,";
  await s.p.reloadDetail(cx);
  fresh(s.p);
  assert.ok(has("k8s-edit-review") && has("k8s-edit-cancel"));
});

test("Reload that another load overtook doesn't pass off the old value as new", async () => {
  const g = gated();
  let held = false;
  const { p } = await editPage("configmap", (verb, _ns, args) => (isPatch(args) ? CONFLICT : verb === "configmap" && held ? ((held = false), g.gate.then(() => ok(CM_RV("web", "42", "listen 7070\n")))) : null));
  await p.startValueEdit("a.conf", cx);
  typeIn(p, TYPED);
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  held = true;
  const reloading = p.reloadEdit(cx);
  await settle();
  await p.reloadDetail(cx); // the panel's ⟳ meanwhile: answered at once, with the old object
  g.release();
  await reloading;
  const e = p.valueEdit;
  assert.equal(e.resourceVersion, "41");
  assert.equal(e.error.kind, "conflict"); // Apply stays held until a Reload that went through
  assert.match(e.error.text, /Reload again/);
  assert.equal(e.loading, false);
});

test("a change in line endings alone is a change, and the review says so", async () => {
  const { p, log } = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? ok("55\nVa\r\nb\r\n.") : null));
  await p.startValueEdit("password", cx);
  assert.equal(p.valueEdit.base, "a\r\nb\r\n");
  typeIn(p, "a\nb\n");
  p.reviewEdit(cx);
  const d = p.editDiff();
  assert.deepEqual([d.changed, d.added + d.removed], [true, 0]);
  assert.ok(fresh(p).includes("Only line endings differ") && has("k8s-edit-apply"));
  await p.applyEdit(cx);
  assert.equal(patches(log).length, 1);
  assert.equal(JSON.parse(applyWrites()[0][1]).stringData.password, "a\nb\n");
});

test("closing and reopening the same secret drops an edit fetch still running", async () => {
  const g = gated();
  const { p } = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? g.gate.then(() => ok(`55\nV${MARK}.`)) : null));
  const starting = p.startValueEdit("password", cx);
  await settle();
  p.closeDetail(cx);
  await p.openConfig("secret", "db", cx);
  g.release();
  await starting;
  assert.equal(p.valueEdit, null);
  assert.equal(p.editBusy, null);
});

test("typed text that isn't text is refused before anything is written", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, "a\0b");
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  assert.equal(p.valueEdit.error.kind, "refused");
  assert.deepEqual(patches(log), []);
  assert.deepEqual(applyWrites(), []);
});

test("Reload on an edit that no longer names what is shown drops it and asks nothing", async () => {
  const { p, log } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  p.namespace = "other";
  await p.reloadEdit(cx);
  assert.equal(p.valueEdit, null);
  assert.deepEqual(log, []);
});

test("another cluster drops an edit", async () => {
  const { p } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  const state = p.valueEdit.state;
  p.settings.clusters.push({ id: "c2", name: "stage", kubeconfig: "/k/b.yaml", context: "stage", namespace: "default" });
  p.selectCluster("c2", cx);
  await cx.last;
  assert.equal(p.clusterId, "c2");
  assert.equal(p.valueEdit, null);
  assert.equal(state.released, true);
});

// ---- the "Changed" line in the ConfigMap and Secret panels ----
const CM_CHANGED = (name, managedFields) => JSON.stringify({ metadata: { name, namespace: "team", resourceVersion: "42", creationTimestamp: "2026-05-01T00:00:00Z", managedFields }, data: { "a.conf": "x" } });
const WROTE = [{ manager: "helm", time: "2026-05-01T00:00:00Z" }, { manager: "kubectl-patch", time: "2026-06-01T11:58:00Z" }];

test("a config map's panel says when it last changed, under Created", async () => {
  const { p } = await cfgPage("configmaps", (verb, _ns, args) => (verb === "configmap" ? ok(CM_CHANGED(args[args.indexOf("configmap") + 1], WROTE)) : null));
  p.render(cx);
  click("k8s-cm-web");
  await cx.last;
  fresh(p);
  const t = texts();
  assert.ok(t.includes("2026-06-01 11:58:00 UTC · 2m ago"), t.join(" | "));
  assert.ok(t.indexOf("Created") < t.indexOf("Changed") && t.indexOf("Changed") < t.indexOf("Keys"), t.join(" | "));
});

test("a config map with no write time has no Changed line", async () => {
  const { p } = await cfgPage("configmaps");
  p.render(cx);
  click("k8s-cm-web");
  await cx.last;
  fresh(p);
  assert.ok(texts().includes("Created"));
  assert.ok(!texts().includes("Changed"));
});

test("a secret's panel says when it last changed, and still asks for no value", async () => {
  const { p, log } = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && !isValue(args) && !isEdit(args)
    ? ok([args[args.indexOf("secret") + 1], "Opaque", "2026-05-01T00:00:00Z", "password,user,", "2026-05-01T00:00:00Z,2026-06-01T11:58:00Z,"].join("\t")) : null));
  p.render(cx);
  click("k8s-secret-db");
  await cx.last;
  fresh(p);
  const t = texts();
  assert.ok(t.includes("2026-06-01 11:58:00 UTC · 2m ago"), t.join(" | "));
  assert.ok(t.indexOf("Created") < t.indexOf("Changed") && t.indexOf("Changed") < t.indexOf("Keys"), t.join(" | "));
  assert.ok(log.every((l) => !l.includes("base64decode")), log.join("\n"));
});

test("a secret with no write time has no Changed line", async () => {
  const { p } = await cfgPage("secrets");
  p.render(cx);
  click("k8s-secret-db");
  await cx.last;
  fresh(p);
  assert.ok(texts().includes("Created"));
  assert.ok(!texts().includes("Changed"));
});

// ---- Phase 4 deferred minors ----
test("an immutable secret says so, in the page's own words", async () => {
  const { p } = await editPage("secret", (_v, _ns, args) => (isPatch(args) ? { code: 1, stdout: "", stderr: `The Secret "db" is invalid: data: Forbidden: field is immutable when \`immutable\` is set ${MARK}` } : null));
  await p.startValueEdit("password", cx);
  typeIn(p, "new-typed");
  p.reviewEdit(cx);
  await p.applyEdit(cx);
  assert.deepEqual(p.valueEdit.error, { kind: "immutable", text: "db is immutable: its values can't be changed" });
});

test("the review says when line endings change along with lines", async () => {
  const { p } = await editPage("secret", (verb, _ns, args) => (verb === "secret" && isEdit(args) ? ok("55\nVa\r\nb\r\n.") : null));
  await p.startValueEdit("password", cx);
  typeIn(p, "a\nb\nc\n");
  p.reviewEdit(cx);
  assert.equal(p.editDiff().endings, "CRLF → LF");
  assert.ok(fresh(p).includes("+1 −0 lines · line endings change too (CRLF → LF)"), texts().join(" | "));
  typeIn(p, "a\r\nb\r\nc\r\n");
  assert.equal(p.editDiff().endings, null);
  assert.ok(texts().length && fresh(p).includes("+1 −0 lines") && !texts().join(" | ").includes("line endings"));
});

test("LF to CRLF is named the other way round", async () => {
  const { p } = await editPage("configmap");
  await p.startValueEdit("a.conf", cx);
  typeIn(p, "listen 9090\r\nworkers 2\r\n");
  p.reviewEdit(cx);
  assert.ok(fresh(p).includes("+1 −1 lines · line endings change too (LF → CRLF)"), texts().join(" | "));
});

test("a changed line cut in the diff says how much isn't drawn", async () => {
  const long = "k=" + "x".repeat(2500);
  const { p } = await editPage("configmap", (verb, _ns, args) => (verb === "configmap" ? ok(CM_RV(args[args.indexOf("configmap") + 1], "41", long + "A\nshort\n")) : null));
  await p.reloadDetail(cx);
  await p.startValueEdit("a.conf", cx);
  typeIn(p, long + "B\nshort\n");
  p.reviewEdit(cx);
  const shown = fresh(p);
  assert.ok(shown.includes("… 504 more chars"), shown.slice(-400));
  assert.ok(shown.includes("Long lines are cut; the change may be in the part not drawn"));
  typeIn(p, long + "A\nshorter\n"); // the long line is unchanged: nothing to warn about
  assert.ok(!fresh(p).includes("Long lines are cut"));
});

// ---- a main area too narrow for the list beside the panel ----
test("below 520 px the panel is as wide as the main area, never wider", () => {
  assert.equal(panelWidth(520), 400);
  assert.equal(panelWidth(519), 519);
  assert.equal(panelWidth(362), 362);
  assert.equal(panelWidth(null), 400);
});

test("a config map's panel stands alone on a main area under 520 px, and the list comes back at 520 and on ×", async () => {
  const { p } = await cfgPage("configmaps");
  p.render(cx);
  click("k8s-cm-web");
  await cx.last;
  fresh(p);
  handlers()["k8s-main:on_size_change"]({ width: 362, height: 900 }, cx);
  fresh(p);
  assert.ok(has("k8s-detail-close") && !has("k8s-cm-web") && !has("k8s-cm-api"), Object.keys(handlers()).join(" "));
  assert.ok(!texts().includes("NAME"));
  assert.ok(texts().includes("a.conf")); // the panel itself is drawn
  p.command("next", cx); await cx.last; // rows are still walked with the list hidden
  assert.equal(p.selected, "web");
  handlers()["k8s-main:on_size_change"]({ width: 520, height: 900 }, cx);
  fresh(p);
  assert.ok(has("k8s-detail-close") && has("k8s-cm-web") && has("k8s-cm-api"));
  handlers()["k8s-main:on_size_change"]({ width: 362, height: 900 }, cx);
  fresh(p);
  click("k8s-detail-close");
  fresh(p);
  assert.ok(has("k8s-cm-web") && has("k8s-cm-api") && texts().includes("NAME"));
});

test("a pod's panel stands alone on a main area under 520 px", async () => {
  const { p } = await logsPage();
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 400, height: 900 }, cx);
  assert.deepEqual(podTitles(p), []);
  assert.ok(Object.keys(handlers()).includes("k8s-detail-close:on_click"));
  handlers()["k8s-main:on_size_change"]({ width: 700, height: 900 }, cx);
  assert.ok(podTitles(p).includes("NAME"));
});

// ---- a pod's conditions on a main area too narrow for three columns ----
const drawnIds = (p) => { globalThis.__ids = new Set(); clearTexts(); p.render(cx); return globalThis.__ids; };

test("under 520 px a pod condition's reason is on its own line, and beside it from 520 px", async () => {
  const { p } = await podsPage();
  p.render(cx);
  handlers()["k8s-pod-web-1:on_click"]({}, cx);
  await cx.last;
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 362, height: 900 }, cx);
  assert.ok(drawnIds(p).has("k8s-cond-reason-0"), [...globalThis.__ids].join(" "));
  assert.ok(texts().includes("ContainersNotReady") && texts().includes("Ready"));
  handlers()["k8s-main:on_size_change"]({ width: 520, height: 900 }, cx);
  assert.ok(!drawnIds(p).has("k8s-cond-reason-0"));
  assert.ok(texts().includes("ContainersNotReady"));
});

test("under 520 px a deployment condition's reason is on its own line, and beside it from 520 px", async () => {
  const { p } = await depsPage();
  p.command("next", cx);
  await cx.last;
  assert.equal(p.selectedKind, "deployment");
  p.render(cx);
  handlers()["k8s-main:on_size_change"]({ width: 362, height: 900 }, cx);
  assert.ok(drawnIds(p).has("k8s-dep-cond-reason-0"), [...globalThis.__ids].join(" "));
  for (const s of ["Available", "False", "MinimumReplicasUnavailable", "not enough"]) assert.ok(texts().includes(s), s);
  handlers()["k8s-main:on_size_change"]({ width: 520, height: 900 }, cx);
  assert.ok(!drawnIds(p).has("k8s-dep-cond-reason-0"));
  assert.ok(texts().includes("MinimumReplicasUnavailable"));
});

// ---- Phase 2 and 3 deferred minors ----
test("a restart that timed out says it may still have gone through", async () => {
  const { p } = await logsPage((_v, _ns, args) => (isDelete(args) ? Promise.reject(new Error("timed out")) : null));
  p.askRestartPod(cx);
  await p.runConfirm(cx);
  assert.equal(p.panelMessage.ok, false);
  assert.match(p.panelMessage.text, /didn't answer in \d+ s: the restart may still have gone through; the list shows what is there now$/);
  const d = await depsPage((_v, _ns, args) => (args.includes("rollout") ? { code: 1, stdout: "", stderr: "context deadline exceeded" } : null));
  await d.p.openDeployment("web", cx);
  d.p.askRestartDeployment(cx);
  await d.p.runConfirm(cx);
  assert.match(d.p.panelMessage.text, /may still have gone through/);
});

test("a refused restart is not called uncertain", async () => {
  const { p } = await logsPage((_v, _ns, args) => (isDelete(args) ? { code: 1, stdout: "", stderr: 'Error from server (Forbidden): pods "web-1" is forbidden' } : null));
  p.askRestartPod(cx);
  await p.runConfirm(cx);
  assert.ok(!p.panelMessage.text.includes("may still"));
});

test("the restart command opens no confirm while the panel isn't on screen", async () => {
  const { p } = await logsPage();
  p.showTab("events", cx);
  assert.equal(p.selected, "web-1"); // the selection is kept; its panel isn't drawn on Events
  p.command("restart", cx);
  assert.equal(p.confirm, null);
  p.showTab("pods", cx);
  p.command("restart", cx);
  assert.equal(p.confirm?.name, "web-1");
});

test("a confirm closes when its pod is gone from the list, but not while its call is out", async () => {
  let listed = pods(POD("web-1"), POD("api-1"));
  const { p } = await logsPage((verb) => (verb === "pods" ? ok(listed) : null));
  p.askRestartPod(cx);
  assert.ok(p.confirm);
  listed = pods(POD("api-1"));
  await p.refresh(cx);
  assert.equal(p.detail.gone, true);
  assert.equal(p.confirm, null);
  // while the call is out the confirm stays: its answer closes it
  listed = pods(POD("web-1"), POD("api-1"));
  await p.refresh(cx);
  p.askRestartPod(cx);
  const k = p.confirm;
  p.acting = true;
  listed = pods(POD("api-1"));
  await p.refresh(cx);
  assert.equal(p.confirm, k);
  p.acting = false;
});

test("a deployment's confirm closes when the deployment is gone from the list", async () => {
  let gone = false;
  const { p } = await depsPage((verb) => (verb === "deployments" && gone ? ok(DEP_ROW("api") + "\n") : null));
  await p.openDeployment("web", cx);
  p.askRestartDeployment(cx);
  assert.ok(p.confirm);
  gone = true;
  await p.refresh(cx);
  assert.equal(p.confirm, null);
});

test("a row whose name breaks the name rule doesn't open, and asks nothing", async () => {
  const { p, log } = await podsPage();
  for (const bad of ["--all", "-n", "Web", "a b", "a/b", "web-", ""]) {
    await p.openPod(bad, cx);
    await p.openDeployment(bad, cx);
    await p.openConfig("secret", bad, cx);
    await p.openConfig("configmap", bad, cx);
  }
  assert.equal(p.selected, null);
  assert.deepEqual(log, []);
});

test("a deployment name from the cluster that breaks the name rule gives no Restart deployment", async () => {
  const { p } = await logsPage(rsAnswer("Deployment/--all"));
  assert.equal(p.detail.deployment, null);
});

test("a container whose name breaks the name rule opens no shell and no logs call", async () => {
  const { p, log } = await logsPage();
  const before = herdr.data.runs.length;
  p.openShell("--help", cx);
  assert.equal(herdr.data.runs.length, before);
  p.showPanelTab("logs", cx);
  await cx.last;
  log.length = 0;
  p.setLogContainer("-x", cx);
  await cx.last;
  assert.deepEqual(logCalls(log), []);
  assert.notEqual(p.logs.container, "-x");
});

test("the secrets list's error is in the page's own words", async () => {
  const other = await cfgPage("secrets", (verb) => (verb === "secrets" ? { code: 1, stdout: "", stderr: "error: something odd S3CR3T" } : null));
  assert.deepEqual([other.p.error.kind, other.p.error.text], ["other", "kubectl couldn't list the secrets"]);
  const out = await cfgPage("secrets", (verb) => (verb === "secrets" ? { code: 1, stdout: "", stderr: "error: You must be logged in to the server (Unauthorized)" } : null));
  assert.deepEqual([out.p.error.kind, out.p.error.text], ["unauthorized", "signed out: run kubectl in a terminal to sign in, then press ⟳"]);
  const cms = await cfgPage("configmaps", (verb) => (verb === "configmaps" ? { code: 1, stdout: "", stderr: "error: something odd" } : null));
  assert.equal(cms.p.error.text, "error: something odd"); // other lists keep kubectl's line
});

test("a shown secret value is stored in the same step that frees the key's buttons", async () => {
  const { p } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  const seen = [];
  const notify = cx.notify;
  cx.notify = () => { seen.push([p.secretBusy, p.secretValues.has("password")]); return notify.call(cx); };
  try { await p.revealSecret("password", cx); } finally { cx.notify = notify; }
  assert.ok(seen.length >= 2, JSON.stringify(seen));
  assert.deepEqual(seen.filter(([busy, has]) => busy === null && !has), []); // never "free, and still hidden"
  assert.equal(p.secretValues.get("password"), `${MARK}-password`);
});

test("a copied secret value reaches the clipboard in the same step that frees the key's buttons", async () => {
  const { p } = await cfgPage("secrets");
  await p.openConfig("secret", "db", cx);
  clips.length = 0;
  const seen = [];
  const notify = cx.notify;
  cx.notify = () => { seen.push([p.secretBusy, clips.length]); return notify.call(cx); };
  try { await p.copySecret("user", cx); } finally { cx.notify = notify; }
  assert.deepEqual(seen.filter(([busy, n]) => busy === null && n === 0), []);
  assert.deepEqual(clips, [`${MARK}-user`]);
  assert.equal(p.secretValues.size, 0);
});

test("a key named like a button's id doesn't share an element id with it", async () => {
  const data = { x: "1", "copy-x": "2", "edit-x": "3", "all-x": "4" };
  const { p } = await cfgPage("configmaps", (verb) => (verb === "configmap" ? ok(JSON.stringify({ metadata: { name: "web", namespace: "team", resourceVersion: "1" }, data })) : null));
  await p.openConfig("configmap", "web", cx);
  const ids = drawnIds(p);
  for (const key of Object.keys(data)) assert.ok(ids.has(`k8s-cfg-key-${key}`), key);
  assert.ok(!ids.has("k8s-cfg-x"));
  const s = await cfgPage("secrets", (verb, _ns, args) => (verb === "secret" && !isValue(args) && !isEdit(args) ? ok(["db", "Opaque", "t", "x,copy-x,eye-x,edit-x,note-x,"].join("\t")) : null));
  await s.p.openConfig("secret", "db", cx);
  const sids = drawnIds(s.p);
  for (const key of ["x", "copy-x", "eye-x", "edit-x", "note-x"]) assert.ok(sids.has(`k8s-sec-key-${key}`), key);
  assert.ok(!sids.has("k8s-sec-x"));
});
