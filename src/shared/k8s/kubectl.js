// kubectl arguments, calls and error kinds for the Kubernetes page. No host or Node imports: io is handed in.
// Every call goes through kubectlArgs, so --context and --request-timeout are always set.
import { timeoutSecondsOf } from "./settings.js";

// Output formats; Tasks 3-4 pin the real templates.
export const PODS_TEMPLATE =
  String.raw`{range .items[*]}{.metadata.name}{"\t"}{.status.phase}{"\t"}{.status.reason}{"\t"}{.metadata.deletionTimestamp}{"\t"}{.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}{"\t"}{.spec.nodeName}{"\t"}{.metadata.creationTimestamp}{"\t"}{range .status.initContainerStatuses[*]}{.ready}|{.restartCount}|{.state.waiting.reason}|{.state.terminated.reason}|{.state.terminated.exitCode}|{.state.terminated.signal}|{.state.running.startedAt},{end}{"\t"}{range .status.containerStatuses[*]}{.ready}|{.restartCount}|{.state.waiting.reason}|{.state.terminated.reason}|{.state.terminated.exitCode}|{.state.terminated.signal}|{.state.running.startedAt},{end}{"\t"}{.spec.containers[*].name}{"\t"}{range .spec.initContainers[*]}{.restartPolicy},{end}{"\n"}{end}`;
export const DEPLOYMENTS_TEMPLATE =
  String.raw`{range .items[*]}{.metadata.name}{"\t"}{.spec.replicas}{"\t"}{.status.readyReplicas}{"\t"}{.status.updatedReplicas}{"\t"}{.status.availableReplicas}{"\t"}{.metadata.creationTimestamp}{"\n"}{end}`;
export const NAMESPACES_TEMPLATE = "{.items[*].metadata.name}";

export function kubectlArgs(cluster, rest, timeoutS) {
  return [
    ...(cluster.kubeconfig ? ["--kubeconfig", cluster.kubeconfig] : []),
    "--context", cluster.context,
    "--request-timeout=" + timeoutS + "s",
    ...rest,
  ];
}

export const contextsArgs = (kubeconfig) => ["config", "get-contexts", "-o", "name", ...(kubeconfig ? ["--kubeconfig", kubeconfig] : [])];

export const podsCall = (ns) => ["get", "pods", "-n", ns, "-o", "jsonpath=" + PODS_TEMPLATE];
export const deploymentsCall = (ns) => ["get", "deployments", "-n", ns, "-o", "jsonpath=" + DEPLOYMENTS_TEMPLATE];
export const namespacesCall = () => ["get", "namespaces", "-o", "jsonpath=" + NAMESPACES_TEMPLATE];
// What Kubernetes allows as the name of a pod, deployment, ReplicaSet, ConfigMap, Secret or container (a DNS
// subdomain). A name comes from the cluster's own answers; one that breaks the rule (a leading "-" would read as a
// flag) never reaches kubectl's arguments: every builder below that takes one refuses it.
export const NAME_OK = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;
const named = (...names) => { for (const n of names) if (!NAME_OK.test(String(n ?? ""))) throw new Error("name"); };
const checked = (names, argv) => { named(...names); return argv; };

// The namespace's events, or one object's (`name`, of `kind`).
export const eventsCall = (ns, name, kind = "Pod") => checked(name ? [name] : [], [
  "get", "events", "-n", ns,
  ...(name ? ["--field-selector", `involvedObject.kind=${kind},involvedObject.name=${name}`] : []),
  "-o", "json",
]);
export const podCall = (ns, name) => checked([name], ["get", "pod", name, "-n", ns, "-o", "json"]);

// Phase 2. The page's only writes are deletePodCall and rolloutRestartCall.
export const logsCall = (ns, pod, container, lines, previous) => checked([pod, container], [
  "logs", pod, "-c", container, "-n", ns, "--tail", String(lines), ...(previous ? ["--previous"] : []),
]);
export const deletePodCall = (ns, name) => checked([name], ["delete", "pod", name, "-n", ns, "--wait=false"]);
export const rsOwnerCall = (ns, rs) => checked([rs], [
  "get", "rs", rs, "-n", ns, "-o", "jsonpath={.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}",
]);
export const rolloutRestartCall = (ns, deployment) => checked([deployment], ["rollout", "restart", "deployment/" + deployment, "-n", ns]);
export const deploymentCall = (ns, name) => checked([name], ["get", "deployment", name, "-n", ns, "-o", "json"]);
export const podsBySelectorCall = (ns, selector) => ["get", "pods", "-n", ns, "-l", selector, "-o", "jsonpath=" + PODS_TEMPLATE];

