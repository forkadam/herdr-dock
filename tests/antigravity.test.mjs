// Antigravity's limits through its status line: the writer (scripts/herdr-agy-statusline.mjs, run by agy with its
// state on stdin) and the reading Quotas makes of its cache (src/shared/antigravity.js).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AGY_CACHE_REL, AGY_STALE_MS, AGY_TERMINALS_REL, CLOUD_PLAN, isLocalAgy, parseAgyCache, readAgyNames } from "../src/shared/antigravity.js";
import { execFileSync } from "node:child_process";
import { readdirSync, statSync, utimesSync } from "node:fs";

const WRITER = join(import.meta.dirname, "..", "scripts", "herdr-agy-statusline.mjs");
const PAYLOAD = readFileSync(new URL("./fixtures/antigravity/statusline.json", import.meta.url), "utf8");
const write = (home, input, args = []) => spawnSync(process.execPath, [WRITER, ...args], { input, encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } });
const cacheOf = (home) => JSON.parse(readFileSync(join(home, AGY_CACHE_REL), "utf8"));
// One agy process's note (its conversation title, start time): a file of its own, so two agy processes never race.
const termOf = (home, pid) => JSON.parse(readFileSync(join(home, AGY_TERMINALS_REL, `${pid}.json`), "utf8"));
const lstartOf = (pid) => execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).trim();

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

test("writer: a Google Cloud event sets mode cloud, keeps the subscription's plan and records the conversation", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "proj-x", location: "global" });
    write(home, quotaEvent("abc-123"));
    const before = cacheOf(home);
    assert.equal(before.mode, "quota");
    write(home, cloudEvent("abc-123"));
    const c = cacheOf(home);
    assert.equal(c.mode, "cloud");
    assert.equal(c.plan, "Google AI Pro"); // the subscription's name, kept for its section in Quotas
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

const PNOW = Date.parse("2026-12-17T02:00:00Z");
const agyCache = (o) => JSON.stringify({ provider: "antigravity", source: "agy-statusline", ...o });
const WEEKLY = { remaining_fraction: 0.83, reset_time: "2026-12-19T02:00:00Z" };
const PAST_5H = { remaining_fraction: 1, reset_time: "2026-12-17T01:00:00Z" };

test("parseAgyCache: on Google Cloud the Starter windows stay until their reset, under the cloud badge", () => {
  const r = parseAgyCache(agyCache({ mode: "cloud", plan: "Antigravity Starter Quota", gcp_location: "global", fetched_at_unix: PNOW / 1000 - 3600,
    last_event_unix: PNOW / 1000, buckets: { "gemini-weekly": WEEKLY, "gemini-5h": PAST_5H }, sessions: { a: { cloud_from: 1, quota_last: null, seen: 1 } } }), PNOW);
  assert.equal(r.plan, CLOUD_PLAN);
  assert.equal(r.quotaPlan, "Antigravity Starter Quota");
  assert.deepEqual(r.windows.map((w) => w.kind), ["weekly"]); // the 5-hour window is past its reset
  assert.equal(r.mode, "cloud");
  assert.equal(r.cloudSeen, true);
  assert.equal(r.lastEventMs, PNOW);
  assert.equal(r.fetchedMs, PNOW - 3600e3);
  assert.equal(r.location, "global");
});

test("parseAgyCache: the shipped writer's cloud cache (no plan, no buckets) reads with no windows", () => {
  const r = parseAgyCache(agyCache({ mode: "cloud", plan: null, gcp_location: "global", last_event_unix: PNOW / 1000 - 30, buckets: {} }), PNOW);
  assert.deepEqual(r.windows, []);
  assert.equal(r.quotaPlan, null);
  assert.equal(r.plan, CLOUD_PLAN);
  assert.equal(r.fetchedMs, PNOW - 30e3);
  assert.equal(r.location, "global");
  assert.equal(r.cloudSeen, false);
});

