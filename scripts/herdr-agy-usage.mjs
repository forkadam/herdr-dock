#!/usr/bin/env node
// Antigravity's token use this month, from agy's own transcripts, for herdr-dock's Quotas while agy bills a Google Cloud
// project (no quota to show, so Quotas shows the estimated spend). Prints one JSON line:
//
//   {"ok":true,"fetchedMs","today":"YYYY-MM-DD","month":"YYYY-MM","monthStartsMs","todayEndsMs","monthEndsMs",
//    "cloud":{"today":{<family>:{"in","cached","out"}},"month":{...}},"other":{"today":{...},"month":{...}}}
//   or {"ok":false,"error":"..."}
//
// Reads ~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript.jsonl (never
// transcript_full.jsonl, which repeats it) changed this month: its PLANNER_RESPONSE lines (created_at, model,
// input_tokens, cache_read_tokens, output_tokens). A turn is "cloud" when herdr-agy-statusline.mjs recorded its
// conversation in the cloud mode (from 2 minutes before the first cloud event, and after the last quota), else
// "other". Days and the month are local time. Models are grouped by family (gemini-4-neon-high -> gemini-4-neon).
// --cache <file>: sums kept per conversation, reused while the transcript's time, size and record are the same, and
// each conversation's record as last seen (so a record the writer later loses still counts). Only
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
  const cloudFrom = isCount(rec?.cloud_from) ? rec.cloud_from * 1000 - LEAD_MS : null;
  const quotaLast = isCount(rec?.quota_last) ? rec.quota_last * 1000 : 0;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.includes('"PLANNER_RESPONSE"')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; } // half-written or not JSON
    if (d?.type !== "PLANNER_RESPONSE" || typeof d.model !== "string") continue;
    if (![d.input_tokens, d.cache_read_tokens, d.output_tokens].every(isCount)) continue;
    const t = Date.parse(d.created_at);
    if (!Number.isFinite(t)) continue;
    const side = cloudFrom != null && t >= cloudFrom && t > quotaLast ? "cloud" : "other";
    const day = (days[dayOf(new Date(t))] ??= { cloud: {}, other: {} });
    add(day[side], familyOf(d.model), d.input_tokens, d.cache_read_tokens, d.output_tokens);
  }
  return days;
}

// The writer's record and the one remembered here -> { cloud_from: earliest, quota_last: latest }, or null.
function recordOf(a, b) {
  if (!a && !b) return null;
  const pick = (k, f) => { const v = [a?.[k], b?.[k]].filter(isCount); return v.length ? f(...v) : null; };
  return { cloud_from: pick("cloud_from", Math.min), quota_last: pick("quota_last", Math.max) };
}

function main() {
  const nowMs = Number(process.env.HERDR_DOCK_NOW_MS) || Date.now();
  const i = process.argv.indexOf("--cache");
  const cacheFile = i > 0 ? process.argv[i + 1] : null;
  const now = new Date(nowMs);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const today = dayOf(now);
  const month = today.slice(0, 7);

  const status = readJson(STATUS);
  const sessions = isObj(status?.sessions) ? status.sessions : {};
  const prev = cacheFile ? readJson(cacheFile) : null;
  const old = isObj(prev?.files) ? prev.files : {};
  // Each conversation's attribution as this helper last saw it. The writer's record can be lost (two agy sessions
  // writing at once) or dropped (it keeps 200): the earliest cloud start and the latest quota seen are kept here, so
  // turns already counted as cloud stay cloud.
  const oldRecords = isObj(prev?.records) ? prev.records : {};
  const records = {};
  const files = {};
  let ids = [];
  try { ids = readdirSync(BRAIN).filter((n) => ID.test(n)); } catch { ids = []; } // no brain folder yet
  for (const id of ids) {
    const file = join(BRAIN, id, ".system_generated", "logs", "transcript.jsonl");
    let st;
    try { st = statSync(file); } catch { continue; }
    if (!st.isFile() || st.mtimeMs < monthStart.getTime()) continue;
    const rec = recordOf(isObj(sessions[id]) ? sessions[id] : null, isObj(oldRecords[id]) ? oldRecords[id] : null);
    if (rec) records[id] = rec;
    const key = `${Math.round(st.mtimeMs)}:${st.size}:${JSON.stringify(rec)}`;
    try {
      files[id] = old[id]?.key === key && isObj(old[id].days) ? old[id] : { key, days: sumsOf(file, rec) };
    } catch { /* unreadable now: left out this time */ }
  }

  const out = { cloud: { today: {}, month: {} }, other: { today: {}, month: {} } };
  for (const f of Object.values(files)) {
    for (const [day, sides] of Object.entries(f.days)) {
      if (!day.startsWith(month)) continue;
      for (const side of ["cloud", "other"]) {
        for (const [family, t] of Object.entries(sides[side] ?? {})) {
          add(out[side].month, family, t.in, t.cached, t.out);
          if (day === today) add(out[side].today, family, t.in, t.cached, t.out);
        }
      }
    }
  }

  if (cacheFile) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true });
      const tmp = `${cacheFile}.${process.pid}.tmp`;
      try { writeFileSync(tmp, JSON.stringify({ v: 1, files, records })); renameSync(tmp, cacheFile); } finally { try { rmSync(tmp, { force: true }); } catch {} }
    } catch { /* no cache this time: the next run reads the files again */ }
  }
  return { ok: true, fetchedMs: nowMs, today, month, monthStartsMs: monthStart.getTime(), todayEndsMs: todayEnd.getTime(), monthEndsMs: monthEnd.getTime(), ...out };
}

let result;
try { result = main(); } catch (e) { result = { ok: false, error: String(e?.message ?? e).slice(0, 200) }; }
process.stdout.write(JSON.stringify(result) + "\n");
