import { deploymentProblem } from "./deployments.js";
import { isRecentWarning } from "./events.js";

// Overview counts and the filters its tiles apply to the pod list.
const FILTERS = {
  Running: (p) => p.phase === "Running",
  Pending: (p) => p.phase === "Pending",
  Failed: (p) => p.phase === "Failed",
  Succeeded: (p) => p.phase === "Succeeded",
  notReady: (p) => p.phase === "Running" && p.ready < p.total,
  crashLooping: (p) => p.status === "CrashLoopBackOff",
};

export const podFilter = (key) => FILTERS[key] || (() => false);

export function overviewModel(pods, deployments, events, nowMs) {
  const counts = {};
  for (const k of Object.keys(FILTERS)) counts[k] = pods.filter(FILTERS[k]).length;
  return {
    counts,
    deploymentsBehind: deployments.filter(deploymentProblem).length,
    warnings: events.filter((e) => isRecentWarning(e, nowMs)).sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 5),
  };
}
