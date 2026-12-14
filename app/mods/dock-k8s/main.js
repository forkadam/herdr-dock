// src/mods/dock-k8s/main.js
import { View, div as div11 } from "gpui-kit";
import { h_flex as h_flex10, v_flex as v_flex11, InputState, ScrollHandle } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, pickFiles, readTextFile, run, setShared as setShared2, theme, window, writeTextFile } from "herdr";

// src/mods/_page.js
import { setShared, shared } from "herdr";

// src/shared/panel.js
var PAGE_KEY = "dock.page.active";

// src/mods/_page.js
function showTerminal() {
  if ((shared(PAGE_KEY) ?? null) !== null) setShared(PAGE_KEY, null);
}
var pageShown = (myMod) => shared(PAGE_KEY) === myMod;

// src/shared/path.js
function slashPath(p) {
  let s = String(p).replace(/\\/g, "/");
  s = s.replace(/^([a-zA-Z]):/, (_, d) => d.toUpperCase() + ":");
  if (s.length > 1 && !/^[A-Z]:\/$/.test(s)) s = s.replace(/\/+$/, "");
  if (/^[A-Z]:$/.test(s)) s += "/";
  return s === "" ? "/" : s;
}

// src/shared/platform.js
function openUrlCommand(platform, url) {
  if (platform === "windows") return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
  if (platform === "macos") return { command: "open", args: [url] };
  return { command: "xdg-open", args: [url] };
}

// src/shared/k8s/settings.js
var K8S_DEFAULTS = {
  v: 1,
  clusters: [],
  refreshSeconds: 10,
  checkHidden: true,
  logLines: 200,
  timeoutSeconds: 15,
  kubectl: "kubectl"
};
function k8sPaths(appHome2) {
  const dir = slashPath(appHome2) + "/herdr-dock";
  return { dir, settingsPath: dir + "/k8s.json" };
}
var kindOf = (v) => Array.isArray(v) ? "array" : typeof v;
function parseK8sSettings(text) {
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
function formatK8sSettings(settings) {
  return JSON.stringify(settings, null, 2) + "\n";
}
function checkK8sSettings(settings) {
  const refresh = settings.refreshSeconds;
  if (!Number.isFinite(refresh) || refresh < 3) return "Refresh must be at least 3 seconds";
  const timeout = settings.timeoutSeconds;
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 120) return "Timeout must be between 1 and 120 seconds";
  const lines = settings.logLines;
  if (!Number.isFinite(lines) || lines < 10 || lines > 5e3) return "Log lines must be 10 to 5000";
  const seen = /* @__PURE__ */ new Set();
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
var numberOr = (v, d) => typeof v === "number" && Number.isFinite(v) ? v : d;
var refreshSecondsOf = (s) => Math.max(3, numberOr(s?.refreshSeconds, K8S_DEFAULTS.refreshSeconds));
var logLinesOf = (s) => Math.min(5e3, Math.max(10, Math.floor(numberOr(s?.logLines, K8S_DEFAULTS.logLines))));
var timeoutSecondsOf = (s) => Math.min(120, Math.max(1, numberOr(s?.timeoutSeconds, K8S_DEFAULTS.timeoutSeconds)));
function newClusterId(clusters) {
  let max = 0;
  for (const c of clusters ?? []) {
    const m = /^c(\d+)$/.exec(String(c?.id ?? ""));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `c${max + 1}`;
}

// src/shared/notes/listing.js
var NODE_LIST = [
  "const fs=require('fs'),path=require('path');",
  "const dir=process.argv[1];",
  "try{",
  "const files=[];",
  "for(const e of fs.readdirSync(dir,{withFileTypes:true})){",
  "if(!/\\.md$/i.test(e.name))continue;",
  "const p=path.join(dir,e.name);",
  "try{",
  "const st=fs.statSync(p);if(!st.isFile())continue;",
  "const fd=fs.openSync(p,'r');let head='';",
  "try{const buf=Buffer.alloc(16384);const n=fs.readSync(fd,buf,0,buf.length,0);",
  "const m=/^---\\r?\\n(?:[\\s\\S]*?\\r?\\n)?---(?:\\r?\\n|$)/.exec(buf.toString('utf8',0,n).replace(/^\\uFEFF/,''));",
  "head=m?Array.from(m[0]).slice(0,4096).join(''):''}finally{fs.closeSync(fd)}",
  "files.push({name:e.name,mtimeMs:st.mtimeMs,size:st.size,head});",
  "}catch{}",
  "}",
  "console.log(JSON.stringify({ok:true,files}));",
  "}catch(e){",
  "console.log(JSON.stringify(e&&e.code==='ENOENT'?{ok:false,missing:true}:{ok:false,missing:false,error:String(e&&e.message||e)}));",
  "}"
].join("");

// src/shared/notes/store.js
var NODE_MKDIR = "const fs=require('fs');fs.mkdirSync(process.argv[1],{recursive:true})";
var NODE_TRASH = [
  "const fs=require('fs'),path=require('path');",
  "const out=(o)=>console.log(JSON.stringify(o));",
  "try{",
  "const vault=path.resolve(process.argv[1]),src=path.resolve(process.argv[2]);",
  "const rel=path.relative(vault,src);",
  "if(rel===''||rel.startsWith('..')||path.isAbsolute(rel)){out({ok:false,error:'That note is outside the vault'});process.exit(0)}",
  "if(!fs.existsSync(src)){out({ok:false,error:'That note is already gone',missing:true});process.exit(0)}",
  "const dir=path.join(vault,'.trash');fs.mkdirSync(dir,{recursive:true});",
  "const base=path.basename(src),m=/^(.*?)(\\.md)?$/i.exec(base);",
  "let to=path.join(dir,base);",
  "for(let i=2;fs.existsSync(to);i++)to=path.join(dir,m[1]+' '+i+(m[2]||''));",
  "fs.renameSync(src,to);out({ok:true,to});",
  "}catch(e){out({ok:false,error:String(e&&e.message||e)})}"
].join("");
var msg = (e) => String(e?.message ?? e);
var parentOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
function isStale(e, path) {
  let text = msg(e);
  const p = String(path ?? "");
  for (const x of [p, parentOf(p)]) {
    if (x === "") continue;
    text = text.split(x).join("").split(x.replace(/\//g, "\\")).join("");
  }
  return /stale/i.test(text);
}
async function ensureFolder(io, dir) {
  try {
    const r = await io.exec("node", ["-e", NODE_MKDIR, dir]);
    return r.code === 0 ? null : (r.stderr || `node exit ${r.code}`).trim();
  } catch (e) {
    return `couldn't run node: ${msg(e)}`;
  }
}

// src/shared/k8s/store.js
var msg2 = (e) => String(e?.message ?? e);
async function loadK8sSettings(io) {
  const settingsText = await io.readTextFile(k8sPaths(io.appHome).settingsPath).catch(() => null);
  const parsed = parseK8sSettings(settingsText);
  return {
    settings: parsed.settings,
    settingsText,
    problem: parsed.ok ? null : `herdr-dock/k8s.json: ${parsed.error}; the page works from the defaults`
  };
}
async function saveK8sSettings(io, settings, expectedText) {
  const problem = checkK8sSettings(settings);
  if (problem) return { ok: false, error: problem };
  if (typeof expectedText === "string" && !parseK8sSettings(expectedText).ok) {
    return { ok: false, error: "k8s.json isn't valid JSON; fix it first" };
  }
  const paths = k8sPaths(io.appHome);
  const err = await ensureFolder(io, paths.dir);
  if (err) return { ok: false, error: `couldn't create ${paths.dir}: ${err}` };
  const text = formatK8sSettings(settings);
  try {
    await io.writeTextFile(paths.settingsPath, text, expectedText ?? null);
    return { ok: true, text };
  } catch (e) {
    if (isStale(e, paths.settingsPath)) return { ok: false, stale: true, error: "k8s.json changed on disk meanwhile; reopen Settings and save again" };
    return { ok: false, error: `couldn't save: ${msg2(e)}` };
  }
}

// src/shared/k8s/kubectl.js
var PODS_TEMPLATE = String.raw`{range .items[*]}{.metadata.name}{"\t"}{.status.phase}{"\t"}{.status.reason}{"\t"}{.metadata.deletionTimestamp}{"\t"}{.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}{"\t"}{.spec.nodeName}{"\t"}{.metadata.creationTimestamp}{"\t"}{range .status.initContainerStatuses[*]}{.ready}|{.restartCount}|{.state.waiting.reason}|{.state.terminated.reason}|{.state.terminated.exitCode}|{.state.terminated.signal}|{.state.running.startedAt},{end}{"\t"}{range .status.containerStatuses[*]}{.ready}|{.restartCount}|{.state.waiting.reason}|{.state.terminated.reason}|{.state.terminated.exitCode}|{.state.terminated.signal}|{.state.running.startedAt},{end}{"\t"}{.spec.containers[*].name}{"\t"}{range .spec.initContainers[*]}{.restartPolicy},{end}{"\n"}{end}`;
var DEPLOYMENTS_TEMPLATE = String.raw`{range .items[*]}{.metadata.name}{"\t"}{.spec.replicas}{"\t"}{.status.readyReplicas}{"\t"}{.status.updatedReplicas}{"\t"}{.status.availableReplicas}{"\t"}{.metadata.creationTimestamp}{"\n"}{end}`;
var NAMESPACES_TEMPLATE = "{.items[*].metadata.name}";
function kubectlArgs(cluster, rest, timeoutS) {
  return [
    ...cluster.kubeconfig ? ["--kubeconfig", cluster.kubeconfig] : [],
    "--context",
    cluster.context,
    "--request-timeout=" + timeoutS + "s",
    ...rest
  ];
}
var contextsArgs = (kubeconfig) => ["config", "get-contexts", "-o", "name", ...kubeconfig ? ["--kubeconfig", kubeconfig] : []];
var podsCall = (ns) => ["get", "pods", "-n", ns, "-o", "jsonpath=" + PODS_TEMPLATE];
var deploymentsCall = (ns) => ["get", "deployments", "-n", ns, "-o", "jsonpath=" + DEPLOYMENTS_TEMPLATE];
var namespacesCall = () => ["get", "namespaces", "-o", "jsonpath=" + NAMESPACES_TEMPLATE];
var NAME_OK = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;
var named = (...names) => {
  for (const n3 of names) if (!NAME_OK.test(String(n3 ?? ""))) throw new Error("name");
};
var checked = (names, argv) => {
  named(...names);
  return argv;
};
var eventsCall = (ns, name, kind = "Pod") => checked(name ? [name] : [], [
  "get",
  "events",
  "-n",
  ns,
  ...name ? ["--field-selector", `involvedObject.kind=${kind},involvedObject.name=${name}`] : [],
  "-o",
  "json"
]);
var podCall = (ns, name) => checked([name], ["get", "pod", name, "-n", ns, "-o", "json"]);
var logsCall = (ns, pod, container2, lines, previous) => checked([pod, container2], [
  "logs",
  pod,
  "-c",
  container2,
  "-n",
  ns,
  "--tail",
  String(lines),
  ...previous ? ["--previous"] : []
]);
var deletePodCall = (ns, name) => checked([name], ["delete", "pod", name, "-n", ns, "--wait=false"]);
var rsOwnerCall = (ns, rs) => checked([rs], [
  "get",
  "rs",
  rs,
  "-n",
  ns,
  "-o",
  "jsonpath={.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}"
]);
var rolloutRestartCall = (ns, deployment) => checked([deployment], ["rollout", "restart", "deployment/" + deployment, "-n", ns]);
var deploymentCall = (ns, name) => checked([name], ["get", "deployment", name, "-n", ns, "-o", "json"]);
var podsBySelectorCall = (ns, selector) => ["get", "pods", "-n", ns, "-l", selector, "-o", "jsonpath=" + PODS_TEMPLATE];
var CONFIG_LIST_TEMPLATE = String.raw`{{range .items}}{{.metadata.name}}{{"\t"}}{{.type}}{{"\t"}}{{range $k, $v := .data}}{{$k}},{{end}}{{range $k, $v := .binaryData}}{{$k}},{{end}}{{"\t"}}{{.metadata.creationTimestamp}}{{"\n"}}{{end}}`;
var SECRET_KEYS_TEMPLATE = String.raw`{{.metadata.name}}{{"\t"}}{{.type}}{{"\t"}}{{.metadata.creationTimestamp}}{{"\t"}}{{range $k, $v := .data}}{{$k}},{{end}}{{"\t"}}{{range .metadata.managedFields}}{{.time}},{{end}}`;
var KEY_OK = /^[-._a-zA-Z0-9]+$/;
var configMapsCall = (ns) => ["get", "configmaps", "-n", ns, "-o", "go-template=" + CONFIG_LIST_TEMPLATE];
var secretsCall = (ns) => ["get", "secrets", "-n", ns, "-o", "go-template=" + CONFIG_LIST_TEMPLATE];
var configMapCall = (ns, name) => checked([name], ["get", "configmap", name, "-n", ns, "-o", "json", "--show-managed-fields"]);
var secretKeysCall = (ns, name) => checked([name], ["get", "secret", name, "-n", ns, "-o", "go-template=" + SECRET_KEYS_TEMPLATE]);
function secretValueCall(ns, name, key) {
  if (!KEY_OK.test(String(key ?? ""))) throw new Error("key");
  named(name);
  return ["get", "secret", name, "-n", ns, "-o", `go-template={{range $k, $v := .data}}{{if eq $k "${key}"}}V{{$v | base64decode}}{{end}}{{end}}`];
}
function secretEditCall(ns, name, key) {
  if (!KEY_OK.test(String(key ?? ""))) throw new Error("key");
  named(name);
  return [
    "get",
    "secret",
    name,
    "-n",
    ns,
    "-o",
    `go-template={{.metadata.resourceVersion}}{{"\\n"}}{{range $k, $v := .data}}{{if eq $k "${key}"}}V{{$v | base64decode}}.{{end}}{{end}}`
  ];
}
function patchCall(kind, ns, name, file) {
  if (kind !== "configmap" && kind !== "secret") throw new Error("kind");
  named(name);
  return ["patch", kind, name, "-n", ns, "--type", "merge", "--patch-file", file];
}
var terminalArgv = (settings, cluster, rest) => [
  settings.kubectl,
  ...cluster.kubeconfig ? ["--kubeconfig", cluster.kubeconfig] : [],
  "--context",
  cluster.context,
  ...rest
];
var followRest = (ns, pod, container2, lines) => checked([pod, container2], ["logs", "-f", pod, "-c", container2, "-n", ns, "--tail", String(lines)]);
var shellRest = (ns, pod, container2, platform) => checked([pod, container2], [
  "exec",
  "-it",
  pod,
  "-c",
  container2,
  "-n",
  ns,
  "--",
  ...platform === "windows" ? ["sh"] : ["sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"]
]);
function classifyError(failure, c) {
  const timeout = { kind: "timeout", text: `cluster didn't answer in ${c.timeoutS} s` };
  if (failure instanceof Error) {
    return /timed? out|ETIMEDOUT|timeout/i.test(failure.message) ? timeout : { kind: "missing", text: `kubectl not found at ${c.kubectl} (Settings \u2192 kubectl path)` };
  }
  const stderr = String(failure?.stderr ?? "");
  const first = stderr.split("\n").map((l) => l.trim()).find(Boolean) || "";
  if (/no such file or directory|cannot find the (file|path) specified/i.test(stderr) && c.kubeconfig && stderr.includes(c.kubeconfig)) {
    return { kind: "no-kubeconfig", text: `kubeconfig not found: ${c.kubeconfig}` };
  }
  if (/Unauthorized|getting credentials|exec plugin|You must be logged in/.test(stderr)) {
    return { kind: "unauthorized", text: `${first} \u2014 run kubectl --context ${c.context} get ns in a terminal to sign in, then press \u27F3` };
  }
  if (/field is immutable/.test(stderr)) return { kind: "immutable", text: `${c.object ?? "It"} is immutable: its values can't be changed` };
  if (/Forbidden|forbidden:/.test(stderr)) return { kind: "forbidden", text: `no permission: ${first}` };
  if (/namespaces? "[^"]+" not found/.test(stderr)) {
    return { kind: "no-namespace", text: `${c.namespace} doesn't exist on this cluster; pick another` };
  }
  if (/deadline exceeded|Client\.Timeout|i\/o timeout/.test(stderr)) return timeout;
  if (/previous terminated container .* not found/.test(stderr)) return { kind: "no-previous", text: `No previous run of ${c.container ?? "this container"}` };
  if (/is waiting to start|ContainerCreating|PodInitializing/.test(stderr)) {
    const why = (/is waiting to start: *(.+)$/m.exec(stderr)?.[1] ?? "").trim();
    return { kind: "no-logs", text: `${c.container ?? "The container"} hasn't started yet${why ? ` (${why.length > 80 ? why.slice(0, 79) + "\u2026" : why})` : ""}` };
  }
  if (/\(Conflict\)|the object has been modified/.test(stderr)) return { kind: "conflict", text: `${c.object ?? "It"} changed on the cluster since it was read` };
  if (/\(NotFound\)/.test(stderr)) return { kind: "not-found", text: `${c.object ?? "It"} is already gone` };
  return { kind: "other", text: first || `kubectl exit ${failure?.code}` };
}
async function runKubectl(io, settings, cluster, rest, about = {}) {
  const timeoutS = timeoutSecondsOf(settings);
  const c = {
    kubectl: settings.kubectl,
    context: cluster.context,
    namespace: cluster.namespace,
    kubeconfig: cluster.kubeconfig,
    timeoutS,
    ...about
  };
  let r;
  try {
    r = await io.exec(settings.kubectl, kubectlArgs(cluster, rest, timeoutS), { timeout: (timeoutS + 5) * 1e3 });
  } catch (e) {
    return { ok: false, error: classifyError(e instanceof Error ? e : new Error(String(e)), c) };
  }
  if (!r) return { ok: false, error: { kind: "other", text: "kubectl gave no result" } };
  if (r.code === 0) return { ok: true, stdout: r.stdout };
  return { ok: false, error: classifyError(r, c) };
}

// src/shared/k8s/deployments.js
var n = (s) => Number(s) || 0;
var deploymentProblem = (d) => d.ready < d.desired;
function parseDeployments(stdout) {
  const out = [];
  for (const raw of String(stdout || "").replace(/\r/g, "").split("\n")) {
    if (!raw.trim()) continue;
    const f = raw.split("	");
    if (f.length < 6) continue;
    out.push({ name: f[0], desired: n(f[1]), ready: n(f[2]), updated: n(f[3]), available: n(f[4]), created: f[5] });
  }
  return out.sort((a, b) => Number(deploymentProblem(b)) - Number(deploymentProblem(a)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
var parseNamespaces = (stdout) => String(stdout || "").split(/\s+/).filter(Boolean).sort();

// src/shared/k8s/pods.js
var BAD_STATUS = ["CrashLoopBackOff", "Error", "Failed", "OOMKilled", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError"];
var OK_STATUS = ["Running", "Completed", "Succeeded"];
var num = (s) => s === "" || s === void 0 ? null : Number(s);
function parseContainers(field3, policies = []) {
  return field3.split(",").filter(Boolean).map((c, i) => {
    const [ready, restarts, waiting, terminated, exitCode, signal, running] = c.split("|");
    return {
      ready: ready === "true",
      restarts: Number(restarts) || 0,
      waiting: waiting || "",
      terminated: terminated || "",
      exitCode: num(exitCode),
      signal: num(signal),
      running: !!running,
      restartable: policies[i] === "Always"
    };
  });
}
function parsePods(stdout) {
  const pods = [];
  for (const raw of String(stdout || "").replace(/\r/g, "").split("\n")) {
    if (!raw.trim()) continue;
    const f = raw.split("	");
    if (f.length !== 11) continue;
    const slash = f[4].indexOf("/");
    const ownerKind = slash < 0 ? "" : f[4].slice(0, slash);
    const ownerName = slash < 0 ? "" : f[4].slice(slash + 1);
    const policies = f[10] ? f[10].split(",").slice(0, -1) : [];
    const init = parseContainers(f[7], policies);
    const containers = parseContainers(f[8]);
    const pod = {
      name: f[0],
      phase: f[1],
      reason: f[2],
      deleting: f[3] !== "",
      owner: ownerKind || ownerName ? { kind: ownerKind, name: ownerName } : null,
      node: f[5],
      created: f[6],
      init,
      containers,
      initTotal: policies.length,
      total: f[9].split(" ").filter(Boolean).length + policies.filter((x) => x === "Always").length,
      ready: [...containers, ...init.filter((c) => c.restartable)].filter((c) => c.ready).length,
      restarts: 0,
      status: ""
    };
    const st = podState(pod);
    pod.status = st.status;
    pod.restarts = [...containers, ...init.filter((c) => c.restartable || st.initializing)].reduce((n3, c) => n3 + c.restarts, 0);
    pods.push(pod);
  }
  return pods;
}
var isTerm = (c) => !!c.terminated || c.exitCode !== null;
var termText = (c) => c.terminated || (c.signal ? "Signal:" + c.signal : "ExitCode:" + c.exitCode);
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
var isBad = (status) => BAD_STATUS.includes(status) || status.startsWith("Init:") && BAD_STATUS.includes(status.slice(5));
function isProblem(pod, prevRestarts) {
  const st = pod.status;
  if (!OK_STATUS.includes(st)) return true;
  if (st === "Running" && pod.ready < pod.total) return true;
  return prevRestarts !== void 0 && pod.restarts > prevRestarts;
}
function sortPods(pods, prevByName) {
  const rank = (p) => isBad(p.status) ? 0 : isProblem(p, prevByName && prevByName.get(p.name)) ? 1 : 2;
  return [...pods].sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
function podBadge(pods) {
  const bad2 = pods.filter((p) => isProblem(p, void 0));
  if (!bad2.length) return null;
  return { count: bad2.length, tone: bad2.some((p) => isBad(p.status)) ? "bad" : "warn" };
}

// src/shared/k8s/events.js
var ms = (s) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
};
function parseEvents(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error("events: not JSON");
  }
  const items = data && Array.isArray(data.items) ? data.items : [];
  const events = items.map((e) => {
    const kind = e.involvedObject && e.involvedObject.kind || "";
    const name = e.involvedObject && e.involvedObject.name || "";
    const time = e.series && e.series.lastObservedTime || e.lastTimestamp || e.eventTime || e.metadata && e.metadata.creationTimestamp;
    return {
      type: e.type || "",
      reason: e.reason || "",
      kind,
      name,
      object: kind + "/" + name,
      message: e.message || "",
      count: e.series && e.series.count || e.count || 1,
      lastSeen: ms(time)
    };
  });
  return events.sort((a, b) => Number(b.type === "Warning") - Number(a.type === "Warning") || b.lastSeen - a.lastSeen);
}
var WARNING_WINDOW_MS = 36e5;
var isRecentWarning = (e, nowMs) => e.type === "Warning" && nowMs - e.lastSeen <= WARNING_WINDOW_MS;
var warningsLastHour = (events, nowMs) => events.filter((e) => isRecentWarning(e, nowMs)).length;

// src/shared/k8s/detail.js
function containerModel(c, statuses, kind) {
  const s = statuses.get(c.name);
  const st = s && s.state || {};
  const key = ["running", "waiting", "terminated"].find((k) => st[k]);
  const term = s && s.lastState && s.lastState.terminated;
  return {
    name: c.name,
    kind,
    image: c.image || "",
    state: key || "unknown",
    reason: key && st[key].reason || "",
    ready: !!(s && s.ready),
    restarts: s && s.restartCount || 0,
    lastTermination: term ? { reason: term.reason || "", exitCode: term.exitCode } : null
  };
}
var byName = (list2) => new Map((list2 || []).map((s) => [s.name, s]));
function podDetail(jsonText) {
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
    ...(spec.containers || []).map((c) => containerModel(c, statuses, "main"))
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
    containers
  };
}

// src/shared/k8s/logs.js
var LOG_MAX_BYTES = 262144;
var LOG_MAX_LINE = 2e3;
function logText(stdout, lines) {
  const all = String(stdout ?? "").replace(/\r/g, "").split("\n");
  if (all.at(-1) === "") all.pop();
  let cut = all.length >= lines;
  const kept = [];
  let size = 0;
  for (let i = all.length - 1; i >= 0 && kept.length < lines; i--) {
    let line2 = all[i];
    if (line2.length > LOG_MAX_LINE) {
      line2 = line2.slice(0, LOG_MAX_LINE) + "\u2026";
      cut = true;
    }
    if (size + line2.length + 1 > LOG_MAX_BYTES) {
      cut = true;
      break;
    }
    size += line2.length + 1;
    kept.push(line2);
  }
  return { lines: kept.reverse(), cut };
}

// src/shared/k8s/deployment-detail.js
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
var n2 = (v) => typeof v === "number" ? v : 0;
function deploymentDetail(jsonText) {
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
    replicas: { desired: n2(spec.replicas), ready: n2(status.readyReplicas), updated: n2(status.updatedReplicas), available: n2(status.availableReplicas) },
    strategy: spec.strategy && spec.strategy.type || "",
    selector: selectorText(spec.selector),
    images: (((spec.template || {}).spec || {}).containers || []).map((c) => c.image || ""),
    conditions: (status.conditions || []).map((c) => ({ type: c.type, status: c.status, reason: c.reason || "", message: c.message || "" })),
    created: meta.creationTimestamp || ""
  };
}

// src/shared/k8s/poll.js
var HIDDEN_MS = 6e4;
function dueAction({ shown, wasShown, now, lastFullAt, lastBadgeAt, refreshMs, checkHidden, busy }) {
  if (busy) return null;
  if (shown) return !wasShown || now - lastFullAt >= refreshMs ? "full" : null;
  if (checkHidden) return now - lastBadgeAt >= HIDDEN_MS ? "badge" : null;
  return wasShown ? "clear" : null;
}

// src/shared/k8s/config.js
var field = (s) => s === "<no value>" ? "" : s ?? "";
var byName2 = (a, b) => a < b ? -1 : a > b ? 1 : 0;
var keysOf = (s) => String(s ?? "").split(",").filter(Boolean);
function parseConfigList(stdout) {
  const out = [];
  for (const raw of String(stdout || "").replace(/\r/g, "").split("\n")) {
    const f = raw.split("	");
    if (f.length < 4 || !f[0]) continue;
    out.push({ name: f[0], type: field(f[1]), keys: keysOf(f[2]), created: field(f[3]) });
  }
  return out.sort((a, b) => byName2(a.name, b.name));
}
function newestTime(times) {
  let best = "";
  let at = -Infinity;
  for (const raw of times) {
    const ms2 = typeof raw === "string" ? Date.parse(raw) : NaN;
    if (Number.isFinite(ms2) && ms2 > at) {
      at = ms2;
      best = raw;
    }
  }
  return best;
}
var base64Bytes = (s) => {
  const t = String(s ?? "").replace(/\s/g, "");
  return Math.max(0, Math.floor(t.length * 3 / 4) - (t.endsWith("==") ? 2 : t.endsWith("=") ? 1 : 0));
};
function configMapDetail(jsonText) {
  let o;
  try {
    o = JSON.parse(jsonText);
  } catch {
    throw new Error("configmap: not JSON");
  }
  if (!o || typeof o !== "object") throw new Error("configmap: not JSON");
  const m = o.metadata || {};
  return {
    name: m.name ?? "",
    namespace: m.namespace ?? "",
    created: m.creationTimestamp ?? "",
    changed: newestTime(Array.isArray(m.managedFields) ? m.managedFields.map((f) => f?.time) : []),
    resourceVersion: String(m.resourceVersion ?? ""),
    // what an edit of one of its values is checked against
    data: Object.keys(o.data || {}).sort(byName2).map((key) => ({ key, value: String(o.data[key] ?? "") })),
    binary: Object.keys(o.binaryData || {}).sort(byName2).map((key) => ({ key, bytes: base64Bytes(o.binaryData[key]) }))
  };
}
function secretDetail(stdout) {
  const f = String(stdout || "").replace(/\r/g, "").split("\n")[0].split("	");
  if (f.length < 4 || !f[0]) throw new Error("secret: unexpected output");
  return { name: f[0], type: field(f[1]), created: field(f[2]), keys: keysOf(f[3]).sort(byName2), changed: newestTime(keysOf(f[4])) };
}
var secretValueOf = (stdout) => {
  const s = String(stdout ?? "");
  return s.startsWith("V") ? { found: true, value: s.slice(1) } : { found: false, value: "" };
};
var VALUE_LINES = 20;
var VALUE_CHARS = 2e3;
var VALUE_MAX_LINES = 2e3;
var VALUE_MAX_LINE = 2e3;
function valueView(text, all) {
  const s = String(text ?? "");
  const every = s.replace(/\r/g, "").split("\n");
  let cut = false;
  const lines = [];
  let chars = 0;
  for (const raw of every) {
    if (lines.length >= (all ? VALUE_MAX_LINES : VALUE_LINES)) {
      cut = true;
      break;
    }
    let line2 = raw;
    if (line2.length > VALUE_MAX_LINE) {
      line2 = line2.slice(0, VALUE_MAX_LINE - 1) + "\u2026";
      cut = true;
    }
    if (!all && lines.length > 0 && chars + line2.length > VALUE_CHARS) {
      cut = true;
      break;
    }
    lines.push(line2);
    chars += line2.length;
  }
  return { lines, cut, total: { lines: every.length, chars: s.length } };
}
var isBinaryText = (text) => /[�\0]/.test(String(text ?? ""));
var KEY_NAME = /^[-._a-zA-Z0-9]+$/;
function secretEditOf(stdout) {
  const s = String(stdout ?? "");
  const nl = s.indexOf("\n");
  const resourceVersion = (nl < 0 ? s : s.slice(0, nl)).replace(/\r$/, "").trim();
  let rest = nl < 0 ? "" : s.slice(nl + 1);
  if (!rest.endsWith(".")) rest = rest.replace(/\.\r?\n$/, ".");
  if (!rest.startsWith("V") || !rest.endsWith(".")) return { resourceVersion, found: false, value: "" };
  return { resourceVersion, found: true, value: rest.slice(1, -1) };
}
function patchBody(kind, resourceVersion, key, text) {
  if (kind !== "configmap" && kind !== "secret") throw new Error("kind");
  if (!KEY_NAME.test(String(key ?? ""))) throw new Error("key");
  if (!resourceVersion) throw new Error("resourceVersion");
  return JSON.stringify({ metadata: { resourceVersion: String(resourceVersion) }, [kind === "secret" ? "stringData" : "data"]: { [key]: String(text ?? "") } });
}
var EDIT_MAX_BYTES = 262144;
var utf8Bytes = (s) => {
  let n3 = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n3 += c < 128 ? 1 : c < 2048 ? 2 : c < 65536 ? 3 : 4;
  }
  return n3;
};
function editRefusal(text) {
  const s = String(text ?? "");
  if (isBinaryText(s)) return "binary value: it can't be edited here";
  if (s.length > EDIT_MAX_BYTES || utf8Bytes(s) > EDIT_MAX_BYTES) return "over 256 KB: it can't be edited here";
  return null;
}

// src/shared/k8s/apply.js
var NODE_MKDIR2 = "const fs=require('fs');fs.mkdirSync(process.argv[1],{recursive:true,mode:process.argv[2]==='private'?0o700:0o755});if(process.argv[2]==='private')fs.chmodSync(process.argv[1],0o700);if(process.argv[3]&&fs.existsSync(process.argv[3]))process.exitCode=3";
var NODE_CHMOD = "require('fs').chmodSync(process.argv[1],0o600)";
var NODE_RM = "const fs=require('fs');for(const p of process.argv.slice(1)){try{fs.unlinkSync(p)}catch(e){if(e.code!=='ENOENT'){console.error(e.code||'failed');process.exitCode=1}}}";
var SWEEP_AGE_MS = 6e5;
var NODE_SWEEP = `const fs=require('fs'),path=require('path');let n=0;try{for(const f of fs.readdirSync(process.argv[1])){if(/^k8s-apply-[-0-9]+\\.json$/.test(f)){try{const p=path.join(process.argv[1],f);if(Date.now()-fs.statSync(p).mtimeMs>${SWEEP_AGE_MS}){fs.unlinkSync(p);n++}}catch(e){}}}}catch(e){}console.log(n)`;
var NODE_TIMEOUT_MS = 1e4;
var EXISTS = "node exit 3";
function applyPaths(appHome2) {
  const secretsDir = slashPath(appHome2).replace(/\/+$/, "") + "/herdr-dock/secrets";
  return { secretsDir, file: (ms2, n3) => `${secretsDir}/k8s-apply-${ms2}-${n3}.json` };
}
async function node(io, script, args) {
  try {
    const r = await io.exec("node", ["-e", script, ...args], { timeout: NODE_TIMEOUT_MS });
    return r && r.code === 0 ? null : `node exit ${r?.code}`;
  } catch {
    return "couldn't run node";
  }
}
var fileError = (text) => ({ ok: false, error: { kind: "file", text } });
async function applyPatch(io, settings, cluster, what, stamp2) {
  let body;
  try {
    body = patchBody(what.kind, what.resourceVersion, what.key, what.text);
  } catch (e) {
    return fileError(`this change can't be written (${e?.message ?? e})`);
  }
  const paths = applyPaths(io.appHome);
  const file = paths.file(stamp2.ms, stamp2.n);
  const made = await node(io, NODE_MKDIR2, [paths.secretsDir, "private", file]);
  if (made === EXISTS) return fileError("a file with this change's name is already there; nothing was written. Apply again");
  if (made) return fileError("couldn't make the private folder for the change; nothing was written");
  try {
    await io.writeTextFile(file, body, null);
  } catch {
    const failed = fileError("couldn't write the change's file; nothing was sent to the cluster");
    return await node(io, NODE_RM, [file]) ? { ...failed, leftover: file } : failed;
  }
  let out;
  try {
    if (io.platform !== "windows" && await node(io, NODE_CHMOD, [file])) out = fileError("couldn't make the change's file private; nothing was sent to the cluster");
    else {
      const r = await runKubectl(io, settings, { ...cluster, namespace: what.namespace }, patchCall(what.kind, what.namespace, what.name, file), { object: what.name });
      out = r.ok ? { ok: true } : { ok: false, error: r.error };
    }
  } finally {
    if (await node(io, NODE_RM, [file])) out = { ...out ?? fileError("the change failed"), leftover: file };
  }
  return out;
}
async function sweepApplyFiles(io) {
  try {
    const r = await io.exec("node", ["-e", NODE_SWEEP, applyPaths(io.appHome).secretsDir], { timeout: NODE_TIMEOUT_MS });
    const n3 = r && r.code === 0 ? Number.parseInt(String(r.stdout).trim(), 10) : 0;
    return Number.isFinite(n3) ? n3 : 0;
  } catch {
    return 0;
  }
}

// src/shared/jira/diff.js
var MAX_CELLS = 2e3 * 2e3;
var toLines = (text) => typeof text === "string" && text !== "" ? text.replace(/\r\n/g, "\n").split("\n") : [];
function lineDiff(before, after) {
  const a = toLines(before), b = toLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const ops = [];
  for (let i = 0; i < start; i++) ops.push({ op: "same", text: a[i] });
  const midA = a.slice(start, endA), midB = b.slice(start, endB);
  for (const o of diffMiddle(midA, midB)) ops.push(o);
  for (let i = endA; i < a.length; i++) ops.push({ op: "same", text: a[i] });
  return ops;
}
function diffStats(ops) {
  let added = 0, removed = 0;
  for (const o of Array.isArray(ops) ? ops : []) {
    if (o?.op === "add") added++;
    else if (o?.op === "del") removed++;
  }
  return { added, removed };
}
function foldDiff(ops, context = 2) {
  const all = Array.isArray(ops) ? ops : [];
  const keep = all.map((o) => o?.op === "add" || o?.op === "del");
  all.forEach((o, i) => {
    if (o?.op !== "add" && o?.op !== "del") return;
    for (let j = Math.max(0, i - context); j <= Math.min(all.length - 1, i + context); j++) keep[j] = true;
  });
  const out = [];
  for (let i = 0; i < all.length; ) {
    if (keep[i]) {
      out.push(all[i++]);
      continue;
    }
    let j = i;
    while (j < all.length && !keep[j]) j++;
    if (j - i === 1) out.push(all[i]);
    else out.push({ op: "skip", count: j - i });
    i = j;
  }
  return out;
}
var dels = (lines) => lines.map((text) => ({ op: "del", text }));
var adds = (lines) => lines.map((text) => ({ op: "add", text }));
function diffMiddle(a, b) {
  if (!a.length) return adds(b);
  if (!b.length) return dels(a);
  if (a.length * b.length > MAX_CELLS) return [...dels(a), ...adds(b)];
  const ids = /* @__PURE__ */ new Map();
  const num2 = (line2) => {
    let n3 = ids.get(line2);
    if (n3 === void 0) ids.set(line2, n3 = ids.size);
    return n3;
  };
  const x = a.map(num2), y = b.map(num2);
  const w = y.length + 1;
  const lcs = new Uint16Array((x.length + 1) * w);
  for (let i2 = x.length - 1; i2 >= 0; i2--) {
    for (let j2 = y.length - 1; j2 >= 0; j2--) {
      lcs[i2 * w + j2] = x[i2] === y[j2] ? lcs[(i2 + 1) * w + j2 + 1] + 1 : Math.max(lcs[(i2 + 1) * w + j2], lcs[i2 * w + j2 + 1]);
    }
  }
  const ops = [];
  let del = [], add = [];
  const flush = () => {
    for (const o of dels(del)) ops.push(o);
    for (const o of adds(add)) ops.push(o);
    del = [];
    add = [];
  };
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      flush();
      ops.push({ op: "same", text: a[i] });
      i++;
      j++;
    } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) del.push(a[i++]);
    else add.push(b[j++]);
  }
  while (i < x.length) del.push(a[i++]);
  while (j < y.length) add.push(b[j++]);
  flush();
  return ops;
}

