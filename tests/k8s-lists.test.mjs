import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeployments, deploymentProblem, parseNamespaces } from "../src/shared/k8s/deployments.js";
import { parseEvents, warningsLastHour } from "../src/shared/k8s/events.js";
import { overviewModel, podFilter } from "../src/shared/k8s/overview.js";
import { DEPLOYMENTS_TEMPLATE, NAMESPACES_TEMPLATE } from "../src/shared/k8s/kubectl.js";

const NOW = Date.parse("2026-03-01T12:00:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const ev = (o = {}) => ({ type: "Warning", reason: "BackOff", involvedObject: { kind: "Pod", name: "web-1" }, message: "m", lastTimestamp: ago(5), ...o });
const evs = (...items) => JSON.stringify({ items });
const pod = (o) => ({ name: "p", phase: "Running", status: "Running", ready: 1, total: 1, ...o });

test("templates are pinned", () => {
  assert.equal(NAMESPACES_TEMPLATE, "{.items[*].metadata.name}");
  assert.equal(DEPLOYMENTS_TEMPLATE, String.raw`{range .items[*]}{.metadata.name}{"\t"}{.spec.replicas}{"\t"}{.status.readyReplicas}{"\t"}{.status.updatedReplicas}{"\t"}{.status.availableReplicas}{"\t"}{.metadata.creationTimestamp}{"\n"}{end}`);
});

test("deployments parse with missing status fields as 0", () => {
  const [d] = parseDeployments("web\t2\t\t\t\t2026-01-01T00:00:00Z\n");
  assert.deepEqual(d, { name: "web", desired: 2, ready: 0, updated: 0, available: 0, created: "2026-01-01T00:00:00Z" });
});

test("a deployment behind is a problem and sorts first", () => {
  const ds = parseDeployments("api\t1\t1\t1\t1\tt\nzed\t3\t1\t3\t1\tt\nbeta\t1\t1\t1\t1\tt\n");
  assert.deepEqual(ds.map((d) => d.name), ["zed", "api", "beta"]);
  assert.equal(deploymentProblem(ds[0]), true);
  assert.equal(deploymentProblem(ds[1]), false);
});

test("namespaces split and sorted", () => {
  assert.deepEqual(parseNamespaces("web  db\ndefault"), ["db", "default", "web"]);
  assert.deepEqual(parseNamespaces(""), []);
});

test("events use series time and count when present", () => {
  const [e] = parseEvents(evs(ev({ series: { lastObservedTime: ago(1), count: 7 }, count: 2 })));
  assert.equal(e.lastSeen, NOW - 60000);
  assert.equal(e.count, 7);
  assert.equal(e.object, "Pod/web-1");
  assert.equal(e.kind, "Pod");
  assert.equal(e.name, "web-1");
});

test("events fall back lastTimestamp → eventTime → creationTimestamp", () => {
  const base = { type: "Normal", reason: "r", involvedObject: { kind: "Pod", name: "x" }, message: "" };
  const t = (o) => parseEvents(evs({ ...base, ...o }))[0];
  assert.equal(t({ lastTimestamp: ago(1), eventTime: ago(2), metadata: { creationTimestamp: ago(3) } }).lastSeen, NOW - 60000);
  assert.equal(t({ eventTime: ago(2), metadata: { creationTimestamp: ago(3) } }).lastSeen, NOW - 120000);
  const c = t({ metadata: { creationTimestamp: ago(3) } });
  assert.equal(c.lastSeen, NOW - 180000);
  assert.equal(c.count, 1);
});

test("events sort Warning first, newest first", () => {
  const out = parseEvents(evs(
    ev({ type: "Normal", reason: "N", lastTimestamp: ago(1) }),
    ev({ reason: "W-old", lastTimestamp: ago(30) }),
    ev({ reason: "W-new", lastTimestamp: ago(2) }),
  ));
  assert.deepEqual(out.map((e) => e.reason), ["W-new", "W-old", "N"]);
});

test("events: not JSON throws, object without items is empty", () => {
  assert.throws(() => parseEvents("oops"), /events: not JSON/);
  assert.throws(() => parseEvents(""), /events: not JSON/);
  assert.deepEqual(parseEvents("{}"), []);
});

test("warnings older than an hour aren't counted", () => {
  const out = parseEvents(evs(ev({ lastTimestamp: ago(59) }), ev({ lastTimestamp: ago(61) }), ev({ type: "Normal", lastTimestamp: ago(1) })));
  assert.equal(warningsLastHour(out, NOW), 1);
  assert.equal(warningsLastHour(parseEvents(evs(ev({ lastTimestamp: ago(60) }))), NOW), 1);
});

test("overview counts by phase plus notReady and crashLooping", () => {
  const pods = [
    pod({}),
    pod({ ready: 0, total: 2 }),
    pod({ phase: "Pending", status: "Pending", ready: 0 }),
    pod({ phase: "Failed", status: "Error", ready: 0 }),
    pod({ phase: "Succeeded", status: "Completed", ready: 0 }),
    pod({ status: "CrashLoopBackOff", ready: 0 }),
  ];
  const deps = parseDeployments("a\t2\t1\t1\t1\tt\nb\t1\t1\t1\t1\tt\n");
  const m = overviewModel(pods, deps, [], NOW);
  assert.deepEqual(m.counts, { Running: 3, Pending: 1, Failed: 1, Succeeded: 1, notReady: 2, crashLooping: 1 });
  assert.equal(m.deploymentsBehind, 1);
  assert.deepEqual(m.warnings, []);
});

test("overview keeps the newest 5 warnings", () => {
  const items = [1, 2, 3, 4, 5, 6, 7].map((i) => ev({ reason: "R" + i, lastTimestamp: ago(i * 5) }));
  items.push(ev({ reason: "old", lastTimestamp: ago(90) }));
  const m = overviewModel([], [], parseEvents(evs(...items)), NOW);
  assert.deepEqual(m.warnings.map((e) => e.reason), ["R1", "R2", "R3", "R4", "R5"]);
});

test("podFilter(\"crashLooping\")", () => {
  const pods = [pod({ name: "a", status: "CrashLoopBackOff" }), pod({ name: "b" }), pod({ name: "c", phase: "Pending" })];
  assert.deepEqual(pods.filter(podFilter("crashLooping")).map((p) => p.name), ["a"]);
  assert.deepEqual(pods.filter(podFilter("Pending")).map((p) => p.name), ["c"]);
  assert.deepEqual(pods.filter(podFilter("notReady")), []);
  assert.deepEqual(pods.filter(podFilter("bogus")), []);
});
