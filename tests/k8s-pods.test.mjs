import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePods, podStatus, isProblem, sortPods, podBadge } from "../src/shared/k8s/pods.js";
import { age } from "../src/shared/k8s/age.js";
import { PODS_TEMPLATE } from "../src/shared/k8s/kubectl.js";

const C = (ready, restarts, waiting = "", term = "", exit = "", sig = "", run = "") => [ready, restarts, waiting, term, exit, sig, run].join("|") + ",";
const line = (name, o = {}) => [
  name, o.phase ?? "Running", o.reason ?? "", o.del ?? "", o.owner ?? "ReplicaSet/web-66b", "node-a", "2026-01-01T00:00:00Z",
  o.init ?? "", o.cs ?? "", o.names ?? "app", o.pol ?? "",
].join("\t");
const one = (name, o) => parsePods(line(name, o) + "\n")[0];
const RUN = C("true", 0, "", "", "", "", "2026-01-01T00:00:01Z");

test("template has the eleven fields and ends each pod with a newline", () => {
  assert.ok(PODS_TEMPLATE.startsWith("{range .items[*]}"));
  assert.ok(PODS_TEMPLATE.endsWith('{"\\n"}{end}'));
  assert.equal(PODS_TEMPLATE.split('{"\\t"}').length, 11);
});

test("running pod", () => {
  const p = one("web-1", { cs: RUN + RUN, names: "app side" });
  assert.equal(p.ready, 2); assert.equal(p.total, 2);
  assert.equal(p.status, "Running");
  assert.deepEqual(p.owner, { kind: "ReplicaSet", name: "web-66b" });
  assert.equal(isProblem(p, undefined), false);
});

test("crash looping pod", () => {
  const p = one("api-1", { cs: C("false", 14, "CrashLoopBackOff") });
  assert.equal(p.status, "CrashLoopBackOff"); assert.equal(p.restarts, 14);
  assert.equal(isProblem(p, undefined), true);
  assert.deepEqual(podBadge([p]), { count: 1, tone: "bad" });
});

test("pending pod with no container statuses", () => {
  const p = one("p-1", { phase: "Pending" });
  assert.equal(p.ready, 0); assert.equal(p.total, 1); assert.equal(p.status, "Pending");
  assert.equal(one("p-2", { phase: "Pending", cs: C("false", 0, "ContainerCreating") }).status, "ContainerCreating");
});

test("init containers", () => {
  const running = C("false", 0, "", "", "", "", "2026-01-01T00:00:01Z");
  const waitingMain = C("false", 0, "PodInitializing");
  assert.equal(one("i1", { phase: "Pending", init: running + running, pol: ",,", cs: waitingMain }).status, "Init:0/2");
  assert.equal(one("i2", { phase: "Pending", init: C("false", 0, "", "Error", "1"), pol: ",", cs: waitingMain }).status, "Init:Error");
  assert.equal(one("i3", { phase: "Pending", init: C("false", 0, "PodInitializing"), pol: ",", cs: waitingMain }).status, "Init:0/1");
  assert.equal(one("i4", { phase: "Pending", init: C("true", 0, "", "Completed", "0") + running, pol: ",,", cs: waitingMain }).status, "Init:1/2");
});

test("terminated without reason", () => {
  assert.equal(one("t1", { cs: C("false", 0, "", "", "137") }).status, "ExitCode:137");
  assert.equal(one("t2", { cs: C("false", 0, "", "", "137", "9") }).status, "Signal:9");
});

test("completed job pod", () => {
  const p = one("job-1", { phase: "Succeeded", cs: C("false", 0, "", "Completed", "0") });
  assert.equal(p.status, "Completed");
  assert.equal(isProblem(p, undefined), false);
});

test("deleting pod", () => {
  assert.equal(one("d1", { del: "2026-01-02T00:00:00Z", cs: RUN }).status, "Terminating");
});

test("pod with no owner", () => {
  assert.equal(one("o1", { owner: "/", cs: RUN }).owner, null);
});

test("empty output is no pods, bad lines skipped", () => {
  assert.deepEqual(parsePods(""), []);
  assert.deepEqual(parsePods("a\tb\n\n"), []);
});

test("CRLF output parses the same", () => {
  const out = line("web-1", { cs: RUN }) + "\n" + line("web-2", { cs: RUN }) + "\n";
  assert.deepEqual(parsePods(out.replace(/\n/g, "\r\n")), parsePods(out));
});

