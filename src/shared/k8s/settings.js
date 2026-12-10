// Kubernetes page settings file and checks (pure: no host or Node imports, so the Herdr mod and a Node CLI can both bundle it).
import { slashPath } from "../path.js";

export const K8S_DEFAULTS = {
  v: 1,
  clusters: [],
  refreshSeconds: 10,
  checkHidden: true,
  logLines: 200,
  timeoutSeconds: 15,
  kubectl: "kubectl",
};

export function k8sPaths(appHome) {
  const dir = slashPath(appHome) + "/herdr-dock";
  return { dir, settingsPath: dir + "/k8s.json" };
}

const kindOf = (v) => (Array.isArray(v) ? "array" : typeof v);

export function parseK8sSettings(text) {
  const defaults = () => ({ ...K8S_DEFAULTS, clusters: [] });
  const fail = (error) => ({ ok: false, error, settings: defaults() });
  const src = String(text ?? "").replace(/^﻿/, "");
  if (src.trim() === "") return { ok: true, settings: defaults() };
  let data;
  try {
    data = JSON.parse(src);
  } catch (e) {
    return fail(`k8s.json is not valid JSON: ${e.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return fail("k8s.json must be a JSON object");
  for (const key of Object.keys(K8S_DEFAULTS)) {
    if (key in data && kindOf(data[key]) !== kindOf(K8S_DEFAULTS[key])) {
      return fail(`${key} must be a ${kindOf(K8S_DEFAULTS[key])}`);
    }
  }
  return { ok: true, settings: { ...defaults(), ...data } };
}

export function formatK8sSettings(settings) {
  return JSON.stringify(settings, null, 2) + "\n";
}

// -> the first problem, or null when the settings can be saved
export function checkK8sSettings(settings) {
  const refresh = settings.refreshSeconds;
  if (!Number.isFinite(refresh) || refresh < 3) return "Refresh must be at least 3 seconds";
  const timeout = settings.timeoutSeconds;
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 120) return "Timeout must be between 1 and 120 seconds";
  const lines = settings.logLines;
  if (!Number.isFinite(lines) || lines < 10 || lines > 5000) return "Log lines must be 10 to 5000";
  const seen = new Set();
  const clusters = Array.isArray(settings.clusters) ? settings.clusters : [];
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i] ?? {};
    for (const key of ["name", "context", "namespace"]) {
      if (String(c[key] ?? "").trim() === "") return `Cluster ${i + 1} needs a ${key}`;
    }
    const name = String(c.name).trim();
    if (seen.has(name)) return `Cluster ${i + 1} has the same name as an earlier cluster`;
    seen.add(name);
  }
  return null;
}

// A hand-edited k8s.json isn't checked on load, so its numbers are kept in Save's bounds (checkK8sSettings) where
// they are used: refresh at least 3 s, timeout 1 to 120 s, log lines 10 to 5000; a missing one is the default.
const numberOr = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
export const refreshSecondsOf = (s) => Math.max(3, numberOr(s?.refreshSeconds, K8S_DEFAULTS.refreshSeconds));
export const logLinesOf = (s) => Math.min(5000, Math.max(10, Math.floor(numberOr(s?.logLines, K8S_DEFAULTS.logLines))));
export const timeoutSecondsOf = (s) => Math.min(120, Math.max(1, numberOr(s?.timeoutSeconds, K8S_DEFAULTS.timeoutSeconds)));

// -> "c<n>", n one more than the highest "c<n>" there (c1 when none): an id is never reused while a higher one is
// there, so the namespace remembered for an id (main.js) doesn't carry over to another cluster.
export function newClusterId(clusters) {
  let max = 0;
  for (const c of clusters ?? []) {
    const m = /^c(\d+)$/.exec(String(c?.id ?? ""));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `c${max + 1}`;
}
