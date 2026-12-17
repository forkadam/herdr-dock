// scripts/herdr-agy-usage.mjs: this month's Antigravity transcript tokens by local day and model family, split into
// turns billed to the Google Cloud project ("cloud") and the rest ("other").
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AGY_CACHE_REL } from "../src/shared/antigravity.js";

const HELPER = join(import.meta.dirname, "..", "scripts", "herdr-agy-usage.mjs");
const NOW = Date.parse("2026-12-17T02:00:00Z"); // 10:00 on 2026-12-17 in Taipei
const sec = (iso) => Date.parse(iso) / 1000;

function setup(sessions) {
  const home = mkdtempSync(join(tmpdir(), "agy-usage-"));
  const cache = join(home, AGY_CACHE_REL);
  mkdirSync(join(cache, ".."), { recursive: true });
  writeFileSync(cache, JSON.stringify({ provider: "antigravity", source: "agy-statusline", mode: "cloud", buckets: {}, sessions }));
  return home;
}
const turn = (at, model, i, c, o) => JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: at, model, input_tokens: i, cache_read_tokens: c, output_tokens: o, thinking: "secret words" });
function transcript(home, id, lines, name = "transcript.jsonl") {
  const dir = join(home, ".gemini", "antigravity-cli", "brain", id, ".system_generated", "logs");
  mkdirSync(dir, { recursive: true });
  const f = join(dir, name);
  writeFileSync(f, lines.join("\n") + "\n");
  return f;
}
function run(home, cacheFile = join(home, "usage-cache.json")) {
  const r = spawnSync(process.execPath, [HELPER, "--cache", cacheFile], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, TZ: "Asia/Taipei", HERDR_DOCK_NOW_MS: String(NOW) } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop());
}

