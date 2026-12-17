// Antigravity's usage limits (pure; bundled into dock-quotas). The agy CLI hands its state to a status-line command;
// herdr-agy-statusline.mjs keeps the plan and quota buckets in a small cache, read here. Buckets as agy 1.5 names
// them: gemini-5h, gemini-weekly, 3p-5h / 3p-weekly (third-party models; all four always shown), and any other
// (gemini-argon-wtu-weekly, ...), shown once used under its own name.

import { sigOf } from "./claude.js";

// The cache, under the home folder (the writer runs from agy, which doesn't know Herdr's app home).
export const AGY_CACHE_REL = ".gemini/antigravity-cli/statusline-cache/agy-statusline.json";
// One note per agy process (<pid>.json: its conversation's title, seen, started), written by herdr-agy-statusline.mjs.
export const AGY_TERMINALS_REL = ".gemini/antigravity-cli/herdr-dock-terminals";
// The status line reports only while an agy session runs: a reading older than this is marked stale.
export const AGY_STALE_MS = 15 * 60e3;

const HOUR = 3600e3;
const ALWAYS = { "gemini-5h": "five_hour", "gemini-weekly": "weekly" };
// Always shown under agy's own name; the value is the strip's short label.
const NAMED = { "3p-5h": "3p 5h", "3p-weekly": "3p wk" };
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// A bucket's length, from its name, for the pace tick.
const durationOf = (key) => (/5h$/.test(key) ? 5 * HOUR : /weekly$/.test(key) ? 7 * 24 * HOUR : /daily$/.test(key) ? 24 * HOUR : null);

// The badge of a reading while agy bills a Google Cloud project (its spend is an estimate: antigravity-payg.js).
export const CLOUD_PLAN = "Google Cloud · est.";

// The cache's text -> a reading { source, plan, quotaPlan, fetchedMs, stale, windows, mode, location, lastEventMs,
// cloudSeen } or null. mode: the plan in use now ("quota": the subscription, "cloud": a Google Cloud project, "none");
// plan: the group's badge for it; quotaPlan: the subscription's name. windows: the subscription's quota, also while on
// Google Cloud (until each window's reset: nothing refills it then); Quotas adds the estimated spend after them.
// cloudSeen: a conversation was billed to Google Cloud (its spend may still be this month's).
export function parseAgyCache(text, nowMs) {
  let d;
  try { d = JSON.parse(text); } catch { return null; }
  if (!d || d.provider !== "antigravity") return null;
  const mode = typeof d.mode === "string" ? d.mode : "quota";
  const location = typeof d.gcp_location === "string" ? d.gcp_location : null;
  const quotaPlan = typeof d.plan === "string" && d.plan ? d.plan : null;
  const lastEventMs = isNum(d.last_event_unix) ? d.last_event_unix * 1000 : null;
  const cloudSeen = Boolean(d.sessions && typeof d.sessions === "object" && Object.values(d.sessions).some((v) => isNum(v?.cloud_from)));
  const windows = [];
  const buckets = d.buckets && typeof d.buckets === "object" ? d.buckets : {};
  const order = (k) => (k === "gemini-5h" ? 0 : k === "gemini-weekly" ? 1 : NAMED[k] ? 2 : 3);
  for (const key of Object.keys(buckets).sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
    const b = buckets[key];
    if (!isNum(b?.remaining_fraction)) continue;
    const usedPercent = Math.max(0, Math.min(100, (1 - b.remaining_fraction) * 100));
    if (!ALWAYS[key] && !NAMED[key] && usedPercent <= 0) continue; // an unknown bucket not in use stays out
    // A window not running yet (nothing used) comes with a 1970 reset time: no reset time.
    const t = Date.parse(b.reset_time ?? "");
    const resetsMs = t > 0 ? t : null;
    // On Google Cloud the subscription isn't in use: only a window still running (a future reset) has anything to say.
    if (mode === "cloud" && !(resetsMs > nowMs)) continue;
    const w = { kind: ALWAYS[key] ?? "bucket", usedPercent, resetsMs, durationMs: durationOf(key) };
    if (!ALWAYS[key]) Object.assign(w, { label: key, short: NAMED[key] ?? key });
    windows.push(w);
  }
  if (!windows.length && mode !== "cloud" && !cloudSeen) return null;
  const fetchedMs = windows.length && isNum(d.fetched_at_unix) ? d.fetched_at_unix * 1000 : lastEventMs ?? (isNum(d.fetched_at_unix) ? d.fetched_at_unix * 1000 : null);
  if (fetchedMs == null) return null;
  return { source: "agy-statusline", plan: mode === "cloud" ? CLOUD_PLAN : quotaPlan, quotaPlan, fetchedMs, stale: nowMs - fetchedMs > AGY_STALE_MS, windows,
    mode, location, lastEventMs, cloudSeen };
}

// ---- Spaces: an Antigravity agent's name ----

// An Antigravity (agy) agent on this machine (an address with "/" is another machine's).
export const isLocalAgy = (a) => !a.address.includes("/") && (a.app === "antigravity" || a.program?.key === "antigravity");

// A title as one plain line: control, invisible and direction characters to spaces, at most 80 whole characters (the
// writer's rule, applied again: the note is a file anyone could edit).
export function cleanAgyTitle(v) {
  if (typeof v !== "string") return "";
  const plain = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return [...plain].slice(0, 80).join("").trim();
}

// address -> { sig, pid, createdMs, name } for each local agy agent in `list` named by its process's conversation title,
// as herdr-agy-statusline.mjs noted it (AGY_TERMINALS_REL/<pid>.json). The note counts only for the pid hc reports in
// front of the terminal, only when noted after the terminal was made, and, when both sides know it, only for the same
// process start time (a reused pid's old note never names a new agy).
// io.get(address): the parsed `hc get <address> --json`, or null; io.readTerminal(pid): the note's text, or null;
// io.started(pid): that pid's start time as `ps -o lstart=` prints it, or null when unknown. A lookup that throws costs
// only that agent its name.
export async function readAgyNames(list, io, nowMs) {
  const out = new Map();
  for (const a of list.filter(isLocalAgy)) {
    try {
      const info = await io.get(a.address);
      const pid = info?.foreground?.pid;
      const createdMs = info?.created_ms;
      if (!isNum(pid) || !isNum(createdMs)) continue;
      const t = JSON.parse((await io.readTerminal(pid)) ?? "null");
      const name = cleanAgyTitle(t?.title);
      if (!name || !isNum(t.seen)) continue;
      if (t.seen * 1000 < createdMs - 5000 || t.seen * 1000 > nowMs + 60_000) continue;
      if (typeof t.started === "string" && t.started) {
        const now = await io.started(pid);
        if (now && now !== t.started) continue;
      }
      out.set(a.address, { sig: sigOf(a), pid, createdMs, name });
    } catch { /* this agent goes without a name this pass */ }
  }
  return out;
}
