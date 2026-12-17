#!/usr/bin/env node
// Antigravity's status line -> herdr-dock's Quotas. The agy CLI pipes its state (JSON) to its status-line command on
// every update; this keeps only the plan and the quota buckets (remaining fraction, reset time) in
// ~/.gemini/antigravity-cli/statusline-cache/agy-statusline.json. No paths, prompts or account details. Per agy process
// it notes only its conversation's title (one line, at most 80 characters) and the process's start time, in
// ~/.gemini/antigravity-cli/herdr-dock-terminals/<pid>.json, for Spaces' agent names.
// It also records the billing mode of each event: "quota" (the event had quota buckets or a plan), "cloud" (neither,
// and agy's settings.json has gcp.project: the "Use a Google Cloud project" sign-in, billed per token) or "none", and per
// conversation (its id only) when the cloud mode was first seen and a quota last seen, so herdr-agy-usage.mjs can tell
// which transcript turns were billed to the Google Cloud project.
// Never throws and never prints, so the status line can't break; --tee writes the input back unchanged, to sit in
// front of a status line of your own: `node herdr-agy-statusline.mjs --tee | your-status-line`.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const DIR = join(homedir(), ".gemini", "antigravity-cli", "statusline-cache");
const FILE = join(DIR, "agy-statusline.json");
const SETTINGS = join(homedir(), ".gemini", "antigravity-cli", "settings.json");
// One small file per agy process (<pid>.json: its conversation's title, its start time), read by Spaces. Its own folder:
// a file per process never races another, and Quotas' watch on statusline-cache/ doesn't see these.
const TERMS = join(homedir(), ".gemini", "antigravity-cli", "herdr-dock-terminals");
const MAX_SPANS = 16;
// The agy processes whose conversation titles are kept (Spaces names an agy agent by it).
const MAX_TERMINALS = 50;
const MAX_SESSIONS = 200;
const ID = /^[\w-]{1,64}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// agy's gcp settings ({ project, location }), or null: no file, bad JSON or no project.
function gcpOf() {
  try {
    const g = JSON.parse(readFileSync(SETTINGS, "utf8").replace(/^\uFEFF/, ""))?.gcp;
    return isObj(g) && typeof g.project === "string" && g.project.trim() ? g : null;
  } catch { return null; }
}

