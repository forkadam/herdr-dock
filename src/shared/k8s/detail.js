// One container of the spec joined with its status (by name). kind: "init" | "sidecar" (an init container with
// restartPolicy Always, a native sidecar) | "main".
function containerModel(c, statuses, kind) {
  const s = statuses.get(c.name);
  const st = (s && s.state) || {};
  const key = ["running", "waiting", "terminated"].find((k) => st[k]);
  const term = s && s.lastState && s.lastState.terminated;
  return {
    name: c.name,
    kind,
    image: c.image || "",
    state: key || "unknown",
    reason: (key && st[key].reason) || "",
    ready: !!(s && s.ready),
    restarts: (s && s.restartCount) || 0,
    lastTermination: term ? { reason: term.reason || "", exitCode: term.exitCode } : null,
  };
}

const byName = (list) => new Map((list || []).map((s) => [s.name, s]));

// Parse `kubectl get pod <name> -o json` text into a detail model. Containers: init and sidecar ones first (spec
// order), then the main ones.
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
  const initStatuses = byName(status.initContainerStatuses);
  const statuses = byName(status.containerStatuses);
  const containers = [
    ...(spec.initContainers || []).map((c) => containerModel(c, initStatuses, c.restartPolicy === "Always" ? "sidecar" : "init")),
    ...(spec.containers || []).map((c) => containerModel(c, statuses, "main")),
  ];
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
