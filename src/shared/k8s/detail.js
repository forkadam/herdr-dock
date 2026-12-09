// Parse `kubectl get pod <name> -o json` text into a detail model.
export function podDetail(jsonText) {
  let p;
  try {
    p = JSON.parse(jsonText);
  } catch {
    throw new Error("pod: not JSON");
  }
  p = p || {};
  const meta = p.metadata || {};
  const spec = p.spec || {};
  const status = p.status || {};
  const o = Array.isArray(meta.ownerReferences) ? meta.ownerReferences[0] : null;
  const statuses = new Map((status.containerStatuses || []).map((s) => [s.name, s]));
  const containers = (spec.containers || []).map((c) => {
    const s = statuses.get(c.name);
    const st = (s && s.state) || {};
    const key = ["running", "waiting", "terminated"].find((k) => st[k]);
    const term = s && s.lastState && s.lastState.terminated;
    return {
      name: c.name,
      image: c.image || "",
      state: key || "unknown",
      reason: (key && st[key].reason) || "",
      ready: !!(s && s.ready),
      restarts: (s && s.restartCount) || 0,
      lastTermination: term ? { reason: term.reason || "", exitCode: term.exitCode } : null,
    };
  });
  return {
    name: meta.name || "",
    namespace: meta.namespace || "",
    owner: o ? { kind: o.kind, name: o.name } : null,
    node: spec.nodeName || "",
    ip: status.podIP || "",
    qos: status.qosClass || "",
    started: status.startTime || "",
    conditions: (status.conditions || []).map((c) => ({ type: c.type, status: c.status, reason: c.reason || "" })),
    containers,
  };
}
