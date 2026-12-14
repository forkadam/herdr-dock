import { test } from "node:test";
import assert from "node:assert/strict";
import {
  kubectlArgs, contextsArgs, podsCall, deploymentsCall, namespacesCall, eventsCall, podCall, runKubectl, classifyError,
  logsCall, deletePodCall, rsOwnerCall, rolloutRestartCall, deploymentCall, podsBySelectorCall, terminalArgv, followRest, shellRest,
  PODS_TEMPLATE, DEPLOYMENTS_TEMPLATE, NAMESPACES_TEMPLATE,
  configMapsCall, secretsCall, configMapCall, secretKeysCall, secretValueCall, CONFIG_LIST_TEMPLATE, SECRET_KEYS_TEMPLATE, KEY_OK,
} from "../src/shared/k8s/kubectl.js";

const cluster = (o = {}) => ({ id: "c1", name: "dev", kubeconfig: "", context: "ctx", namespace: "ns1", ...o });
const ctx = (o = {}) => ({ kubectl: "kubectl", context: "ctx", namespace: "ns1", kubeconfig: "", timeoutS: 15, ...o });
const fail = (stderr, code = 1) => ({ code, stdout: "", stderr });

test("kubectlArgs without a kubeconfig", () => {
  assert.deepEqual(kubectlArgs(cluster(), ["get", "ns"], 15), ["--context", "ctx", "--request-timeout=15s", "get", "ns"]);
});

test("kubectlArgs with a kubeconfig", () => {
  assert.deepEqual(kubectlArgs(cluster({ kubeconfig: "/k/cfg" }), ["get", "ns"], 7), [
    "--kubeconfig", "/k/cfg", "--context", "ctx", "--request-timeout=7s", "get", "ns",
  ]);
});

test("contextsArgs only adds --kubeconfig when given", () => {
  assert.deepEqual(contextsArgs(""), ["config", "get-contexts", "-o", "name"]);
  assert.deepEqual(contextsArgs("/k/cfg"), ["config", "get-contexts", "-o", "name", "--kubeconfig", "/k/cfg"]);
});

test("calls build their rest arrays", () => {
  assert.equal(typeof PODS_TEMPLATE, "string");
  assert.equal(typeof DEPLOYMENTS_TEMPLATE, "string");
  assert.equal(typeof NAMESPACES_TEMPLATE, "string");
  assert.deepEqual(podsCall("a"), ["get", "pods", "-n", "a", "-o", "jsonpath=" + PODS_TEMPLATE]);
  assert.deepEqual(deploymentsCall("a"), ["get", "deployments", "-n", "a", "-o", "jsonpath=" + DEPLOYMENTS_TEMPLATE]);
  assert.deepEqual(namespacesCall(), ["get", "namespaces", "-o", "jsonpath=" + NAMESPACES_TEMPLATE]);
  assert.deepEqual(eventsCall("a"), ["get", "events", "-n", "a", "-o", "json"]);
  assert.deepEqual(eventsCall("a", "x"), [
    "get", "events", "-n", "a", "--field-selector", "involvedObject.kind=Pod,involvedObject.name=x", "-o", "json",
  ]);
  assert.deepEqual(podCall("a", "x"), ["get", "pod", "x", "-n", "a", "-o", "json"]);
});

test("classifies missing", () => {
  assert.deepEqual(classifyError(new Error("spawn kubectl ENOENT"), ctx({ kubectl: "/bin/kc" })), {
    kind: "missing", text: "kubectl not found at /bin/kc (Settings → kubectl path)",
  });
});

test("classifies timeout from a rejected exec", () => {
  assert.deepEqual(classifyError(new Error("command timed out"), ctx()), { kind: "timeout", text: "cluster didn't answer in 15 s" });
});

test("classifies timeout from stderr", () => {
  for (const s of ["context deadline exceeded", "Client.Timeout exceeded", "dial tcp: i/o timeout"]) {
    assert.equal(classifyError(fail(s), ctx()).kind, "timeout", s);
  }
});

test("classifies no-kubeconfig", () => {
  assert.deepEqual(classifyError(fail("error: stat /k/cfg: no such file or directory"), ctx({ kubeconfig: "/k/cfg" })), {
    kind: "no-kubeconfig", text: "kubeconfig not found: /k/cfg",
  });
  assert.equal(classifyError(fail("open /other: no such file or directory"), ctx({ kubeconfig: "/k/cfg" })).kind, "other");
});

