# Kubernetes page — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `dock-k8s` dock page that connects to one cluster at a time through kubectl and shows pod status, deployments and events for a chosen namespace, with a pod detail panel and a Settings tab.

**Architecture:** Pure modules in `src/shared/k8s/` build kubectl arguments, parse kubectl's slim output (`-o jsonpath` for lists, JSON for events and detail), compute pod status the way `kubectl get pods` does, and decide when to refresh. The mod `src/mods/dock-k8s/` holds the state, runs kubectl through Herdr's `exec`, and draws header / left list / table / detail panel / Settings. Approach B of the spec: slim list on a timer while shown, full detail only for the row clicked.

**Tech Stack:** Herdr mod API (`herdr`, `gpui-kit`, `gpui-base`), esbuild via `scripts/build.mjs`, `node --test` with `tests/fixtures/host-stubs.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-09-dock-k8s-design.md` (Phase 1 rows only).

## Global Constraints

- Work on branch `feat/k8s-page`, cut from `main`; fast-forward `main` when done (never base on `jira-views`).
- Every kubectl call goes through `kubectlArgs` (Task 2): `--context <ctx>` and `--request-timeout=<n>s` always; `--kubeconfig <file>` whenever the cluster has a file. Never `config use-context`/`set-*`, never write a kubeconfig.
- Settings file: `<app home>/herdr-dock/k8s.json`, per PC, never in `config/dock.json`. Unknown keys kept on save; a broken file is shown, never overwritten.
- Defaults: `refreshSeconds: 10` (minimum 3), `checkHidden: true` (every 60 s, pods only), `logLines: 200` (stored, unused until Phase 2), `timeoutSeconds: 15`, `kubectl: "kubectl"`.
- Refresh only while `pageShown("dock-k8s")`, except the 60 s pods-only badge check. One refresh in flight; a tick during one is skipped. A reply for a view no longer shown is dropped. On error the last rows stay, marked stale.
- ▲N = Warning events in the namespace whose last-seen time is within the last hour.
- No `structuredClone` (absent in Herdr mods); copy with `JSON.parse(JSON.stringify(x))` or spreads.
- Only element methods listed in `tests/fixtures/gpui-element-methods.json` (the stubs throw on anything else).
- Nothing work-specific in code, defaults, tests, fixtures or README (no real cluster, namespace or node names).
- Commits: repo style `feat(k8s): …` / `test(k8s): …`; the spec and this plan go in with the first commit.

## Review Focus

1. **Expired login / credential plugin failure** (`Unauthorized`, `getting credentials: exec: …`): header shows kubectl's message plus "run `kubectl --context <ctx> get ns` in a terminal to sign in"; rows from before stay. → Task 2 test `classifies credential plugin failure as unauthorized`, Task 7 test `an error keeps the last rows and shows the message`.
2. **Empty namespace**: empty stdout parses to `[]` and the table says "No pods in <ns>", not a stale list or a blank pane. → Task 3 test `empty output is no pods`, Task 7 test `an empty namespace says so`.
3. **Pod whose containers haven't started** (Pending, no `containerStatuses`): READY is `0/<spec container count>`, status `Pending` or the waiting reason (`ContainerCreating`). → Task 3 test `pending pod with no container statuses`.
4. **Windows line endings** in kubectl output (`\r\n`): parsers strip `\r`. → Task 3 test `CRLF output parses the same`.
5. **Switching cluster or namespace during a slow refresh**: the old reply is dropped; rows never mix two namespaces. → Task 7 test `a reply for the old namespace is dropped`.

---

### Task 1: Settings parse/format and store

**Files:**
- Create: `src/shared/k8s/settings.js`, `src/shared/k8s/store.js`
- Create: `docs/superpowers/specs/2026-12-09-dock-k8s-design.md` (already written; commit it here), this plan
- Test: `tests/k8s-settings.test.mjs`, `tests/k8s-store.test.mjs`

**Interfaces:**
- Produces:
  - `K8S_DEFAULTS = { v: 1, clusters: [], refreshSeconds: 10, checkHidden: true, logLines: 200, timeoutSeconds: 15, kubectl: "kubectl" }`
  - `k8sPaths(appHome) -> { dir: "<appHome>/herdr-dock", settingsPath: "<dir>/k8s.json" }`
  - `parseK8sSettings(text) -> { ok: true, settings } | { ok: false, error, settings: defaults }` (empty/null text → defaults, ok)
  - `formatK8sSettings(settings) -> string` (2-space JSON + "\n")
  - `checkK8sSettings(settings) -> string | null` (first problem, for Save)
  - Cluster: `{ id: string, name: string, kubeconfig: string /* "" = kubectl's default (KUBECONFIG or ~/.kube/config) */, context: string, namespace: string }`
  - `newClusterId(clusters) -> "c<n>"` (lowest unused n ≥ 1)
  - store: `loadK8sSettings(io) -> { settings, settingsText /* null: no file */, problem /* null | text */ }`, `saveK8sSettings(io, settings, expectedText) -> { ok: true, text } | { ok: false, stale?: true, error }`; `io = { appHome, readTextFile, writeTextFile, exec }`. Folder made with `ensureFolder` from `src/shared/notes/store.js`.