// src/mods/dock-k8s/sidebar.js
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
var TABS = [
  { id: "overview", name: "Overview" },
  { id: "pods", name: "Pods" },
  { id: "deployments", name: "Deployments" },
  { id: "events", name: "Events" },
  { id: "configmaps", name: "ConfigMaps" },
  { id: "secrets", name: "Secrets" }
];
function sidebar(page, t) {
  const warnings = page.rows ? warningsLastHour(page.rows.events, page.now()) : 0;
  const item = (id, label) => div().id(`k8s-tab-${id}`).h(28).px(10).flex().flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer().when(page.tab === id, (el) => el.bg(t.raised ?? t.selected).text_color(t.foreground)).when(page.tab !== id, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover))).on_click((_e, cx) => page.showTab(id, cx)).child(label);
  return v_flex().id("k8s-sidebar").w(168).flex_none().p(12).gap(2).border_r(1).border_color(t.border).children(TABS.map((x) => item(x.id, x.id === "events" && warnings > 0 ? `${x.name} \u25B2${warnings}` : x.name))).child(div().flex_none().h(1).my(6).bg(t.border)).child(item("settings", page.draft.dirty ? "Settings \u2022" : "Settings"));
}

// src/mods/dock-k8s/settings-tab.js
import { div as div3 } from "gpui-kit";
import { h_flex as h_flex2, v_flex as v_flex3, Input, Scrollbar as Scrollbar2 } from "gpui-base";

// src/mods/dock-k8s/tables.js
import { div as div2 } from "gpui-kit";
import { h_flex, v_flex as v_flex2, Scrollbar } from "gpui-base";

// src/shared/k8s/overview.js
var FILTERS = {
  Running: (p) => p.phase === "Running",
  Pending: (p) => p.phase === "Pending",
  Failed: (p) => p.phase === "Failed",
  Succeeded: (p) => p.phase === "Succeeded",
  notReady: (p) => p.phase === "Running" && p.ready < p.total,
  crashLooping: (p) => p.status === "CrashLoopBackOff"
};
var podFilter = (key) => FILTERS[key] || (() => false);
function overviewModel(pods, deployments, events, nowMs) {
  const counts = {};
  for (const k of Object.keys(FILTERS)) counts[k] = pods.filter(FILTERS[k]).length;
  return {
    counts,
    deploymentsBehind: deployments.filter(deploymentProblem).length,
    warnings: events.filter((e) => isRecentWarning(e, nowMs)).sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 5)
  };
}

// src/shared/k8s/age.js
function age(createdIso, nowMs) {
  const t = Date.parse(createdIso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.floor((nowMs - t) / 1e3));
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 10) return m % 60 ? h + "h" + m % 60 + "m" : h + "h";
  if (h < 48) return h + "h";
  return Math.floor(h / 24) + "d";
}