// The conversation's id: its transcript folder (brain/<id>/.system_generated/...), else conversation_id; never a path.
function idOf(event) {
  const m = typeof event.transcript_path === "string" ? event.transcript_path.replace(/\\/g, "/").match(/\/brain\/([^/]+)\/\.system_generated\//) : null;
  if (m && ID.test(m[1])) return m[1];
  return typeof event.conversation_id === "string" && ID.test(event.conversation_id) ? event.conversation_id : null;
}

// A title as one plain line: control, invisible and direction characters to spaces, at most 80 whole characters.
function cleanTitle(v) {
  if (typeof v !== "string") return "";
  const plain = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return [...plain].slice(0, 80).join("").trim();
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
// The C locale: Spaces asks ps for the same start time from Herdr, which may run under another locale.
const ps = (fields, pid) => execFileSync("ps", ["-o", fields, "-p", String(pid)], { encoding: "utf8", timeout: 1000, env: { ...process.env, LC_ALL: "C" } }).trim();
// The agy process this runs under, each with its start time (`ps -o lstart=`, e.g. "Thu Dec 17 10:14:50 2026": Spaces
// compares it, so a reused pid never takes an old title): the parent, and when that parent is a shell (agy ran
// `sh -c "… | …"`, as with --tee) the shell's parent too. No `ps` (Windows): the parent, no start time.
function agyProcs() {
  if (process.platform === "win32") return [{ pid: process.ppid, started: null }];
  try {
    // "<ppid> <weekday> <month> <day> <time> <year> <command>"
    const parts = ps("ppid=,lstart=,comm=", process.ppid).split(/\s+/);
    const procs = [{ pid: process.ppid, started: parts.slice(1, 6).join(" ") || null }];
    const name = parts.slice(6).join(" ").split("/").pop().replace(/^-/, "");
    if (SHELLS.has(name) && /^\d+$/.test(parts[0]) && parts[0] !== "1") procs.push({ pid: Number(parts[0]), started: ps("lstart=", parts[0]) || null });
    return procs;
  } catch { return [{ pid: process.ppid, started: null }]; }
}

// Each agy process's note: its own file, written whole, and only when its title or process changed or it's 10 minutes
// old (Spaces watches this folder: an agy update that changes nothing wakes nothing). The MAX_TERMINALS changed last are kept.
function noteTitle(title, now) {
  mkdirSync(TERMS, { recursive: true });
  for (const { pid, started } of agyProcs()) {
    const file = join(TERMS, `${pid}.json`);
    try {
      const old = JSON.parse(readFileSync(file, "utf8"));
      if (old.title === (title || null) && old.started === started && now - old.seen >= 0 && now - old.seen < 600) continue;
    } catch { /* none yet, or unreadable: write it */ }
    const tmp = join(TERMS, `.${pid}-${process.pid}-${Date.now()}`);
    try { writeFileSync(tmp, JSON.stringify({ title: title || null, seen: now, started })); renameSync(tmp, file); } finally { try { rmSync(tmp, { force: true }); } catch {} }
  }
  const notes = readdirSync(TERMS).filter((n) => /^\d{1,10}\.json$/.test(n))
    .map((n) => { try { return { n, t: statSync(join(TERMS, n)).mtimeMs }; } catch { return null; } }).filter(Boolean)
    .sort((a, b) => b.t - a.t);
  for (const { n } of notes.slice(MAX_TERMINALS)) { try { rmSync(join(TERMS, n), { force: true }); } catch {} }
}

function main(raw) {
  const event = JSON.parse(raw.slice(0, 1 << 20).replace(/^﻿+/, ""));
  if (!isObj(event)) return;
  let prev = {};
  try { prev = JSON.parse(readFileSync(FILE, "utf8")); } catch { prev = {}; }
  const buckets = {};
  if (isObj(event.quota)) {
    for (const [key, b] of Object.entries(event.quota)) {
      if (!/^[\w.-]{1,64}$/.test(key) || !isObj(b) || num(b.remaining_fraction) === null) continue;
      buckets[key] = { remaining_fraction: b.remaining_fraction, reset_time: typeof b.reset_time === "string" ? b.reset_time : null };
    }
  }
  const have = Object.keys(buckets).length > 0;
  const now = Date.now() / 1000;
  const gcp = gcpOf();
  // A plan without quota is still a plan (a quota may just be missing from this one event); the Google Cloud project
  // sign-in sends neither.
  const mode = have || typeof event.plan_tier === "string" ? "quota" : gcp ? "cloud" : "none";
  // Per conversation: when the cloud mode was first seen, when a quota was last seen, and its cloud spans ([first, last]
  // cloud event; `open` while its latest event was cloud), so a switch back to the subscription keeps the earlier
  // cloud turns cloud. The 200 conversations seen last are kept, and each one's last MAX_SPANS spans.
  const sessions = {};
  if (isObj(prev.sessions)) {
    for (const [k, v] of Object.entries(prev.sessions)) {
      if (!ID.test(k) || !isObj(v)) continue;
      const spans = Array.isArray(v.spans) ? v.spans.filter((p) => Array.isArray(p) && num(p[0]) !== null && num(p[1]) !== null).map((p) => [p[0], p[1]]) : [];
      sessions[k] = { cloud_from: num(v.cloud_from), quota_last: num(v.quota_last), seen: num(v.seen) ?? 0, spans, open: v.open === true && spans.length > 0 };
    }
  }
  const id = idOf(event);
  if (id) {
    const s = sessions[id] ?? { cloud_from: null, quota_last: null, seen: now, spans: [], open: false };
    if (mode === "quota") { s.quota_last = now; s.open = false; }
    if (mode === "cloud") {
      if (s.cloud_from == null) s.cloud_from = now;
      if (s.open) s.spans[s.spans.length - 1][1] = now;
      else s.spans.push([now, now]);
      s.open = true;
      s.spans = s.spans.slice(-MAX_SPANS);
    }
    s.seen = now;
    sessions[id] = s;
  }
  // Per agy process: its conversation's title, one line of at most 80 characters, so Spaces can name the agent in its
  // terminal. A failure here never stops the quota cache below.
  try { noteTitle(cleanTitle(event.conversation_title), now); } catch {}
  const kept = Object.entries(sessions).sort((a, b) => b[1].seen - a[1].seen).slice(0, MAX_SESSIONS);
  const out = {
    provider: "antigravity", source: "agy-statusline",
    // The subscription's plan (Starter, Pro, ...), whichever plan is in use now: a Google Cloud event names none, and
    // Quotas still shows the subscription's quota under its name. mode says which one is in use.
    plan: typeof event.plan_tier === "string" ? event.plan_tier.slice(0, 64) : prev.plan ?? null,
    fetched_at_unix: have ? now : num(prev.fetched_at_unix) ?? now,
    buckets: have ? buckets : isObj(prev.buckets) ? prev.buckets : {},
    mode,
    last_event_unix: now,
    // The project's location (prices differ off "global"); kept when gcp leaves settings.json, so this month's cloud
    // spend isn't repriced after switching back to the subscription.
    gcp_location: gcp ? (typeof gcp.location === "string" && gcp.location.length <= 64 ? gcp.location : null)
      : typeof prev.gcp_location === "string" && prev.gcp_location.length <= 64 ? prev.gcp_location : null,
    sessions: Object.fromEntries(kept),
  };
  mkdirSync(DIR, { recursive: true });
  const tmp = join(DIR, `.agy-statusline-${process.pid}-${Date.now()}`);
  try { writeFileSync(tmp, JSON.stringify(out)); renameSync(tmp, FILE); } finally { try { rmSync(tmp, { force: true }); } catch {} }
}

let raw = "";
try { raw = readFileSync(0, "utf8"); main(raw); } catch { /* never break the status line */ }
if (process.argv.includes("--tee")) { try { process.stdout.write(raw); } catch {} }
