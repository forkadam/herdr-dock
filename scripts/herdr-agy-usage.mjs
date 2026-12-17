#!/usr/bin/env node
// Antigravity's token use, from agy's own transcripts, for herdr-dock's Quotas while agy bills a Google Cloud project
// (no quota to show, so Quotas shows the estimated spend) and for Overview's quota report. Prints one JSON line:
//
//   {"ok":true,"fetchedMs","today":"YYYY-MM-DD","month":"YYYY-MM","monthStartsMs","todayEndsMs","monthEndsMs",
//    "cloud":{"today":{<family>:{"in","cached","out"}},"month":{...}},"other":{"today":{...},"month":{...}},
//    "days":{"YYYY-MM-DD":{"cloud":{<family>:{...}},"other":{...}}}}   (days: this month and the 12 before it)
//   or {"ok":false,"error":"..."}
//
// Reads ~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript.jsonl (never
// transcript_full.jsonl, which repeats it): its PLANNER_RESPONSE lines (created_at, model,
// input_tokens, cache_read_tokens, output_tokens). A turn is "cloud" when it falls in one of its conversation's cloud
// spans as herdr-agy-statusline.mjs recorded them (from 2 minutes before a span's first cloud event to its last; an open
// span, the conversation still on Google Cloud, runs on), else "other". Days and the month are local time. Models are grouped by family (gemini-4-neon-high -> gemini-4-neon).
// --cache <file>: sums kept per conversation, reused while the transcript's time, size and record are the same, and
// each conversation's record as last seen (so a record the writer later loses still counts); a conversation whose
// transcript is gone keeps its last sums, so past days don't change. --tidy <dir>: delete the report's pie-*.svg there
// older than 7 days. Only
// numbers, dates, model families and conversation ids are kept: no text, no paths. HERDR_DOCK_NOW_MS: now (tests).
// Never throws; exit 0.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const AGY = join(homedir(), ".gemini", "antigravity-cli");
const BRAIN = join(AGY, "brain");
const STATUS = join(AGY, "statusline-cache", "agy-statusline.json");
const ID = /^[\w-]{1,64}$/;
// A turn this long before the first cloud event of its conversation still counts as cloud (the status line reports
// after the model answers).
const LEAD_MS = 120e3;
// How many months of days are kept: this one and the 12 before it.
const KEEP_MONTHS = 13;
// Report pies older than this are deleted (--tidy).
const PIE_MAX_AGE_MS = 7 * 86400e3;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const pad = (n) => String(n).padStart(2, "0");
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const familyOf = (model) => String(model).replace(/-(low|medium|high|xhigh|extra)$/, "");

function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

function add(into, family, i, c, o) {
  const t = (into[family] ??= { in: 0, cached: 0, out: 0 });
  t.in += i; t.cached += c; t.out += o;
}

// One transcript -> { <local day>: { cloud: {family: tokens}, other: {...} } }.
function sumsOf(file, rec) {
  const days = {};
  const spans = (rec?.spans ?? []).map(([a, b], i, all) => [a * 1000 - LEAD_MS, rec.open && i === all.length - 1 ? Infinity : b * 1000]);
  const isCloud = (t) => spans.some(([a, b]) => t >= a && t <= b);
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.includes('"PLANNER_RESPONSE"')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; } // half-written or not JSON
    if (d?.type !== "PLANNER_RESPONSE" || typeof d.model !== "string") continue;
    if (![d.input_tokens, d.cache_read_tokens, d.output_tokens].every(isCount)) continue;
    const t = Date.parse(d.created_at);
    if (!Number.isFinite(t)) continue;
    const side = isCloud(t) ? "cloud" : "other";
    const day = (days[dayOf(new Date(t))] ??= { cloud: {}, other: {} });
    add(day[side], familyOf(d.model), d.input_tokens, d.cache_read_tokens, d.output_tokens);
  }
  return days;
}

// A record's cloud spans ([from, to] seconds) and whether the last is still open. A record from before spans (cloud_from,
// quota_last only): one span from cloud_from, closed at a later quota_last, else open.
function spansOf(r) {
  if (!r) return { spans: [], open: false };
  if (Array.isArray(r.spans)) {
    const spans = r.spans.filter((p) => Array.isArray(p) && isCount(p[0]) && isCount(p[1]) && p[1] >= p[0]).map((p) => [p[0], p[1]]);
    return { spans, open: r.open === true && spans.length > 0 };
  }
  if (!isCount(r.cloud_from)) return { spans: [], open: false };
  const closed = isCount(r.quota_last) && r.quota_last > r.cloud_from;
  return { spans: [[r.cloud_from, closed ? r.quota_last : r.cloud_from]], open: !closed };
}

