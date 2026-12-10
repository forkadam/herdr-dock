import { test } from "node:test";
import assert from "node:assert/strict";
import { deploymentDetail } from "../src/shared/k8s/deployment-detail.js";

const DEP = {
  metadata: { name: "web", namespace: "team", creationTimestamp: "2026-05-01T00:00:00Z" },
  spec: {
    replicas: 3, strategy: { type: "RollingUpdate" },
    selector: { matchLabels: { app: "web", tier: "front" } },
    template: { spec: { initContainers: [{ name: "setup", image: "busybox:1" }], containers: [{ name: "app", image: "registry.example/web:2" }, { name: "proxy", image: "proxy:1" }] } },
  },
  status: {
    replicas: 3, readyReplicas: 2, updatedReplicas: 3, availableReplicas: 2,
    conditions: [{ type: "Available", status: "False", reason: "MinimumReplicasUnavailable", message: "Deployment does not have minimum availability." },
      { type: "Progressing", status: "True", reason: "NewReplicaSetAvailable" }],
  },
};

test("a deployment's JSON gives the panel's model", () => {
  assert.deepEqual(deploymentDetail(JSON.stringify(DEP)), {
    name: "web", namespace: "team",
    replicas: { desired: 3, ready: 2, updated: 3, available: 2 },
    strategy: "RollingUpdate", selector: "app=web,tier=front",
    images: ["registry.example/web:2", "proxy:1"],
    conditions: [{ type: "Available", status: "False", reason: "MinimumReplicasUnavailable", message: "Deployment does not have minimum availability." },
      { type: "Progressing", status: "True", reason: "NewReplicaSetAvailable", message: "" }],
    created: "2026-05-01T00:00:00Z",
  });
});

test("set-based selector rules are written the way kubectl -l reads them", () => {
  const d = { ...DEP, spec: { ...DEP.spec, selector: { matchLabels: { app: "web" }, matchExpressions: [
    { key: "tier", operator: "In", values: ["a", "b"] }, { key: "env", operator: "NotIn", values: ["dev"] },
    { key: "canary", operator: "Exists" }, { key: "old", operator: "DoesNotExist" }] } } };
  assert.equal(deploymentDetail(JSON.stringify(d)).selector, "app=web,tier in (a,b),env notin (dev),canary,!old");
});

test("missing parts read as empty, not as a crash", () => {
  assert.deepEqual(deploymentDetail("{}"), { name: "", namespace: "", replicas: { desired: 0, ready: 0, updated: 0, available: 0 }, strategy: "", selector: "", images: [], conditions: [], created: "" });
  assert.equal(deploymentDetail(JSON.stringify({ spec: { replicas: 0 } })).replicas.desired, 0);
});

test("text that isn't JSON is refused by name", () => {
  assert.throws(() => deploymentDetail("<html>"), /deployment: not JSON/);
});
