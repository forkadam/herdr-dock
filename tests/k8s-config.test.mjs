import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfigList, configMapDetail, secretDetail, secretValueOf, valueView, isBinaryText } from "../src/shared/k8s/config.js";

test("parseConfigList reads names, types, keys and age, sorted", () => {
  const out = "web\t<no value>\tb.conf,a.conf,\t2026-01-02T03:04:05Z\r\napi\tOpaque\t\t2026-01-01T00:00:00Z\nbroken\n";
  assert.deepEqual(parseConfigList(out), [
    { name: "api", type: "Opaque", keys: [], created: "2026-01-01T00:00:00Z" },
    { name: "web", type: "", keys: ["b.conf", "a.conf"], created: "2026-01-02T03:04:05Z" },
  ]);
  assert.deepEqual(parseConfigList(""), []);
});

test("configMapDetail reads data and binaryData", () => {
  const d = configMapDetail(JSON.stringify({ metadata: { name: "web", namespace: "default", creationTimestamp: "t" }, data: { b: "2", a: "1" }, binaryData: { img: "AAAA", pad: "AA==" } }));
  assert.equal(d.name, "web"); assert.equal(d.namespace, "default"); assert.equal(d.created, "t");
  assert.deepEqual(d.data, [{ key: "a", value: "1" }, { key: "b", value: "2" }]);
  assert.deepEqual(d.binary, [{ key: "img", bytes: 3 }, { key: "pad", bytes: 1 }]);
  assert.deepEqual(configMapDetail(JSON.stringify({ metadata: { name: "e" } })).data, []);
  assert.throws(() => configMapDetail("nope"), /configmap: not JSON/);
});

test("secretDetail reads keys and never values", () => {
  assert.deepEqual(secretDetail("db\tOpaque\t2026-01-01T00:00:00Z\tpassword,user,"), { name: "db", type: "Opaque", created: "2026-01-01T00:00:00Z", keys: ["password", "user"] });
  assert.deepEqual(secretDetail("db\t<no value>\tt\t").keys, []);
  assert.throws(() => secretDetail("db"), /secret: unexpected output/);
});

test("secretValueOf tells a value, an empty value and a missing key apart", () => {
  assert.deepEqual(secretValueOf("Vhello\n"), { found: true, value: "hello\n" });
  assert.deepEqual(secretValueOf("V"), { found: true, value: "" });
  assert.deepEqual(secretValueOf(""), { found: false, value: "" });
});

test("valueView cuts a long value", () => {
  const text = Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n");
  const short = valueView(text, false);
  assert.equal(short.lines.length, 20); assert.equal(short.cut, true); assert.equal(short.total.lines, 50);
  assert.equal(valueView(text, true).cut, false);
  assert.equal(valueView(text, true).lines.length, 50);
  const long = valueView("x".repeat(5000), false);
  assert.equal(long.lines[0].length, 2000); assert.equal(long.cut, true);
  const many = valueView("x\n".repeat(3000), true);
  assert.equal(many.lines.length, 2000); assert.equal(many.cut, true);
  assert.deepEqual(valueView("a\r\nb", false), { lines: ["a", "b"], cut: false, total: { lines: 2, chars: 4 } });
  assert.deepEqual(valueView("", false), { lines: [""], cut: false, total: { lines: 1, chars: 0 } });
});

test("a line cut for length ends in an ellipsis", () => {
  assert.ok(valueView("y".repeat(3000), true).lines[0].endsWith("…"));
});

test("a binary value is not shown", () => {
  assert.equal(isBinaryText("ab\uFFFDc"), true); assert.equal(isBinaryText("a\0b"), true); assert.equal(isBinaryText("plain"), false);
});

// ---- Phase 4: editing ----
import { EDIT_MAX_BYTES, editRefusal, patchBody, secretEditOf } from "../src/shared/k8s/config.js";

test("configMapDetail carries the resourceVersion", () => {
  assert.equal(configMapDetail(JSON.stringify({ metadata: { name: "a", resourceVersion: "42" }, data: {} })).resourceVersion, "42");
  assert.equal(configMapDetail(JSON.stringify({ metadata: { name: "a" } })).resourceVersion, "");
});

test("secretEditOf reads version and value", () => {
  assert.deepEqual(secretEditOf("12\nVabc."), { resourceVersion: "12", found: true, value: "abc" });
  assert.deepEqual(secretEditOf("12\nVa.\n"), { resourceVersion: "12", found: true, value: "a" });
  assert.deepEqual(secretEditOf("12\r\nVa.\r\n"), { resourceVersion: "12", found: true, value: "a" });
  assert.deepEqual(secretEditOf("12\nV."), { resourceVersion: "12", found: true, value: "" });
  assert.deepEqual(secretEditOf("12\nVV.a.V."), { resourceVersion: "12", found: true, value: "V.a.V" });
  assert.deepEqual(secretEditOf("12\n"), { resourceVersion: "12", found: false, value: "" });
  assert.deepEqual(secretEditOf("12"), { resourceVersion: "12", found: false, value: "" });
  assert.deepEqual(secretEditOf("12\nVabc"), { resourceVersion: "12", found: false, value: "" }); // no end mark: cut short
  assert.deepEqual(secretEditOf(""), { resourceVersion: "", found: false, value: "" });
});

test("the edit reply keeps a trailing newline", () => {
  assert.equal(secretEditOf("12\nVa\n.").value, "a\n");
  assert.equal(secretEditOf("12\nVa\n.\n").value, "a\n");
  assert.equal(secretEditOf("12\nVa.\n.").value, "a.\n");
  assert.equal(secretEditOf("12\nVa\r\nb\r\n.").value, "a\r\nb\r\n");
});

test("patchBody holds one key and the version", () => {
  assert.deepEqual(JSON.parse(patchBody("configmap", "7", "app.conf", "a\n\"b\"\n")), { metadata: { resourceVersion: "7" }, data: { "app.conf": "a\n\"b\"\n" } });
  assert.deepEqual(JSON.parse(patchBody("secret", "7", "token", "s3")), { metadata: { resourceVersion: "7" }, stringData: { token: "s3" } });
  assert.throws(() => patchBody("configmap", "7", "a b", "x"), /key/);
  assert.throws(() => patchBody("configmap", "7", "__proto__x\"", "x"), /key/);
  assert.throws(() => patchBody("configmap", "", "a", "x"), /resourceVersion/);
  assert.throws(() => patchBody("pod", "7", "a", "x"), /kind/);
});

test("editRefusal names a binary and an oversize value", () => {
  assert.equal(editRefusal("plain\ntext"), null);
  assert.equal(editRefusal(""), null);
  assert.match(editRefusal("a\0b"), /binary/);
  assert.match(editRefusal("a�b"), /binary/);
  assert.equal(EDIT_MAX_BYTES, 262144);
  assert.equal(editRefusal("a".repeat(EDIT_MAX_BYTES)), null);
  assert.match(editRefusal("a".repeat(EDIT_MAX_BYTES + 1)), /256 KB/);
  assert.match(editRefusal("é".repeat(EDIT_MAX_BYTES / 2 + 1)), /256 KB/); // bytes, not characters
});
