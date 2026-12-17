// Antigravity's limits through its status line: the writer (scripts/herdr-agy-statusline.mjs, run by agy with its
// state on stdin) and the reading Quotas makes of its cache (src/shared/antigravity.js).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AGY_CACHE_REL, AGY_STALE_MS, parseAgyCache } from "../src/shared/antigravity.js";

const WRITER = join(import.meta.dirname, "..", "scripts", "herdr-agy-statusline.mjs");
const PAYLOAD = readFileSync(new URL("./fixtures/antigravity/statusline.json", import.meta.url), "utf8");
const write = (home, input, args = []) => spawnSync(process.execPath, [WRITER, ...args], { input, encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } });
const cacheOf = (home) => JSON.parse(readFileSync(join(home, AGY_CACHE_REL), "utf8"));

test("writer: keeps the plan and the quota buckets only, prints nothing", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    const r = write(home, PAYLOAD);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    const c = cacheOf(home);
    assert.equal(c.provider, "antigravity");
    assert.equal(c.plan, "Google AI Pro");
    assert.ok(c.fetched_at_unix > 0);
    assert.deepEqual(Object.keys(c.buckets).sort(), ["3p-5h", "3p-weekly", "gemini-5h", "gemini-argon-wtu-weekly", "gemini-weekly"]);
    assert.deepEqual(c.buckets["gemini-5h"], { remaining_fraction: 0.9698667, reset_time: "2026-11-22T20:05:03Z" });
    const text = readFileSync(join(home, AGY_CACHE_REL), "utf8");
    for (const leak of ["cwd", "transcript", "/home/u", "workspace"]) assert.ok(!text.includes(leak), leak);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: a payload without quota keeps the last buckets; junk never breaks it; --tee passes the input through", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    write(home, PAYLOAD);
    const before = cacheOf(home);
    write(home, JSON.stringify({ ...JSON.parse(PAYLOAD), quota: undefined }));
    assert.deepEqual(cacheOf(home).buckets, before.buckets);
    assert.equal(write(home, "not json").status, 0);
    const t = write(home, PAYLOAD, ["--tee"]);
    assert.equal(t.stdout, PAYLOAD);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// The Google Cloud project sign-in saves gcp in agy's settings.json; events then carry no quota and no plan_tier.
const setGcp = (home, gcp) => {
  const dir = join(home, ".gemini", "antigravity-cli");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "settings.json"), JSON.stringify(gcp ? { gcp, statusLine: { type: "command" } } : { statusLine: { type: "command" } }));
};
const TPATH = (id) => `/home/u/.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript.jsonl`;
const quotaEvent = (id) => JSON.stringify({ ...JSON.parse(PAYLOAD), transcript_path: TPATH(id), conversation_id: id });
const cloudEvent = (id) => { const e = { ...JSON.parse(PAYLOAD), transcript_path: TPATH(id), conversation_id: id, email: "someone@example.com" }; delete e.quota; delete e.plan_tier; return JSON.stringify(e); };

