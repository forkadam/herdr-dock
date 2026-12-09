import { test } from "node:test";
import assert from "node:assert/strict";
import { podDetail } from "../src/shared/k8s/detail.js";
import { dueAction, HIDDEN_MS } from "../src/shared/k8s/poll.js";

const pod = {
  metadata: { name: "web-1", namespace: "demo", ownerReferences: [{ kind: "ReplicaSet", name: "web-abc" }] },
  spec: {
    nodeName: "node-a",
    containers: [
      { name: "app", image: "img:1" },
      { name: "side", image: "img:2" },
    ],
  },
  status: {
    podIP: "10.0.0.5",
    qosClass: "Burstable",
    startTime: "2026-01-01T00:00:00Z",
    conditions: [{ type: "Ready", status: "False", reason: "ContainersNotReady" }],
    containerStatuses: [
      {
        name: "app",
        ready: false,
        restartCount: 3,
        state: { waiting: { reason: "CrashLoopBackOff" } },
        lastState: { terminated: { reason: "Error", exitCode: 1 } },
      },
    ],
  },
};

test("detail joins spec and status by name", () => {
  const d = podDetail(JSON.stringify(pod));
  assert.equal(d.name, "web-1");
  assert.equal(d.namespace, "demo");
  assert.deepEqual(d.owner, { kind: "ReplicaSet", name: "web-abc" });
  assert.equal(d.node, "node-a");
  assert.equal(d.ip, "10.0.0.5");
  assert.equal(d.qos, "Burstable");
  assert.equal(d.started, "2026-01-01T00:00:00Z");
  assert.deepEqual(d.conditions, [{ type: "Ready", status: "False", reason: "ContainersNotReady" }]);
  const app = d.containers[0];
  assert.equal(app.image, "img:1");
  assert.equal(app.state, "waiting");
  assert.equal(app.reason, "CrashLoopBackOff");
  assert.equal(app.restarts, 3);
  assert.equal(app.ready, false);
});

test("detail: a container with no status is unknown, 0 restarts", () => {
  const d = podDetail(JSON.stringify(pod));
  const side = d.containers[1];
  assert.equal(side.name, "side");
  assert.equal(side.state, "unknown");
  assert.equal(side.restarts, 0);
  assert.equal(side.lastTermination, null);
});

test("detail: last termination reason and exit code", () => {
  const d = podDetail(JSON.stringify(pod));
  assert.deepEqual(d.containers[0].lastTermination, { reason: "Error", exitCode: 1 });
});

test("detail: bad JSON throws", () => {
  assert.throws(() => podDetail("x"), /pod: not JSON/);
});

const base = { shown: true, wasShown: true, now: 100000, lastFullAt: 95000, lastBadgeAt: 0, refreshMs: 10000, checkHidden: true, busy: false };

test("dueAction: becoming shown refreshes at once", () => {
  assert.equal(dueAction({ ...base, wasShown: false }), "full");
});
test("dueAction: shown, interval not reached → null", () => {
  assert.equal(dueAction(base), null);
  assert.equal(dueAction({ ...base, lastFullAt: 90000 }), "full");
});
test("dueAction: busy → null", () => {
  assert.equal(dueAction({ ...base, wasShown: false, busy: true }), null);
});
test("dueAction: hidden with check on, 60 s passed → badge", () => {
  assert.equal(dueAction({ ...base, shown: false, wasShown: false, lastBadgeAt: 100000 - HIDDEN_MS }), "badge");
});
test("dueAction: hidden with check on, 59 s → null", () => {
  assert.equal(dueAction({ ...base, shown: false, wasShown: false, lastBadgeAt: 100000 - 59000 }), null);
});
test("dueAction: just hidden with check off → clear", () => {
  assert.equal(dueAction({ ...base, shown: false, wasShown: true, checkHidden: false }), "clear");
});
test("dueAction: hidden with check off, already hidden → null", () => {
  assert.equal(dueAction({ ...base, shown: false, wasShown: false, checkHidden: false }), null);
});