test("parseAgyCache: quota mode keeps the plan as the badge and a past window as reset", () => {
  const r = parseAgyCache(agyCache({ mode: "quota", plan: "Google AI Pro", fetched_at_unix: PNOW / 1000, last_event_unix: PNOW / 1000,
    buckets: { "gemini-weekly": WEEKLY, "gemini-5h": PAST_5H } }), PNOW);
  assert.equal(r.plan, "Google AI Pro");
  assert.equal(r.quotaPlan, "Google AI Pro");
  assert.deepEqual(r.windows.map((w) => w.kind), ["five_hour", "weekly"]);
  // A cache from before modes reads as quota.
  assert.equal(parseAgyCache(agyCache({ plan: "Pro", fetched_at_unix: PNOW / 1000, buckets: { "gemini-weekly": WEEKLY } }), PNOW).mode, "quota");
});

test("parseAgyCache: quota mode with no windows is null unless Google Cloud was used", () => {
  assert.equal(parseAgyCache(agyCache({ mode: "quota", plan: "Pro", fetched_at_unix: PNOW / 1000, last_event_unix: PNOW / 1000, buckets: {} }), PNOW), null);
  const r = parseAgyCache(agyCache({ mode: "quota", plan: "Pro", fetched_at_unix: PNOW / 1000, last_event_unix: PNOW / 1000, buckets: {},
    sessions: { a: { cloud_from: 5, quota_last: 9, seen: 9 } } }), PNOW);
  assert.deepEqual(r.windows, []);
  assert.equal(r.cloudSeen, true);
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

test("parseAgyCache: on Google Cloud an unstarted window (1970 reset) is left out, so no lone Starter section stays", () => {
  const unstarted = { remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" };
  const r = parseAgyCache(agyCache({ mode: "cloud", plan: "Antigravity Starter Quota", fetched_at_unix: PNOW / 1000 - 3600, last_event_unix: PNOW / 1000,
    buckets: { "gemini-5h": PAST_5H, "gemini-weekly": { ...WEEKLY, reset_time: "2026-12-17T01:30:00Z" }, "3p-5h": unstarted, "3p-weekly": unstarted } }), PNOW);
  assert.deepEqual(r.windows, []);
  // On the subscription they still show (as "not started").
  const q = parseAgyCache(agyCache({ mode: "quota", plan: "Pro", fetched_at_unix: PNOW / 1000, buckets: { "gemini-weekly": WEEKLY, "3p-5h": unstarted } }), PNOW);
  assert.deepEqual(q.windows.map((w) => w.label ?? w.kind), ["weekly", "3p-5h"]);
});

test("writer: each conversation keeps its Google Cloud spans, closed by a quota event, so switching back keeps the earlier spend", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "proj-x", location: "global" });
    write(home, cloudEvent("c1"));
    write(home, cloudEvent("c1"));
    let s = cacheOf(home).sessions.c1;
    assert.equal(s.spans.length, 1);
    assert.equal(s.open, true);
    assert.ok(s.spans[0][1] >= s.spans[0][0]);
    write(home, quotaEvent("c1"));
    s = cacheOf(home).sessions.c1;
    assert.equal(s.open, false);
    assert.equal(s.spans.length, 1);
    assert.ok(s.quota_last >= s.spans[0][1]);
    write(home, cloudEvent("c1"));
    s = cacheOf(home).sessions.c1;
    assert.equal(s.spans.length, 2);
    assert.equal(s.open, true);
    assert.equal(s.cloud_from, s.spans[0][0]); // the first cloud event, as before
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: the Google Cloud location is kept when gcp leaves settings.json (switching back), so the month isn't repriced", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    setGcp(home, { project: "proj-x", location: "us-central1" });
    write(home, cloudEvent("c1"));
    assert.equal(cacheOf(home).gcp_location, "us-central1");
    setGcp(home, null);
    write(home, quotaEvent("c1"));
    assert.equal(cacheOf(home).gcp_location, "us-central1");
    setGcp(home, { project: "proj-x", location: "global" });
    write(home, cloudEvent("c1"));
    assert.equal(cacheOf(home).gcp_location, "global"); // a project in settings names the location again
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: notes its parent process's conversation title, one short line", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    write(home, JSON.stringify({ ...JSON.parse(PAYLOAD), conversation_title: "  Fix\nthe \u0007  build " + "x".repeat(200) }));
    const t = termOf(home, process.pid); // the writer's parent is this test process
    assert.ok(t.title.startsWith("Fix the build x"), t.title);
    assert.ok(!/[\n\u0007]/.test(t.title));
    assert.ok(t.title.length <= 80);
    assert.ok(t.seen > 0);
    if (process.platform !== "win32") assert.equal(t.started, lstartOf(process.pid)); // tells a reused pid apart
    assert.equal("terminals" in cacheOf(home), false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: no title is null; the 50 processes seen last are kept", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    const dir = join(home, AGY_TERMINALS_REL);
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 60; i++) {
      const p = join(dir, `${100000 + i}.json`);
      writeFileSync(p, JSON.stringify({ title: `t${i}`, seen: i + 1, started: null }));
      utimesSync(p, 1000 + i, 1000 + i);
    }
    const e = JSON.parse(PAYLOAD); delete e.conversation_title;
    write(home, JSON.stringify(e));
    assert.equal(termOf(home, process.pid).title, null);
    const left = readdirSync(dir);
    assert.equal(left.length, 50);
    assert.ok(!left.includes("100000.json") && left.includes("100059.json"));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// Spaces' names for agy agents: the writer's per-process title, proven by the terminal's foreground pid and start.
const AGY_T7 = { address: "t7", app: "antigravity", program: { key: "antigravity" }, pane: "p1" };
const CLAUDE_T1 = { address: "t1", app: "claude-code", program: { key: "claude" }, pane: "p2" };
// terminals: { pid: note }; started(pid): what ps says now (null: unknown).
const namesIo = (terminals, get = () => ({ foreground: { pid: 99 }, created_ms: 1000 }), started = () => null) => ({
  get: async (address) => get(address),
  readTerminal: async (pid) => (terminals[pid] ? JSON.stringify(terminals[pid]) : null),
  started: async (pid) => started(pid) });

test("readAgyNames: a local agy agent is named by its process's title", async () => {
  const m = await readAgyNames([AGY_T7, CLAUDE_T1], namesIo({ 99: { title: "Email sharing", seen: 5 } }), 10_000);
  assert.deepEqual([...m.keys()], ["t7"]);
  assert.deepEqual(m.get("t7"), { sig: "antigravity|antigravity|p1", pid: 99, createdMs: 1000, name: "Email sharing" });
  assert.equal(isLocalAgy(AGY_T7), true);
  assert.equal(isLocalAgy({ ...AGY_T7, address: "mac/t7" }), false);
  assert.equal(isLocalAgy(CLAUDE_T1), false);
});

test("readAgyNames: an entry older than the terminal (a reused pid) names nothing", async () => {
  const io = namesIo({ 99: { title: "Old one", seen: 0.5 } }, () => ({ foreground: { pid: 99 }, created_ms: 10_000 }));
  assert.equal((await readAgyNames([AGY_T7], io, 20_000)).size, 0);
});

test("readAgyNames: no title, no entry, a remote agent, or a failing get name nothing", async () => {
  assert.equal((await readAgyNames([AGY_T7], namesIo({ 99: { title: null, seen: 5 } }), 10_000)).size, 0);
  assert.equal((await readAgyNames([AGY_T7], namesIo({ 7: { title: "x", seen: 5 } }), 10_000)).size, 0);
  assert.equal((await readAgyNames([{ ...AGY_T7, address: "mac/t7" }], namesIo({ 99: { title: "x", seen: 5 } }), 10_000)).size, 0);
  const t8 = { ...AGY_T7, address: "t8", pane: "p8" };
  const io = namesIo({ 99: { title: "Next", seen: 5 } }, (address) => { if (address === "t7") throw new Error("gone"); return { foreground: { pid: 99 }, created_ms: 1000 }; });
  assert.deepEqual([...(await readAgyNames([AGY_T7, t8], io, 10_000)).keys()], ["t8"]);
  const unreadable = { get: async () => ({ foreground: { pid: 99 }, created_ms: 1000 }), readTerminal: async () => { throw new Error("gone"); }, started: async () => null };
  assert.equal((await readAgyNames([AGY_T7], unreadable, 10_000)).size, 0);
});

test("writer: run through a shell (a pipe after it, as with --tee), the title is noted for the shell's parent too", { skip: process.platform === "win32" }, () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    const input = JSON.stringify({ ...JSON.parse(PAYLOAD), conversation_title: "Through a shell" });
    const r = spawnSync("/bin/sh", ["-c", `"${process.execPath}" "${WRITER}" --tee | cat >/dev/null`], { input, encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(termOf(home, process.pid).title, "Through a shell"); // this test process is agy here: the shell's parent
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("writer: titles lose invisible and direction characters and are cut on whole characters", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    const title = "ab\u0085c‮d‏ e" + "x".repeat(72) + "\u{1F600}tail";
    write(home, JSON.stringify({ ...JSON.parse(PAYLOAD), conversation_title: title }));
    const got = termOf(home, process.pid).title;
    assert.ok(!/[\u0080-\u009f‎‏‪-‮⁦-⁩]/.test(got), JSON.stringify(got));
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(got), "no lone surrogate: " + JSON.stringify(got));
    assert.ok([...got].length <= 80);
    assert.ok(got.startsWith("ab c d e"), JSON.stringify(got));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("readAgyNames: a note from another process with the same pid (a different start time) names nothing", async () => {
  const note = { 99: { title: "Other conversation", seen: 5, started: "Thu Dec 17 09:00:00 2026" } };
  assert.equal((await readAgyNames([AGY_T7], namesIo(note, undefined, () => "Thu Dec 17 10:14:50 2026"), 10_000)).size, 0);
  assert.equal((await readAgyNames([AGY_T7], namesIo(note, undefined, () => "Thu Dec 17 09:00:00 2026"), 10_000)).get("t7").name, "Other conversation");
  // No start time on either side (no ps, as on Windows): the pid and the terminal's start decide, as before.
  assert.equal((await readAgyNames([AGY_T7], namesIo(note, undefined, () => null), 10_000)).size, 1);
});

test("readAgyNames: a title is cleaned again (one line, no invisible characters, 80 whole characters)", async () => {
  const note = { 99: { title: "a\nb\u202Ec " + "y".repeat(90) + "\u{1F600}", seen: 5, started: null } };
  const name = (await readAgyNames([AGY_T7], namesIo(note), 10_000)).get("t7").name;
  assert.ok(name.startsWith("a b c y"), JSON.stringify(name));
  assert.ok(!/[\n\u202e]/.test(name) && [...name].length <= 80);
});

test("writer: an unchanged title isn't written again (Spaces watches these files), a changed one is", () => {
  const home = mkdtempSync(join(tmpdir(), "agy-"));
  try {
    const ev = (title) => JSON.stringify({ ...JSON.parse(PAYLOAD), conversation_title: title });
    write(home, ev("Same"));
    const first = termOf(home, process.pid);
    const p = join(home, AGY_TERMINALS_REL, `${process.pid}.json`);
    utimesSync(p, 1000, 1000); // a marker: a rewrite would move it
    write(home, ev("Same"));
    assert.deepEqual(termOf(home, process.pid), first);
    assert.equal(Math.round(statSync(p).mtimeMs / 1000), 1000);
    write(home, ev("Renamed"));
    assert.equal(termOf(home, process.pid).title, "Renamed");
  } finally { rmSync(home, { recursive: true, force: true }); }
});