- [ ] **Step 1: Cut the branch**

```bash
git switch main && git switch -c feat/k8s-page
```

- [ ] **Step 2: Write the failing tests**

`tests/k8s-settings.test.mjs`:
- `empty text gives the defaults` — `parseK8sSettings("")` → `{ ok: true, settings: K8S_DEFAULTS }`.
- `unknown keys are kept` — `parseK8sSettings('{"v":1,"extra":5}').settings.extra === 5`.
- `wrong type is refused with the key named` — `'{"refreshSeconds":"10"}'` → `ok: false`, `error` matches `/refreshSeconds/`, settings are defaults.
- `bad JSON is refused` — `"{"` → `ok: false`, error matches `/k8s.json is not valid JSON/`.
- `check: refresh under 3 s` — `checkK8sSettings({ ...K8S_DEFAULTS, refreshSeconds: 2 })` matches `/at least 3/`.
- `check: timeout 1..120` — `0` and `121` both refused; `15` → `null`.
- `check: a cluster needs a name, a context and a namespace` — each missing one refused, message names the cluster's position.
- `check: two clusters with the same name are refused`.
- `newClusterId fills the lowest gap` — `[{id:"c1"},{id:"c3"}]` → `"c2"`; `[]` → `"c1"`.

`tests/k8s-store.test.mjs` (fake `io` with a `Map` of files, recording writes and exec calls):
- `no file: defaults and settingsText null`.
- `broken file: defaults, problem names herdr-dock/k8s.json, the file is never written`.
- `save writes formatted JSON expecting the text it read` — write's `expected` equals `expectedText`.
- `save makes the folder with node first` — first exec is `node -e <mkdir> <dir>`.
- `a stale write says so and keeps nothing` — `writeTextFile` throws `"stale"` → `{ ok: false, stale: true }`, error matches `/changed on disk/`.
- `save refuses what checkK8sSettings refuses, writing nothing`.

- [ ] **Step 3: Run them to see them fail**

Run: `node --test tests/k8s-settings.test.mjs tests/k8s-store.test.mjs`
Expected: FAIL, cannot find module `src/shared/k8s/settings.js`.

- [ ] **Step 4: Implement `settings.js` and `store.js`**

Follow `src/shared/notes/settings.js` and `src/shared/notes/store.js` (same `io` shape, same stale detection; the problem text format `herdr-dock/k8s.json: <error>; the page works from the defaults`).

- [ ] **Step 5: Run them to see them pass**

Run: `node --test tests/k8s-settings.test.mjs tests/k8s-store.test.mjs`
Expected: PASS, 0 failures.

- [ ] **Step 6: Commit**

```bash
git add docs/superpowers/specs/2026-12-09-dock-k8s-design.md docs/superpowers/plans/2026-12-09-dock-k8s-phase1.md src/shared/k8s/settings.js src/shared/k8s/store.js tests/k8s-settings.test.mjs tests/k8s-store.test.mjs
git commit -m "feat(k8s): settings file and store for the Kubernetes page"
```

---

### Task 2: kubectl arguments, calls and error classification

**Files:**
- Create: `src/shared/k8s/kubectl.js`
- Test: `tests/k8s-kubectl.test.mjs`