test("classifies forbidden", () => {
  const r = classifyError(fail('Error from server (Forbidden): pods is forbidden: User "u" cannot list\nmore'), ctx());
  assert.deepEqual(r, { kind: "forbidden", text: 'no permission: Error from server (Forbidden): pods is forbidden: User "u" cannot list' });
});

test("classifies unauthorized", () => {
  assert.deepEqual(classifyError(fail("error: You must be logged in to the server (Unauthorized)"), ctx()), {
    kind: "unauthorized",
    text: "error: You must be logged in to the server (Unauthorized) — run kubectl --context ctx get ns in a terminal to sign in, then press ⟳",
  });
});

test("classifies credential plugin failure as unauthorized", () => {
  const r = classifyError(fail("getting credentials: exec: executable aws failed with exit code 255"), ctx());
  assert.equal(r.kind, "unauthorized");
  assert.match(r.text, /^getting credentials: exec: executable aws failed with exit code 255 — run kubectl --context ctx get ns/);
});

test("classifies no-namespace", () => {
  assert.deepEqual(classifyError(fail('Error from server (NotFound): namespaces "ns1" not found'), ctx()), {
    kind: "no-namespace", text: "ns1 doesn't exist on this cluster; pick another",
  });
});

test("classifies other", () => {
  assert.deepEqual(classifyError(fail("\n\nboom\nmore"), ctx()), { kind: "other", text: "boom" });
  assert.deepEqual(classifyError(fail("", 3), ctx()), { kind: "other", text: "kubectl exit 3" });
});

test("runKubectl passes the timeout and returns stdout", async () => {
  const calls = [];
  const io = { exec: async (cmd, args, opts) => { calls.push([cmd, args, opts]); return { code: 0, stdout: "out", stderr: "" }; } };
  const settings = { kubectl: "/bin/kc", timeoutSeconds: 10 };
  assert.deepEqual(await runKubectl(io, settings, cluster(), ["get", "ns"]), { ok: true, stdout: "out" });
  assert.deepEqual(calls, [["/bin/kc", ["--context", "ctx", "--request-timeout=10s", "get", "ns"], { timeout: 15000 }]]);
});

test("runKubectl classifies a failed exit and a rejected exec", async () => {
  const settings = { kubectl: "kubectl", timeoutSeconds: 4 };
  const bad = await runKubectl({ exec: async () => fail("boom") }, settings, cluster(), ["x"]);
  assert.deepEqual(bad, { ok: false, error: { kind: "other", text: "boom" } });
  const rej = await runKubectl({ exec: async () => { throw new Error("spawn ENOENT"); } }, settings, cluster(), ["x"]);
  assert.equal(rej.error.kind, "missing");
  const to = await runKubectl({ exec: async () => { throw new Error("timed out"); } }, settings, cluster(), ["x"]);
  assert.deepEqual(to.error, { kind: "timeout", text: "cluster didn't answer in 4 s" });
});

test("Unable to connect + getting credentials is unauthorized", () => {
  const r = classifyError(fail("Unable to connect to the server: getting credentials: exec: executable aws failed with exit code 255"), ctx());
  assert.equal(r.kind, "unauthorized");
});

test("Unable to connect + i/o timeout is timeout", () => {
  assert.equal(classifyError(fail("Unable to connect to the server: dial tcp 1.2.3.4:443: i/o timeout"), ctx()).kind, "timeout");
});

test("Unable to connect + connection refused is other with that line", () => {
  const line = "Unable to connect to the server: dial tcp 127.0.0.1:443: connect: connection refused";
  assert.deepEqual(classifyError(fail(line), ctx()), { kind: "other", text: line });
});

test('a rejected exec for a path containing "time" is missing', () => {
  assert.equal(classifyError(new Error("spawn /opt/time/kubectl ENOENT"), ctx({ kubectl: "/opt/time/kubectl" })).kind, "missing");
});

test("a null exec result is other", async () => {
  const r = await runKubectl({ exec: async () => null }, { kubectl: "kubectl", timeoutSeconds: 5 }, cluster(), ["x"]);
  assert.deepEqual(r, { ok: false, error: { kind: "other", text: "kubectl gave no result" } });
});