// src/mods/dock-k8s/tables.js
var WARN = "#d29922";
var bad = (t) => t.blocked ?? "#e5484d";
var FILTER_NAMES = { Running: "Running", Pending: "Pending", Failed: "Failed", Succeeded: "Succeeded", notReady: "Not ready", crashLooping: "Crash looping" };
var has = (page, text) => text.toLowerCase().includes(page.search.trim().toLowerCase());
var agoOf = (ms2, now) => ms2 ? age(new Date(ms2).toISOString(), now) : "";
var shownPods = (page) => page.rows.pods.filter((p) => has(page, p.name) && (page.podFilter ? podFilter(page.podFilter)(p) : true));
var shownDeployments = (page) => page.rows.deployments.filter((d) => has(page, d.name));
var shownEvents = (page) => page.rows.events.filter((e) => has(page, e.object));
var shownConfigMaps = (page) => page.rows.configmaps.filter((x) => has(page, x.name));
var shownSecrets = (page) => page.rows.secrets.filter((x) => has(page, x.name));
var cell = (col, text, color) => div2().flex_none().min_w(col.min ?? 0).truncate().when(Boolean(col.flex), (el) => el.flex_1()).when(!col.flex, (el) => el.w(col.w)).when(Boolean(col.shrink), (el) => el.flex_shrink_1()).when(Boolean(col.right), (el) => el.text_right()).when(Boolean(color), (el) => el.text_color(color)).child(text);
function titles(t, cols) {
  return h_flex().h(28).px(12).gap(10).flex_none().items_center().border_b(1).border_color(t.border).text_size(11).text_color(t.dim).children(cols.map((c) => cell(c, c.title)));
}
function row(t, id, cols, values, color, { selected = false, onClick = null } = {}) {
  return h_flex().id(id).h(28).px(12).gap(10).flex_none().items_center().border_b(1).border_color(t.border).text_size(12.5).text_color(color ?? t.foreground).hover((s) => s.bg(t.hover)).when(selected, (el) => el.bg(t.selected)).when(Boolean(onClick), (el) => el.cursor_pointer().on_click((_e, cx) => onClick(cx))).children(cols.map((c, i) => cell(c, values[i])));
}
function emptyLine(page, t, kind, loaded, total) {
  const unknown = !page.nsTyped && !page.nsFailed && page.nsFor === page.clusterId && page.namespaces.length > 0 && !page.namespaces.includes(page.namespace);
  const none = unknown ? `${page.namespace} isn't a namespace on this cluster; pick another` : `No ${kind} in ${page.namespace}`;
  const text = !loaded ? page.busy ? "Loading\u2026" : "" : total === 0 ? none : `No ${kind} match`;
  return div2().id(`k8s-${kind}-empty`).flex_none().px(16).py(12).text_size(12.5).text_color(t.dim).child(text);
}
function scrollArea(id, inner, handle = null) {
  return div2().flex_1().min_w(0).min_h(0).relative().child(inner.id(id).absolute().inset_0().overflow_y_scroll().when(handle !== null, (el) => el.track_scroll(handle))).child(Scrollbar.vertical(id).absolute().inset_0());
}
var scrollContent = (id, content) => scrollArea(id, v_flex2().child(content.flex_none()));
function list(page, t, kind, cols, rows, loaded, total, above, handle = null) {
  return v_flex2().id(`k8s-${kind}`).flex_1().min_w(0).min_h(0).overflow_hidden().when(Boolean(above), (el) => el.child(above)).child(titles(t, cols)).child(scrollArea(`k8s-${kind}-rows`, v_flex2().when(rows.length === 0, (el) => el.child(emptyLine(page, t, kind, loaded, total))).children(rows), handle));
}
var POD_COLS = [
  { title: "NAME", flex: true, min: 200, get: (p) => p.name },
  { title: "READY", w: 52, get: (p) => `${p.ready}/${p.total}` },
  { title: "STATUS", w: 150, get: (p) => p.status },
  { title: "RESTARTS", w: 64, right: true, get: (p) => String(p.restarts) },
  { title: "OWNER", w: 96, shrink: true, get: (p) => p.owner?.kind ?? "" },
  { title: "NODE", w: 140, shrink: true, get: (p) => p.node },
  { title: "AGE", w: 56, right: true, get: (p, now) => age(p.created, now) }
];
var POD_SMALL_COLS = [
  { title: "NAME", flex: true, min: 120, get: (p) => p.name },
  { title: "STATUS", w: 110, get: (p) => p.status }
];
var POD_DROP = ["NODE", "OWNER", "AGE", "RESTARTS", "READY"];
var colsWidth = (cols) => 24 + 10 * (cols.length - 1) + cols.reduce((n3, c) => n3 + (c.flex ? c.min : c.w), 0);
function fitCols(all, drop, width, small = null) {
  if (width === null) return all;
  let cols = all;
  for (const title of drop) {
    if (colsWidth(cols) <= width) return cols;
    cols = cols.filter((c) => c.title !== title);
  }
  return colsWidth(cols) <= width ? cols : small ?? cols;
}
var PANEL_ALONE_BELOW = 520;
var panelAlone = (mainW) => mainW !== null && mainW < PANEL_ALONE_BELOW;
var panelWidth = (mainW) => panelAlone(mainW) ? mainW : mainW !== null && mainW - 560 >= colsWidth(POD_COLS) ? 560 : 400;
var podCols = (width) => fitCols(POD_COLS, POD_DROP, width, POD_SMALL_COLS);
function filterBar(page, t) {
  if (!page.podFilter) return null;
  return h_flex().id("k8s-filter").h(32).px(12).gap(8).flex_none().items_center().border_b(1).border_color(t.border).child(div2().text_size(12).text_color(t.dim).child("Filtered:")).child(h_flex().id("k8s-filter-clear").h(22).px(8).gap(6).items_center().rounded(6).bg(t.selected).cursor_pointer().text_size(12).tooltip("Show every pod").on_click((_e, cx) => page.clearPodFilter(cx)).child(FILTER_NAMES[page.podFilter] ?? page.podFilter).child(div2().text_color(t.dim).child("\xD7")));
}
function podsTable(page, t) {
  const now = page.now();
  const open = page.selected != null && page.selectedKind === "pod";
  const cols = podCols(page.mainW === null ? open ? 0 : null : page.mainW - (open ? panelWidth(page.mainW) : 0));
  const rows = shownPods(page).map((p) => {
    const color = isBad(p.status) ? bad(t) : isProblem(p, page.prevRestarts.get(p.name)) ? WARN : null;
    return row(
      t,
      `k8s-pod-${p.name}`,
      cols,
      cols.map((c) => c.get(p, now)),
      color,
      { selected: open && p.name === page.selected, onClick: (cx) => page.run(cx, (cx2) => page.openPod(p.name, cx2)) }
    );
  });
  return list(page, t, "pods", cols, rows, page.loaded.pods, page.rows.pods.length, filterBar(page, t), page.podScroll ?? null);
}
var DEPLOY_COLS = [
  { title: "NAME", flex: true, min: 200, get: (d) => d.name },
  { title: "READY", w: 64, right: true, get: (d) => `${d.ready}/${d.desired}` },
  { title: "UP-TO-DATE", w: 80, right: true, get: (d) => String(d.updated) },
  { title: "AVAILABLE", w: 76, right: true, get: (d) => String(d.available) },
  { title: "AGE", w: 56, right: true, get: (d, now) => age(d.created, now) }
];
var DEPLOY_SMALL_COLS = [{ title: "NAME", flex: true, min: 120, get: (d) => d.name }, DEPLOY_COLS[1]];
var DEPLOY_DROP = ["AGE", "AVAILABLE", "UP-TO-DATE"];
function deploymentsTable(page, t) {
  const now = page.now();
  const open = page.selected != null && page.selectedKind === "deployment";
  const cols = fitCols(DEPLOY_COLS, DEPLOY_DROP, page.mainW === null ? open ? 0 : null : page.mainW - (open ? panelWidth(page.mainW) : 0), DEPLOY_SMALL_COLS);
  const rows = shownDeployments(page).map((d) => row(
    t,
    `k8s-deploy-${d.name}`,
    cols,
    cols.map((c) => c.get(d, now)),
    deploymentProblem(d) ? WARN : null,
    { selected: open && d.name === page.selected, onClick: (cx) => page.run(cx, (cx2) => page.openDeployment(d.name, cx2)) }
  ));
  return list(page, t, "deployments", cols, rows, page.loaded.deployments, page.rows.deployments.length, null, page.depScroll ?? null);
}
var EVENT_COLS = [
  { title: "TYPE", w: 64, get: (e) => e.type },
  { title: "REASON", w: 130, get: (e) => e.reason },
  { title: "OBJECT", w: 200, get: (e) => e.object },
  { title: "MESSAGE", flex: true, min: 220, get: (e) => e.message.replace(/\s+/g, " ") },
  { title: "COUNT", w: 52, right: true, get: (e) => String(e.count) },
  { title: "LAST SEEN", w: 72, right: true, get: (e, now) => agoOf(e.lastSeen, now) }
];
var EVENT_MAX = 300;
var EVENT_DROP = ["TYPE", "COUNT"];
function eventsTable(page, t) {
  const now = page.now();
  const cols = fitCols(EVENT_COLS, EVENT_DROP, page.mainW);
  const all = shownEvents(page);
  const rows = all.slice(0, EVENT_MAX).map((e, i) => row(t, `k8s-event-${i}`, cols, cols.map((c) => c.get(e, now)), e.type === "Warning" ? WARN : null));
  if (all.length > EVENT_MAX) {
    rows.push(div2().id("k8s-events-more").flex_none().px(12).py(8).text_size(12).text_color(t.dim).child(`Showing ${EVENT_MAX} of ${all.length} events; search by name to narrow them`));
  }
  return list(page, t, "events", cols, rows, page.loaded.events, page.rows.events.length);
}
var keysText = (x) => x.keys.length === 0 ? "0" : `${x.keys.length} \xB7 ${x.keys.join(", ")}`;
var CONFIG_COLS = [
  { title: "NAME", flex: true, min: 200, get: (x) => x.name },
  { title: "KEYS", flex: true, min: 160, get: keysText },
  { title: "AGE", w: 56, right: true, get: (x, now) => age(x.created, now) }
];
var SECRET_COLS = [CONFIG_COLS[0], { title: "TYPE", w: 190, get: (x) => x.type }, CONFIG_COLS[1], CONFIG_COLS[2]];
var CONFIG_SMALL_COLS = [{ title: "NAME", flex: true, min: 120, get: (x) => x.name }];
var CONFIG_DROP = ["AGE", "TYPE", "KEYS"];
function configTable(page, t, kind, tab, all, shown, idOf, handle) {
  const now = page.now();
  const open = page.selected != null && page.selectedKind === kind;
  const cols = fitCols(all, CONFIG_DROP, page.mainW === null ? open ? 0 : null : page.mainW - (open ? panelWidth(page.mainW) : 0), CONFIG_SMALL_COLS);
  const rows = shown.map((x) => row(
    t,
    idOf(x.name),
    cols,
    cols.map((c) => c.get(x, now)),
    null,
    { selected: open && x.name === page.selected, onClick: (cx) => page.run(cx, (cx2) => page.openConfig(kind, x.name, cx2)) }
  ));
  return list(page, t, tab, cols, rows, page.loaded[tab], page.rows[tab].length, null, handle ?? null);
}
var configMapsTable = (page, t) => configTable(page, t, "configmap", "configmaps", CONFIG_COLS, shownConfigMaps(page), (n3) => `k8s-cm-${n3}`, page.cmScroll);
var secretsTable = (page, t) => configTable(page, t, "secret", "secrets", SECRET_COLS, shownSecrets(page), (n3) => `k8s-secret-${n3}`, page.secretScroll);

// src/mods/dock-k8s/settings-tab.js
var input = (t, state) => Input.new(state).h(34).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground);
function labelled(t, label, hint, body) {
  return v_flex3().gap(4).child(div3().text_size(12.5).font_semibold().child(label)).child(body).when(Boolean(hint), (el) => el.child(div3().text_size(11.5).text_color(t.dim).child(hint)));
}
function conflictBar(page, t) {
  return h_flex2().id("k8s-conflict").flex_none().px(16).py(8).gap(8).items_center().border_b(1).border_color(WARN).child(div3().flex_1().min_w(0).text_size(12.5).text_color(WARN).child("k8s.json changed outside this form")).child(page.button(t, "k8s-conflict-load", "Load file", (cx) => page.run(cx, (cx2) => page.revertDraft(cx2)), { tip: "Drop your unsaved changes and show the file" })).child(page.button(t, "k8s-conflict-keep", "Keep editing", (cx) => {
    page.conflict = false;
    cx.notify();
  }, { tip: "Saving over the changed file is refused until you load it" }));
}
function clusterRow(page, t, c) {
  const where = `${c.context} \xB7 ${c.namespace} \xB7 ${c.kubeconfig || "default kubeconfig"}`;
  return h_flex2().id(`k8s-cluster-${c.id}`).px(10).py(6).gap(8).items_center().rounded(7).border_1().border_color(t.border).child(div3().flex_none().text_size(12.5).font_semibold().child(c.name)).child(div3().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(where)).child(page.button(t, `k8s-cluster-edit-${c.id}`, "Edit", (cx) => page.run(cx, (cx2) => page.startEdit(c.id, cx2)))).child(page.button(t, `k8s-cluster-remove-${c.id}`, "Remove", (cx) => page.removeCluster(c.id, cx)));
}
function contextRow(t, id, label, onClick) {
  return h_flex2().id(id).flex_none().px(10).py(7).gap(8).items_center().rounded(7).cursor_pointer().border_1().border_color(t.border).text_size(12.5).hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)).child(div3().flex_1().min_w(0).truncate().child(label)).child(div3().flex_none().text_color(t.dim).child("\u203A"));
}
var NS_ROW = 26;
var NS_MAX = 200;
function namespaceRow(t, id, label, on, onClick) {
  return h_flex2().id(id).flex_none().h(NS_ROW).px(8).gap(6).items_center().rounded(5).cursor_pointer().text_size(12.5).when(on, (el) => el.bg(t.raised ?? t.selected).text_color(t.accent)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).on_click((_e, cx) => onClick(cx)).child(div3().flex_1().min_w(0).truncate().child(label)).when(on, (el) => el.child(div3().flex_none().child("\u2713")));
}
function contextList(page, t, kubeconfig, contexts) {
  return v_flex3().gap(6).children(contexts.map((name, i) => contextRow(t, `k8s-add-ctx-${i}`, name, (cx) => page.run(cx, (cx2) => page.pickContext(kubeconfig, name, cx2)))));
}
function shownNamespaces(f) {
  const q = String(f.namespace ?? "").trim();
  if (q === "" || f.namespaces.includes(q)) return f.namespaces;
  return f.namespaces.filter((ns) => ns.includes(q));
}
function sourceStep(page, t, f) {
  const busy = page.addBusy;
  return v_flex3().gap(10).child(labelled(
    t,
    "From your kubeconfig",
    "The contexts kubectl reads by default (~/.kube/config and $KUBECONFIG).",
    f.contexts.length > 0 ? contextList(page, t, "", f.contexts) : busy ? div3().text_size(12).text_color(t.dim).child("Asking kubectl\u2026") : f.error ? div3().text_size(12).whitespace_normal().text_color(t.blocked).child(f.error) : div3().text_size(12).text_color(t.dim).child("kubectl listed no contexts")
  )).child(labelled(t, "Or another kubeconfig file", "Choose one, or type its path (macOS's file dialog hides ~/.kube until Cmd+Shift+. is pressed).", v_flex3().gap(6).child(h_flex2().gap(8).items_center().child(page.button(t, "k8s-add-file", "Choose file\u2026", (cx) => page.run(cx, (cx2) => page.chooseKubeconfig(cx2)), { enabled: !busy })).child(div3().flex_1().min_w(0).child(input(t, page.inputs.kubeconfigPath))).child(page.button(t, "k8s-add-use", "Use", (cx) => page.run(cx, (cx2) => page.useKubeconfig(page.inputs.kubeconfigPath.value(), cx2)), { enabled: !busy })))));
}
function contextStep(page, t, f) {
  return labelled(t, "Pick the context to add", `In ${f.kubeconfig}`, contextList(page, t, f.kubeconfig, f.contexts));
}
function detailsStep(page, t, f) {
  const editing = Boolean(page.editing);
  const shown = shownNamespaces(f);
  const nsHint = f.namespaces.length > 0 ? `${f.namespaces.length} namespaces: pick one, or type to filter.` : page.addBusy ? "Asking the cluster for its namespaces\u2026" : "Type it (this context can't list namespaces).";
  return v_flex3().gap(10).child(h_flex2().gap(8).items_center().child(div3().flex_1().min_w(0).text_size(11.5).text_color(t.dim).child(`Context ${f.context} \xB7 ${f.kubeconfig || "default kubeconfig"}`)).when(editing, (el) => el.child(page.button(t, "k8s-add-change", "Change context\u2026", (cx) => page.run(cx, (cx2) => page.changeContext(cx2)))))).child(labelled(t, "Name", "How the cluster is shown in the page's header.", input(t, page.inputs.clusterName))).child(labelled(t, "Default namespace", nsHint, v_flex3().gap(6).child(input(t, page.inputs.clusterNamespace)).when(f.namespaces.length > 0 && shown.length === 0, (el) => el.child(div3().text_size(11.5).text_color(t.dim).child("No namespace matches; it is added as typed."))).when(shown.length > 0, (el) => el.child(div3().relative().flex_none().h(Math.min(NS_MAX, shown.length * (NS_ROW + 1) + 8)).rounded(8).border_1().border_color(t.border).child(v_flex3().id("k8s-add-namespaces").absolute().inset_0().overflow_y_scroll().p(4).gap(1).children(shown.map((ns) => namespaceRow(t, `k8s-add-ns-${ns}`, ns, f.namespace === ns, (cx) => page.setAddNamespace(ns, cx))))).child(Scrollbar2.vertical("k8s-add-namespaces").absolute().inset_0()))))).child(h_flex2().child(page.button(t, "k8s-add-finish", editing ? "Done" : "Add cluster", (cx) => page.finishAdd(cx), { primary: true })));
}
function addBox(page, t) {
  const f = page.addFlow;
  const step = f.step === "source" ? sourceStep(page, t, f) : f.step === "context" ? contextStep(page, t, f) : detailsStep(page, t, f);
  return v_flex3().id("k8s-add-box").gap(10).p(12).rounded(8).border_1().border_color(t.border).child(h_flex2().items_center().gap(8).child(div3().flex_1().text_size(12.5).font_semibold().child(page.editing ? "Edit cluster" : "Add cluster")).child(page.button(t, "k8s-add-cancel", "Cancel", (cx) => page.cancelAdd(cx)))).child(step).when(Boolean(page.formMessage), (el) => el.child(div3().text_size(12.5).text_color(t.blocked).child(page.formMessage)));
}
function clustersSection(page, t) {
  const clusters = page.draft.clusters;
  return labelled(t, "Clusters", null, v_flex3().gap(6).when(clusters.length === 0, (el) => el.child(div3().text_size(12).text_color(t.dim).child("No clusters yet"))).children(clusters.map((c) => clusterRow(page, t, c))).child(page.addFlow ? addBox(page, t) : h_flex2().child(page.button(t, "k8s-add", "Add cluster\u2026", (cx) => page.run(cx, (cx2) => page.startAdd(cx2))))));
}
function toggle(page, t) {
  const on = page.draft.checkHidden === true;
  return h_flex2().id("k8s-check-hidden").h(30).px(8).gap(6).items_center().rounded(6).text_size(12.5).cursor_pointer().text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover)).on_click((_e, cx) => page.setField("checkHidden", !on, cx)).child(on ? "\u2611 Check pods every 60 s while the page is hidden" : "\u2610 Check pods every 60 s while the page is hidden");
}
function settingsTab(page, t) {
  const first = (page.settings?.clusters ?? []).length === 0;
  return v_flex3().flex_1().min_w(0).min_h(0).when(page.conflict, (el) => el.child(conflictBar(page, t))).child(scrollContent("k8s-settings", v_flex3().py(24).px(24).child(v_flex3().w_full().max_w(640).gap(18).child(div3().text_size(18).font_semibold().child(first ? "Set up Kubernetes" : "Settings")).when(Boolean(page.problem), (el) => el.child(div3().text_size(11.5).text_color(WARN).child(page.problem))).child(clustersSection(page, t)).child(labelled(t, "Refresh every (s)", "While the page is shown; at least 3.", input(t, page.inputs.refreshSeconds))).child(labelled(t, "Log lines", "Lines the Logs tab asks for; 10 to 5000.", input(t, page.inputs.logLines))).child(labelled(t, "Check while hidden", "Keeps the Pages bar badge current.", toggle(page, t))).child(labelled(t, "kubectl timeout (s)", "Per call.", input(t, page.inputs.timeoutSeconds))).child(labelled(t, "kubectl path", "kubectl from PATH, or a full path.", input(t, page.inputs.kubectl))).child(h_flex2().gap(8).items_center().child(page.button(t, "k8s-save", page.saving ? "Saving\u2026" : "Save", (cx) => page.run(cx, (cx2) => page.saveSettings(cx2)), { primary: true, enabled: !page.saving })).child(page.button(t, "k8s-revert", "Revert", (cx) => page.run(cx, (cx2) => page.revertDraft(cx2)), { enabled: page.draft.dirty && !page.saving })).child(page.button(t, "k8s-open-json", "Open k8s.json", (cx) => page.openSettingsFile(cx)))).when(Boolean(page.saveMessage), (el) => el.child(div3().text_size(12.5).text_color(t.blocked).child(page.saveMessage))).when(Boolean(page.formMessage) && !page.addFlow, (el) => el.child(div3().text_size(12.5).text_color(t.blocked).child(page.formMessage))))));
}

// src/mods/dock-k8s/header.js
import { div as div4 } from "gpui-kit";
import { h_flex as h_flex3, v_flex as v_flex4, Input as Input2 } from "gpui-base";

// src/shared/fit-height.js
function fitHeight({ rows = 0, rowH = 0, gap = 0, pad = 0, extra = 0, max = Infinity } = {}) {
  const n3 = Math.max(0, rows);
  return Math.min(max, n3 * rowH + Math.max(0, n3 - 1) * gap + pad + extra);
}

