import { test } from "node:test";
import assert from "node:assert/strict";
import { K8S_DEFAULTS, checkK8sSettings, formatK8sSettings, k8sPaths, newClusterId, parseK8sSettings, refreshSecondsOf, timeoutSecondsOf, logLinesOf } from "../src/shared/k8s/settings.js";

const cluster = (o = {}) => ({ id: "c1", name: "dev", kubeconfig: "", context: "ctx", namespace: "default", ...o });

test("empty text gives the defaults", () => {
  assert.deepEqual(parseK8sSettings(""), { ok: true, settings: K8S_DEFAULTS });
  assert.deepEqual(parseK8sSettings(null), { ok: true, settings: K8S_DEFAULTS });
});

test("paths sit in herdr-dock under the app home", () => {
  assert.deepEqual(k8sPaths("/app"), { dir: "/app/herdr-dock", settingsPath: "/app/herdr-dock/k8s.json" });
});

test("unknown keys are kept", () => {
  assert.equal(parseK8sSettings('{"v":1,"extra":5}').settings.extra, 5);
});

test("wrong type is refused with the key named", () => {
  const r = parseK8sSettings('{"refreshSeconds":"10"}');
  assert.equal(r.ok, false);
  assert.match(r.error, /refreshSeconds/);
  assert.deepEqual(r.settings, K8S_DEFAULTS);
});

test("bad JSON is refused", () => {
  const r = parseK8sSettings("{");
  assert.equal(r.ok, false);
  assert.match(r.error, /k8s.json is not valid JSON/);
});

test("format is 2-space JSON with a newline and round-trips", () => {
  const text = formatK8sSettings(K8S_DEFAULTS);
  assert.ok(text.endsWith("}\n"));
  assert.ok(text.includes('\n  "v": 1'));
  assert.deepEqual(parseK8sSettings(text).settings, K8S_DEFAULTS);
});

test("check: refresh under 3 s", () => {
  assert.match(checkK8sSettings({ ...K8S_DEFAULTS, refreshSeconds: 2 }), /at least 3/);
  assert.equal(checkK8sSettings({ ...K8S_DEFAULTS, refreshSeconds: 3 }), null);
});

test("check: timeout 1..120", () => {
  assert.ok(checkK8sSettings({ ...K8S_DEFAULTS, timeoutSeconds: 0 }));
  assert.ok(checkK8sSettings({ ...K8S_DEFAULTS, timeoutSeconds: 121 }));
  assert.equal(checkK8sSettings({ ...K8S_DEFAULTS, timeoutSeconds: 15 }), null);
});

test("check: a cluster needs a name, a context and a namespace", () => {
  for (const key of ["name", "context", "namespace"]) {
    const s = { ...K8S_DEFAULTS, clusters: [cluster(), cluster({ id: "c2", name: "other", [key]: key === "name" ? " " : "" })] };
    const err = checkK8sSettings(s);
    assert.match(err, /Cluster 2/);
    assert.match(err, new RegExp(key));
  }
  assert.equal(checkK8sSettings({ ...K8S_DEFAULTS, clusters: [cluster()] }), null);
});

test("check: two clusters with the same name are refused", () => {
  const s = { ...K8S_DEFAULTS, clusters: [cluster(), cluster({ id: "c2" })] };
  assert.match(checkK8sSettings(s), /same name/);
});

test("newClusterId never reuses an id: the highest number + 1", () => {
  assert.equal(newClusterId([{ id: "c1" }, { id: "c3" }]), "c4");
  assert.equal(newClusterId([{ id: "c2" }]), "c3");
  assert.equal(newClusterId([{ id: "mine" }, { id: "c1" }]), "c2");
  assert.equal(newClusterId([]), "c1");
});

test("hand-edited numbers are kept in Save's bounds where they are used", () => {
  assert.equal(refreshSecondsOf({ refreshSeconds: 0 }), 3);
  assert.equal(refreshSecondsOf({ refreshSeconds: 10 }), 10);
  assert.equal(refreshSecondsOf({}), 10);
  assert.equal(timeoutSecondsOf({ timeoutSeconds: 0 }), 1);
  assert.equal(timeoutSecondsOf({ timeoutSeconds: 500 }), 120);
  assert.equal(timeoutSecondsOf({ timeoutSeconds: 15 }), 15);
  assert.equal(timeoutSecondsOf({}), 15);
});

test("log lines: 10 to 5000, refused outside it on Save and kept inside it where used", () => {
  const base = { ...K8S_DEFAULTS, clusters: [] };
  assert.equal(checkK8sSettings({ ...base, logLines: 5 }), "Log lines must be 10 to 5000");
  assert.equal(checkK8sSettings({ ...base, logLines: 5001 }), "Log lines must be 10 to 5000");
  assert.equal(checkK8sSettings({ ...base, logLines: 10 }), null);
  assert.equal(logLinesOf({ logLines: 3 }), 10);
  assert.equal(logLinesOf({ logLines: 99999 }), 5000);
  assert.equal(logLinesOf({}), 200);
  assert.equal(logLinesOf({ logLines: 12.7 }), 12);
});