test("runKubectl keeps a hand-edited timeout of 0 at 1 s", async () => {
  const calls = [];
  const io = { exec: async (cmd, args, opts) => { calls.push([args, opts]); return { code: 0, stdout: "", stderr: "" }; } };
  await runKubectl(io, { kubectl: "kubectl", timeoutSeconds: 0 }, cluster(), ["get", "ns"]);
  assert.deepEqual(calls, [[["--context", "ctx", "--request-timeout=1s", "get", "ns"], { timeout: 6000 }]]);
});

test("classifies no-kubeconfig from Windows' wording too", () => {
  assert.equal(classifyError(fail("error: CreateFile C:/k/cfg: The system cannot find the file specified."), ctx({ kubeconfig: "C:/k/cfg" })).kind, "no-kubeconfig");
  assert.equal(classifyError(fail("error: open C:/k/cfg: The system cannot find the path specified."), ctx({ kubeconfig: "C:/k/cfg" })).kind, "no-kubeconfig");
});

// ---- Phase 2 ----
test("Phase 2 calls build their rest arrays", () => {
  assert.deepEqual(logsCall("ns1", "p", "api", 200, false), ["logs", "p", "-c", "api", "-n", "ns1", "--tail", "200"]);
  assert.deepEqual(logsCall("ns1", "p", "api", 50, true), ["logs", "p", "-c", "api", "-n", "ns1", "--tail", "50", "--previous"]);
  assert.deepEqual(deletePodCall("ns1", "p"), ["delete", "pod", "p", "-n", "ns1", "--wait=false"]);
  assert.deepEqual(rsOwnerCall("ns1", "rs-1"), ["get", "rs", "rs-1", "-n", "ns1", "-o", "jsonpath={.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}"]);
  assert.deepEqual(rolloutRestartCall("ns1", "web"), ["rollout", "restart", "deployment/web", "-n", "ns1"]);
  assert.deepEqual(deploymentCall("ns1", "web"), ["get", "deployment", "web", "-n", "ns1", "-o", "json"]);
  assert.deepEqual(podsBySelectorCall("ns1", "app=web,tier=a"), ["get", "pods", "-n", "ns1", "-l", "app=web,tier=a", "-o", "jsonpath=" + PODS_TEMPLATE]);
  assert.deepEqual(eventsCall("ns1", "web", "Deployment"), ["get", "events", "-n", "ns1", "--field-selector", "involvedObject.kind=Deployment,involvedObject.name=web", "-o", "json"]);
  assert.deepEqual(eventsCall("ns1", "p"), ["get", "events", "-n", "ns1", "--field-selector", "involvedObject.kind=Pod,involvedObject.name=p", "-o", "json"]);
});

test("a terminal's argv carries the kubeconfig and context, and no request timeout", () => {
  const s = { kubectl: "/opt/kubectl" };
  assert.deepEqual(terminalArgv(s, cluster(), ["logs", "p"]), ["/opt/kubectl", "--context", "ctx", "logs", "p"]);
  const a = terminalArgv(s, cluster({ kubeconfig: "/k/cfg" }), followRest("ns1", "p", "api", 200));
  assert.deepEqual(a, ["/opt/kubectl", "--kubeconfig", "/k/cfg", "--context", "ctx", "logs", "-f", "p", "-c", "api", "-n", "ns1", "--tail", "200"]);
  assert.ok(!a.some((x) => x.startsWith("--request-timeout")));
});

test("the shell command picks bash when the container has it; plain sh on windows", () => {
  assert.deepEqual(shellRest("ns1", "p", "api", "macos"), ["exec", "-it", "p", "-c", "api", "-n", "ns1", "--", "sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"]);
  assert.deepEqual(shellRest("ns1", "p", "api", "windows"), ["exec", "-it", "p", "-c", "api", "-n", "ns1", "--", "sh"]);
});