// Phase 3: ConfigMaps and Secrets, read only. The lists and a Secret's detail print key names, never values. A
// template that fails makes kubectl print the whole object it was given, so none of these can fail on the data: no
// `index`, and base64decode only on a Secret's own value (always base64).
export const CONFIG_LIST_TEMPLATE =
  String.raw`{{range .items}}{{.metadata.name}}{{"\t"}}{{.type}}{{"\t"}}{{range $k, $v := .data}}{{$k}},{{end}}{{range $k, $v := .binaryData}}{{$k}},{{end}}{{"\t"}}{{.metadata.creationTimestamp}}{{"\n"}}{{end}}`;
export const SECRET_KEYS_TEMPLATE =
  String.raw`{{.metadata.name}}{{"\t"}}{{.type}}{{"\t"}}{{.metadata.creationTimestamp}}{{"\t"}}{{range $k, $v := .data}}{{$k}},{{end}}{{"\t"}}{{range .metadata.managedFields}}{{.time}},{{end}}`;
export const KEY_OK = /^[-._a-zA-Z0-9]+$/; // what the API server allows in a key; anything else stays out of a template
export const configMapsCall = (ns) => ["get", "configmaps", "-n", ns, "-o", "go-template=" + CONFIG_LIST_TEMPLATE];
export const secretsCall = (ns) => ["get", "secrets", "-n", ns, "-o", "go-template=" + CONFIG_LIST_TEMPLATE];
// --show-managed-fields: kubectl leaves metadata.managedFields (the write times) out of -o json without it.
export const configMapCall = (ns, name) => checked([name], ["get", "configmap", name, "-n", ns, "-o", "json", "--show-managed-fields"]);
export const secretKeysCall = (ns, name) => checked([name], ["get", "secret", name, "-n", ns, "-o", "go-template=" + SECRET_KEYS_TEMPLATE]);
// One key's value, decoded: "V" then the value, or nothing when the key isn't there (config.js secretValueOf).
export function secretValueCall(ns, name, key) {
  if (!KEY_OK.test(String(key ?? ""))) throw new Error("key");
  named(name);
  return ["get", "secret", name, "-n", ns, "-o", `go-template={{range $k, $v := .data}}{{if eq $k "${key}"}}V{{$v | base64decode}}{{end}}{{end}}`];
}

// Phase 4: editing one key. A secret's value comes with the resourceVersion it was read at, in one reply: the version,
// a newline, then "V", the value and a closing "." when the key is there (config.js secretEditOf). The "." is an end
// mark, so the value's own last newline survives whatever exec trims.
export function secretEditCall(ns, name, key) {
  if (!KEY_OK.test(String(key ?? ""))) throw new Error("key");
  named(name);
  return ["get", "secret", name, "-n", ns, "-o",
    `go-template={{.metadata.resourceVersion}}{{"\\n"}}{{range $k, $v := .data}}{{if eq $k "${key}"}}V{{$v | base64decode}}.{{end}}{{end}}`];
}
// The page's third write: a merge patch read from a file (the value never rides in argv). The file holds the
// resourceVersion the value was read at, so the API server refuses it when the object changed since.
export function patchCall(kind, ns, name, file) {
  if (kind !== "configmap" && kind !== "secret") throw new Error("kind");
  named(name);
  return ["patch", kind, name, "-n", ns, "--type", "merge", "--patch-file", file];
}

// A Herdr terminal's command: kubectl with the cluster's own flags, and no --request-timeout (it would cut `logs -f`).
export const terminalArgv = (settings, cluster, rest) => [
  settings.kubectl, ...(cluster.kubeconfig ? ["--kubeconfig", cluster.kubeconfig] : []), "--context", cluster.context, ...rest,
];
export const followRest = (ns, pod, container, lines) => checked([pod, container], ["logs", "-f", pod, "-c", container, "-n", ns, "--tail", String(lines)]);
// bash when the container has it, else sh. Windows runs a terminal's argv through PowerShell, whose quoting has
// broken such an argument before: plain sh there.
export const shellRest = (ns, pod, container, platform) => checked([pod, container], [
  "exec", "-it", pod, "-c", container, "-n", ns, "--",
  ...(platform === "windows" ? ["sh"] : ["sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"]),
]);