test("helper: a recorded Google Cloud conversation counts as cloud, another as other; the local day and month", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-16T10:00:00Z"), quota_last: null, seen: sec("2026-12-17T01:00:00Z") } });
  try {
    transcript(home, "aaa", [turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 100, 200, 30)]);
    transcript(home, "bbb", [turn("2026-12-17T01:05:00Z", "gemini-4-neon-high", 1, 2, 3)]);
    const out = run(home);
    assert.equal(out.ok, true);
    assert.equal(out.fetchedMs, NOW);
    assert.equal(out.today, "2026-12-17");
    assert.equal(out.month, "2026-12");
    assert.equal(out.monthStartsMs, Date.parse("2026-11-30T16:00:00Z"));
    assert.equal(out.todayEndsMs, Date.parse("2026-12-17T16:00:00Z"));
    assert.equal(out.monthEndsMs, Date.parse("2026-12-31T16:00:00Z"));
    assert.deepEqual(out.cloud.today, { "gemini-4-neon": { in: 100, cached: 200, out: 30 } });
    assert.deepEqual(out.other.today, { "gemini-4-neon": { in: 1, cached: 2, out: 3 } });
    assert.deepEqual(out.cloud.month, out.cloud.today);
    const cache = readFileSync(join(home, "usage-cache.json"), "utf8");
    for (const leak of ["secret", home, ".gemini", "transcript"]) assert.ok(!cache.includes(leak), leak);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: turns before the cloud mode began (and before a later quota) are other", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-17T01:00:00Z"), quota_last: sec("2026-12-17T00:30:00Z"), seen: sec("2026-12-17T01:30:00Z") } });
  try {
    transcript(home, "aaa", [
      turn("2026-12-17T00:20:00Z", "gemini-4-neon-high", 1, 0, 0), // Starter Quota, before the switch
      turn("2026-12-17T00:59:00Z", "gemini-4-neon-high", 10, 0, 0), // within 2 minutes before the first cloud event: cloud
      turn("2026-12-17T01:10:00Z", "gemini-4-neon-high", 100, 0, 0),
    ]);
    const out = run(home);
    assert.deepEqual(out.cloud.today, { "gemini-4-neon": { in: 110, cached: 0, out: 0 } });
    assert.deepEqual(out.other.today, { "gemini-4-neon": { in: 1, cached: 0, out: 0 } });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: turns either side of local midnight land on different days", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-16T10:00:00Z"), quota_last: null, seen: 1 } });
  try {
    transcript(home, "aaa", [turn("2026-12-16T15:59:00Z", "gemini-4-hydrogen-high", 5, 0, 0), turn("2026-12-16T16:01:00Z", "gemini-4-hydrogen-high", 7, 0, 0)]);
    const out = run(home);
    assert.deepEqual(out.cloud.today, { "gemini-4-hydrogen": { in: 7, cached: 0, out: 0 } });
    assert.deepEqual(out.cloud.month, { "gemini-4-hydrogen": { in: 12, cached: 0, out: 0 } });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: skips junk lines, other types and transcript_full.jsonl", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-16T10:00:00Z"), quota_last: null, seen: 1 } });
  try {
    transcript(home, "aaa", [
      JSON.stringify({ type: "GENERIC", created_at: "2026-12-17T01:00:00Z", input_tokens: 999 }),
      turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 4, 0, 0),
      JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-17T01:00:00Z", model: "gemini-4-neon-high", input_tokens: "x" }),
      '{"type":"PLANNER_RESPONSE","created_at":"2026-12-17T01:0', // half-written by agy
    ]);
    transcript(home, "aaa", [turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 1e9, 0, 0)], "transcript_full.jsonl");
    assert.deepEqual(run(home).cloud.today, { "gemini-4-neon": { in: 4, cached: 0, out: 0 } });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: a file last changed before this month still gives its days, outside the month", () => {
  const home = setup({});
  try {
    const f = transcript(home, "old", [turn("2026-11-20T01:00:00Z", "gemini-4-neon-high", 4, 0, 0)]);
    utimesSync(f, new Date("2026-11-30T00:00:00Z"), new Date("2026-11-30T00:00:00Z"));
    const out = run(home);
    assert.deepEqual(out.days["2026-11-20"].other, { "gemini-4-neon": { in: 4, cached: 0, out: 0 } });
    assert.deepEqual(out.other.month, {});
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: a conversation whose transcript is gone keeps its days from the cache", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-16T10:00:00Z"), quota_last: null, seen: 1 } });
  try {
    transcript(home, "aaa", [turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 100, 0, 3)]);
    const first = run(home);
    assert.deepEqual(first.days["2026-12-17"].cloud, { "gemini-4-neon": { in: 100, cached: 0, out: 3 } });
    rmSync(join(home, ".gemini", "antigravity-cli", "brain", "aaa"), { recursive: true, force: true });
    const again = run(home);
    assert.deepEqual(again.days, first.days);
    assert.deepEqual(again.cloud.month, first.cloud.month);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: days before the 13-month window are dropped", () => {
  const home = setup({});
  try {
    // Taipei: 2025-11-30T01:00Z is 30 Nov 2025 (out); 2025-11-30T17:00Z is 1 Dec 2025 (the window's first day).
    transcript(home, "aaa", [turn("2025-11-30T01:00:00Z", "gemini-4-neon-high", 1, 0, 0), turn("2025-11-30T17:00:00Z", "gemini-4-neon-high", 2, 0, 0)]);
    const out = run(home);
    assert.equal(out.days["2025-11-30"], undefined);
    assert.deepEqual(out.days["2025-12-01"].other, { "gemini-4-neon": { in: 2, cached: 0, out: 0 } });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: --tidy deletes pie files older than 7 days only", () => {
  const home = setup({});
  try {
    const dir = join(home, "report");
    mkdirSync(dir, { recursive: true });
    const at = (name, daysAgo) => { const f = join(dir, name); writeFileSync(f, "<svg/>"); const t = new Date(NOW - daysAgo * 86400e3); utimesSync(f, t, t); };
    at("pie-a.svg", 8); at("pie-b.svg", 1); at("other.svg", 8);
    const r = spawnSync(process.execPath, [HELPER, "--cache", join(home, "usage-cache.json"), "--tidy", dir], { encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home, TZ: "Asia/Taipei", HERDR_DOCK_NOW_MS: String(NOW) } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(dir).sort(), ["other.svg", "pie-b.svg"]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: an unchanged file comes from the cache", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-16T10:00:00Z"), quota_last: null, seen: 1 } });
  try {
    const f = transcript(home, "aaa", [turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 111, 0, 0)]);
    const first = run(home);
    const st = statSync(f);
    writeFileSync(f, turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 999, 0, 0) + "\n"); // same size, other numbers
    utimesSync(f, st.atime, st.mtime);
    assert.deepEqual(run(home).cloud, first.cloud);
    utimesSync(f, st.atime, new Date(st.mtimeMs + 5000)); // changed: read again
    assert.equal(run(home).cloud.today["gemini-4-neon"].in, 999);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: no brain folder and no cache are ok with nothing counted", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-usage-"));
  try {
    const out = run(home);
    assert.equal(out.ok, true);
    assert.deepEqual(out.cloud, { today: {}, month: {} });
    assert.deepEqual(out.other, { today: {}, month: {} });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: a conversation's cloud start is remembered when its record later moves or goes (writer race, the 200 cap)", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-17T00:00:00Z"), quota_last: null, seen: 1 } });
  try {
    transcript(home, "aaa", [turn("2026-12-17T00:10:00Z", "gemini-4-neon-high", 5, 0, 0), turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 7, 0, 0)]);
    assert.deepEqual(run(home).cloud.today, { "gemini-4-neon": { in: 12, cached: 0, out: 0 } });
    const status = join(home, AGY_CACHE_REL);
    // Another writer overwrote the record, which came back with a later start: the 00:10 turn stays cloud.
    writeFileSync(status, JSON.stringify({ provider: "antigravity", mode: "cloud", sessions: { aaa: { cloud_from: sec("2026-12-17T00:50:00Z"), quota_last: null, seen: 2 } } }));
    assert.deepEqual(run(home).cloud.today, { "gemini-4-neon": { in: 12, cached: 0, out: 0 } });
    // The record dropped out of the writer's 200: still cloud.
    writeFileSync(status, JSON.stringify({ provider: "antigravity", mode: "cloud", sessions: {} }));
    const out = run(home);
    assert.deepEqual(out.cloud.today, { "gemini-4-neon": { in: 12, cached: 0, out: 0 } });
    assert.deepEqual(out.other.today, {});
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: back on the subscription in the same conversation, its earlier Google Cloud turns stay cloud", () => {
  const span = [sec("2026-12-17T00:30:00Z"), sec("2026-12-17T01:00:30Z")];
  const home = setup({ aaa: { cloud_from: span[0], quota_last: sec("2026-12-17T01:40:00Z"), seen: sec("2026-12-17T01:40:00Z"), spans: [span], open: false } });
  try {
    transcript(home, "aaa", [turn("2026-12-17T00:30:10Z", "gemini-4-neon-high", 5, 0, 0), turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 7, 0, 0),
      turn("2026-12-17T01:39:00Z", "gemini-4-neon-high", 100, 0, 0)]);
    const out = run(home);
    assert.deepEqual(out.cloud.month, { "gemini-4-neon": { in: 12, cached: 0, out: 0 } });
    assert.deepEqual(out.other.month, { "gemini-4-neon": { in: 100, cached: 0, out: 0 } });
    // An open span (still on Google Cloud) runs to now.
    writeFileSync(join(home, AGY_CACHE_REL), JSON.stringify({ provider: "antigravity", mode: "cloud",
      sessions: { aaa: { cloud_from: span[0], quota_last: null, seen: span[1], spans: [span], open: true } } }));
    rmSync(join(home, "usage-cache.json"), { force: true });
    assert.deepEqual(run(home).cloud.month, { "gemini-4-neon": { in: 112, cached: 0, out: 0 } });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: a change of time zone splits the days again instead of reusing the cached split", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-16T00:00:00Z"), quota_last: null, seen: 1 } });
  try {
    // 2026-12-16T20:00Z is the 17th in Taipei, the 16th in UTC.
    transcript(home, "aaa", [turn("2026-12-16T20:00:00Z", "gemini-4-neon-high", 9, 0, 0)]);
    assert.deepEqual(run(home).cloud.today, { "gemini-4-neon": { in: 9, cached: 0, out: 0 } });
    const r = spawnSync(process.execPath, [HELPER, "--cache", join(home, "usage-cache.json")], { encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home, TZ: "UTC", HERDR_DOCK_NOW_MS: String(NOW) } });
    assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").pop()).cloud.today, {}); // the 17th in UTC: that turn was yesterday
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: after a time-zone change a conversation whose transcript is gone keeps its days", () => {
  const home = setup({ aaa: { cloud_from: sec("2026-12-16T10:00:00Z"), quota_last: null, seen: 1 } });
  try {
    transcript(home, "aaa", [turn("2026-12-17T01:00:00Z", "gemini-4-neon-high", 100, 0, 3)]);
    const first = run(home);
    rmSync(join(home, ".gemini", "antigravity-cli", "brain", "aaa"), { recursive: true, force: true });
    const r = spawnSync(process.execPath, [HELPER, "--cache", join(home, "usage-cache.json")], { encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home, TZ: "Asia/Tokyo", HERDR_DOCK_NOW_MS: String(NOW) } });
    assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").pop()).days, first.days);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("helper: a transcript wholly before the window stays cached (not read again every run), and goes with its transcript", () => {
  const home = setup({});
  try {
    transcript(home, "old", [turn("2024-06-01T01:00:00Z", "gemini-4-neon-high", 1, 0, 0)]);
    const cacheFile = join(home, "usage-cache.json");
    assert.deepEqual(run(home, cacheFile).days, {});
    assert.deepEqual(JSON.parse(readFileSync(cacheFile, "utf8")).files.old?.days, {});
    rmSync(join(home, ".gemini", "antigravity-cli", "brain", "old"), { recursive: true, force: true });
    run(home, cacheFile);
    assert.equal(JSON.parse(readFileSync(cacheFile, "utf8")).files.old, undefined);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
