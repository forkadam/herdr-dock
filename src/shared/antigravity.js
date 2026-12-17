// Antigravity's usage limits (pure; bundled into dock-quotas). The agy CLI hands its state to a status-line command;
// herdr-agy-statusline.mjs keeps the plan and quota buckets in a small cache, read here. Buckets as agy 1.5 names
// them: gemini-5h, gemini-weekly, 3p-5h / 3p-weekly (third-party models; all four always shown), and any other
// (gemini-argon-wtu-weekly, ...), shown once used under its own name.

// The cache, under the home folder (the writer runs from agy, which doesn't know Herdr's app home).
export const AGY_CACHE_REL = ".gemini/antigravity-cli/statusline-cache/agy-statusline.json";
// The status line reports only while an agy session runs: a reading older than this is marked stale.
export const AGY_STALE_MS = 15 * 60e3;

const HOUR = 3600e3;
const ALWAYS = { "gemini-5h": "five_hour", "gemini-weekly": "weekly" };
// Always shown under agy's own name; the value is the strip's short label.
const NAMED = { "3p-5h": "3p 5h", "3p-weekly": "3p wk" };
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// A bucket's length, from its name, for the pace tick.
const durationOf = (key) => (/5h$/.test(key) ? 5 * HOUR : /weekly$/.test(key) ? 7 * 24 * HOUR : /daily$/.test(key) ? 24 * HOUR : null);

// The cache's text -> a reading ({ source, plan, fetchedMs, stale, windows, mode, location }) or null. In mode "cloud"
// (agy billed to a Google Cloud project: no quota) the old quota buckets are left out and the reading has no windows:
// Quotas fills in the estimated spend (antigravity-payg.js).
export function parseAgyCache(text, nowMs) {
  let d;
  try { d = JSON.parse(text); } catch { return null; }
  if (!d || d.provider !== "antigravity") return null;
  const location = typeof d.gcp_location === "string" ? d.gcp_location : null;
  if (d.mode === "cloud" && isNum(d.last_event_unix)) {
    const fetchedMs = d.last_event_unix * 1000;
    return { source: "agy-statusline", plan: typeof d.plan === "string" && d.plan ? d.plan : null, fetchedMs, stale: nowMs - fetchedMs > AGY_STALE_MS, windows: [], mode: "cloud", location };
  }
  if (!isNum(d.fetched_at_unix) || typeof d.buckets !== "object" || !d.buckets) return null;
  const windows = [];
  const order = (k) => (k === "gemini-5h" ? 0 : k === "gemini-weekly" ? 1 : NAMED[k] ? 2 : 3);
  for (const key of Object.keys(d.buckets).sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
    const b = d.buckets[key];
    if (!isNum(b?.remaining_fraction)) continue;
    const usedPercent = Math.max(0, Math.min(100, (1 - b.remaining_fraction) * 100));
    if (!ALWAYS[key] && !NAMED[key] && usedPercent <= 0) continue; // an unknown bucket not in use stays out
    // A window not running yet (nothing used) comes with a 1970 reset time: no reset time.
    const t = Date.parse(b.reset_time ?? "");
    const w = { kind: ALWAYS[key] ?? "bucket", usedPercent, resetsMs: t > 0 ? t : null, durationMs: durationOf(key) };
    if (!ALWAYS[key]) Object.assign(w, { label: key, short: NAMED[key] ?? key });
    windows.push(w);
  }
  if (!windows.length) return null;
  const fetchedMs = d.fetched_at_unix * 1000;
  return { source: "agy-statusline", plan: typeof d.plan === "string" && d.plan ? d.plan : null, fetchedMs, stale: nowMs - fetchedMs > AGY_STALE_MS, windows,
    mode: typeof d.mode === "string" ? d.mode : "quota", location };
}
