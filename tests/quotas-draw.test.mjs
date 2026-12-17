// Quotas' drawn rows against stubbed host modules: a Google Cloud model line has no bar and draws its label and cost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { texts, clearTexts } from "./fixtures/host-stubs.mjs";

const herdr = await import("herdr");
const { hasBar, quotaRowEl } = await import("../src/mods/dock-quotas/draw.js");

const line = { kind: "spend-model", label: "neon", short: null, value: "$4.80", usage: "$4.80", detail: "", stale: false, tooltip: "x", percent: null, pace: null, reset: null };

test("hasBar: a model line has no bar; a spend total only with a budget", () => {
  assert.equal(hasBar(line), false);
  assert.equal(hasBar({ kind: "spend", percent: null }), false);
  assert.equal(hasBar({ kind: "spend", percent: 6 }), true);
});

test("quotaRowEl: a model line draws its label and cost", () => {
  clearTexts();
  quotaRowEl(herdr.theme(), line, "quota-3");
  assert.ok(texts().includes("neon"));
  assert.ok(texts().includes("$4.80"));
});
