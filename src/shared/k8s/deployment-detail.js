// A deployment's detail model from `kubectl get deployment <name> -o json` (pure: no host or Node imports).

// The label selector the way `kubectl get pods -l` reads it: equality rules, then the set-based ones.
function selectorText(sel) {
  const s = sel || {};
  const parts = Object.entries(s.matchLabels || {}).map(([k, v]) => `${k}=${v}`);
  for (const e of s.matchExpressions || []) {
    const values = (e.values || []).join(",");
    if (e.operator === "In") parts.push(`${e.key} in (${values})`);
    else if (e.operator === "NotIn") parts.push(`${e.key} notin (${values})`);
    else if (e.operator === "Exists") parts.push(e.key);
    else if (e.operator === "DoesNotExist") parts.push(`!${e.key}`);
  }
  return parts.join(",");
}

const n = (v) => (typeof v === "number" ? v : 0);

// -> { name, namespace, replicas: { desired, ready, updated, available }, strategy, selector ("" when it has none),
//      images (the main containers'), conditions: [{ type, status, reason, message }], created }
export function deploymentDetail(jsonText) {
  let d;
  try {
    d = JSON.parse(jsonText);
  } catch {
    throw new Error("deployment: not JSON");
  }
  d = d || {};
  const meta = d.metadata || {};
  const spec = d.spec || {};
  const status = d.status || {};
  return {
    name: meta.name || "",
    namespace: meta.namespace || "",
    replicas: { desired: n(spec.replicas), ready: n(status.readyReplicas), updated: n(status.updatedReplicas), available: n(status.availableReplicas) },
    strategy: (spec.strategy && spec.strategy.type) || "",
    selector: selectorText(spec.selector),
    images: (((spec.template || {}).spec || {}).containers || []).map((c) => c.image || ""),
    conditions: (status.conditions || []).map((c) => ({ type: c.type, status: c.status, reason: c.reason || "", message: c.message || "" })),
    created: meta.creationTimestamp || "",
  };
}