**Interfaces:**
- Consumes: Cluster, settings from Task 1.
- Produces:
  - `kubectlArgs(cluster, rest, timeoutS) -> string[]` = `[...(cluster.kubeconfig ? ["--kubeconfig", cluster.kubeconfig] : []), "--context", cluster.context, "--request-timeout=" + timeoutS + "s", ...rest]`
  - `contextsArgs(kubeconfig) -> string[]` = `["config", "get-contexts", "-o", "name", ...(kubeconfig ? ["--kubeconfig", kubeconfig] : [])]`
  - `PODS_TEMPLATE`, `DEPLOYMENTS_TEMPLATE`, `NAMESPACES_TEMPLATE` (strings; formats pinned in Tasks 3–4)
  - `podsCall(ns)`, `deploymentsCall(ns)`, `namespacesCall()`, `eventsCall(ns, podName?)`, `podCall(ns, name)` → `rest` arrays (e.g. `["get", "pods", "-n", ns, "-o", "jsonpath=" + PODS_TEMPLATE]`; `eventsCall(ns, "x")` adds `--field-selector involvedObject.kind=Pod,involvedObject.name=x`; events and pod use `-o json`)
  - `runKubectl(io, settings, cluster, rest) -> Promise<{ ok: true, stdout } | { ok: false, error: { kind, text } }>`; `exec(settings.kubectl, kubectlArgs(…), { timeout: (settings.timeoutSeconds + 5) * 1000 })`
  - `classifyError({ code, stdout, stderr } | Error, { kubectl, context, namespace, kubeconfig }) -> { kind, text }`, kinds and text:

| kind | when | text |
|---|---|---|
| `missing` | exec rejected, message not matching `/time/i` | `kubectl not found at <kubectl> (Settings → kubectl path)` |
| `timeout` | exec rejected matching `/time/i`, or stderr matches `/deadline exceeded|Client\.Timeout|i\/o timeout|Unable to connect/` | `cluster didn't answer in <timeoutS> s` |
| `no-kubeconfig` | stderr matches `/no such file or directory/` and contains the kubeconfig path | `kubeconfig not found: <path>` |
| `forbidden` | stderr matches `/Forbidden|forbidden:/` | `no permission: <first stderr line>` |
| `unauthorized` | stderr matches `/Unauthorized|getting credentials|exec plugin|You must be logged in/` | `<first stderr line> — run kubectl --context <ctx> get ns in a terminal to sign in` |
| `no-namespace` | stderr matches `/namespaces? "[^"]+" not found/` | `<namespace> doesn't exist on this cluster; pick another` |
| `other` | anything else | first non-empty stderr line, or `kubectl exit <code>` |

