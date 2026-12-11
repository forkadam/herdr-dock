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