// The writer's record and the one remembered here -> { spans, open }: every span either has seen (overlaps joined), open
// as the writer says now (as remembered when the writer lost the record), or null when neither has a span.
function recordOf(a, b) {
  const x = spansOf(a), y = spansOf(b);
  const all = [...x.spans, ...y.spans].sort((p, q) => p[0] - q[0]);
  if (!all.length) return null;
  const spans = [];
  for (const [from, to] of all) {
    const last = spans[spans.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  }
  return { spans, open: a ? x.open : y.open };
}

// The report's pies (pie-<key>.svg) not written for PIE_MAX_AGE_MS go; anything else in the folder stays.
function tidyPies(dir, nowMs) {
  let names = [];
  try { names = readdirSync(dir); } catch { return; } // no folder yet
  for (const name of names) {
    if (!/^pie-[\w-]+\.svg$/.test(name)) continue;
    try { if (nowMs - statSync(join(dir, name)).mtimeMs > PIE_MAX_AGE_MS) rmSync(join(dir, name), { force: true }); } catch {}
  }
}

function main() {
  const nowMs = Number(process.env.HERDR_DOCK_NOW_MS) || Date.now();
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] ?? null : null; };
  const cacheFile = arg("--cache");
  const tidyDir = arg("--tidy");
  const now = new Date(nowMs);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const today = dayOf(now);
  const month = today.slice(0, 7);
  const firstDay = dayOf(new Date(now.getFullYear(), now.getMonth() - (KEEP_MONTHS - 1), 1));
  const keepDays = (days) => Object.fromEntries(Object.entries(days).filter(([d]) => d >= firstDay));

  const status = readJson(STATUS);
  const sessions = isObj(status?.sessions) ? status.sessions : {};
  const prev = cacheFile ? readJson(cacheFile) : null;
  // Days are local: sums cached under another time zone are split again.
  const tz = `${Intl.DateTimeFormat().resolvedOptions().timeZone}${now.getTimezoneOffset()}`;
  const prevFiles = isObj(prev?.files) ? prev.files : {};
  const old = prev?.tz === tz ? prevFiles : {};
  // Each conversation's attribution as this helper last saw it. The writer's record can be lost (two agy sessions
  // writing at once) or dropped (it keeps 200): its cloud spans are kept here, an open one as lasting until this run
  // (still on Google Cloud then), so turns already counted as cloud stay cloud.
  const oldRecords = isObj(prev?.records) ? prev.records : {};
  const records = {};
  const files = {};
  const present = new Set(); // conversations whose transcript is there this run
  let ids = [];
  try { ids = readdirSync(BRAIN).filter((n) => ID.test(n)); } catch { ids = []; } // no brain folder yet
  for (const id of ids) {
    const file = join(BRAIN, id, ".system_generated", "logs", "transcript.jsonl");
    let st;
    try { st = statSync(file); } catch { continue; }
    if (!st.isFile()) continue;
    present.add(id);
    const rec = recordOf(isObj(sessions[id]) ? sessions[id] : null, isObj(oldRecords[id]) ? oldRecords[id] : null);
    if (rec) {
      const spans = rec.spans.map((p) => [...p]);
      if (rec.open) spans[spans.length - 1][1] = Math.max(spans[spans.length - 1][1], nowMs / 1000);
      records[id] = { spans, open: rec.open };
    }
    // An open span's end doesn't change the sums (it runs on): left out of the key, so an open conversation isn't
    // read again on every run.
    const keyRec = rec && { open: rec.open, spans: rec.spans.map((p, n, all) => (rec.open && n === all.length - 1 ? [p[0], null] : p)) };
    const key = `${Math.round(st.mtimeMs)}:${st.size}:${JSON.stringify(keyRec)}`;
    try {
      files[id] = old[id]?.key === key && isObj(old[id].days) ? old[id] : { key, days: sumsOf(file, rec) };
    } catch { /* unreadable now: left out this time */ }
  }
  // A conversation whose transcript is gone (or unreadable this time) keeps its last sums and record, even after a
  // time-zone change (its days can't be split again without the transcript).
  for (const [id, f] of Object.entries(prevFiles)) {
    if (files[id] || !ID.test(id) || !isObj(f?.days) || !Object.keys(f.days).length) continue;
    files[id] = f;
    if (!records[id] && isObj(oldRecords[id])) records[id] = oldRecords[id];
  }
  // Days before the window go. A transcript left with none stays cached (empty) while it is there, so it isn't read
  // again every run; one that is gone too is forgotten.
  for (const [id, f] of Object.entries(files)) {
    const days = keepDays(f.days);
    if (Object.keys(days).length || present.has(id)) files[id] = { ...f, days };
    else delete files[id];
  }

  const out = { cloud: { today: {}, month: {} }, other: { today: {}, month: {} } };
  const days = {};
  for (const f of Object.values(files)) {
    for (const [day, sides] of Object.entries(f.days)) {
      for (const side of ["cloud", "other"]) {
        for (const [family, t] of Object.entries(sides[side] ?? {})) {
          add(((days[day] ??= { cloud: {}, other: {} })[side]), family, t.in, t.cached, t.out);
          if (!day.startsWith(month)) continue;
          add(out[side].month, family, t.in, t.cached, t.out);
          if (day === today) add(out[side].today, family, t.in, t.cached, t.out);
        }
      }
    }
  }
  if (tidyDir) tidyPies(tidyDir, nowMs);

  if (cacheFile) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true });
      const tmp = `${cacheFile}.${process.pid}.tmp`;
      try { writeFileSync(tmp, JSON.stringify({ v: 1, tz, files, records })); renameSync(tmp, cacheFile); } finally { try { rmSync(tmp, { force: true }); } catch {} }
    } catch { /* no cache this time: the next run reads the files again */ }
  }
  return { ok: true, fetchedMs: nowMs, today, month, monthStartsMs: monthStart.getTime(), todayEndsMs: todayEnd.getTime(), monthEndsMs: monthEnd.getTime(), ...out, days };
}

let result;
try { result = main(); } catch (e) { result = { ok: false, error: String(e?.message ?? e).slice(0, 200) }; }
process.stdout.write(JSON.stringify(result) + "\n");