- [ ] **Step 1: Write the failing tests** — `kubectlArgs` with and without a kubeconfig (exact arrays); `contextsArgs("")` has no `--kubeconfig`; each `*Call` exact array; one test per row of the table (name: `classifies <kind>`, plus `classifies credential plugin failure as unauthorized` with stderr `getting credentials: exec: executable aws failed with exit code 255`); `runKubectl passes the timeout and returns stdout` with a fake `io.exec` recording `(cmd, args, opts)`.
- [ ] **Step 2: Run to fail** — `node --test tests/k8s-kubectl.test.mjs` → FAIL, module not found.
- [ ] **Step 3: Implement `src/shared/k8s/kubectl.js`** (templates may be placeholders until Tasks 3–4 pin them; tests here don't assert template text).
- [ ] **Step 4: Run to pass** — same command, PASS.
- [ ] **Step 5: Commit** — `git add src/shared/k8s/kubectl.js tests/k8s-kubectl.test.mjs && git commit -m "feat(k8s): kubectl arguments, calls and error kinds"`

---

### Task 3: Pods: template, parser, status, problems, age

**Files:**
- Create: `src/shared/k8s/pods.js`, `src/shared/k8s/age.js`
- Modify: `src/shared/k8s/kubectl.js` (`PODS_TEMPLATE`)
- Test: `tests/k8s-pods.test.mjs`

**Interfaces:**
- Produces:
  - `PODS_TEMPLATE` — one line per pod, 10 tab-separated fields:
    1 name, 2 phase, 3 `status.reason`, 4 `deletionTimestamp`, 5 `<ownerKind>/<ownerName>` (`/` when none), 6 node, 7 `creationTimestamp`, 8 init containers, 9 containers, 10 spec container names (space-separated).
    Fields 8 and 9: each container as `ready|restarts|waitingReason|terminatedReason|exitCode|signal|runningStartedAt` followed by `,`.
    ```
    {range .items[*]}{.metadata.name}{"\t"}{.status.phase}{"\t"}{.status.reason}{"\t"}{.metadata.deletionTimestamp}{"\t"}{.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}{"\t"}{.spec.nodeName}{"\t"}{.metadata.creationTimestamp}{"\t"}{range .status.initContainerStatuses[*]}{.ready}|{.restartCount}|{.state.waiting.reason}|{.state.terminated.reason}|{.state.terminated.exitCode}|{.state.terminated.signal}|{.state.running.startedAt},{end}{"\t"}{range .status.containerStatuses[*]}{.ready}|{.restartCount}|{.state.waiting.reason}|{.state.terminated.reason}|{.state.terminated.exitCode}|{.state.terminated.signal}|{.state.running.startedAt},{end}{"\t"}{.spec.containers[*].name}{"\n"}{end}
    ```
    (The template above prints them in this order.)
  - `Pod = { name, phase, reason, deleting, owner: { kind, name } | null, node, created, init: C[], containers: C[], total, ready, restarts, status }`, `C = { ready: bool, restarts: number, waiting, terminated, exitCode: number|null, signal: number|null, running: bool }`
  - `parsePods(stdout) -> Pod[]` (strips `\r`, skips blank lines, a line with ≠ 10 fields is skipped)
  - `podStatus(pod) -> string`, kubectl's STATUS rules in this order:
    1. `reason = pod.reason || pod.phase`
    2. init containers in order: terminated with exitCode 0 → next; terminated otherwise → `Init:` + (terminatedReason || (signal ? `Signal:<n>` : `ExitCode:<n>`)), stop; waiting with a reason other than `PodInitializing` → `Init:<reason>`, stop; else `Init:<i>/<n>`, stop.
    3. if not stopped in 2: containers last→first: waiting reason → reason; terminated reason → reason; terminated without reason → `Signal:<n>` or `ExitCode:<n>`; ready && running → hasRunning.
    4. `Completed` with hasRunning → `Running`.
    5. deleting → `Terminating`.
  - `BAD_STATUS = ["CrashLoopBackOff", "Error", "Failed", "OOMKilled", "ImagePullBackOff", "ErrImagePull", "CreateContainerConfigError"]` (also any `Init:` + one of these)
  - `isProblem(pod, prevRestarts /* number | undefined */) -> bool` = status ∉ {Running, Completed, Succeeded} || (status Running && ready < total) || (prevRestarts !== undefined && pod.restarts > prevRestarts)
  - `sortPods(pods, prevByName /* Map name→restarts */) -> Pod[]` problems first (bad statuses before other problems), then by name
  - `podBadge(pods) -> null | { count, tone: "bad" | "warn" }` (count of problems ignoring restart history; `bad` when any BAD_STATUS)
  - `age(createdIso, nowMs) -> string` like kubectl: `<60s` → `"45s"`, `<1h` → `"12m"`, `<10h` → `"5h22m"`, `<2d` → `"30h"`, else `"134d"`

- [ ] **Step 1: Write the failing tests** — fixtures inline as template-shaped strings (fake names only):
  - `running pod` → ready 2/2, status `Running`, owner `{ kind: "ReplicaSet", name: "web-66b" }`.
  - `crash looping pod` → status `CrashLoopBackOff`, restarts 14, `isProblem` true, `podBadge` tone `bad`.
  - `pending pod with no container statuses` → `0/1` (one spec name), status `Pending`; with a waiting `ContainerCreating` → `ContainerCreating`.
  - `init container running` → `Init:0/2`; `init container failed` → `Init:Error`; `init waiting PodInitializing` → `Init:0/1`.
  - `terminated without reason` → `ExitCode:137`; with signal 9 → `Signal:9`.
  - `completed job pod` → `Completed`, not a problem.
  - `deleting pod` → `Terminating`.
  - `pod with no owner` → `owner === null`.
  - `empty output is no pods` → `[]`.
  - `CRLF output parses the same`.
  - `a restart since last refresh makes a Running pod a problem`.
  - `sortPods puts bad first, then other problems, then by name`.
  - `age` for 45 s, 12 m, 5h22m, 30 h, 134 d.
- [ ] **Step 2: Run to fail** — `node --test tests/k8s-pods.test.mjs` → FAIL.
- [ ] **Step 3: Implement `pods.js`, `age.js`, set `PODS_TEMPLATE`.**
- [ ] **Step 4: Run to pass** — PASS.
- [ ] **Step 5: Commit** — `git add src/shared/k8s/pods.js src/shared/k8s/age.js src/shared/k8s/kubectl.js tests/k8s-pods.test.mjs && git commit -m "feat(k8s): pod list parsing and kubectl-style status"`

---

### Task 4: Deployments, namespaces, events, Overview model

**Files:**
- Create: `src/shared/k8s/deployments.js`, `src/shared/k8s/events.js`, `src/shared/k8s/overview.js`
- Modify: `src/shared/k8s/kubectl.js` (`DEPLOYMENTS_TEMPLATE`, `NAMESPACES_TEMPLATE`)
- Test: `tests/k8s-lists.test.mjs`

**Interfaces:**
- Consumes: `Pod`, `podStatus`, `BAD_STATUS` (Task 3).
- Produces:
  - `DEPLOYMENTS_TEMPLATE`: `{range .items[*]}{.metadata.name}{"\t"}{.spec.replicas}{"\t"}{.status.readyReplicas}{"\t"}{.status.updatedReplicas}{"\t"}{.status.availableReplicas}{"\t"}{.metadata.creationTimestamp}{"\n"}{end}`
  - `parseDeployments(stdout) -> { name, desired, ready, updated, available, created }[]` (empty field → 0), `deploymentProblem(d) = d.ready < d.desired`, sorted problems first then name
  - `NAMESPACES_TEMPLATE`: `{.items[*].metadata.name}`; `parseNamespaces(stdout) -> string[]` (split on whitespace, sorted)
  - `parseEvents(jsonText) -> Event[]`, `Event = { type, reason, kind, name, object: "<kind>/<name>", message, count, lastSeen: ms }`; `lastSeen` from `series.lastObservedTime` ‖ `lastTimestamp` ‖ `eventTime` ‖ `metadata.creationTimestamp`; `count` from `series.count` ‖ `count` ‖ 1; sorted Warning first, then `lastSeen` newest first. Bad JSON → `[]` plus the error thrown to the caller as `Error("events: not JSON")`.
  - `warningsLastHour(events, nowMs) -> number` (type `Warning`, `nowMs - lastSeen <= 3600000`)
  - `overviewModel(pods, deployments, events, nowMs) -> { counts: { Running, Pending, Failed, Succeeded, notReady, crashLooping }, deploymentsBehind: number, warnings: Event[] /* last hour, newest 5 */ }`; Running/Pending/Failed/Succeeded by `phase`; `notReady` = phase Running and ready < total; `crashLooping` = status `CrashLoopBackOff`.
  - `podFilter(key) -> (pod) => bool` for Overview clicks: `Running|Pending|Failed|Succeeded` by phase, `notReady`, `crashLooping`.

- [ ] **Step 1: Write the failing tests** — `deployments parse with missing status fields as 0`; `a deployment behind is a problem and sorts first`; `namespaces split and sorted`; `events use series time and count when present`; `events fall back lastTimestamp → eventTime → creationTimestamp`; `events sort Warning first, newest first`; `warnings older than an hour aren't counted` (59 min counted, 61 min not); `overview counts by phase plus notReady and crashLooping`; `overview keeps the newest 5 warnings`; `podFilter("crashLooping")`.
- [ ] **Step 2: Run to fail** — `node --test tests/k8s-lists.test.mjs` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to pass** — PASS.
- [ ] **Step 5: Commit** — `git add src/shared/k8s/deployments.js src/shared/k8s/events.js src/shared/k8s/overview.js src/shared/k8s/kubectl.js tests/k8s-lists.test.mjs && git commit -m "feat(k8s): deployments, namespaces, events and the overview model"`

---

### Task 5: Pod detail model and the refresh scheduler

**Files:**
- Create: `src/shared/k8s/detail.js`, `src/shared/k8s/poll.js`
- Test: `tests/k8s-detail-poll.test.mjs`

**Interfaces:**
- Produces:
  - `podDetail(jsonText) -> { name, namespace, owner: {kind,name}|null, node, ip, qos, started, conditions: { type, status, reason }[], containers: { name, image, state: "running"|"waiting"|"terminated"|"unknown", reason, ready, restarts, lastTermination: { reason, exitCode } | null }[] }` (containers from `spec.containers` joined by name with `status.containerStatuses`, so a not-yet-started container still shows)
  - `HIDDEN_MS = 60000`
  - `dueAction({ shown, wasShown, now, lastFullAt, lastBadgeAt, refreshMs, checkHidden, busy }) -> "full" | "badge" | "clear" | null`:
    busy → null; shown and (not wasShown or `now - lastFullAt >= refreshMs`) → `"full"`; not shown, checkHidden, `now - lastBadgeAt >= HIDDEN_MS` → `"badge"`; not shown, not checkHidden, wasShown → `"clear"`; else null.

- [ ] **Step 1: Write the failing tests** — `detail joins spec and status by name`; `detail: a container with no status is unknown, 0 restarts`; `detail: last termination reason and exit code`; `dueAction: becoming shown refreshes at once`; `…: shown, interval not reached → null`; `…: busy → null`; `…: hidden with check on, 60 s passed → badge`; `…: hidden with check on, 59 s → null`; `…: just hidden with check off → clear`; `…: hidden with check off, already hidden → null`.
- [ ] **Step 2: Run to fail** — `node --test tests/k8s-detail-poll.test.mjs` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to pass** — PASS.
- [ ] **Step 5: Commit** — `git add src/shared/k8s/detail.js src/shared/k8s/poll.js tests/k8s-detail-poll.test.mjs && git commit -m "feat(k8s): pod detail model and refresh scheduler"`

---

### Task 6: The mod, registered, with the Settings tab and Add cluster

**Files:**
- Create: `src/mods/dock-k8s/manifest.json` (`{ "id": "dock-k8s", "name": "Kubernetes", "icon": "icon.svg", "regions": ["pages"], "settings": {} }`), `src/mods/dock-k8s/mod.json` (`{ "place": "none", "title": "Kubernetes" }`), `src/mods/dock-k8s/icon.svg`, `src/mods/dock-k8s/main.js`, `src/mods/dock-k8s/settings-tab.js`, `src/mods/dock-k8s/sidebar.js`
- Modify: `src/shared/config.js:11` (add `"dock-k8s"` to `PAGE_ONLY`), `tests/fixtures/host-stubs.mjs` (`pickFiles: null` in `fresh()`), `tests/fixtures/host-stubs-loader.mjs` (`export const pickFiles = async () => d().pickFiles ?? null;`)
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces (class `K8s` in `main.js`, default export; members later tasks and tests use):
  - state: `tab` (`"overview"|"pods"|"deployments"|"events"|"settings"`), `settings`, `settingsText`, `problem`, `draft` (`{ ...settings fields, dirty }`), `conflict` (bool), `formMessage`, `addFlow` (null | `{ step: "source", contexts: string[] }` | `{ step: "context", kubeconfig, contexts }` | `{ step: "details", kubeconfig, context, name, namespace, namespaces }`), `clusterId`, `namespace`
  - methods: `load(cx)`, `io()`, `showTab(id, cx)`, `setField(key, value, cx)`, `saveSettings(cx)`, `revertDraft(cx)`, `reloadSettings(cx)` (file changed: draft clean → reload silently; draft dirty → `conflict = true`), `openSettingsFile(cx)` (as `src/mods/dock-notes/main.js:321-329`; message `k8s.json doesn't exist yet; Save first`), `startAdd(cx)` (runs `contextsArgs("")`; `contexts` empty when it fails), `chooseKubeconfig(cx)` (`pickFiles({ prompt: "Choose a kubeconfig" })`), `useKubeconfig(path, cx)` (typed or picked; `~` expanded with `home()`; runs `contextsArgs(path)`; failure → `formMessage`), `pickContext(kubeconfig, context, cx)` (runs `namespacesCall()` for that context; Forbidden → empty list, typed namespace), `finishAdd(cx)` (pushes `{ id: newClusterId, name, kubeconfig, context, namespace }` into `draft.clusters`, `dirty = true`), `removeCluster(id, cx)`
  - first run (no clusters) opens on `settings`
  - handler ids: `k8s-tab-<id>`, `k8s-save`, `k8s-revert`, `k8s-conflict-load`, `k8s-conflict-keep`, `k8s-open-json`, `k8s-add`, `k8s-add-file`, `k8s-add-ctx-<i>`, `k8s-add-finish`, `k8s-cluster-remove-<id>`
  - Settings form fields: Refresh every (s), Check while hidden (toggle), kubectl timeout (s), kubectl path; Save / Revert row with `formMessage` under it; conflict bar "k8s.json changed outside this form" with **Load file** / **Keep editing** (as `src/mods/dock-jira/settings-tab.js:60-77`).

- [ ] **Step 1: Write the failing class tests** (harness as `tests/dock-notes-class.test.mjs:1-30`; settings at `C:/home/app/herdr-dock/k8s.json`):
  - `no settings: Settings is shown`.
  - `Add lists kubectl's default contexts` — exec answers `config get-contexts -o name` with `"dev\nstage\n"` → `addFlow.contexts` `["dev","stage"]`; handler `k8s-add-ctx-0:on_click` exists after render.
  - `Choose file runs get-contexts for that file` — `herdr.data.pickFiles = ["/k/a.yaml"]` → an exec with `["config","get-contexts","-o","name","--kubeconfig","/k/a.yaml"]`.
  - `a typed ~ path is expanded` — `useKubeconfig("~/.kube/b.yaml")` → `--kubeconfig C:/home/.kube/b.yaml`.
  - `finish adds the cluster to the draft, not the file` — `draft.clusters[0]` has `id: "c1"`, `dirty` true, no writes.
  - `Save writes k8s.json with the cluster` — one write to the settings path, JSON has the cluster and the defaults.
  - `Save refuses refreshSeconds 2 and writes nothing` — `formMessage` matches `/at least 3/`.
  - `the file changed while the draft is dirty shows the conflict bar; Load file drops the draft`.
  - `Open k8s.json before any save says so`.
  - `dock-k8s can only be placed in pages` — `parseConfig` of a config placing `dock-k8s` in `left` returns the `can only be placed in regions.pages` error (see `tests/pages.test.mjs` for the config helpers).
- [ ] **Step 2: Run to fail** — `node --test tests/dock-k8s-class.test.mjs` → FAIL, module not found.
- [ ] **Step 3: Implement** the stubs change, `PAGE_ONLY`, manifest/mod.json/icon, `main.js` (state, `io()`, load, settings draft, Add flow; `render()` = sidebar + the shown tab; non-settings tabs may render a placeholder until Task 7), `sidebar.js` (Overview, Pods, Deployments, Events, then Settings set apart, `Settings •` while dirty), `settings-tab.js`.
- [ ] **Step 4: Run to pass** — `node --test tests/dock-k8s-class.test.mjs tests/pages.test.mjs` → PASS.
- [ ] **Step 5: Build** — `npm run build` → exits 0 and `dist/mods/dock-k8s/main.js` exists.
- [ ] **Step 6: Commit** — `git add src/mods/dock-k8s src/shared/config.js tests/fixtures/host-stubs.mjs tests/fixtures/host-stubs-loader.mjs tests/dock-k8s-class.test.mjs && git commit -m "feat(k8s): Kubernetes page with Settings and Add cluster"`

---

### Task 7: Header, tables, Overview, refresh loop and badge

**Files:**
- Create: `src/mods/dock-k8s/header.js`, `src/mods/dock-k8s/tables.js`, `src/mods/dock-k8s/overview.js`
- Modify: `src/mods/dock-k8s/main.js`
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: Tasks 2–5, Task 6's class.
- Produces (on the class):
  - state: `rows = { pods: Pod[], deployments: [], events: Event[] }`, `loadedAt` (ms | null), `error` (`{ kind, text }` | null), `busy`, `search`, `podFilter` (overview key | null), `prevRestarts` (Map), `view` (string key `<clusterId>|<namespace>|<tab>` of the last refresh started), `namespaces`
  - `now()` (returns `Date.now()`; tests replace it to move the clock)
  - `tick(cx)` (every 1000 ms via `cx.timer.every`; calls `dueAction` and runs `refresh`, `badgeCheck`, or clears the badge)
  - `refresh(cx)`: by tab — pods: `podsCall` then `eventsCall`; deployments: `deploymentsCall` then `eventsCall`; events: `eventsCall`; overview: `podsCall`, `deploymentsCall`, `eventsCall`; settings: nothing. Sequential; result applied only if `view` unchanged; sets `loadedAt`, `error`; pods result also updates the badge.
  - `badgeCheck(cx)`: `podsCall` only, sets `dock.page.badge.dock-k8s` to `podBadge(pods)` (null clears).
  - `selectCluster(id, cx)`, `selectNamespace(ns, cx)` — store `{ cluster: id, ns: { [id]: ns } }` in `localStorage["dock-k8s.view"]`, clear rows and detail, refresh now. On load the stored cluster/namespace win, else first cluster and its default namespace.
  - `setSearch(text, cx)` (client-side, name contains, case-insensitive), `openOverviewFilter(key, cx)` (tab → pods, `podFilter = key`)
  - header: cluster switch (`k8s-cluster-<i>`), namespace switch (`k8s-ns-<i>`; list from `namespacesCall`, the cluster's default first; a typed namespace when the list is Forbidden), search input, count (`142 pods`), warnings (`▲<warningsLastHour>`), `<n>s ago` / `stale · <n>s ago`, refresh (`k8s-refresh`). The switch lists follow an existing picker (`src/mods/dock-jira/start-picker.js`).
  - tables: Pods (name, ready, status, restarts, owner kind, node, age), Deployments (name, ready/desired, up-to-date, available, age), Events (type, reason, object, message, count, last seen); rows `k8s-pod-<name>`, problem rows in the theme's warning/error colour; empty → `No <kind> in <ns>`.
  - Overview: the six counts (each `k8s-overview-<key>`), `deploymentsBehind`, newest 5 warnings.

- [ ] **Step 1: Write the failing class tests** (a fake `exec` keyed on the call's verb; a page with one saved cluster `{ id: "c1", name: "dev", kubeconfig: "/k/a.yaml", context: "dev", namespace: "team" }`; `herdr.data.shared.set("dock.page.active", "dock-k8s")` to make it shown):
  - `shown: one tick refreshes pods then events for the default namespace` — exec log has `get pods -n team` then `get events -n team`, every call with `--kubeconfig /k/a.yaml --context dev --request-timeout=15s`.
  - `hidden: no refresh, and the 60 s check runs pods only` — advance a fake clock (inject `now` via `this.now = () => …`) by 60 s → one `get pods` call, badge set.
  - `hidden with check off clears the badge`.
  - `a tick during a refresh is skipped` — hold exec on a promise; two ticks → one `get pods`.
  - `a reply for the old namespace is dropped` — hold the reply, `selectNamespace("other")`, release → `rows.pods` is empty for `other` until its own reply.
  - `an error keeps the last rows and shows the message` — second refresh fails with `Unauthorized` → `rows.pods` unchanged, rendered texts include `sign in`.
  - `an empty namespace says so` — empty stdout → texts include `No pods in team`.
  - `search filters by name` and `overview count click opens Pods filtered`.
  - `the chosen namespace is remembered` — `selectNamespace("other")`, new page instance → `namespace === "other"`.
  - `badge: a crash looping pod gives tone bad`.
- [ ] **Step 2: Run to fail** — `node --test tests/dock-k8s-class.test.mjs` → the new tests FAIL.
- [ ] **Step 3: Implement** header/tables/overview and the loop in `main.js`. Timer: `cx.timer.every(1000, (cx) => this.tick(cx))` after `load`, not while `checking()`.
- [ ] **Step 4: Run to pass** — PASS.
- [ ] **Step 5: Commit** — `git add src/mods/dock-k8s tests/dock-k8s-class.test.mjs && git commit -m "feat(k8s): pods, deployments, events and overview with refresh and badge"`

---

### Task 8: Pod detail panel

**Files:**
- Create: `src/mods/dock-k8s/detail.js`
- Modify: `src/mods/dock-k8s/main.js`, `src/mods/dock-k8s/tables.js` (row click)
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `podDetail`, `parseEvents`, `podCall`, `eventsCall(ns, name)`.
- Produces: state `selected` (pod name | null), `detail = { loading, model, events, error }`; `openPod(name, cx)` (fetches `podCall` then `eventsCall(ns, name)`, applied only if `selected` and `view` unchanged), `closeDetail(cx)` (`k8s-detail-close`), `reloadDetail(cx)` (`k8s-detail-refresh`). Panel: owner, node, IP, QoS, started, conditions, containers (image, state, reason, restarts, last termination), that pod's events. Table narrows when open; the pod's row stays highlighted; a cluster/namespace switch closes it.

- [ ] **Step 1: Write the failing class tests** — `clicking a pod loads its JSON and its events`; `the panel shows containers and last termination` (texts include `OOMKilled` and `137` for a fixture); `close drops the detail`; `switching namespace closes the panel`; `a detail error shows in the panel, the table stays`.
- [ ] **Step 2: Run to fail** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to pass** — PASS.
- [ ] **Step 5: Commit** — `git add src/mods/dock-k8s tests/dock-k8s-class.test.mjs && git commit -m "feat(k8s): pod detail panel"`

---

### Task 9: README, full suite, deploy and the check in Herdr

**Files:**
- Modify: `README.md` (Dock pages list: a `Kubernetes` bullet after Notes; a new `## Kubernetes page` section: what it shows, Add cluster, every `k8s.json` key with its default as a JSON example, the errors table, "kubectl's default kubeconfig" meaning `kubeconfig: ""`; the `PAGE_ONLY` sentence at `README.md:782` gains `dock-k8s`)

- [ ] **Step 1: Write the README section.**
- [ ] **Step 2: Full test run** — `npm test` → exit code 0; report the pass/fail counts from its summary.
- [ ] **Step 3: Build** — `npm run build` → exit 0.
- [ ] **Step 4: Commit** — `git add README.md && git commit -m "docs(k8s): Kubernetes page in the README"`
- [ ] **Step 5: Ask the user before deploying** (it changes their Herdr install); on yes `npm run deploy` → exits 0, `herdr-app check` passes for `dock-k8s`.
- [ ] **Step 6: Check in Herdr with the user's cluster** (the user names a kubeconfig; this Mac has none at `~/.kube/config`): add the cluster, then confirm and report each with what was seen: the pods list matches `kubectl get pods -n <ns>` (names, READY, STATUS, RESTARTS) for that namespace; Events and ▲N; Overview counts; a pod's detail; hiding the page stops refreshes (no `kubectl` processes while hidden except the 60 s check); the badge.
- [ ] **Step 7: Fast-forward main** (after the user's yes): `git switch main && git merge --ff-only feat/k8s-page`.