test("a restart since last refresh makes a Running pod a problem", () => {
  const p = one("r1", { cs: C("true", 3, "", "", "", "", "2026-01-01T00:00:01Z") });
  assert.equal(isProblem(p, 3), false);
  assert.equal(isProblem(p, 2), true);
  assert.equal(isProblem(p, undefined), false);
});

test("Running but not all ready is a problem; badge warns", () => {
  const p = one("w1", { cs: RUN + C("false", 0, "", "", "", "", "2026-01-01T00:00:01Z"), names: "a b" });
  assert.equal(isProblem(p, undefined), true);
  assert.deepEqual(podBadge([p, one("ok", { cs: RUN })]), { count: 1, tone: "warn" });
  assert.equal(podBadge([one("ok", { cs: RUN })]), null);
});

test("sortPods puts bad first, then other problems, then by name", () => {
  const ok = one("a-ok", { cs: RUN });
  const pend = one("b-pend", { phase: "Pending" });
  const bad = one("z-bad", { cs: C("false", 1, "CrashLoopBackOff") });
  const restarted = one("c-restart", { cs: C("true", 5, "", "", "", "", "2026-01-01T00:00:01Z") });
  const names = sortPods([ok, pend, bad, restarted], new Map([["c-restart", 4]])).map((p) => p.name);
  assert.deepEqual(names, ["z-bad", "b-pend", "c-restart", "a-ok"]);
});

test("running native sidecar is Running, counted in ready", () => {
  const p = one("s1", { init: C("true", 0, "", "", "", "", "2026-01-01T00:00:01Z"), pol: "Always,", cs: RUN });
  assert.equal(p.status, "Running"); assert.equal(p.ready, 2); assert.equal(p.total, 2);
  assert.equal(isProblem(p, undefined), false);
});

test("sidecar not yet started during init is Init:0/2", () => {
  const p = one("s2", { phase: "Pending", init: C("false", 0, "PodInitializing") + C("false", 0, "PodInitializing"), pol: "Always,,", cs: C("false", 0, "PodInitializing") });
  assert.equal(p.status, "Init:0/2");
});

test("init crash loop shows Init:CrashLoopBackOff with init restarts counted", () => {
  const p = one("s3", { phase: "Pending", init: C("false", 6, "CrashLoopBackOff"), pol: ",", cs: C("false", 0, "PodInitializing") });
  assert.equal(p.status, "Init:CrashLoopBackOff"); assert.equal(p.restarts, 6);
  assert.deepEqual(podBadge([p]), { count: 1, tone: "bad" });
});

test("Completed with a running ready container is Running", () => {
  const p = one("s4", { phase: "Running", reason: "Completed", cs: RUN });
  assert.equal(p.status, "Running");
});

test("deleted Succeeded pod stays Completed", () => {
  assert.equal(one("s5", { phase: "Succeeded", del: "2026-01-02T00:00:00Z", cs: C("false", 0, "", "Completed", "0") }).status, "Completed");
});

test("init exit 0 with a signal is done", () => {
  const p = one("s6", { init: C("false", 0, "", "", "0", "9"), pol: ",", cs: RUN });
  assert.equal(p.status, "Running");
});

test("a 10-field line is skipped", () => {
  assert.deepEqual(parsePods(line("x", { cs: RUN }).split("\t").slice(0, 10).join("\t") + "\n"), []);
});

test("age boundaries", () => {
  const now = Date.parse("2026-06-01T00:00:00Z");
  const a = (s) => age(new Date(now - s * 1000).toISOString(), now);
  assert.equal(a(59), "59s"); assert.equal(a(60), "1m");
  assert.equal(a(9 * 3600 + 59 * 60), "9h59m"); assert.equal(a(10 * 3600), "10h");
  assert.equal(a(47 * 3600), "47h"); assert.equal(a(48 * 3600), "2d");
});

test("age", () => {
  const now = Date.parse("2026-06-01T00:00:00Z");
  const ago = (s) => new Date(now - s * 1000).toISOString();
  assert.equal(age(ago(45), now), "45s");
  assert.equal(age(ago(12 * 60), now), "12m");
  assert.equal(age(ago(5 * 3600 + 22 * 60), now), "5h22m");
  assert.equal(age(ago(30 * 3600), now), "30h");
  assert.equal(age(ago(134 * 86400), now), "134d");
});