// src/mods/dock-k8s/header.js
var SCRIM = "#00000033";
var HEADER_H = 44;
var SIDEBAR_W = 168;
var MENU_W = 280;
var ROW_H = 30;
var MENU_MAX_H = 320;
var isStale2 = (page) => page.error !== null && !page.error.partial;
function ageText(page) {
  if (page.loadedAt === null) return page.busy ? "loading\u2026" : page.error ? "stale" : "";
  const n3 = Math.max(0, Math.floor((page.now() - page.loadedAt) / 1e3));
  return isStale2(page) ? `stale \xB7 ${n3}s ago` : `${n3}s ago`;
}
var counted = (n3, what) => `${n3} ${what}${n3 === 1 ? "" : "s"}`;
function countText(page) {
  if (page.tab === "deployments") return page.loaded.deployments ? `${shownDeployments(page).length} deployments` : "";
  if (page.tab === "events") return page.loaded.events ? `${shownEvents(page).length} events` : "";
  if (page.tab === "configmaps") return page.loaded.configmaps ? counted(shownConfigMaps(page).length, "config map") : "";
  if (page.tab === "secrets") return page.loaded.secrets ? counted(shownSecrets(page).length, "secret") : "";
  return page.loaded.pods ? `${page.tab === "pods" ? shownPods(page).length : page.rows.pods.length} pods` : "";
}
function switchButton(page, t, id, which, label, shrink) {
  const open = page.menu === which;
  return h_flex3().id(id).h(28).px(10).gap(6).flex_shrink(shrink).min_w(64).max_w(220).items_center().rounded(7).border_1().border_color(t.border).text_size(12.5).cursor_pointer().bg(open ? t.selected : t.background).hover((s) => s.bg(t.hover)).on_click((_e, cx) => page.toggleMenu(which, cx)).child(div4().min_w(0).truncate().child(label)).child(div4().flex_none().text_color(t.dim).child("\u25BE"));
}
function header(page, t) {
  const c = page.cluster();
  const warnings = warningsLastHour(page.rows.events, page.now());
  const stale = isStale2(page);
  const failed = page.error !== null;
  const top = h_flex3().id("k8s-header").h(HEADER_H).px(12).gap(8).flex_none().items_center().border_b(1).border_color(t.border).child(switchButton(page, t, "k8s-cluster", "cluster", c?.name ?? "", 1)).child(switchButton(page, t, "k8s-ns", "ns", `ns: ${page.namespace ?? ""}`, 0)).child(h_flex3().id("k8s-search").w(220).min_w(80).h(28).px(8).gap(6).flex_shrink(4).items_center().rounded(7).border_1().border_color(t.input ?? t.border).child(div4().flex_none().text_size(12).text_color(t.dim).child("/")).child(Input2.new(page.inputs.search).flex_1().h_full().text_size(12.5).text_color(t.foreground))).child(div4().flex_1()).child(div4().flex_none().text_size(12).text_color(t.muted).child(countText(page))).when(warnings > 0, (el) => el.child(div4().id("k8s-warnings").flex_none().text_size(12).text_color(WARN).tooltip("Warning events in this namespace in the last hour").child(`\u25B2${warnings}`))).child(div4().flex_none().text_size(12).text_color(stale ? WARN : t.dim).child(ageText(page))).child(page.button(t, "k8s-refresh", "\u27F3", (cx) => page.refreshNow(cx), { enabled: !page.busy, tip: page.busy ? "Refreshing\u2026" : "Refresh now" }));
  return v_flex4().flex_none().child(top).when(failed, (el) => el.child(div4().id("k8s-error").px(12).py(6).flex_none().truncate().border_b(1).border_color(t.border).text_size(12).text_color(page.error?.kind === "timeout" ? WARN : bad(t)).child(page.error?.text ?? "")));
}
function entry(t, id, label, note2, on, onClick) {
  return h_flex3().id(id).h(ROW_H).px(10).gap(8).flex_none().items_center().rounded(6).cursor_pointer().bg(on ? t.selected : t.popover).hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)).child(div4().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(label)).when(Boolean(note2), (el) => el.child(div4().flex_none().max_w(140).truncate().text_size(11).text_color(t.dim).child(note2)));
}
function clusterEntries(page, t) {
  return page.settings.clusters.map((c, i) => entry(
    t,
    `k8s-cluster-${i}`,
    c.name,
    c.context,
    c.id === page.clusterId,
    (cx) => page.selectCluster(c.id, cx)
  ));
}
function nsEntries(page, t) {
  return page.namespaces.map((n3, i) => entry(
    t,
    `k8s-ns-${i}`,
    n3,
    i === 0 ? "default" : "",
    n3 === page.namespace,
    (cx) => page.selectNamespace(n3, cx)
  ));
}
function switchMenu(page, t) {
  const cluster = page.menu === "cluster";
  const rows = cluster ? clusterEntries(page, t) : nsEntries(page, t);
  const typed = !cluster && page.nsTyped;
  const box = v_flex4().id("k8s-menu").absolute().top(HEADER_H - 4).left(cluster ? SIDEBAR_W + 12 : SIDEBAR_W + 160).w(MENU_W).p(6).gap(4).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_color(t.foreground).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).when(!cluster && page.nsFailed, (el) => el.child(div4().px(4).text_size(11.5).text_color(t.dim).child("Couldn't list this cluster's namespaces; \u27F3 asks again"))).when(typed, (el) => el.child(div4().px(4).text_size(11.5).text_color(t.dim).child("This cluster won't list its namespaces: type one")).child(Input2.new(page.inputs.namespace).h(30).px(8).rounded(6).border_1().border_color(t.input ?? t.border).text_size(12.5))).child(v_flex4().flex_none().h(fitHeight({ rows: rows.length, rowH: ROW_H, gap: 1, max: MENU_MAX_H })).min_h(0).child(v_flex4().id("k8s-menu-rows").flex_1().min_h(0).overflow_y_scrollbar().gap(1).children(rows)));
  return div4().id("k8s-menu-scrim").absolute().inset_0().bg(SCRIM).on_mouse_down("left", (_e, cx) => {
    cx.stop_propagation();
    page.toggleMenu(null, cx);
  }).child(box);
}

// src/mods/dock-k8s/overview.js
import { div as div5 } from "gpui-kit";
import { h_flex as h_flex4, v_flex as v_flex5 } from "gpui-base";
var KEYS = ["Running", "Pending", "Failed", "Succeeded", "notReady", "crashLooping"];
var TONE = { Failed: "bad", crashLooping: "bad", Pending: "warn", notReady: "warn" };
function tile(page, t, key, n3) {
  const tone = n3 > 0 ? TONE[key] : null;
  const color = tone === "bad" ? bad(t) : tone === "warn" ? WARN : t.foreground;
  return v_flex5().id(`k8s-overview-${key}`).w(132).flex_none().px(12).py(10).gap(2).rounded(8).border_1().border_color(t.border).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`Pods: ${FILTER_NAMES[key]}`).on_click((_e, cx) => page.openOverviewFilter(key, cx)).child(div5().text_size(22).font_semibold().text_color(color).child(String(n3))).child(div5().text_size(11.5).text_color(t.dim).child(FILTER_NAMES[key]));
}
var heading = (t, text) => div5().text_size(12.5).font_semibold().text_color(t.muted).child(text);
function overviewTab(page, t) {
  const now = page.now();
  const m = overviewModel(page.rows.pods, page.rows.deployments, page.rows.events, now);
  const loaded = page.loaded.pods;
  const behind = m.deploymentsBehind;
  const warnings = m.warnings.map((e, i) => h_flex4().id(`k8s-overview-warning-${i}`).h(26).gap(10).flex_none().items_center().text_size(12.5).child(div5().w(130).flex_none().truncate().text_color(WARN).child(e.reason)).child(div5().w(200).flex_none().truncate().child(e.object)).child(div5().flex_1().min_w(0).truncate().text_color(t.muted).child(e.message.replace(/\s+/g, " "))).child(div5().w(56).flex_none().text_right().text_color(t.dim).child(agoOf(e.lastSeen, now))));
  return scrollContent("k8s-overview", v_flex5().p(16).gap(16).when(!loaded, (el) => el.child(div5().text_size(12.5).text_color(t.dim).child(page.busy ? "Loading\u2026" : ""))).child(v_flex5().gap(8).child(heading(t, `Pods in ${page.namespace}`)).child(h_flex4().gap(8).flex_wrap().children(KEYS.map((k) => tile(page, t, k, m.counts[k]))))).child(h_flex4().id("k8s-overview-deployments").gap(8).items_center().cursor_pointer().tooltip("Show Deployments").on_click((_e, cx) => page.showTab("deployments", cx)).child(div5().text_size(12.5).font_semibold().text_color(behind > 0 ? WARN : t.foreground).child(String(behind))).child(div5().text_size(12.5).text_color(t.muted).child(behind === 1 ? "deployment not at desired replicas" : "deployments not at desired replicas"))).child(v_flex5().gap(4).child(heading(t, "Warnings in the last hour")).when(warnings.length === 0, (el) => el.child(div5().text_size(12.5).text_color(t.dim).child(page.loaded.events ? "None" : ""))).children(warnings)));
}

// src/mods/dock-k8s/detail.js
import { div as div8 } from "gpui-kit";
import { h_flex as h_flex7, v_flex as v_flex8 } from "gpui-base";

// src/mods/dock-k8s/logs-tab.js
import { div as div6 } from "gpui-kit";
import { h_flex as h_flex5, v_flex as v_flex6 } from "gpui-base";
var note = (t, id, text, color) => div6().id(id).flex_none().px(14).py(10).text_size(12.5).whitespace_normal().text_color(color ?? t.dim).child(text);
function logsTab(page, t) {
  const l = page.logs;
  const d = page.detail;
  if (!l) return [note(t, "k8s-logs-wait", d?.error ?? "Loading\u2026", d?.error ? bad(t) : null), div6().flex_1()];
  const containers = d?.model?.containers ?? [];
  const chips = h_flex5().id("k8s-logs-containers").flex_wrap().gap(6).items_center().children(containers.map((c) => page.button(
    t,
    `k8s-logs-c-${c.name}`,
    c.kind === "main" ? c.name : `${c.name} (${c.kind})`,
    (cx) => page.setLogContainer(c.name, cx),
    { primary: c.name === l.container }
  )));
  const count = l.loading ? "Loading\u2026" : l.cut ? `Last ${l.lines.length} lines` : l.lines.length === 1 ? "1 line" : `${l.lines.length} lines`;
  const bar = v_flex6().id("k8s-logs-bar").flex_none().px(14).py(8).gap(8).border_b(1).border_color(t.border).child(chips).child(h_flex5().gap(8).items_center().child(page.button(
    t,
    "k8s-logs-previous",
    "Previous run",
    (cx) => page.toggleLogPrevious(cx),
    { primary: l.previous, tip: l.previous ? "Showing the run before the last restart; press for the current one" : "Show the run before the last restart" }
  )).child(page.button(t, "k8s-logs-follow", "Follow in terminal", (cx) => page.followLogs(cx), { tip: `Opens a terminal tab running kubectl logs -f for ${l.container}` })).child(div6().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(count)));
  const out = [bar];
  if (l.error) out.push(note(t, "k8s-logs-error", l.error, bad(t)));
  if (l.note) out.push(note(t, "k8s-logs-note", l.note));
  else if (!l.loading && !l.error && l.lines.length === 0) out.push(note(t, "k8s-logs-note", "No output"));
  out.push(scrollArea("k8s-logs", v_flex6().py(6).font_family(page.mono).text_size(11.5).children(l.lines.map((line2) => div6().flex_none().px(14).whitespace_normal().child(line2 === "" ? " " : line2))), page.logScroll));
  return out;
}

// src/mods/dock-k8s/confirm.js
import { div as div7 } from "gpui-kit";
import { h_flex as h_flex6, v_flex as v_flex7 } from "gpui-base";
function wording(c) {
  if (c.action === "restart-deployment") return { verb: "Restart deployment", why: "Every pod of it is replaced, one by one." };
  if (c.owned) return { verb: "Restart pod", why: `Its ${c.ownerKind} starts a replacement.` };
  return { verb: "Delete pod", why: "It has no controller, so it won't come back." };
}
function confirmBox(page, t) {
  const c = page.confirm;
  const { verb, why } = wording(c);
  return v_flex7().id("k8s-confirm").flex_none().px(14).py(10).gap(6).border_b(1).border_color(t.border).bg(t.hover).child(div7().flex_none().text_size(12.5).font_semibold().whitespace_normal().text_color(WARN).child(`${verb} ${c.name}?`)).child(div7().flex_none().text_size(12).whitespace_normal().child(why)).child(div7().flex_none().text_size(12).whitespace_normal().text_color(t.dim).child(`Namespace ${c.namespace} \xB7 cluster ${c.clusterName}`)).child(h_flex6().flex_none().pt(2).gap(8).items_center().child(page.button(t, "k8s-confirm-yes", page.acting ? "Working\u2026" : verb, (cx) => page.run(cx, (cx2) => page.runConfirm(cx2)), { primary: true, enabled: !page.acting })).child(page.button(t, "k8s-confirm-no", "Cancel", (cx) => page.cancelConfirm(cx), { enabled: !page.acting })));
}

// src/mods/dock-k8s/detail.js
var LABEL_W = 116;
var CONDITION_W = 180;
var heading2 = (t, text) => div8().pt(12).pb(4).flex_none().text_size(11).text_color(t.dim).child(text);
var line = (t, text, color) => div8().flex_none().text_size(12.5).whitespace_normal().text_color(color ?? t.dim).child(text);
function field2(t, label, value, color) {
  return h_flex7().flex_none().gap(10).items_start().text_size(12.5).child(div8().w(LABEL_W).flex_none().text_color(t.dim).child(label)).child(div8().flex_1().min_w(0).whitespace_normal().text_color(color ?? t.foreground).child(value));
}
function startedText(iso, now) {
  if (!iso) return "";
  const ago = age(iso, now);
  const when = iso.replace("T", " ").replace(/Z$/, " UTC");
  return ago ? `${when} \xB7 ${ago} ago` : when;
}
function statusField(row2, t) {
  const color = isBad(row2.status) ? bad(t) : row2.ready < row2.total && row2.status !== "Completed" ? WARN : null;
  return field2(t, "Status", `${row2.status} \xB7 ${row2.ready}/${row2.total} ready`, color);
}
function podFields(m, t, now, row2) {
  return [
    ...row2 ? [statusField(row2, t)] : [],
    field2(t, "Owner", m.owner ? `${m.owner.kind} ${m.owner.name}` : "none"),
    field2(t, "Node", m.node),
    field2(t, "IP", m.ip),
    field2(t, "QoS", m.qos),
    field2(t, "Started", startedText(m.started, now))
  ];
}
function conditions(m, t, stacked) {
  if (m.conditions.length === 0) return [line(t, "None")];
  if (stacked) {
    return m.conditions.map((c, i) => v_flex8().flex_none().gap(2).pb(2).text_size(12.5).child(h_flex7().flex_none().gap(10).items_start().child(div8().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.type)).child(div8().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status))).when(Boolean(c.reason), (el) => el.child(div8().id(`k8s-cond-reason-${i}`).flex_none().whitespace_normal().text_color(t.dim).child(c.reason))));
  }
  return m.conditions.map((c) => h_flex7().flex_none().gap(10).items_start().text_size(12.5).child(div8().w(CONDITION_W).flex_none().truncate().text_color(t.foreground).child(c.type)).child(div8().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status)).child(div8().flex_1().min_w(0).whitespace_normal().text_color(t.dim).child(c.reason)));
}
function container(page, c, t, i) {
  const warn = c.ready ? null : WARN;
  return v_flex8().id(`k8s-detail-container-${i}`).flex_none().gap(2).pt(6).child(h_flex7().flex_none().gap(8).items_center().child(div8().min_w(0).truncate().text_size(12.5).font_semibold().text_color(warn ?? t.foreground).child(c.name)).when(c.kind === "init" || c.kind === "sidecar", (el) => el.child(div8().flex_none().text_size(11).text_color(t.dim).child(c.kind))).child(div8().flex_1()).when(c.state === "running", (el) => el.child(page.button(t, `k8s-shell-${c.name}`, "Shell", (cx) => page.openShell(c.name, cx), { tip: `Opens a terminal tab with a shell in ${c.name}` })))).child(field2(t, "Image", c.image)).child(field2(t, "State", c.state, warn)).when(Boolean(c.reason), (el) => el.child(field2(t, "Reason", c.reason, warn))).child(field2(t, "Ready", c.ready ? "yes" : "no", warn)).child(field2(t, "Restarts", String(c.restarts), c.restarts > 0 ? WARN : null)).when(c.lastTermination !== null, (el) => el.child(field2(t, "Last termination", c.lastTermination.reason || "unknown", WARN)).child(field2(t, "Exit code", String(c.lastTermination.exitCode ?? ""), WARN)));
}
function event(e, t, i, now) {
  const warn = e.type === "Warning";
  return v_flex8().id(`k8s-detail-event-${i}`).flex_none().gap(2).pt(6).child(h_flex7().flex_none().gap(8).items_center().text_size(12.5).child(div8().flex_1().min_w(0).truncate().text_color(warn ? WARN : t.foreground).child(e.reason)).child(div8().flex_none().text_size(11.5).text_color(t.dim).child(`\xD7${e.count} \xB7 ${agoOf(e.lastSeen, now)}`))).child(line(t, e.message.replace(/\s+/g, " ")));
}
function eventLines(d, t, now, what = "pod") {
  if (d.events === null) return d.loading ? [line(t, "Loading\u2026")] : [];
  if (d.events.length === 0) return [line(t, `No events for this ${what}`)];
  return d.events.map((e, i) => event(e, t, i, now));
}
function loadedText(page, t, state) {
  const when = state?.loading ? "Loading\u2026" : state?.loadedAt ? `loaded ${agoOf(state.loadedAt, page.now())} ago` : "";
  return div8().id("k8s-detail-when").flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(when);
}
function titleRow(page, t, tip) {
  return h_flex7().id("k8s-detail-header").h(40).px(14).gap(8).flex_none().items_center().border_b(1).border_color(t.border).child(div8().min_w(0).truncate().text_size(13).font_semibold().child(page.selected ?? "")).child(div8().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(`\xB7 ${page.namespace ?? ""}`)).child(page.button(t, "k8s-detail-refresh", "\u27F3", (cx) => page.run(cx, (cx2) => page.reloadDetail(cx2)), { tip })).child(page.button(t, "k8s-detail-close", "\xD7", (cx) => page.closeDetail(cx), { tip: "Close" }));
}
var message = (page, t) => div8().id("k8s-panel-message").flex_none().px(14).py(8).border_b(1).border_color(t.border).text_size(12).whitespace_normal().text_color(page.panelMessage.ok ? t.foreground : bad(t)).child(page.panelMessage.text);
function deploymentPod(page, p, t) {
  const color = p.ready < p.total && p.status !== "Completed" ? WARN : null;
  return h_flex7().id(`k8s-dep-pod-${p.name}`).flex_none().h(26).gap(10).items_center().rounded(5).text_size(12.5).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Open this pod").on_click((_e, cx) => page.openPodFromDeployment(p.name, cx)).child(div8().flex_1().min_w(0).truncate().text_color(color ?? t.foreground).child(p.name)).child(div8().w(36).flex_none().text_right().text_color(color ?? t.dim).child(`${p.ready}/${p.total}`)).child(div8().max_w(130).flex_none().truncate().text_color(color ?? t.dim).child(p.status));
}
function deploymentPods(page, d, t) {
  if (d.pods === null) return d.loading ? [line(t, "Loading\u2026")] : [];
  if (d.pods.length === 0) return [line(t, "No pods match its selector")];
  return d.pods.map((p) => deploymentPod(page, p, t));
}
function deploymentConditions(m, t, stacked) {
  if (m.conditions.length === 0) return [line(t, "None")];
  if (stacked) {
    return m.conditions.map((c, i) => v_flex8().flex_none().gap(2).pb(4).child(h_flex7().flex_none().gap(10).items_start().text_size(12.5).child(div8().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.type)).child(div8().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status))).when(Boolean(c.reason), (el) => el.child(div8().id(`k8s-dep-cond-reason-${i}`).flex_none().text_size(12.5).whitespace_normal().text_color(t.dim).child(c.reason))).when(Boolean(c.message), (el) => el.child(line(t, c.message))));
  }
  return m.conditions.map((c) => v_flex8().flex_none().gap(2).pb(4).child(h_flex7().flex_none().gap(10).items_start().text_size(12.5).child(div8().w(LABEL_W).flex_none().truncate().text_color(t.foreground).child(c.type)).child(div8().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status)).child(div8().flex_1().min_w(0).whitespace_normal().text_color(t.dim).child(c.reason))).when(Boolean(c.message), (el) => el.child(line(t, c.message))));
}
function deploymentPanel(page, t) {
  const d = page.detail ?? { loading: false, model: null, pods: null, events: null, error: null };
  const m = d.model;
  const now = page.now();
  const r = m?.replicas;
  const body = () => v_flex8().px(14).pb(14).when(Boolean(d.gone), (el) => el.child(div8().id("k8s-detail-gone").pt(10).flex_none().text_size(12).whitespace_normal().text_color(WARN).child("This deployment is gone from the namespace"))).when(Boolean(d.error), (el) => el.child(div8().id("k8s-detail-error").pt(10).flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(d.error))).when(m === null && d.loading, (el) => el.child(div8().pt(10).child(line(t, "Loading\u2026")))).when(m !== null, (el) => el.child(div8().pt(10).flex_none()).child(field2(t, "Replicas", `${r.ready}/${r.desired} ready \xB7 ${r.updated} up to date \xB7 ${r.available} available`, r.ready < r.desired ? WARN : null)).child(field2(t, "Strategy", m.strategy)).children(m.images.map((image, i) => field2(t, i === 0 ? m.images.length > 1 ? "Images" : "Image" : "", image))).child(field2(t, "Created", startedText(m.created, now))).child(heading2(t, "CONDITIONS")).children(deploymentConditions(m, t, panelAlone(page.mainW))).child(heading2(t, "PODS")).children(deploymentPods(page, d, t)).child(heading2(t, "EVENTS")).children(eventLines(d, t, now, "deployment")));
  const actions = () => h_flex7().id("k8s-panel-actions").flex_none().px(14).py(8).gap(6).items_center().border_b(1).border_color(t.border).child(page.button(
    t,
    "k8s-restart-deployment",
    "Restart deployment",
    (cx) => page.askRestartDeployment(cx),
    { enabled: !page.acting, tip: `kubectl rollout restart deployment/${m.name}` }
  )).child(loadedText(page, t, d));
  return v_flex8().id("k8s-detail").w(panelWidth(page.mainW)).flex_none().min_h(0).border_l(1).border_color(t.border).child(titleRow(page, t, d.loading ? "Loading\u2026" : "Load this deployment again")).when(page.panelMessage != null, (el) => el.child(message(page, t))).when(page.confirm != null, (el) => el.child(confirmBox(page, t))).when(page.confirm == null && m !== null, (el) => el.child(actions())).child(scrollContent("k8s-detail-body", body()));
}
function detailPanel(page, t) {
  if (page.selectedKind === "deployment") return deploymentPanel(page, t);
  const d = page.detail ?? { loading: false, model: null, events: null, error: null };
  const m = d.model;
  const now = page.now();
  const logs = page.panelTab === "logs";
  const tabs = h_flex7().id("k8s-panel-tabs").h(40).px(14).gap(6).flex_none().items_center().border_b(1).border_color(t.border).child(page.button(t, "k8s-panel-detail", "Detail", (cx) => page.showPanelTab("detail", cx), { primary: !logs })).child(page.button(t, "k8s-panel-logs", "Logs", (cx) => page.showPanelTab("logs", cx), { primary: logs })).child(loadedText(page, t, logs ? page.logs : d));
  const actions = () => h_flex7().id("k8s-panel-actions").flex_none().flex_wrap().px(14).py(8).gap(6).items_center().border_b(1).border_color(t.border).child(page.button(
    t,
    "k8s-restart-pod",
    m.owner ? "Restart pod" : "Delete pod",
    (cx) => page.askRestartPod(cx),
    { enabled: !page.acting, tip: m.owner ? `Deletes the pod; its ${m.owner.kind} starts a replacement` : "Deletes the pod; nothing starts another" }
  )).when(Boolean(d.deployment), (el) => el.child(page.button(
    t,
    "k8s-restart-deployment",
    "Restart deployment",
    (cx) => page.askRestartDeployment(cx),
    { enabled: !page.acting, tip: `kubectl rollout restart deployment/${d.deployment}` }
  )));
  const top = titleRow(page, t, logs ? page.logs?.loading ? "Loading\u2026" : "Load the logs again" : d.loading ? "Loading\u2026" : "Load this pod again");
  const row2 = page.rows.pods.find((p) => p.name === page.selected) ?? null;
  const next = page.replacementPod();
  const body = () => v_flex8().px(14).pb(14).when(Boolean(d.gone), (el) => el.child(div8().id("k8s-detail-gone").pt(10).flex_none().text_size(12).whitespace_normal().text_color(WARN).child("This pod is gone from the namespace"))).when(next !== null, (el) => el.child(v_flex8().id("k8s-detail-next").flex_none().pt(8).gap(6).items_start().child(line(t, `Newest pod of ${m.owner.kind} ${m.owner.name}:`)).child(page.button(t, "k8s-open-replacement", `Open ${next}`, (cx) => page.run(cx, (cx2) => page.openPod(next, cx2)), { primary: true })))).when(Boolean(d.error), (el) => el.child(div8().id("k8s-detail-error").pt(10).flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(d.error))).when(m === null && d.loading, (el) => el.child(div8().pt(10).child(line(t, "Loading\u2026")))).when(m !== null, (el) => el.child(div8().pt(10).flex_none()).children(podFields(m, t, now, row2)).child(heading2(t, "CONDITIONS")).children(conditions(m, t, panelAlone(page.mainW))).child(heading2(t, "CONTAINERS")).children(m.containers.map((c, i) => container(page, c, t, i))).child(heading2(t, "EVENTS")).children(eventLines(d, t, now)));
  return v_flex8().id("k8s-detail").w(panelWidth(page.mainW)).flex_none().min_h(0).border_l(1).border_color(t.border).child(top).child(tabs).when(page.confirm != null, (el) => el.child(confirmBox(page, t))).when(page.confirm == null && m !== null && !logs, (el) => el.child(actions())).when(page.panelMessage != null, (el) => el.child(message(page, t))).when(logs, (el) => el.children(logsTab(page, t))).when(!logs, (el) => el.child(scrollContent("k8s-detail-body", body())));
}