test("classifies logs errors", () => {
  const c = ctx({ container: "api", object: "p" });
  assert.deepEqual(classifyError(fail('Error from server (BadRequest): container "api" in pod "p" is waiting to start: ContainerCreating'), c), { kind: "no-logs", text: "api hasn't started yet (ContainerCreating)" });
  assert.deepEqual(classifyError(fail('Error from server (BadRequest): previous terminated container "api" in pod "p" not found'), c), { kind: "no-previous", text: "No previous run of api" });
  assert.deepEqual(classifyError(fail('Error from server (NotFound): pods "p" not found'), c), { kind: "not-found", text: "p is already gone" });
  assert.deepEqual(classifyError(fail('Error from server (NotFound): deployments.apps "web" not found'), ctx({ object: "web" })), { kind: "not-found", text: "web is already gone" });
  assert.equal(classifyError(fail('Error from server (NotFound): namespaces "ns1" not found'), c).kind, "no-namespace"); // still its own kind
});

test("runKubectl hands what the call is about to the error", async () => {
  const io = { exec: async () => fail('Error from server (NotFound): pods "p" not found') };
  const r = await runKubectl(io, { kubectl: "kubectl", timeoutSeconds: 15 }, cluster(), ["delete", "pod", "p"], { object: "p" });
  assert.deepEqual(r, { ok: false, error: { kind: "not-found", text: "p is already gone" } });
});

// ---- Phase 3 ----

test("phase 3 calls", () => {
  assert.deepEqual(configMapsCall("ns1"), ["get", "configmaps", "-n", "ns1", "-o", "go-template=" + CONFIG_LIST_TEMPLATE]);
  assert.deepEqual(secretsCall("ns1"), ["get", "secrets", "-n", "ns1", "-o", "go-template=" + CONFIG_LIST_TEMPLATE]);
  assert.deepEqual(configMapCall("ns1", "web"), ["get", "configmap", "web", "-n", "ns1", "-o", "json", "--show-managed-fields"]); // without the flag kubectl leaves the write times out of its JSON
  assert.deepEqual(secretKeysCall("ns1", "db"), ["get", "secret", "db", "-n", "ns1", "-o", "go-template=" + SECRET_KEYS_TEMPLATE]);
  assert.deepEqual(secretValueCall("ns1", "db", "pass.word"),
    ["get", "secret", "db", "-n", "ns1", "-o", 'go-template={{range $k, $v := .data}}{{if eq $k "pass.word"}}V{{$v | base64decode}}{{end}}{{end}}']);
});

test("the list and keys templates print key names, never values", () => {
  for (const t of [CONFIG_LIST_TEMPLATE, SECRET_KEYS_TEMPLATE]) {
    assert.ok(t.includes("{{$k}}"));
    assert.ok(!t.includes("{{$v"));
    assert.ok(!t.includes("base64decode"));
  }
});

test("a key that could break out of the template is refused", () => {
  assert.throws(() => secretValueCall("ns1", "db", 'a" }}{{ .data'), /key/);
  assert.throws(() => secretValueCall("ns1", "db", ""), /key/);
  assert.equal(KEY_OK.test("tls.crt"), true);
  assert.equal(KEY_OK.test("A_b-1"), true);
  assert.equal(KEY_OK.test("a b"), false);
});

// ---- Phase 4: editing ----
import { patchCall, secretEditCall } from "../src/shared/k8s/kubectl.js";

test("secretEditCall builds one template and refuses a bad key", () => {
  assert.deepEqual(secretEditCall("ns1", "s", "tls.key"), ["get", "secret", "s", "-n", "ns1", "-o",
    'go-template={{.metadata.resourceVersion}}{{"\\n"}}{{range $k, $v := .data}}{{if eq $k "tls.key"}}V{{$v | base64decode}}.{{end}}{{end}}']);
  for (const bad of ['a"b', "a b", "", null, "{{x}}"]) assert.throws(() => secretEditCall("ns1", "s", bad), /key/);
});

test("patchCall names the kind, the object and the file, and no value", () => {
  assert.deepEqual(patchCall("configmap", "ns1", "web", "/x/f.json"), ["patch", "configmap", "web", "-n", "ns1", "--type", "merge", "--patch-file", "/x/f.json"]);
  assert.deepEqual(patchCall("secret", "ns1", "s", "/x/f.json"), ["patch", "secret", "s", "-n", "ns1", "--type", "merge", "--patch-file", "/x/f.json"]);
  assert.throws(() => patchCall("pod", "ns1", "p", "/x/f.json"), /kind/);
});

