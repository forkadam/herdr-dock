// Parse the pod list jsonpath output and derive kubectl-style status.
export const BAD_STATUS = ["CrashLoopBackOff", "Error", "Failed", "OOMKilled", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError"];
const OK_STATUS = ["Running", "Completed", "Succeeded"];

const num = (s) => (s === "" || s === undefined ? null : Number(s));

function parseContainers(field, policies = []) {
  return field.split(",").filter(Boolean).map((c, i) => {
    const [ready, restarts, waiting, terminated, exitCode, signal, running] = c.split("|");
    return {
      ready: ready === "true",
      restarts: Number(restarts) || 0,
      waiting: waiting || "",
      terminated: terminated || "",
      exitCode: num(exitCode),
      signal: num(signal),
      running: !!running,
      restartable: policies[i] === "Always",
    };
  });
}

export function parsePods(stdout) {
  const pods = [];
  for (const raw of String(stdout || "").replace(/\r/g, "").split("\n")) {
    if (!raw.trim()) continue;
    const f = raw.split("\t");
    if (f.length !== 11) continue;
    const slash = f[4].indexOf("/");
    const ownerKind = slash < 0 ? "" : f[4].slice(0, slash);
    const ownerName = slash < 0 ? "" : f[4].slice(slash + 1);
    const policies = f[10] ? f[10].split(",").slice(0, -1) : [];
    const init = parseContainers(f[7], policies);
    const containers = parseContainers(f[8]);
    const pod = {
      name: f[0], phase: f[1], reason: f[2], deleting: f[3] !== "",
      owner: ownerKind || ownerName ? { kind: ownerKind, name: ownerName } : null,
      node: f[5], created: f[6], init, containers,
      initTotal: policies.length,
      total: f[9].split(" ").filter(Boolean).length + policies.filter((x) => x === "Always").length,
      ready: [...containers, ...init.filter((c) => c.restartable)].filter((c) => c.ready).length,
      restarts: 0,
      status: "",
    };
    const st = podState(pod);
    pod.status = st.status;
    pod.restarts = [...containers, ...init.filter((c) => c.restartable || st.initializing)].reduce((n, c) => n + c.restarts, 0);
    pods.push(pod);
  }
  return pods;
}

const isTerm = (c) => !!c.terminated || c.exitCode !== null;
const termText = (c) => c.terminated || (c.signal ? "Signal:" + c.signal : "ExitCode:" + c.exitCode);

export const podStatus = (pod) => podState(pod).status;

function podState(pod) {
  let initializing = false;
  let reason = pod.reason || pod.phase;
  let stopped = false;
  const init = pod.init || [];
  for (let i = 0; i < init.length; i++) {
    const c = init[i];
    if (isTerm(c) && c.exitCode === 0) continue;
    if (c.restartable && (c.running || c.ready)) continue;
    if (isTerm(c)) reason = "Init:" + termText(c);
    else if (c.waiting && c.waiting !== "PodInitializing") reason = "Init:" + c.waiting;
    else reason = "Init:" + i + "/" + (pod.initTotal ?? init.length);
    stopped = true;
    initializing = true;
    break;
  }
  if (!stopped) {
    let hasRunning = false;
    const cs = pod.containers || [];
    for (let i = cs.length - 1; i >= 0; i--) {
      const c = cs[i];
      if (c.waiting) reason = c.waiting;
      else if (isTerm(c)) reason = termText(c);
      else if (c.ready && c.running) hasRunning = true;
    }
    if (reason === "Completed" && hasRunning) reason = "Running";
  }
  if (pod.deleting && pod.phase !== "Succeeded" && pod.phase !== "Failed") reason = "Terminating";
  return { status: reason, initializing };
}

export const isBad = (status) => BAD_STATUS.includes(status) || (status.startsWith("Init:") && BAD_STATUS.includes(status.slice(5)));

export function isProblem(pod, prevRestarts) {
  const st = pod.status;
  if (!OK_STATUS.includes(st)) return true;
  if (st === "Running" && pod.ready < pod.total) return true;
  return prevRestarts !== undefined && pod.restarts > prevRestarts;
}

export function sortPods(pods, prevByName) {
  const rank = (p) => (isBad(p.status) ? 0 : isProblem(p, prevByName && prevByName.get(p.name)) ? 1 : 2);
  return [...pods].sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function podBadge(pods) {
  const bad = pods.filter((p) => isProblem(p, undefined));
  if (!bad.length) return null;
  return { count: bad.length, tone: bad.some((p) => isBad(p.status)) ? "bad" : "warn" };
}