// src/mods/dock-k8s/config-detail.js
import { div as div10 } from "gpui-kit";
import { h_flex as h_flex9, v_flex as v_flex10 } from "gpui-base";

// src/mods/dock-k8s/edit-view.js
import { div as div9 } from "gpui-kit";
import { h_flex as h_flex8, v_flex as v_flex9, Editor, EditorState } from "gpui-base";
var EDITOR_H = 280;
var CONTEXT = 2;
var DIFF_ROWS = 400;
var green = (t) => t.ansi2 ?? "#46a758";
var red = (t) => t.ansi1 ?? "#e5484d";
var makeValueEditor = (text) => EditorState.new({ value: text, soft_wrap: true, line_numbers: true, folding: false });
function releaseValueEditor(state) {
  try {
    state.set_value("");
  } catch {
  }
  state.release?.();
}
var isCut = (s) => s.length > VALUE_MAX_LINE;
var cutLine = (s) => isCut(s) ? `${s.slice(0, VALUE_MAX_LINE - 1)}\u2026 ${s.length - (VALUE_MAX_LINE - 1)} more chars` : s;
function diffRows(page, t, ops) {
  const folded = foldDiff(ops, CONTEXT);
  const shown = folded.slice(0, DIFF_ROWS);
  const row2 = (o) => {
    if (o.op === "skip") return div9().flex_none().px(8).py(2).text_color(t.dim).child(`\u22EF ${o.count} unchanged line${o.count === 1 ? "" : "s"}`);
    const add = o.op === "add", del = o.op === "del";
    return h_flex8().flex_none().items_start().gap(6).px(8).min_h(18).when(add, (el) => el.bg(`${green(t)}18`)).when(del, (el) => el.bg(`${red(t)}18`)).child(div9().w(10).flex_none().text_color(add ? green(t) : del ? red(t) : t.dim).child(add ? "+" : del ? "\u2212" : " ")).child(div9().flex_1().min_w(0).whitespace_normal().text_color(add || del ? t.foreground : t.muted).when(del, (el) => el.line_through()).child(cutLine(o.text) || " "));
  };
  return v_flex9().id("k8s-edit-diff").flex_none().py(4).rounded(6).border_1().border_color(t.border).bg(t.background).font_family(page.mono).text_size(11.5).children(shown.map(row2)).when(folded.length > shown.length, (el) => el.child(div9().flex_none().px(8).py(2).text_color(t.dim).child(`\u2026 ${folded.length - shown.length} more rows not drawn`))).when(shown.some((o) => (o.op === "add" || o.op === "del") && isCut(o.text)), (el) => el.child(div9().id("k8s-edit-cut").flex_none().px(8).py(2).whitespace_normal().text_color(WARN).child("Long lines are cut; the change may be in the part not drawn")));
}
var errorLine = (t, e) => div9().id("k8s-edit-error").flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(e.error.text);
function editBox(page, t) {
  const e = page.valueEdit;
  const idle = !e.applying && !e.loading;
  const cancel = page.button(t, "k8s-edit-cancel", "Cancel", (cx) => page.cancelEdit(cx), { enabled: idle, tip: "Forget the typed text" });
  const reload = () => page.button(
    t,
    "k8s-edit-reload",
    e.loading ? "Loading\u2026" : "Reload",
    (cx) => page.run(cx, (cx2) => page.reloadEdit(cx2)),
    { enabled: idle, tip: "Read this key again; the typed text stays in the editor" }
  );
  if (e.step === "edit") {
    return v_flex9().id("k8s-edit").flex_none().gap(6).child(Editor.new(e.state).h(EDITOR_H).w_full().rounded(6).border_1().border_color(t.border).bg(t.background).text_size(12)).when(e.error !== null, (el) => el.child(errorLine(t, e))).child(h_flex8().flex_none().gap(8).items_center().child(page.button(t, "k8s-edit-review", "Review", (cx) => page.reviewEdit(cx), { primary: true, enabled: idle, tip: "See what would change; nothing is written yet" })).children(e.error !== null ? [reload()] : []).child(cancel).child(div9().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child("Nothing is written until Apply")));
  }
  const d = page.editDiff();
  const stale = e.error?.kind === "conflict";
  const what = !d.changed ? "No changes" : d.added + d.removed === 0 ? "Only line endings differ" : `+${d.added} \u2212${d.removed} lines${d.endings ? ` \xB7 line endings change too (${d.endings})` : ""}`;
  return v_flex9().id("k8s-edit-review-box").flex_none().p(10).gap(6).rounded(6).border_1().border_color(t.border).bg(t.hover).child(div9().flex_none().text_size(12.5).font_semibold().whitespace_normal().text_color(WARN).child(`Change ${e.key} in ${e.name}?`)).child(div9().flex_none().text_size(12).whitespace_normal().text_color(t.dim).child(`Namespace ${e.namespace} \xB7 cluster ${e.clusterName}`)).child(div9().flex_none().text_size(12).child(what)).when(d.changed, (el) => el.child(diffRows(page, t, d.ops))).when(e.error !== null, (el) => el.child(errorLine(t, e))).child(h_flex8().flex_none().pt(2).gap(8).items_center().child(page.button(
    t,
    "k8s-edit-apply",
    e.applying ? "Working\u2026" : "Apply",
    (cx) => page.run(cx, (cx2) => page.applyEdit(cx2)),
    { primary: true, enabled: idle && d.changed && !stale, tip: stale ? "It changed on the cluster: Reload first" : "Write this one key to the cluster" }
  )).children(e.error !== null ? [reload()] : []).child(page.button(t, "k8s-edit-back", "Back to editing", (cx) => page.backToEdit(cx), { enabled: idle })).child(cancel));
}

// src/mods/dock-k8s/config-detail.js
var DOTS = "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
var plural = (n3, what) => `${n3} ${what}${n3 === 1 ? "" : "s"}`;
function valueBox(page, t, key, text) {
  const all = page.valueAll.has(key);
  const v = valueView(text, all);
  const long = all || v.cut;
  return v_flex10().flex_none().gap(4).child(v_flex10().flex_none().p(8).rounded(6).bg(t.raised ?? t.selected).font_family(page.mono).text_size(11.5).children(v.lines.map((l) => div10().flex_none().whitespace_normal().child(l === "" ? " " : l)))).when(long, (el) => el.child(h_flex9().flex_none().gap(8).items_center().child(page.button(t, `k8s-cfg-all-${key}`, all ? "Show less" : "Show all", (cx) => page.toggleValueAll(key, cx))).child(div10().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(all && v.cut ? `The first ${v.lines.length} of ${plural(v.total.lines, "line")}; Copy takes all of it` : `${plural(v.total.lines, "line")} \xB7 ${v.total.chars} chars`))));
}
var keyBlock = (t, id, key, right, under) => v_flex10().id(id).flex_none().pt(10).gap(4).child(h_flex9().flex_none().gap(6).items_center().child(div10().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().child(key)).children(right)).children(under);
var editOf = (page) => page.valueEdit && page.valueEdit.kind === page.selectedKind && page.valueEdit.name === page.selected ? page.valueEdit : null;
var canEdit = (page) => page.valueEdit === null && page.editBusy === null && page.secretBusy === null && !page.detail?.gone;
var editNote = (page, t, key) => page.editNote?.key === key ? [div10().id(`k8s-edit-note-${key}`).flex_none().text_size(12).whitespace_normal().text_color(WARN).child(page.editNote.text)] : [];
function configMapKeys(page, m, t) {
  const e = editOf(page);
  return [
    ...e && !m.data.some((x) => x.key === e.key) ? [keyBlock(t, `k8s-cfg-key-${e.key}`, e.key, [], [editBox(page, t)])] : [],
    // its key left the object: the typed text stays reachable
    ...m.data.map(({ key, value }) => e?.key === key ? keyBlock(t, `k8s-cfg-key-${key}`, key, [], [editBox(page, t)]) : keyBlock(
      t,
      `k8s-cfg-key-${key}`,
      key,
      [
        ...KEY_OK.test(key) ? [page.button(t, `k8s-cfg-edit-${key}`, "Edit", (cx) => page.run(cx, (cx2) => page.startValueEdit(key, cx2)), { enabled: canEdit(page), tip: "Edit this value; nothing is written until Apply" })] : [],
        page.button(t, `k8s-cfg-copy-${key}`, page.copied === key ? "Copied" : "Copy", (cx) => page.copyValue(key, cx), { tip: "Copy the whole value" })
      ],
      [valueBox(page, t, key, value), ...editNote(page, t, key)]
    )),
    ...m.binary.map(({ key, bytes }) => keyBlock(t, `k8s-cfg-key-${key}`, key, [], [line(t, `binary, ${plural(bytes, "byte")}`)]))
  ];
}
function secretKey(page, key, t) {
  if (!KEY_OK.test(key)) return keyBlock(t, `k8s-sec-key-${key}`, key, [], [line(t, "This key's name can't be read here")]);
  if (editOf(page)?.key === key) return keyBlock(t, `k8s-sec-key-${key}`, key, [], [editBox(page, t)]);
  const free = page.editBusy === null;
  const shown = page.secretValues.has(key);
  const busy = page.secretBusy === key;
  const note2 = page.secretNote?.key === key ? page.secretNote.text : null;
  return keyBlock(t, `k8s-sec-key-${key}`, key, [
    page.button(
      t,
      `k8s-sec-eye-${key}`,
      busy ? "\u2026" : shown ? "Hide" : "Show",
      (cx) => shown ? page.hideSecret(key, cx) : page.run(cx, (cx2) => page.revealSecret(key, cx2)),
      { enabled: free && (shown || page.secretBusy === null), primary: shown, tip: shown ? "Hide this value and forget it" : "Fetch this one key's value and show it" }
    ),
    page.button(
      t,
      `k8s-sec-copy-${key}`,
      page.copied === key ? "Copied" : "Copy",
      (cx) => page.run(cx, (cx2) => page.copySecret(key, cx2)),
      { enabled: free && page.secretBusy === null, tip: shown ? "Copy this value" : "Fetch this one key's value and copy it; it isn't shown or kept" }
    ),
    page.button(
      t,
      `k8s-sec-edit-${key}`,
      page.editBusy === key ? "\u2026" : "Edit",
      (cx) => page.run(cx, (cx2) => page.startValueEdit(key, cx2)),
      { enabled: canEdit(page), tip: "Fetch this one key's value into an editor; nothing is written until Apply" }
    )
  ], [
    shown ? valueBox(page, t, key, page.secretValues.get(key)) : line(t, DOTS),
    ...note2 ? [div10().id(`k8s-sec-note-${key}`).flex_none().text_size(12).whitespace_normal().text_color(WARN).child(note2)] : [],
    ...editNote(page, t, key)
  ]);
}
function configPanel(page, t) {
  const secret = page.selectedKind === "secret";
  const what = secret ? "secret" : "config map";
  const d = page.detail?.kind === page.selectedKind ? page.detail : { loading: false, model: null, error: null };
  const m = d.model;
  const now = page.now();
  const count = m === null ? 0 : secret ? m.keys.length : m.data.length + m.binary.length;
  const body = () => v_flex10().px(14).pb(14).when(Boolean(d.gone), (el) => el.child(div10().id("k8s-detail-gone").pt(10).flex_none().text_size(12).whitespace_normal().text_color(WARN).child(`This ${what} is gone from the namespace`))).when(Boolean(d.error), (el) => el.child(div10().id("k8s-detail-error").pt(10).flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(d.error))).when(m === null && d.loading, (el) => el.child(div10().pt(10).child(line(t, "Loading\u2026")))).when(m !== null, (el) => el.child(div10().pt(10).flex_none()).children(secret ? [field2(t, "Type", m.type)] : []).child(field2(t, "Created", startedText(m.created, now))).children(m.changed ? [field2(t, "Changed", startedText(m.changed, now))] : []).child(field2(t, "Keys", plural(count, "key"))).child(heading2(t, secret ? "KEYS \xB7 VALUES HIDDEN UNTIL SHOWN" : "DATA")).when(count === 0 && !editOf(page), (x) => x.child(line(t, "No keys"))).children(secret ? [...editOf(page) && !m.keys.includes(editOf(page).key) ? [editOf(page).key] : [], ...m.keys].map((key) => secretKey(page, key, t)) : configMapKeys(page, m, t)));
  return v_flex10().id("k8s-detail").w(panelWidth(page.mainW)).flex_none().min_h(0).border_l(1).border_color(t.border).child(titleRow(page, t, d.loading ? "Loading\u2026" : `Load this ${what} again`)).child(h_flex9().id("k8s-panel-when").h(28).px(14).flex_none().items_center().border_b(1).border_color(t.border).child(loadedText(page, t, d))).when(page.panelMessage != null, (el) => el.child(message(page, t))).child(scrollContent("k8s-detail-body", body()));
}