test("a Conflict is classified before NotFound", () => {
  const c = { kubectl: "kubectl", context: "c", namespace: "ns1", kubeconfig: "", timeoutS: 10, object: "web" };
  const stderr = 'Error from server (Conflict): Operation cannot be fulfilled on configmaps "web": the object has been modified; please apply your changes to the latest version and try again';
  assert.deepEqual(classifyError({ code: 1, stdout: "", stderr }, c), { kind: "conflict", text: "web changed on the cluster since it was read" });
  assert.equal(classifyError({ code: 1, stdout: "", stderr: "the object has been modified (NotFound)" }, c).kind, "conflict");
});

test("the secret keys template ends with the object's write times", () => {
  assert.ok(SECRET_KEYS_TEMPLATE.endsWith(String.raw`{{range $k, $v := .data}}{{$k}},{{end}}{{"\t"}}{{range .metadata.managedFields}}{{.time}},{{end}}`), SECRET_KEYS_TEMPLATE);
});

test("an immutable object is its own error, not a missing permission", () => {
  const c = { kubectl: "kubectl", context: "ctx", namespace: "ns1", kubeconfig: "", timeoutS: 10, object: "db" };
  const stderr = 'The Secret "db" is invalid: data: Forbidden: field is immutable when `immutable` is set';
  assert.deepEqual(classifyError({ code: 1, stdout: "", stderr }, c), { kind: "immutable", text: "db is immutable: its values can't be changed" });
  assert.equal(classifyError({ code: 1, stdout: "", stderr: 'Error from server (Forbidden): secrets "db" is forbidden' }, c).kind, "forbidden");
});

test("a waiting container's reason is said", () => {
  const c = { kubectl: "kubectl", context: "ctx", namespace: "ns1", kubeconfig: "", timeoutS: 10, container: "app" };
  const of = (stderr) => classifyError({ code: 1, stdout: "", stderr }, c).text;
  assert.equal(of('Error from server (BadRequest): container "app" in pod "p" is waiting to start: ImagePullBackOff'), "app hasn't started yet (ImagePullBackOff)");
  assert.equal(of('Error from server (BadRequest): container "app" in pod "p" is waiting to start: trying and failing to pull image'), "app hasn't started yet (trying and failing to pull image)");
  assert.equal(of('Error from server (BadRequest): container "app" in pod "p" is waiting to start'), "app hasn't started yet");
  assert.equal(of("Error from server (BadRequest): PodInitializing"), "app hasn't started yet");
  assert.ok(of('is waiting to start: ' + "x".repeat(300)).length < 120); // a long reason is cut
});

test("every call builder refuses a name that breaks the name rule", async () => {
  const k = await import("../src/shared/k8s/kubectl.js");
  assert.ok(k.NAME_OK.test("web-66b.v1") && k.NAME_OK.test("a"));
  for (const bad of ["--all", "-n", "Web", "a b", "a/b", "web-", ".web", "", "x".repeat(254)]) {
    assert.ok(!k.NAME_OK.test(bad), bad);
    const calls = [
      () => k.podCall("ns1", bad), () => k.deletePodCall("ns1", bad), () => k.deploymentCall("ns1", bad), () => k.rolloutRestartCall("ns1", bad),
      () => k.rsOwnerCall("ns1", bad), () => k.configMapCall("ns1", bad), () => k.secretKeysCall("ns1", bad), () => k.secretValueCall("ns1", bad, "key"),
      () => k.secretEditCall("ns1", bad, "key"), () => k.patchCall("secret", "ns1", bad, "/f.json"), ...(bad === "" ? [] : [() => k.eventsCall("ns1", bad)]), // no name: the namespace's events
      () => k.logsCall("ns1", bad, "app", 10, false), () => k.logsCall("ns1", "web", bad, 10, false),
      () => k.followRest("ns1", bad, "app", 10), () => k.followRest("ns1", "web", bad, 10),
      () => k.shellRest("ns1", bad, "app", "macos"), () => k.shellRest("ns1", "web", bad, "macos"),
    ];
    calls.forEach((f, i) => assert.throws(f, /name/, `call ${i} with ${JSON.stringify(bad)}`));
  }
  assert.deepEqual(k.eventsCall("ns1").slice(0, 4), ["get", "events", "-n", "ns1"]); // no name: the whole namespace
});