test("writer: a Google Cloud event sets mode cloud, clears the plan and records the conversation", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "proj-x", location: "global" });
    write(home, quotaEvent("abc-123"));
    const before = cacheOf(home);
    assert.equal(before.mode, "quota");
    write(home, cloudEvent("abc-123"));
    const c = cacheOf(home);
    assert.equal(c.mode, "cloud");
    assert.equal(c.plan, null);
    assert.equal(c.gcp_location, "global");
    assert.ok(c.last_event_unix >= before.last_event_unix);
    assert.ok(c.sessions["abc-123"].quota_last > 0);
    assert.ok(c.sessions["abc-123"].cloud_from >= c.sessions["abc-123"].quota_last);
    assert.deepEqual(c.buckets, before.buckets); // the Starter buckets and their time are kept, only hidden by the reader
    assert.equal(c.fetched_at_unix, before.fetched_at_unix);
    const text = readFileSync(join(home, AGY_CACHE_REL), "utf8");
    for (const leak of ["proj-x", "transcript", "/home/u", "email", "example.com"]) assert.ok(!text.includes(leak), leak);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: a quota event after Google Cloud goes back to mode quota", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "proj-x", location: "us-central1" });
    write(home, cloudEvent("s1"));
    assert.equal(cacheOf(home).mode, "cloud");
    write(home, quotaEvent("s1"));
    const c = cacheOf(home);
    assert.equal(c.mode, "quota");
    assert.equal(c.plan, "Google AI Pro");
    assert.equal(c.gcp_location, "us-central1");
    assert.ok(c.sessions.s1.quota_last >= c.sessions.s1.cloud_from);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: no quota and no gcp is mode none and keeps the last plan", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, null);
    write(home, quotaEvent("s1"));
    write(home, cloudEvent("s1"));
    const c = cacheOf(home);
    assert.equal(c.mode, "none");
    assert.equal(c.plan, "Google AI Pro");
    assert.equal(c.gcp_location, null);
    assert.equal(c.sessions.s1.cloud_from, null);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: a conversation id comes from the transcript folder, else conversation_id, else none", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "p" });
    write(home, JSON.stringify({ ...JSON.parse(cloudEvent("x")), transcript_path: "", conversation_id: "conv-9" }));
    write(home, PAYLOAD); // the fixture: no id in its path, an empty conversation_id
    write(home, JSON.stringify({ ...JSON.parse(cloudEvent("x")), transcript_path: "", conversation_id: "../evil" }));
    assert.deepEqual(Object.keys(cacheOf(home).sessions), ["conv-9"]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: keeps the 200 most recently seen conversations", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "p" });
    write(home, cloudEvent("c0"));
    const c0 = cacheOf(home);
    // Seed 200 newer conversations straight into the cache, then one more event: c0 (the oldest) goes.
    c0.sessions.c0.seen = 1; // the oldest; the seeded ones are newer, the next event newest of all
    for (let i = 1; i <= 200; i++) c0.sessions["c" + i] = { cloud_from: 1, quota_last: null, seen: 1 + i };
    writeFileSync(join(home, AGY_CACHE_REL), JSON.stringify(c0));
    write(home, cloudEvent("c201"));
    const s = cacheOf(home).sessions;
    assert.equal(Object.keys(s).length, 200);
    assert.ok(!("c0" in s) && !("c1" in s) && "c2" in s && "c201" in s);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("parseAgyCache: Gemini and 3p 5-hour and weekly always, other buckets once used; the plan; stale after a while", () => {
  const now = Date.parse("2026-11-22T15:10:00Z");
  const cache = (buckets) => JSON.stringify({ provider: "antigravity", source: "agy-statusline", plan: "Google AI Pro", fetched_at_unix: now / 1000 - 60, buckets });
  const r = parseAgyCache(cache({
    "gemini-5h": { remaining_fraction: 0.9698667, reset_time: "2026-11-22T20:05:03Z" },
    "gemini-weekly": { remaining_fraction: 0.98, reset_time: "2026-11-29T15:05:03Z" },
    "3p-5h": { remaining_fraction: 1, reset_time: "2026-11-22T20:15:16Z" },
    "3p-weekly": { remaining_fraction: 0.5, reset_time: "2026-11-29T15:15:16Z" },
    "gemini-argon-wtu-weekly": { remaining_fraction: 1, reset_time: "2026-11-29T15:15:16Z" },
  }), now);
  assert.equal(r.plan, "Google AI Pro");
  assert.equal(r.source, "agy-statusline");
  assert.equal(r.stale, false);
  assert.deepEqual(r.windows.map((w) => [w.kind, w.label ?? null, w.short ?? null, Math.round(w.usedPercent)]),
    [["five_hour", null, null, 3], ["weekly", null, null, 2], ["bucket", "3p-5h", "3p 5h", 0], ["bucket", "3p-weekly", "3p wk", 50]]);
  assert.equal(r.windows[0].durationMs, 5 * 3600e3);
  assert.equal(r.windows[3].durationMs, 7 * 86400e3);
  assert.equal(r.windows[0].resetsMs, Date.parse("2026-11-22T20:05:03Z"));
  assert.equal(parseAgyCache(cache({ "gemini-5h": { remaining_fraction: 1, reset_time: null } }), now + AGY_STALE_MS + 60e3).stale, true);
  // An unknown bucket in use shows under its own name.
  const u = parseAgyCache(cache({ "gemini-ultra-daily": { remaining_fraction: 0.25, reset_time: null } }), now);
  assert.deepEqual(u.windows.map((w) => [w.label, Math.round(w.usedPercent)]), [["gemini-ultra-daily", 75]]);
  // An unused window: agy sends a 1970 reset time (no window running yet), read as no reset time at all.
  const idle = parseAgyCache(cache({
    "gemini-5h": { remaining_fraction: 0.87, reset_time: "2026-11-22T17:52:59Z" },
    "3p-5h": { remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
    "3p-weekly": { remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
  }), now);
  assert.deepEqual(idle.windows.map((w) => [w.label ?? w.kind, Math.round(w.usedPercent), w.resetsMs]),
    [["five_hour", 13, Date.parse("2026-11-22T17:52:59Z")], ["3p-5h", 0, null], ["3p-weekly", 0, null]]);
  assert.equal(parseAgyCache("junk", now), null);
  assert.equal(parseAgyCache(cache({}), now), null);
});

test("parseAgyCache: mode cloud drops the Starter buckets and keeps the reading", () => {
  const now = Date.parse("2026-12-17T02:00:00Z");
  const r = parseAgyCache(JSON.stringify({ provider: "antigravity", source: "agy-statusline", plan: null, mode: "cloud", gcp_location: "global",
    fetched_at_unix: now / 1000 - 3600, last_event_unix: now / 1000 - 30, buckets: { "gemini-weekly": { remaining_fraction: 0.83, reset_time: "2026-12-23T08:18:36Z" } } }), now);
  assert.equal(r.mode, "cloud");
  assert.deepEqual(r.windows, []);
  assert.equal(r.location, "global");
  assert.equal(r.plan, null);
  assert.equal(r.fetchedMs, now - 30e3);
  // A quota-mode cache is read as before, with its mode.
  const q = parseAgyCache(JSON.stringify({ provider: "antigravity", source: "agy-statusline", plan: "Pro", mode: "quota", fetched_at_unix: now / 1000,
    buckets: { "gemini-weekly": { remaining_fraction: 0.83, reset_time: "2026-12-23T08:18:36Z" } } }), now);
  assert.equal(q.mode, "quota");
  assert.equal(q.windows.length, 1);
});

test("writer: an event with a plan but no quota is not the cloud mode, even with gcp set", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "proj-x", location: "global" });
    write(home, quotaEvent("s1"));
    const e = JSON.parse(quotaEvent("s2")); delete e.quota; // a Starter event that came without its quota
    write(home, JSON.stringify(e));
    const c = cacheOf(home);
    assert.equal(c.mode, "quota");
    assert.equal(c.plan, "Google AI Pro");
    assert.equal(c.sessions.s2.cloud_from, null);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