// src/mods/dock-k8s/main.js
var MOD = "dock-k8s";
var BADGE_KEY = `dock.page.badge.${MOD}`;
var VIEW_STORE = "dock-k8s.view";
var TICK_MS = 3e4;
var FAST_MS = 2e3;
var FAST_FOR_MS = 2e4;
var LOOP_MS = 1e3;
var REFRESH = {
  overview: ["pods", "deployments", "events"],
  pods: ["pods", "events"],
  deployments: ["deployments", "events"],
  events: ["events"],
  configmaps: ["configmaps", "events"],
  secrets: ["secrets", "events"],
  settings: []
};
var CALLS = { pods: podsCall, deployments: deploymentsCall, events: (ns) => eventsCall(ns), configmaps: configMapsCall, secrets: secretsCall };
var PARSE = { pods: parsePods, deployments: parseDeployments, events: parseEvents, configmaps: parseConfigList, secrets: parseConfigList };
var emptyRows = () => ({ pods: [], deployments: [], events: [], configmaps: [], secrets: [] });
var noneLoaded = () => ({ pods: false, deployments: false, events: false, configmaps: false, secrets: false });
var LISTS = {
  pods: { kind: "pod", shown: shownPods, scroll: "podScroll" },
  deployments: { kind: "deployment", shown: shownDeployments, scroll: "depScroll" },
  configmaps: { kind: "configmap", shown: shownConfigMaps, scroll: "cmScroll" },
  secrets: { kind: "secret", shown: shownSecrets, scroll: "secretScroll" }
};
var TAB_OF = { pod: "pods", deployment: "deployments", configmap: "configmaps", secret: "secrets" };
var FIELDS = Object.keys(K8S_DEFAULTS).filter((k) => k !== "v");
var NUMBER_FIELDS = ["refreshSeconds", "logLines", "timeoutSeconds"];
var TEXT_FIELDS = [...NUMBER_FIELDS, "kubectl"];
var msg3 = (e) => String(e?.message ?? e);
var copy = (x) => JSON.parse(JSON.stringify(x));
var same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
var contextLines = (stdout) => String(stdout ?? "").split("\n").map((l) => l.replace(/\r$/, "").trim()).filter(Boolean);
var K8s = class extends View {
  init(_props, cx) {
    this.tab = "overview";
    this.settings = null;
    this.settingsText = null;
    this.seenText = null;
    this.problem = null;
    this.draft = { ...pick(copy(K8S_DEFAULTS)), dirty: false };
    this.conflict = false;
    this.formMessage = null;
    this.saving = false;
    this.addFlow = null;
    this.addBusy = false;
    this.editing = null;
    this.addSeq = 0;
    this.saveMessage = null;
    this.authPaused = false;
    this.selectedKind = "pod";
    this.valueAll = /* @__PURE__ */ new Set();
    this.copied = null;
    this.secretValues = /* @__PURE__ */ new Map();
    this.secretSeq = 0;
    this.secretBusy = null;
    this.secretNote = null;
    this.valueEdit = null;
    this.editSeq = 0;
    this.editBusy = null;
    this.editNote = null;
    this.writeOutcome = null;
    this.applyN = 0;
    this.swept = false;
    this.panelTab = "detail";
    this.logs = null;
    this.panelMessage = null;
    this.confirm = null;
    this.acting = false;
    this.fastUntil = 0;
    this.logSeq = 0;
    this.mono = "monospace";
    this.mainW = null;
    this.clusterId = null;
    this.target = null;
    this.namespace = null;
    this.rows = emptyRows();
    this.loaded = noneLoaded();
    this.prevRestarts = /* @__PURE__ */ new Map();
    this.loadedAt = null;
    this.error = null;
    this.busy = false;
    this.busyToken = 0;
    this.view = null;
    this.search = "";
    this.podFilter = null;
    this.namespaces = [];
    this.nsTyped = false;
    this.nsFailed = false;
    this.nsSeq = 0;
    this.nsFor = null;
    this.menu = null;
    this.selected = null;
    this.detail = null;
    this.detailSeq = 0;
    this.wasShown = false;
    this.lastFullAt = 0;
    this.lastBadgeAt = 0;
    this.badgeClearedNoCluster = false;
    this.podScroll = ScrollHandle.new();
    this.depScroll = ScrollHandle.new();
    this.cmScroll = ScrollHandle.new();
    this.secretScroll = ScrollHandle.new();
    this.logScroll = ScrollHandle.new();
    this.inputs = {};
    for (const key of TEXT_FIELDS) {
      this.inputs[key] = InputState.new({ placeholder: String(K8S_DEFAULTS[key]) });
      this.inputs[key].on("change", (_e, cx2) => this.setField(key, this.inputs[key].value(), cx2));
    }
    this.inputs.kubeconfigPath = InputState.new({ placeholder: "~/.kube/other.yaml" });
    this.inputs.kubeconfigPath.on("submit", (_e, cx2) => {
      const path = this.inputs.kubeconfigPath.value();
      this.run(cx2, (cx3) => this.useKubeconfig(path, cx3));
    });
    this.inputs.clusterName = InputState.new({ placeholder: "Name" });
    this.inputs.clusterName.on("change", (_e, cx2) => this.setAddField("name", this.inputs.clusterName.value(), cx2));
    this.inputs.clusterNamespace = InputState.new({ placeholder: "default" });
    this.inputs.clusterNamespace.on("change", (_e, cx2) => this.setAddField("namespace", this.inputs.clusterNamespace.value(), cx2));
    this.inputs.search = InputState.new({ placeholder: "Search by name" });
    this.inputs.search.on("change", (_e, cx2) => this.setSearch(this.inputs.search.value(), cx2));
    this.inputs.namespace = InputState.new({ placeholder: "Type a namespace, Enter" });
    this.inputs.namespace.on("submit", (_e, cx2) => this.selectNamespace(this.inputs.namespace.value(), cx2));
    if (checking()) return;
    cx.spawn(async (cx2) => {
      await this.load(cx2);
      cx2.notify();
      await this.loadNamespaces(cx2);
    });
    cx.timer.every(TICK_MS, (cx2) => cx2.spawn(async (cx3) => this.reloadSettings(cx3)));
    cx.timer.every(LOOP_MS, (cx2) => this.tick(cx2));
    cx.spawn(async (cx2) => {
      for (; ; ) {
        const c = await nextCommand();
        try {
          this.command(c, cx2);
        } catch (e) {
          console.log(`dock-k8s: command ${c} failed: ${msg3(e)}`);
        }
        cx2.notify();
      }
    });
  }
  // Commands (`herdr-app do dock-k8s.<name>`; keys.json can bind them): tab-<overview|pods|deployments|events|configmaps|
  // secrets|settings>, next / prev (on a list whose rows open a panel: the next or previous row, its panel open), close (the panel),
  // refresh; with a pod's panel open: detail / logs (its tabs), logs-container (the next container's logs),
  // logs-previous (toggles the previous run); restart (opens the panel's Restart confirm: the pod's, or the
  // deployment's on its panel; nothing here answers it yes), cancel (closes it); value-all (the first long value of a
  // config map's panel, or of a secret's shown values, opens or closes); edit (the editor on a config map's first key),
  // review (its diff), cancel (also closes an edit). Nothing here shows or copies a secret's value, opens a secret's
  // editor, or applies an edit.
  command(c, cx) {
    if (c.startsWith("tab-")) {
      const id = c.slice(4);
      if (id === "settings" || TABS.some((x) => x.id === id)) this.showTab(id, cx);
    } else if (c === "next" || c === "prev") {
      const l = LISTS[this.tab];
      if (!l) return;
      const order = l.shown(this).map((x) => x.name);
      if (order.length === 0) return;
      const i = this.selectedKind === l.kind ? order.indexOf(this.selected) : -1;
      const j = i < 0 ? c === "next" ? 0 : order.length - 1 : Math.min(order.length - 1, Math.max(0, i + (c === "next" ? 1 : -1)));
      if (i >= 0 && j === i) return;
      this[l.scroll].scroll_to_item(j);
      this.run(cx, (cx2) => this.openRow(l.kind, order[j], cx2));
    } else if (c === "detail" || c === "logs") this.showPanelTab(c, cx);
    else if (c === "logs-container") {
      const names = (this.detail?.model?.containers ?? []).map((x) => x.name);
      if (this.panelTab !== "logs" || !this.logs || names.length === 0) return;
      this.setLogContainer(names[(names.indexOf(this.logs.container) + 1) % names.length], cx);
    } else if (c === "logs-previous") {
      if (this.panelTab === "logs" && this.logs) this.toggleLogPrevious(cx);
    } else if (c === "restart") {
      if (this.selectedKind === "deployment") this.askRestartDeployment(cx);
      else this.askRestartPod(cx);
    } else if (c === "cancel") {
      if (this.valueEdit) this.cancelEdit(cx);
      else this.cancelConfirm(cx);
    } else if (c === "edit") {
      const key = this.selectedKind === "configmap" && this.detail?.kind === "configmap" ? this.detail.model?.data.find((x) => KEY_OK.test(x.key))?.key : null;
      if (key) this.run(cx, (cx2) => this.startValueEdit(key, cx2));
    } else if (c === "review") this.reviewEdit(cx);
    else if (c === "value-all") this.toggleFirstLongValue(cx);
    else if (c === "close") this.closeDetail(cx);
    else if (c === "refresh") this.refreshNow(cx);
  }
  // The clock (tests replace it).
  now() {
    return Date.now();
  }
  // Runs f(cx) as a task (a click or a key can't await), then redraws. A throw is logged and shown under the form.
  run(cx, f) {
    cx.spawn(async (cx2) => {
      try {
        await f(cx2);
      } catch (e) {
        console.log(`dock-k8s: ${msg3(e)}`);
        this.formMessage = msg3(e);
      }
      cx2.notify();
    });
  }
  io() {
    return { appHome: slashPath(appHome()), home: slashPath(home()), platform: window()?.platform, readTextFile, writeTextFile, exec };
  }
  // Another kind: its rows at once (the rows kept are this namespace's), an Overview filter dropped.
  showTab(id, cx) {
    const changed = id !== this.tab;
    this.tab = id;
    this.podFilter = null;
    this.menu = null;
    this.confirm = null;
    this.dropSecretValues();
    if (changed) this.dropEdit();
    if (changed) this.refreshNow(cx);
    cx.notify();
  }
  // The settings; the first-run page (no clusters) opens on Settings.
  async load(_cx) {
    const first = this.settings === null;
    if (!this.swept) {
      this.swept = true;
      sweepApplyFiles(this.io());
    }
    this.applyLoaded(await loadK8sSettings(this.io()));
    if (first && this.settings.clusters.length === 0) this.tab = "settings";
  }
  // A file that doesn't parse after a good load keeps the last good settings and shows why; only the first load falls
  // back to the defaults.
  applyLoaded(loaded) {
    this.settingsText = loaded.settingsText;
    this.seenText = loaded.settingsText;
    this.problem = loaded.problem;
    if (loaded.problem && this.settings !== null) return;
    const prev = this.settings?.clusters ?? null;
    this.settings = loaded.settings;
    this.followClusters(prev);
    this.resetDraft();
  }
  // The shown cluster stays while it is still there with the kubeconfig and context it was shown with; else the one
  // this PC showed last (with the namespace last shown in it), else the first one (its default namespace). An id whose
  // kubeconfig or context changed (an Edit, a hand edit, or a removed cluster's id given to a new one) is another
  // cluster: the namespace remembered for it goes, for every cluster (`prev`: the clusters before this change, null
  // on the first load), and the shown one starts on its default namespace. The namespaces remembered for clusters no
  // longer in the file go too. None of that while the file is missing, empty or unreadable: those read as the
  // defaults, with no clusters, and an editor may write the file empty for a moment.
  followClusters(prev) {
    const clusters = this.settings.clusters;
    const saved = readView();
    const ns = { ...saved.ns };
    const real = !this.problem && String(this.settingsText ?? "").replace(/^\uFEFF/, "").trim() !== "";
    if (real) {
      const before = new Map((prev ?? []).map((c2) => [c2.id, targetOf(c2)]));
      for (const id of Object.keys(ns)) {
        const c2 = clusters.find((x) => x.id === id);
        if (!c2 || before.has(id) && before.get(id) !== targetOf(c2)) delete ns[id];
      }
    }
    const cur = clusters.find((c2) => c2.id === this.clusterId) ?? null;
    const same2 = cur !== null && targetOf(cur) === this.target;
    if (cur && !same2) delete ns[cur.id];
    if (Object.keys(ns).length !== Object.keys(saved.ns).length) writeView({ cluster: saved.cluster, ns });
    if (same2) return;
    const c = cur ?? clusters.find((x) => x.id === saved.cluster) ?? clusters[0] ?? null;
    this.showCluster(c, c ? ns[c.id] || c.namespace : null);
  }
  // Cluster c (null: none) in namespace `ns`: the old view goes, and its namespace list (asked again by the tick).
  showCluster(c, ns) {
    this.clusterId = c?.id ?? null;
    this.target = c ? targetOf(c) : null;
    this.namespace = c ? ns : null;
    this.namespaces = c ? [c.namespace] : [];
    this.nsTyped = false;
    this.nsFailed = false;
    this.nsFor = null;
    this.nsSeq++;
    this.clearView();
  }
  // The draft and its inputs from the loaded settings.
  resetDraft() {
    this.draft = { ...pick(copy(this.settings)), dirty: false };
    this.conflict = false;
    for (const key of TEXT_FIELDS) {
      const text = String(this.draft[key] ?? "");
      if (this.inputs[key].value() !== text) this.inputs[key].set_value(text);
    }
  }
  // Re-reads k8s.json: a clean draft follows it; a dirty one keeps its edits under the conflict bar (Save stays
  // checked against the text loaded before, so a Save over the changed file is refused as stale).
  async reloadSettings(cx) {
    if (!this.settings || this.saving) return;
    const text = await readTextFile(k8sPaths(slashPath(appHome())).settingsPath).catch(() => null);
    if (text === this.settingsText) return;
    if (this.draft.dirty) {
      if (text === this.seenText) return;
      this.seenText = text;
      this.conflict = true;
    } else this.applyLoaded(await loadK8sSettings(this.io()));
    cx.notify();
  }
  // ---- the draft ----
  setField(key, value, cx) {
    if (!FIELDS.includes(key)) return;
    if (NUMBER_FIELDS.includes(key)) {
      const text = String(value ?? "").trim();
      this.draft[key] = text === "" ? NaN : Number(text);
    } else this.draft[key] = value;
    if (TEXT_FIELDS.includes(key) && this.inputs[key].value() !== String(value)) this.inputs[key].set_value(String(value));
    this.markDirty();
    this.formMessage = null;
    cx.notify();
  }
  markDirty() {
    this.draft.dirty = !same(pick(this.draft), pick(this.settings));
  }
  // Revert, or the conflict bar's Load file: the unsaved changes go, and the file is read again.
  async revertDraft(cx) {
    this.formMessage = null;
    this.addFlow = null;
    this.editing = null;
    this.applyLoaded(await loadK8sSettings(this.io()));
    this.resetDraft();
    cx.notify();
  }
  async saveSettings(cx) {
    if (this.saving) return;
    this.saveMessage = null;
    if (this.addFlow) {
      this.saveMessage = "Add or cancel the cluster first";
      cx.notify();
      return;
    }
    const next = { ...this.settings, ...copy(pick(this.draft)) };
    const problem = checkK8sSettings(next) ?? (String(next.kubectl ?? "").trim() === "" ? "kubectl path can't be empty" : null);
    if (problem) {
      this.formMessage = problem;
      cx.notify();
      return;
    }
    this.saving = true;
    this.formMessage = null;
    cx.notify();
    try {
      const s = await saveK8sSettings(this.io(), next, this.settingsText);
      if (s.ok) {
        const prev = this.settings.clusters;
        this.settings = next;
        this.settingsText = s.text;
        this.seenText = s.text;
        this.problem = null;
        this.followClusters(prev);
        this.resetDraft();
      } else {
        if (s.stale) this.conflict = true;
        this.formMessage = s.error;
      }
    } finally {
      this.saving = false;
      cx.notify();
    }
  }
  openSettingsFile(cx) {
    if (this.settingsText === null) {
      this.formMessage = "k8s.json doesn't exist yet; Save first";
      cx.notify();
      return;
    }
    const c = openUrlCommand(this.io().platform, k8sPaths(slashPath(appHome())).settingsPath);
    cx.spawn(async () => {
      await exec(c.command, c.args).catch(() => null);
    });
  }
  removeCluster(id, cx) {
    if (this.editing?.id === id) this.cancelAdd(cx);
    this.draft.clusters = this.draft.clusters.filter((c) => c.id !== id);
    this.markDirty();
    this.formMessage = null;
    cx.notify();
  }
  // ---- Add cluster ----
  // The draft's kubectl and timeout when the draft can be saved, else the saved ones.
  callSettings() {
    const d = { ...this.settings, ...pick(this.draft) };
    return checkK8sSettings(d) === null && String(d.kubectl ?? "").trim() !== "" ? d : this.settings;
  }
  // `kubectl config get-contexts -o name` (for `kubeconfig`, or kubectl's default when ""): { ok, contexts } or
  // { ok: false, error }.
  async listContexts(kubeconfig) {
    const s = this.callSettings();
    const timeoutS = timeoutSecondsOf(s);
    const c = { kubectl: s.kubectl, context: "", namespace: "", kubeconfig, timeoutS };
    let r;
    try {
      r = await exec(s.kubectl, contextsArgs(kubeconfig), { timeout: (timeoutS + 5) * 1e3 });
    } catch (e) {
      return { ok: false, error: classifyError(e instanceof Error ? e : new Error(String(e)), c).text };
    }
    if (!r || r.code !== 0) return { ok: false, error: r ? classifyError(r, c).text : "kubectl gave no result" };
    return { ok: true, contexts: contextLines(r.stdout) };
  }
  // Add: the box opens at once, then kubectl's default contexts fill it (none when kubectl fails, with why in their
  // place, so Choose file and a typed path still work).
  async startAdd(cx) {
    this.editing = null;
    await this.openSource(cx);
  }
  // Edit: the Add box opens on cluster `id`'s details, prefilled (its namespaces are asked for meanwhile); finishing
  // it replaces that cluster in the draft (same place, same id), and Save writes it, as for Add.
  async startEdit(id, cx) {
    const c = this.draft.clusters.find((x) => x.id === id);
    if (!c) return;
    const kubeconfig = c.kubeconfig || "";
    this.editing = { id, kubeconfig, name: c.name, namespace: c.namespace };
    this.addFlow = { step: "details", kubeconfig, context: c.context, name: c.name, namespace: c.namespace, namespaces: [] };
    this.inputs.clusterName.set_value(c.name);
    this.inputs.clusterNamespace.set_value(c.namespace);
    await this.pickContext(kubeconfig, c.context, cx);
  }
  // Edit's Change context…: back to the first step, keeping the name and namespace typed so far.
  async changeContext(cx) {
    const f = this.addFlow;
    if (!this.editing || f?.step !== "details") return;
    this.editing.name = f.name;
    this.editing.namespace = f.namespace;
    await this.openSource(cx);
  }
  async openSource(cx) {
    const seq = ++this.addSeq;
    this.addFlow = { step: "source", contexts: [], error: null };
    this.formMessage = null;
    this.inputs.kubeconfigPath.set_value(this.editing?.kubeconfig ?? "");
    this.addBusy = true;
    cx.notify();
    try {
      const r = await this.listContexts("");
      if (seq !== this.addSeq) return;
      this.addFlow = { step: "source", contexts: r.ok ? r.contexts : [], error: r.ok ? null : r.error };
    } finally {
      if (seq === this.addSeq) this.addBusy = false;
    }
  }
  cancelAdd(cx) {
    this.addSeq++;
    this.addFlow = null;
    this.saveMessage = null;
    this.editing = null;
    this.addBusy = false;
    this.formMessage = null;
    cx.notify();
  }
  async chooseKubeconfig(cx) {
    let picked = null;
    try {
      picked = await pickFiles({ prompt: "Choose a kubeconfig" });
    } catch (e) {
      this.formMessage = `The file dialog failed: ${msg3(e)}`;
      return;
    }
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    await this.useKubeconfig(slashPath(String(path)), cx);
  }
  // A kubeconfig typed or picked (a leading ~ is the home folder): its contexts, or why kubectl couldn't read it.
  async useKubeconfig(path, cx) {
    let p = String(path ?? "").trim();
    if (p === "") {
      this.formMessage = "Type a kubeconfig path, or Choose file\u2026";
      return;
    }
    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) p = slashPath(home()) + p.slice(1).replace(/\\/g, "/");
    const seq = ++this.addSeq;
    this.formMessage = null;
    this.addBusy = true;
    cx.notify();
    try {
      const r = await this.listContexts(p);
      if (seq !== this.addSeq) return;
      if (!r.ok) this.formMessage = r.error;
      else if (r.contexts.length === 0) this.formMessage = `${p} has no contexts`;
      else if (r.contexts.length === 1) await this.pickContext(p, r.contexts[0], cx);
      else this.addFlow = { step: "context", kubeconfig: p, contexts: r.contexts };
    } finally {
      if (seq === this.addSeq) this.addBusy = false;
    }
  }
  // A context picked: its name and namespace step opens at once ("default" pre-filled, the name the context's; an
  // Edit keeps the cluster's name and namespace), then the cluster's namespaces fill its list (none when it may not
  // list them, or doesn't answer: the namespace is typed then). What was typed meanwhile stays.
  async pickContext(kubeconfig, context, cx) {
    const seq = ++this.addSeq;
    this.formMessage = null;
    this.addBusy = true;
    const open = this.addFlow;
    if (!(open?.step === "details" && open.kubeconfig === kubeconfig && open.context === context)) {
      const name = this.editing?.name ?? context;
      const namespace = this.editing?.namespace ?? "default";
      this.addFlow = { step: "details", kubeconfig, context, name, namespace, namespaces: [] };
      this.inputs.clusterName.set_value(name);
      this.inputs.clusterNamespace.set_value(namespace);
    }
    cx.notify();
    try {
      const r = await runKubectl(this.io(), this.callSettings(), { kubeconfig, context, namespace: "" }, namespacesCall());
      if (seq !== this.addSeq) return;
      if (!r.ok && r.error.kind !== "forbidden") this.formMessage = r.error.text;
      const f = this.addFlow;
      if (f?.step === "details" && f.kubeconfig === kubeconfig && f.context === context) f.namespaces = r.ok ? parseNamespaces(r.stdout) : [];
    } finally {
      if (seq === this.addSeq) this.addBusy = false;
    }
  }
  setAddField(key, value, cx) {
    if (this.addFlow?.step !== "details") return;
    this.addFlow[key] = value;
    cx.notify();
  }
  setAddNamespace(ns, cx) {
    if (this.addFlow?.step !== "details") return;
    this.addFlow.namespace = ns;
    if (this.inputs.clusterNamespace.value() !== ns) this.inputs.clusterNamespace.set_value(ns);
    cx.notify();
  }
  // The cluster goes into the draft (Save writes it): added at the end, or, for an Edit, in the edited one's place
  // with its id (and any other keys it has).
  finishAdd(cx) {
    const f = this.addFlow;
    if (f?.step !== "details") return;
    const editId = this.editing?.id ?? null;
    const name = String(f.name ?? "").trim();
    const namespace = String(f.namespace ?? "").trim();
    if (name === "") this.formMessage = "Give the cluster a name";
    else if (namespace === "") this.formMessage = "Give a default namespace";
    else if (this.draft.clusters.some((c) => c.name === name && c.id !== editId)) this.formMessage = `A cluster is already named ${name}`;
    else {
      const entry2 = { name, kubeconfig: f.kubeconfig, context: f.context, namespace };
      this.draft.clusters = editId !== null ? this.draft.clusters.map((c) => c.id === editId ? { ...c, ...entry2 } : c) : [...this.draft.clusters, { id: newClusterId(this.draft.clusters), ...entry2 }];
      this.addSeq++;
      this.addFlow = null;
      this.editing = null;
      this.formMessage = null;
      this.saveMessage = null;
      this.markDirty();
    }
    cx.notify();
  }
  // ---- cluster, namespace, search ----
  cluster() {
    return this.settings?.clusters.find((c) => c.id === this.clusterId) ?? null;
  }
  viewKey() {
    return `${this.clusterId}|${this.namespace}|${this.tab}`;
  }
  // The rows, errors, detail and Pages badge of the view shown go (another cluster or namespace): the badge never
  // counts a view that is no longer shown. Called only from handlers and tasks (setShared is a host call).
  clearView() {
    this.view = null;
    this.rows = emptyRows();
    this.loaded = noneLoaded();
    this.prevRestarts = /* @__PURE__ */ new Map();
    this.loadedAt = null;
    this.error = null;
    this.fastUntil = 0;
    this.dropDetail();
    setShared2(BADGE_KEY, null);
  }
  selectCluster(id, cx) {
    const c = this.settings?.clusters.find((x) => x.id === id);
    this.menu = null;
    if (!c || c.id === this.clusterId) return cx.notify();
    const saved = readView();
    this.showCluster(c, saved.ns[c.id] || c.namespace);
    writeView({ cluster: c.id, ns: { ...saved.ns, [c.id]: this.namespace } });
    this.refreshNow(cx);
    cx.spawn(async (cx2) => this.loadNamespaces(cx2));
    cx.notify();
  }
  selectNamespace(ns, cx) {
    const name = String(ns ?? "").trim();
    this.menu = null;
    if (name === "" || !this.cluster() || name === this.namespace) return cx.notify();
    this.namespace = name;
    const saved = readView();
    writeView({ cluster: this.clusterId, ns: { ...saved.ns, [this.clusterId]: name } });
    this.clearView();
    this.refreshNow(cx);
    cx.notify();
  }
  // The namespace switch's list: the cluster's default first, then the others by name. When the cluster may not list
  // them (Forbidden) one is typed instead. Any other failure (no answer, signed out) keeps the list, with the default
  // and the namespace shown, marked failed: ⟳ and the next refresh that goes through ask again. It never touches
  // the table or its error.
  async loadNamespaces(cx) {
    const c = this.cluster();
    if (!c) return;
    const seq = ++this.nsSeq;
    this.nsFor = c.id;
    const r = await runKubectl(this.io(), this.settings, c, namespacesCall());
    if (seq !== this.nsSeq || this.clusterId !== c.id) return;
    const forbidden = !r.ok && r.error.kind === "forbidden";
    this.nsTyped = forbidden;
    this.nsFailed = !r.ok && !forbidden;
    const listed = r.ok ? parseNamespaces(r.stdout) : this.namespace ? [this.namespace] : [];
    this.namespaces = [c.namespace, ...listed.filter((n3) => n3 !== c.namespace)];
    cx?.notify();
  }
  // A namespace list that failed (not Forbidden) is asked again, once at a time (the mark is set again if it fails).
  retryNamespaces(cx) {
    if (!this.nsFailed || !this.cluster()) return;
    this.nsFailed = false;
    cx.spawn(async (cx2) => this.loadNamespaces(cx2));
  }
  setSearch(text, cx) {
    this.search = String(text ?? "");
    if (this.inputs.search.value() !== this.search) this.inputs.search.set_value(this.search);
    cx.notify();
  }
  // An Overview count: Pods, filtered to it.
  openOverviewFilter(key, cx) {
    this.showTab("pods", cx);
    this.podFilter = key;
    cx.notify();
  }
  clearPodFilter(cx) {
    this.podFilter = null;
    cx.notify();
  }
  toggleMenu(which, cx) {
    this.menu = this.menu === which ? null : which;
    cx.notify();
  }
  // ---- the pod detail ----
  // The cluster and namespace part of viewKey(): a detail reply is used only while it is the same (the tab may change).
  placeKey() {
    return `${this.clusterId}|${this.namespace}`;
  }
  // A pod row clicked: the panel opens on it and loads it (a newer click takes over from a load still running).
  async openPod(name, cx) {
    if (!this.cluster() || !NAME_OK.test(String(name ?? ""))) return;
    if (name !== this.selected || this.selectedKind !== "pod") this.dropPanelState();
    this.selected = name;
    this.selectedKind = "pod";
    await this.loadDetail(cx);
  }
  // A deployment row clicked: its panel, beside the Deployments table.
  async openDeployment(name, cx) {
    if (!this.cluster() || !NAME_OK.test(String(name ?? ""))) return;
    if (name !== this.selected || this.selectedKind !== "deployment") this.dropPanelState();
    this.selected = name;
    this.selectedKind = "deployment";
    await this.loadDetail(cx);
  }
  // A config map or secret row clicked (`kind`: "configmap" | "secret"): its panel, beside its table.
  async openConfig(kind, name, cx) {
    if (!this.cluster() || !NAME_OK.test(String(name ?? ""))) return;
    if (name !== this.selected || this.selectedKind !== kind) this.dropPanelState();
    this.selected = name;
    this.selectedKind = kind;
    await this.loadDetail(cx);
  }
  openRow(kind, name, cx) {
    if (kind === "pod") return this.openPod(name, cx);
    if (kind === "deployment") return this.openDeployment(name, cx);
    return this.openConfig(kind, name, cx);
  }
  // A pod in the deployment's panel: the Pods tab, with that pod's panel.
  openPodFromDeployment(name, cx) {
    this.showTab("pods", cx);
    this.run(cx, (cx2) => this.openPod(name, cx2));
  }
  // What belongs to the object the panel showed: its logs, its confirm and how its last action went.
  dropPanelState() {
    this.dropLogs();
    this.panelMessage = null;
    this.confirm = null;
    this.valueAll = /* @__PURE__ */ new Set();
    this.dropSecretValues();
    this.dropEdit();
  }
  // ---- a config map's or a secret's values ----
  // Whatever of a secret is shown, or on its way, is forgotten.
  dropSecretValues() {
    this.secretValues.clear();
    this.secretBusy = null;
    this.secretNote = null;
    this.copied = null;
    this.secretSeq++;
  }
  toggleValueAll(key, cx) {
    if (this.valueAll.has(key)) this.valueAll.delete(key);
    else this.valueAll.add(key);
    cx.notify();
  }
  // The `value-all` command: the first long value of the panel (a secret's only when shown) opens, or closes.
  toggleFirstLongValue(cx) {
    if (!this.detail?.model || this.detail.kind !== this.selectedKind) return;
    const values = this.selectedKind === "configmap" ? this.detail.model.data.map((x) => [x.key, x.value]) : this.selectedKind === "secret" ? [...this.secretValues] : [];
    const first = values.find(([key, value]) => this.valueAll.has(key) || valueView(value, false).cut);
    if (first) this.toggleValueAll(first[0], cx);
  }
  // A config map's Copy: the whole value, not the part drawn.
  copyValue(key, cx) {
    const entry2 = this.selectedKind === "configmap" ? this.detail?.model?.data?.find((x) => x.key === key) : null;
    if (!entry2) return;
    cx.write_to_clipboard(entry2.value);
    this.copied = key;
    cx.notify();
  }
  // One key's value of the secret shown, by its own kubectl call -> the text, or null (secretNote says why, unless
  // the panel moved on meanwhile: that reply is dropped). One call at a time. The note is never kubectl's own output:
  // a template that fails makes kubectl print the object it was given.
  async fetchSecretValue(key, cx, use = () => {
  }) {
    const c = this.cluster();
    const name = this.selected;
    if (!c || !name || this.selectedKind !== "secret" || this.secretBusy !== null || !KEY_OK.test(String(key ?? ""))) return null;
    if (!this.detail?.model?.keys?.includes(key)) return null;
    const ns = this.namespace;
    const place = this.placeKey();
    const seq = this.secretSeq;
    const current = () => seq === this.secretSeq && this.selected === name && this.selectedKind === "secret" && this.placeKey() === place;
    this.secretBusy = key;
    this.secretNote = null;
    cx.notify();
    let value = null;
    let note2 = null;
    try {
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, secretValueCall(ns, name, key), { object: name });
      if (!r.ok) note2 = secretErrorText(r.error, "key");
      else {
        const v = secretValueOf(r.stdout);
        if (!v.found) note2 = `${name} has no key ${key} now; \u27F3 loads its keys again`;
        else if (isBinaryText(v.value)) note2 = "binary value, not shown";
        else value = v.value;
      }
    } catch {
      note2 = "kubectl couldn't read this key";
    }
    if (!current()) {
      cx.notify();
      return null;
    }
    this.secretBusy = null;
    if (note2) this.secretNote = { key, text: note2 };
    if (value !== null) use(value);
    cx.notify();
    return value;
  }
  // Show: the key's value is fetched and kept while it is shown.
  async revealSecret(key, cx) {
    await this.fetchSecretValue(key, cx, (value) => {
      this.secretValues.set(key, value);
    });
  }
  // Hide: the value is forgotten (and a fetch still running is for nothing).
  hideSecret(key, cx) {
    this.secretValues.delete(key);
    this.valueAll.delete(key);
    this.secretBusy = null;
    this.secretSeq++;
    cx.notify();
  }
  // Copy: the shown value, or one fetched for this and not kept.
  async copySecret(key, cx) {
    const take = (value) => {
      cx.write_to_clipboard(value);
      this.copied = key;
    };
    if (this.secretValues.has(key)) {
      take(this.secretValues.get(key));
      cx.notify();
      return;
    }
    await this.fetchSecretValue(key, cx, take);
  }
  // ---- editing one key's value ----
  // The edit, its typed text and a fetch for it still running are forgotten.
  dropEdit() {
    if (this.valueEdit) releaseValueEditor(this.valueEdit.state);
    this.valueEdit = null;
    this.editBusy = null;
    this.editNote = null;
    this.editSeq++;
  }
  // Whether the edit still names what is shown: the same cluster (and kubeconfig and context), namespace and object.
  editHolds(e) {
    const c = this.cluster();
    return Boolean(c) && c.id === e.clusterId && targetOf(c) === e.target && this.namespace === e.namespace && this.selected === e.name && this.selectedKind === e.kind;
  }
  // A secret key's value with the version it was read at, by one call -> { ok: true, value, resourceVersion } or
  // { ok: false, text } in the page's own words (never kubectl's output).
  async readSecretKey(c, ns, name, key) {
    try {
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, secretEditCall(ns, name, key), { object: name });
      if (!r.ok) return { ok: false, text: secretErrorText(r.error, "key") };
      const v = secretEditOf(r.stdout);
      if (!v.found || !v.resourceVersion) return { ok: false, text: `${key} couldn't be read from ${name}: it may be gone; \u27F3 loads its keys again` };
      return { ok: true, value: v.value, resourceVersion: v.resourceVersion };
    } catch {
      return { ok: false, text: "kubectl couldn't read this key" };
    }
  }
  // Edit on one key of the panel's config map (its value and version from the panel's own read) or secret (both
  // fetched now, by one call). One edit at a time. A value that can't be edited says why under its key.
  async startValueEdit(key, cx) {
    const c = this.cluster();
    const name = this.selected;
    const kind = this.selectedKind;
    if (!c || !name || kind !== "configmap" && kind !== "secret" || this.valueEdit || this.editBusy !== null || this.secretBusy !== null) return;
    if (!KEY_OK.test(String(key ?? ""))) return;
    const m = this.detail?.kind === kind ? this.detail.model : null;
    if (!m || m.name !== name || this.detail.gone) return;
    const ns = this.namespace;
    const refuse = (text) => {
      this.editNote = { key, text };
      cx.notify();
    };
    this.editNote = null;
    let base;
    let resourceVersion;
    if (kind === "configmap") {
      const entry2 = m.data.find((x) => x.key === key);
      if (!entry2) return;
      base = entry2.value;
      resourceVersion = m.resourceVersion;
    } else {
      if (!m.keys.includes(key)) return;
      const place = this.placeKey();
      const seq = this.editSeq;
      this.editBusy = key;
      cx.notify();
      const got = await this.readSecretKey(c, ns, name, key);
      if (seq !== this.editSeq || this.selected !== name || this.selectedKind !== kind || this.placeKey() !== place) {
        cx.notify();
        return;
      }
      this.editBusy = null;
      if (!got.ok) return refuse(got.text);
      base = got.value;
      resourceVersion = got.resourceVersion;
    }
    if (!resourceVersion) return refuse("This object's version couldn't be read: it can't be edited here");
    const why = editRefusal(base);
    if (why) return refuse(why);
    const state = makeValueEditor(base);
    if (state.value() !== base) {
      releaseValueEditor(state);
      return refuse("The editor would change this value's line endings: it can't be edited here");
    }
    this.panelMessage = null;
    this.valueEdit = { kind, name, namespace: ns, clusterId: c.id, clusterName: c.name, target: targetOf(c), key, base, resourceVersion, state, step: "edit", applying: false, loading: false, error: null };
    cx.notify();
  }
  // What Apply would change: the line diff of the value as read against the editor's text.
  editDiff() {
    const e = this.valueEdit;
    if (!e) return { ops: [], added: 0, removed: 0, changed: false, endings: null };
    const text = e.state.value();
    const ops = lineDiff(e.base, text);
    const crlf = (s) => s.includes("\r\n");
    return { ops, ...diffStats(ops), changed: text !== e.base, endings: crlf(e.base) === crlf(text) ? null : crlf(e.base) ? "CRLF \u2192 LF" : "LF \u2192 CRLF" };
  }
  reviewEdit(cx) {
    const e = this.valueEdit;
    if (!e || e.applying || e.loading || e.step !== "edit") return;
    e.step = "review";
    cx.notify();
  }
  backToEdit(cx) {
    const e = this.valueEdit;
    if (!e || e.applying || e.loading) return;
    e.step = "edit";
    cx.notify();
  }
  cancelEdit(cx) {
    if (!this.valueEdit || this.valueEdit.applying) return;
    this.dropEdit();
    cx.notify();
  }
  // The review step's own button: one patch of the one key, carrying the version the value was read at, so the API
  // server refuses it when the object changed since. Never repeated: a press while it runs, off the review step, with
  // nothing changed, or after a conflict (until Reload) does nothing; an edit that no longer names what is shown is
  // dropped unrun.
  async applyEdit(cx) {
    const e = this.valueEdit;
    if (!e || e.step !== "review" || e.applying || e.loading) return;
    if (!this.editHolds(e)) {
      this.dropEdit();
      cx.notify();
      return;
    }
    if (e.error?.kind === "conflict") return;
    const text = e.state.value();
    if (text === e.base) return;
    if (this.detail?.gone) {
      e.error = { kind: "gone", text: `${e.name} is gone from the namespace. Nothing was written.` };
      cx.notify();
      return;
    }
    const why = editRefusal(text);
    if (why) {
      e.error = { kind: "refused", text: `The new text can't be written (${why.split(":")[0]}). Nothing was written.` };
      cx.notify();
      return;
    }
    const c = this.cluster();
    e.applying = true;
    e.error = null;
    this.panelMessage = null;
    this.writeOutcome = null;
    cx.notify();
    let r;
    try {
      r = await applyPatch(this.io(), this.settings, c, { kind: e.kind, namespace: e.namespace, name: e.name, key: e.key, resourceVersion: e.resourceVersion, text }, { ms: this.now(), n: ++this.applyN });
    } catch {
      r = { ok: false, error: { kind: "other", text: "the change couldn't be sent" } };
    }
    e.applying = false;
    const live = this.valueEdit === e;
    const left = r.leftover ? ` Its temporary file couldn't be deleted: ${r.leftover}` : "";
    if (r.ok) {
      const said = r.leftover ? { ok: false, text: `Saved ${e.key} in ${e.name}, but its temporary file couldn't be deleted: ${r.leftover}` } : { ok: true, text: `Saved ${e.key} in ${e.name}` };
      if (live) {
        this.dropEdit();
        this.panelMessage = said;
        this.run(cx, (cx2) => this.loadDetail(cx2));
      } else this.writeOutcome = said;
    } else {
      const error = { kind: r.error.kind, text: editErrorText(r.error, e.kind) + left };
      if (live) e.error = error;
      else this.writeOutcome = { ok: false, text: `${e.key} in ${e.name} was not saved: ${error.text}` };
    }
    cx.notify();
  }
  dismissWriteOutcome(cx) {
    this.writeOutcome = null;
    cx.notify();
  }
  // Reload, after a write was refused or failed: the key's value and version are read again and become what the
  // typed text is compared with; the typed text stays in the editor.
  async reloadEdit(cx) {
    const e = this.valueEdit;
    if (!e || e.applying || e.loading) return;
    if (!this.editHolds(e)) {
      this.dropEdit();
      cx.notify();
      return;
    }
    const c = this.cluster();
    e.loading = true;
    cx.notify();
    let got;
    if (e.kind === "configmap") {
      const used = await this.loadConfig(cx);
      const d = this.detail;
      const entry2 = d?.kind === "configmap" && !d.error ? d.model?.data.find((x) => x.key === e.key) : null;
      got = !used ? { ok: false, text: "another load took over; Reload again" } : d?.error ? { ok: false, text: d.error } : entry2 ? { ok: true, value: entry2.value, resourceVersion: d.model.resourceVersion } : { ok: false, text: `${e.name} has no key ${e.key} now` };
    } else got = await this.readSecretKey(c, e.namespace, e.name, e.key);
    if (this.valueEdit !== e) return;
    e.loading = false;
    if (!got.ok || !got.resourceVersion) e.error = { kind: e.error?.kind ?? "other", text: `Couldn't load it again: ${got.ok ? "its version couldn't be read" : got.text}` };
    else {
      e.base = got.value;
      e.resourceVersion = got.resourceVersion;
      e.step = "edit";
      e.error = null;
    }
    cx.notify();
  }
  // The panel's ⟳: the tab shown loads again.
  async reloadDetail(cx) {
    if (!this.selected) return;
    if (this.panelTab === "logs") await this.loadLogs(cx);
    else await this.loadDetail(cx);
  }
  // ---- the panel's Logs tab ----
  // The panel goes back to Detail with no log text; a logs load still running is dropped.
  dropLogs() {
    this.panelTab = "detail";
    this.logs = null;
    this.logSeq++;
  }
  // The panel's Detail or Logs tab. Logs loads the first time it is shown for the pod (the text is kept after that).
  showPanelTab(tab, cx) {
    if (!this.selected || tab === "logs" && this.selectedKind !== "pod") return;
    if (tab !== this.panelTab) this.confirm = null;
    this.panelTab = tab;
    if (tab === "logs" && this.logs === null) this.run(cx, (cx2) => this.loadLogs(cx2));
    cx.notify();
  }
  // Another container's logs: the text shown goes at once (it was the other container's).
  setLogContainer(name, cx) {
    if (!this.logs || this.logs.container === name || !NAME_OK.test(String(name ?? ""))) return;
    this.logs = { ...this.logs, container: name, lines: [], cut: false, note: null, error: null, loadedAt: null };
    this.logSeq++;
    this.run(cx, (cx2) => this.loadLogs(cx2));
    cx.notify();
  }
  // The container's previous run (kubectl logs --previous), or back to the current one.
  toggleLogPrevious(cx) {
    if (!this.logs) return;
    this.logs = { ...this.logs, previous: !this.logs.previous, lines: [], cut: false, note: null, error: null, loadedAt: null };
    this.logSeq++;
    this.run(cx, (cx2) => this.loadLogs(cx2));
    cx.notify();
  }
  // ---- writes, each behind a confirm in the panel ----
  // What a confirm names: the object, and the namespace and cluster shown now.
  confirmFor(action, name, more = {}) {
    const c = this.cluster();
    return { action, name, namespace: this.namespace, clusterId: c.id, clusterName: c.name, target: targetOf(c), ...more };
  }
  // Whether the selected object's panel is drawn: on its own tab. A confirm is asked there and nowhere else (a
  // command could otherwise open one nobody sees).
  panelShown() {
    return this.selected !== null && this.tab === TAB_OF[this.selectedKind];
  }
  // "Restart pod" (the pod is deleted and its controller starts another), or "Delete pod" for one with no controller.
  askRestartPod(cx) {
    const m = this.detail?.model;
    if (!this.cluster() || !this.selected || this.selectedKind !== "pod" || this.acting || m?.name !== this.selected || !this.panelShown()) return;
    this.panelMessage = null;
    this.confirm = this.confirmFor("restart-pod", this.selected, { owned: m.owner !== null, ownerKind: m.owner?.kind ?? "" });
    cx.notify();
  }
  // "Restart deployment", on the deployment's own panel or on a pod whose ReplicaSet belongs to one: kubectl rollout
  // restart.
  askRestartDeployment(cx) {
    const name = this.selectedKind === "deployment" ? this.detail?.model?.name === this.selected ? this.selected : null : this.detail?.deployment;
    if (!this.cluster() || !this.selected || this.acting || !name || !this.panelShown()) return;
    this.panelMessage = null;
    this.confirm = this.confirmFor("restart-deployment", name);
    cx.notify();
  }
  // The pod to offer when the selected one is gone: the newest other pod of the same owner (its replacement after
  // a restart), or null.
  replacementPod() {
    const owner = this.detail?.model?.owner;
    if (this.selectedKind !== "pod" || !this.detail?.gone || !owner) return null;
    const same2 = this.rows.pods.filter((p) => p.name !== this.selected && p.owner?.kind === owner.kind && p.owner?.name === owner.name);
    return same2.sort((a, b) => a.created < b.created ? 1 : a.created > b.created ? -1 : 0)[0]?.name ?? null;
  }
  // The object the panel shows is gone from its list: a confirm about it has nothing left to act on. One whose call
  // is already out stays until its answer.
  dropGoneConfirm() {
    if (this.confirm !== null && !this.acting) this.confirm = null;
  }
  cancelConfirm(cx) {
    if (this.acting) return;
    this.confirm = null;
    cx.notify();
  }
  // Whether the confirm still names what is shown: the same cluster (and kubeconfig and context), namespace and object.
  confirmHolds(k) {
    const c = this.cluster();
    if (!c || c.id !== k.clusterId || targetOf(c) !== k.target || this.namespace !== k.namespace) return false;
    if (k.action === "restart-pod") return this.selectedKind === "pod" && this.selected === k.name;
    return this.selectedKind === "deployment" ? this.selected === k.name : this.detail?.deployment === k.name;
  }
  // The confirm's own button: one kubectl call, never repeated. A press while it runs, or with nothing to confirm,
  // does nothing; a confirm that no longer names what is shown is dropped unrun. Then the panel says how it went
  // and the rows are asked again, once.
  async runConfirm(cx) {
    const k = this.confirm;
    if (!k || this.acting) return;
    if (!this.confirmHolds(k)) {
      this.confirm = null;
      cx.notify();
      return;
    }
    const c = this.cluster();
    this.acting = true;
    this.panelMessage = null;
    cx.notify();
    let result;
    try {
      const pod = k.action === "restart-pod";
      const call = pod ? deletePodCall(k.namespace, k.name) : rolloutRestartCall(k.namespace, k.name);
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: k.namespace }, call, { object: k.name });
      const done = !pod ? `Restart asked: ${k.name} is rolling out` : k.owned ? `Restart asked: a replacement for ${k.name} is starting` : `Pod ${k.name} deleted`;
      result = r.ok ? { ok: true, text: done } : { ok: false, text: r.error.kind === "timeout" ? `${r.error.text}: the restart may still have gone through; the list shows what is there now` : r.error.text };
    } catch (err) {
      result = { ok: false, text: msg3(err) };
    }
    this.acting = false;
    if (this.confirm === k) this.confirm = null;
    this.panelMessage = result;
    this.refreshNow(cx);
    if (result.ok) {
      this.fastUntil = this.now() + FAST_FOR_MS;
      if (this.selected) this.run(cx, (cx2) => this.loadDetail(cx2));
    }
    cx.notify();
  }
  // ---- terminals: kubectl in a Herdr terminal tab (the page's exec can't stream or take input) ----
  // A new tab in the focused space running kubectl for the cluster and namespace shown, then the terminal is shown.
  // A refusal is said in the panel.
  openTab(name, rest, cx) {
    const c = this.cluster();
    if (!c) return;
    this.panelMessage = null;
    try {
      run("tab.new", { name, argv: terminalArgv(this.settings, c, rest) });
      showTerminal();
    } catch (e) {
      this.panelMessage = { ok: false, text: `Couldn't open the tab: ${msg3(e)}` };
    }
    cx.notify();
  }
  // "Follow in terminal": `kubectl logs -f` of the Logs tab's container, starting from the last lines.
  followLogs(cx) {
    if (!this.selected || !this.logs) return;
    this.openTab(`logs ${this.selected}`, followRest(this.namespace, this.selected, this.logs.container, logLinesOf(this.settings)), cx);
  }
  // "Shell": a shell in the container (bash when it has one).
  openShell(container2, cx) {
    if (!this.selected || !NAME_OK.test(String(container2 ?? ""))) return;
    this.openTab(`sh ${this.selected}`, shellRest(this.namespace, this.selected, container2, this.io().platform), cx);
  }
  // The last `logLines` lines of the chosen container (at first: the first one not ready, else the first main one).
  // Before the pod's containers are known there is nothing to ask; loadDetail calls this once they are. The reply
  // is used only while the same pod, cluster and namespace are shown and no newer load has started. A container with
  // nothing to give (not started, no previous run) is a plain note, not an error.
  async loadLogs(cx) {
    const c = this.cluster();
    const name = this.selected;
    if (!c || !name) return;
    const containers = this.detail?.model?.name === name ? this.detail.model.containers : [];
    const container2 = this.logs?.container ?? (containers.find((x) => !x.ready) ?? containers.find((x) => x.kind === "main") ?? containers[0])?.name;
    if (!container2) return;
    const previous = this.logs?.previous ?? false;
    const ns = this.namespace;
    const place = this.placeKey();
    const seq = ++this.logSeq;
    const lines = logLinesOf(this.settings);
    this.logs = { container: container2, previous, loading: true, lines: this.logs?.lines ?? [], cut: this.logs?.cut ?? false, note: null, error: null, loadedAt: this.logs?.loadedAt ?? null };
    cx.notify();
    const current = () => seq === this.logSeq && this.selected === name && this.placeKey() === place;
    try {
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, logsCall(ns, name, container2, lines, previous), { container: container2, object: name });
      if (!current()) return;
      if (r.ok) {
        const text = logText(r.stdout, lines);
        this.logs.lines = text.lines;
        this.logs.cut = text.cut;
        this.logs.loadedAt = this.now();
        if (text.lines.length > 0) this.logScroll.scroll_to_item(text.lines.length - 1);
      } else if (r.error.kind === "no-logs" || r.error.kind === "no-previous") {
        this.logs.lines = [];
        this.logs.cut = false;
        this.logs.note = r.error.text;
        this.logs.loadedAt = this.now();
      } else this.logs.error = r.error.text;
    } catch (err) {
      if (current()) this.logs.error = msg3(err);
    } finally {
      if (current()) this.logs.loading = false;
      cx.notify();
    }
  }
  // The panel's ×.
  closeDetail(cx) {
    this.dropDetail();
    cx.notify();
  }
  // The panel closes and a load still running is dropped.
  dropDetail() {
    this.selected = null;
    this.detail = null;
    this.selectedKind = "pod";
    this.detailSeq++;
    this.dropPanelState();
  }
  // The selected pod's JSON, then its events, one call after the other. Each reply is used only while the same pod is
  // selected in the same cluster and namespace and no newer load has started. A failed call or text that doesn't
  // parse shows in the panel; the table, its rows and its error are not touched. ⟳ keeps the pod shown until the
  // new one comes.
  async loadDetail(cx) {
    if (this.selectedKind === "deployment") return this.loadDeployment(cx);
    if (this.selectedKind === "configmap" || this.selectedKind === "secret") return this.loadConfig(cx);
    const c = this.cluster();
    const name = this.selected;
    if (!c || !name) return;
    const ns = this.namespace;
    const place = this.placeKey();
    const seq = ++this.detailSeq;
    const kept = this.detail && !this.detail.kind && this.detail.model?.name === name ? this.detail : null;
    this.detail = {
      loading: true,
      model: kept?.model ?? null,
      events: kept?.events ?? null,
      error: null,
      deployment: kept?.deployment ?? null,
      rs: kept?.rs ?? null,
      gone: kept?.gone ?? false,
      loadedAt: kept?.loadedAt ?? null
    };
    cx.notify();
    const current = () => seq === this.detailSeq && this.selected === name && this.selectedKind === "pod" && this.placeKey() === place;
    const at = { ...c, namespace: ns };
    try {
      const r = await runKubectl(this.io(), this.settings, at, podCall(ns, name), { object: name });
      if (!current()) return;
      if (!r.ok) {
        this.detail.error = r.error.text;
        return;
      }
      this.detail.model = podDetail(r.stdout);
      this.detail.loadedAt = this.now();
      cx.notify();
      if (this.panelTab === "logs" && this.logs === null) this.run(cx, (cx2) => this.loadLogs(cx2));
      const e = await runKubectl(this.io(), this.settings, at, eventsCall(ns, name));
      if (!current()) return;
      if (!e.ok) this.detail.error = e.error.text;
      else this.detail.events = parseEvents(e.stdout);
      const owner = this.detail.model.owner;
      if (owner?.kind !== "ReplicaSet") this.detail.deployment = null;
      else if (this.detail.rs !== owner.name) {
        const o = await runKubectl(this.io(), this.settings, at, rsOwnerCall(ns, owner.name));
        if (!current()) return;
        const found = o.ok ? /^Deployment\/(.+)$/.exec(o.stdout.trim()) : null;
        this.detail.deployment = found && NAME_OK.test(found[1]) ? found[1] : null;
        if (o.ok) this.detail.rs = owner.name;
      }
    } catch (err) {
      if (current()) this.detail.error = msg3(err);
    } finally {
      if (current()) this.detail.loading = false;
      cx.notify();
    }
  }
  // The selected config map's JSON, or the selected secret's key names (never its values), under loadDetail's rules.
  // ⟳ on a secret forgets what was shown: it may have changed.
  async loadConfig(cx) {
    const c = this.cluster();
    const name = this.selected;
    const kind = this.selectedKind;
    if (!c || !name) return;
    const secret = kind === "secret";
    const ns = this.namespace;
    const place = this.placeKey();
    const seq = ++this.detailSeq;
    if (secret) this.dropSecretValues();
    const kept = this.detail?.kind === kind && this.detail.model?.name === name ? this.detail : null;
    this.detail = { kind, loading: true, model: kept?.model ?? null, error: null, gone: kept?.gone ?? false, loadedAt: kept?.loadedAt ?? null };
    cx.notify();
    const current = () => seq === this.detailSeq && this.selected === name && this.selectedKind === kind && this.placeKey() === place;
    try {
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, secret ? secretKeysCall(ns, name) : configMapCall(ns, name), { object: name });
      if (!current()) return false;
      if (!r.ok) {
        this.detail.error = secret ? secretErrorText(r.error, "secret") : r.error.text;
        return true;
      }
      this.detail.model = secret ? secretDetail(r.stdout) : configMapDetail(r.stdout);
      this.detail.loadedAt = this.now();
      return true;
    } catch (err) {
      if (!current()) return false;
      this.detail.error = secret ? "kubectl couldn't read this secret" : msg3(err);
      return true;
    } finally {
      if (current()) this.detail.loading = false;
      cx.notify();
    }
  }
  // The selected deployment's JSON, then its pods (by its selector) and its events, one call after the other, under
  // loadDetail's rules: a reply is used only while the same deployment is selected in the same cluster and namespace.
  async loadDeployment(cx) {
    const c = this.cluster();
    const name = this.selected;
    if (!c || !name) return;
    const ns = this.namespace;
    const place = this.placeKey();
    const seq = ++this.detailSeq;
    const kept = this.detail?.kind === "deployment" && this.detail.model?.name === name ? this.detail : null;
    this.detail = {
      kind: "deployment",
      loading: true,
      model: kept?.model ?? null,
      pods: kept?.pods ?? null,
      events: kept?.events ?? null,
      error: null,
      gone: kept?.gone ?? false,
      loadedAt: kept?.loadedAt ?? null
    };
    cx.notify();
    const current = () => seq === this.detailSeq && this.selected === name && this.selectedKind === "deployment" && this.placeKey() === place;
    const at = { ...c, namespace: ns };
    try {
      const r = await runKubectl(this.io(), this.settings, at, deploymentCall(ns, name), { object: name });
      if (!current()) return;
      if (!r.ok) {
        this.detail.error = r.error.text;
        return;
      }
      this.detail.model = deploymentDetail(r.stdout);
      this.detail.loadedAt = this.now();
      cx.notify();
      if (this.detail.model.selector) {
        const p = await runKubectl(this.io(), this.settings, at, podsBySelectorCall(ns, this.detail.model.selector));
        if (!current()) return;
        if (!p.ok) this.detail.error = p.error.text;
        else this.detail.pods = sortPods(parsePods(p.stdout), /* @__PURE__ */ new Map());
      } else this.detail.pods = [];
      const e = await runKubectl(this.io(), this.settings, at, eventsCall(ns, name, "Deployment"));
      if (!current()) return;
      if (!e.ok) this.detail.error = e.error.text;
      else this.detail.events = parseEvents(e.stdout);
    } catch (err) {
      if (current()) this.detail.error = msg3(err);
    } finally {
      if (current()) this.detail.loading = false;
      cx.notify();
    }
  }
  // ---- the refresh loop ----
  // Every second: what dueAction says (a refresh while shown, the pods-only check while hidden, or the badge cleared
  // when hidden with the check off); a tick while a run is busy does nothing (it isn't queued). While shown it redraws,
  // so "N s ago" counts.
  tick(cx) {
    if ((this.secretValues.size > 0 || this.secretBusy !== null) && !pageShown(MOD)) this.dropSecretValues();
    if (!this.settings) return;
    if (!this.cluster()) {
      if (!this.badgeClearedNoCluster) setShared2(BADGE_KEY, null);
      this.badgeClearedNoCluster = true;
      return;
    }
    this.badgeClearedNoCluster = false;
    const shown = pageShown(MOD);
    if (shown && this.nsFor !== this.clusterId) cx.spawn(async (cx2) => this.loadNamespaces(cx2));
    if (this.busy || this.authPaused) {
      if (shown) cx.notify();
      return;
    }
    const now = this.now();
    const fast = now < this.fastUntil;
    const refreshMs = refreshSecondsOf(this.settings) * 1e3;
    const action = dueAction({
      shown,
      wasShown: this.wasShown,
      now,
      lastFullAt: this.lastFullAt,
      lastBadgeAt: this.lastBadgeAt,
      refreshMs: fast ? Math.min(FAST_MS, refreshMs) : refreshMs,
      checkHidden: this.settings.checkHidden !== false,
      busy: this.busy
    });
    this.wasShown = shown;
    if (action === "full") {
      this.lastFullAt = now;
      cx.spawn(async (cx2) => this.refresh(cx2));
      if (fast && this.selected && this.detail && !this.detail.kind?.match(/configmap|secret/) && !this.detail.gone && !this.detail.loading) cx.spawn(async (cx2) => this.loadDetail(cx2));
    } else if (action === "badge") {
      this.lastBadgeAt = now;
      cx.spawn(async (cx2) => this.badgeCheck(cx2));
    } else if (action === "clear") setShared2(BADGE_KEY, null);
    if (shown) cx.notify();
  }
  // A refresh now (a switch, or ⟳): it takes over from one running, whose reply is then dropped. A namespace list
  // that failed is asked again too.
  refreshNow(cx) {
    if (!this.cluster() || this.tab === "settings") return;
    this.authPaused = false;
    this.lastFullAt = this.now();
    cx.spawn(async (cx2) => this.refresh(cx2));
    this.retryNamespaces(cx);
  }
  takeBusy() {
    this.busy = true;
    return ++this.busyToken;
  }
  releaseBusy(token) {
    if (token === this.busyToken) this.busy = false;
  }
  // The shown tab's kinds, one call after another. Each reply is used only while the view it was asked for is still
  // the one shown. A failed call (or text that doesn't parse) stops the run: the rows it had stay, the error shows.
  async refresh(cx) {
    const c = this.cluster();
    const kinds = REFRESH[this.tab] ?? [];
    if (!c || kinds.length === 0) return;
    const ns = this.namespace;
    const view = this.viewKey();
    this.view = view;
    const token = this.takeBusy();
    cx.notify();
    try {
      let error = null;
      const failed = (kind, e) => kind === kinds[0] ? e : { ...e, text: e.text.startsWith(`${kind}:`) ? e.text : `${kind}: ${e.text}`, partial: true };
      for (const kind of kinds) {
        const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, CALLS[kind](ns));
        if (this.view !== view || this.viewKey() !== view) return;
        if (!r.ok) {
          error = failed(kind, kind === "secrets" ? { ...r.error, text: secretListErrorText(r.error, ns) } : r.error);
          break;
        }
        let list2;
        try {
          list2 = PARSE[kind](r.stdout);
        } catch (e) {
          error = failed(kind, { kind: "other", text: msg3(e) });
          break;
        }
        this.applyRows(kind, list2);
      }
      this.error = error;
      if (error?.kind === "unauthorized") this.authPaused = true;
      if (!error || error.partial) this.loadedAt = this.now();
      if (!error) this.retryNamespaces(cx);
    } finally {
      this.releaseBusy(token);
      cx.notify();
    }
  }
  applyRows(kind, list2) {
    if (kind === "pods") {
      const before = new Map(this.rows.pods.map((p) => [p.name, p.restarts]));
      this.prevRestarts = before;
      this.rows.pods = sortPods(list2, before);
      if (this.selected && this.detail && this.selectedKind === "pod") {
        this.detail.gone = !list2.some((p) => p.name === this.selected);
        if (this.detail.gone) this.dropGoneConfirm();
      }
      setShared2(BADGE_KEY, podBadge(list2));
    } else {
      this.rows[kind] = list2;
      const sel = LISTS[kind]?.kind;
      if (sel && this.selected && this.detail && this.selectedKind === sel) {
        this.detail.gone = !list2.some((d) => d.name === this.selected);
        if (this.detail.gone && sel === "secret") this.dropSecretValues();
        if (this.detail.gone && sel === "deployment") this.dropGoneConfirm();
      }
    }
    this.loaded[kind] = true;
  }
  // While hidden: the pods list only, for the Pages badge (the rows aren't touched). A failed check clears the badge
  // rather than keep an old count.
  async badgeCheck(_cx) {
    const c = this.cluster();
    if (!c) return;
    const ns = this.namespace;
    const target = this.target;
    const token = this.takeBusy();
    try {
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, podsCall(ns));
      if (this.clusterId !== c.id || this.target !== target || this.namespace !== ns) return;
      if (!r.ok) {
        setShared2(BADGE_KEY, null);
        if (r.error.kind === "unauthorized") this.authPaused = true;
        return;
      }
      setShared2(BADGE_KEY, podBadge(parsePods(r.stdout)));
    } finally {
      this.releaseBusy(token);
    }
  }
  // ---- drawing ----
  button(t, id, label, onClick, { primary = false, enabled = true, tip } = {}) {
    return h_flex10().id(id).h(28).px(12).flex_none().items_center().rounded(7).text_size(12.5).when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground)).when(!primary, (el) => el.border_1().border_color(t.border).text_color(t.foreground)).when(enabled, (el) => el.cursor_pointer().on_click((_e, cx) => onClick(cx)).hover((s) => primary ? s.opacity(0.9) : s.bg(t.hover))).when(!enabled, (el) => el.opacity(0.45)).when(Boolean(tip), (el) => el.tooltip(tip)).child(label);
  }
  // No cluster yet: what to do first.
  noClusters(t) {
    return v_flex11().id("k8s-no-clusters").flex_1().min_w(0).p(24).gap(6).child(div11().text_size(18).font_semibold().child("Kubernetes")).child(div11().text_size(12.5).text_color(t.dim).child("No clusters yet: add one in Settings"));
  }
  body(t) {
    if (this.tab === "pods") return podsTable(this, t);
    if (this.tab === "deployments") return deploymentsTable(this, t);
    if (this.tab === "events") return eventsTable(this, t);
    if (this.tab === "configmaps") return configMapsTable(this, t);
    if (this.tab === "secrets") return secretsTable(this, t);
    return overviewTab(this, t);
  }
  main(t) {
    if (this.tab === "settings") return settingsTab(this, t);
    if (!this.cluster()) return this.noClusters(t);
    const panel = this.selected !== null && this.tab === TAB_OF[this.selectedKind];
    return v_flex11().id("k8s-main").flex_1().min_w(0).min_h(0).on_size_change((size, cx) => {
      if (Math.abs((size?.width ?? 0) - (this.mainW ?? 0)) > 2) {
        this.mainW = size.width;
        cx.notify();
      }
    }).child(header(this, t)).when(this.writeOutcome !== null, (el) => el.child(h_flex10().id("k8s-write-outcome").flex_none().px(14).py(6).gap(10).items_center().border_b(1).border_color(t.border).bg(t.hover).child(div11().flex_1().min_w(0).text_size(12).whitespace_normal().text_color(this.writeOutcome.ok ? t.foreground : bad(t)).child(this.writeOutcome.text)).child(this.button(t, "k8s-write-outcome-dismiss", "Dismiss", (cx) => this.dismissWriteOutcome(cx))))).when(!panel, (el) => el.child(this.body(t))).when(panel, (el) => el.child(h_flex10().id("k8s-split").flex_1().min_w(0).min_h(0).items_stretch().children(panelAlone(this.mainW) ? [] : [this.body(t)]).child(this.selectedKind === "configmap" || this.selectedKind === "secret" ? configPanel(this, t) : detailPanel(this, t))));
  }
  render(cx) {
    const t = theme();
    try {
      this.mono = cx?.theme?.()?.typography?.mono || "monospace";
    } catch {
      this.mono = "monospace";
    }
    return div11().id("dock-k8s").relative().flex().flex_row().size_full().min_h(0).bg(t.background).text_color(t.foreground).child(sidebar(this, t)).child(this.main(t)).when(this.menu !== null && this.tab !== "settings" && this.cluster() !== null, (el) => el.child(switchMenu(this, t)));
  }
};
function secretErrorText(e, what) {
  if (["timeout", "missing", "no-kubeconfig", "no-namespace", "not-found"].includes(e.kind)) return e.text;
  if (e.kind === "forbidden") return "no permission to read this secret";
  if (e.kind === "unauthorized") return "signed out: run kubectl in a terminal to sign in, then press \u27F3";
  return `kubectl couldn't read this ${what}`;
}
function secretListErrorText(e, ns) {
  if (["timeout", "missing", "no-kubeconfig", "no-namespace"].includes(e.kind)) return e.text;
  if (e.kind === "forbidden") return `no permission to list secrets in ${ns}`;
  if (e.kind === "unauthorized") return "signed out: run kubectl in a terminal to sign in, then press \u27F3";
  return "kubectl couldn't list the secrets";
}
function editErrorText(e, kind) {
  if (e.kind === "conflict") return `${e.text}. Nothing was written.`;
  if (e.kind === "timeout") return `${e.text}: the change may or may not have gone through; Reload shows what is there now`;
  if (kind !== "secret" || ["missing", "no-kubeconfig", "no-namespace", "not-found", "immutable", "file"].includes(e.kind)) return e.text;
  if (e.kind === "forbidden") return "no permission to change this secret";
  if (e.kind === "unauthorized") return "signed out: run kubectl in a terminal to sign in, then Apply again";
  return "kubectl couldn't change this secret";
}
var targetOf = (c) => `${c.kubeconfig || ""}
${c.context}`;
function pick(o) {
  return Object.fromEntries(FIELDS.map((k) => [k, o[k]]));
}
function readView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_STORE) ?? "null");
    if (v && typeof v === "object") return { cluster: typeof v.cluster === "string" ? v.cluster : null, ns: v.ns && typeof v.ns === "object" ? v.ns : {} };
  } catch {
  }
  return { cluster: null, ns: {} };
}
function writeView(v) {
  try {
    localStorage.setItem(VIEW_STORE, JSON.stringify(v));
  } catch {
  }
}
export {
  K8s as default
};