// -> { kind, text }. `failure` is { code, stdout, stderr } from a finished kubectl, or the Error exec rejected with.
// c = { kubectl, context, namespace, kubeconfig, timeoutS, container?, object? } (the last two: what a logs call or a
// write is about, named in its message)
export function classifyError(failure, c) {
  const timeout = { kind: "timeout", text: `cluster didn't answer in ${c.timeoutS} s` };
  if (failure instanceof Error) {
    return /timed? out|ETIMEDOUT|timeout/i.test(failure.message)
      ? timeout
      : { kind: "missing", text: `kubectl not found at ${c.kubectl} (Settings → kubectl path)` };
  }
  const stderr = String(failure?.stderr ?? "");
  const first = stderr.split("\n").map((l) => l.trim()).find(Boolean) || "";
  // Go's wording on Linux and macOS, then on Windows.
  if (/no such file or directory|cannot find the (file|path) specified/i.test(stderr) && c.kubeconfig && stderr.includes(c.kubeconfig)) {
    return { kind: "no-kubeconfig", text: `kubeconfig not found: ${c.kubeconfig}` };
  }
  if (/Unauthorized|getting credentials|exec plugin|You must be logged in/.test(stderr)) {
    return { kind: "unauthorized", text: `${first} — run kubectl --context ${c.context} get ns in a terminal to sign in, then press ⟳` };
  }
  // An immutable ConfigMap or Secret: the API server's validation words it "Forbidden: field is immutable…".
  if (/field is immutable/.test(stderr)) return { kind: "immutable", text: `${c.object ?? "It"} is immutable: its values can't be changed` };
  if (/Forbidden|forbidden:/.test(stderr)) return { kind: "forbidden", text: `no permission: ${first}` };
  if (/namespaces? "[^"]+" not found/.test(stderr)) {
    return { kind: "no-namespace", text: `${c.namespace} doesn't exist on this cluster; pick another` };
  }
  if (/deadline exceeded|Client\.Timeout|i\/o timeout/.test(stderr)) return timeout;
  if (/previous terminated container .* not found/.test(stderr)) return { kind: "no-previous", text: `No previous run of ${c.container ?? "this container"}` };
  if (/is waiting to start|ContainerCreating|PodInitializing/.test(stderr)) {
    // kubectl ends the line with why: "… is waiting to start: ImagePullBackOff".
    const why = (/is waiting to start: *(.+)$/m.exec(stderr)?.[1] ?? "").trim();
    return { kind: "no-logs", text: `${c.container ?? "The container"} hasn't started yet${why ? ` (${why.length > 80 ? why.slice(0, 79) + "…" : why})` : ""}` };
  }
  if (/\(Conflict\)|the object has been modified/.test(stderr)) return { kind: "conflict", text: `${c.object ?? "It"} changed on the cluster since it was read` };
  if (/\(NotFound\)/.test(stderr)) return { kind: "not-found", text: `${c.object ?? "It"} is already gone` };
  return { kind: "other", text: first || `kubectl exit ${failure?.code}` };
}

// io.exec(cmd, args, { timeout }) -> { code, stdout, stderr }, or rejects (timeout / program can't start).
// The timeout is kept within 1 to 120 s (a hand-edited 0 would mean none).
// `about`: { container?, object? } for the error's text.
export async function runKubectl(io, settings, cluster, rest, about = {}) {
  const timeoutS = timeoutSecondsOf(settings);
  const c = {
    kubectl: settings.kubectl, context: cluster.context, namespace: cluster.namespace,
    kubeconfig: cluster.kubeconfig, timeoutS, ...about,
  };
  let r;
  try {
    r = await io.exec(settings.kubectl, kubectlArgs(cluster, rest, timeoutS), { timeout: (timeoutS + 5) * 1000 });
  } catch (e) {
    return { ok: false, error: classifyError(e instanceof Error ? e : new Error(String(e)), c) };
  }
  if (!r) return { ok: false, error: { kind: "other", text: "kubectl gave no result" } };
  if (r.code === 0) return { ok: true, stdout: r.stdout };
  return { ok: false, error: classifyError(r, c) };
}
