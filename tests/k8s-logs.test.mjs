import { test } from "node:test";
import assert from "node:assert/strict";
import { LOG_MAX_BYTES, LOG_MAX_LINE, logText } from "../src/shared/k8s/logs.js";

test("logText keeps short output whole", () => {
  assert.deepEqual(logText("a\nb\n", 200), { lines: ["a", "b"], cut: false });
  assert.deepEqual(logText("a\r\nb\r\n", 200), { lines: ["a", "b"], cut: false }); // CRLF
  assert.deepEqual(logText("", 200), { lines: [], cut: false });
  assert.deepEqual(logText("a\n\nb", 200), { lines: ["a", "", "b"], cut: false }); // an empty line inside stays
});

test("logText caps lines, bytes and line length", () => {
  const many = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n") + "\n";
  const r = logText(many, 200);
  assert.equal(r.lines.length, 200);
  assert.equal(r.lines[0], "line 100");
  assert.equal(r.lines.at(-1), "line 299");
  assert.equal(r.cut, true);

  const long = logText("x".repeat(3000) + "\nend\n", 200);
  assert.equal(long.lines[0].length, LOG_MAX_LINE + 1);
  assert.ok(long.lines[0].endsWith("…"));
  assert.equal(long.cut, true);

  const big = logText(Array.from({ length: 400 }, (_, i) => String(i).padStart(4, "0") + "y".repeat(1020)).join("\n"), 5000);
  const bytes = big.lines.reduce((n, l) => n + l.length + 1, 0);
  assert.ok(bytes <= LOG_MAX_BYTES, String(bytes));
  assert.ok(big.lines.at(-1).startsWith("0399")); // the newest lines stay
  assert.equal(big.cut, true);
});
