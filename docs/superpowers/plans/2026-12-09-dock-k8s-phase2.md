# Kubernetes page — Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the `dock-k8s` page, read a pod's logs, follow them or open a shell in a Herdr terminal, restart a pod or its Deployment behind a confirm, and open a Deployment's detail.

**Architecture:** New pure call builders and parsers in `src/shared/k8s/` (logs, delete pod, owner lookup, rollout restart, deployment detail, terminal argv). The mod keeps the pod panel and gives it two tabs, **Detail** and **Logs**; write actions live in a small state machine (`confirm` → `acting` → message) in `main.js`, drawn inline in the panel. Deployments get the same panel with their own model. Logs load on demand (never on the refresh tick); writes run once, only from the confirm's button.

**Tech Stack:** Herdr mod API (`herdr`: `exec`, `run("tab.new")`, `nextCommand`; `gpui-kit`, `gpui-base`: `ScrollHandle`, `Scrollbar`), `node --test` with `tests/fixtures/host-stubs.mjs` (argument counts checked), `npm run build:app`, `npm run deploy`.

**Spec:** `docs/superpowers/specs/2026-12-09-dock-k8s-design.md` — Goal 6 (Phase 2), the Calls table rows marked P2, Constraints (exec has no streaming; terminals via `tab.new`; Windows PowerShell quoting), Anti-goals (no write without a confirm naming object, namespace and cluster).

## Global Constraints

- Work directly on `main` (no feature branch). Each commit and push needs Adam's yes; `app/` is rebuilt with `npm run build:app` and committed with its VERSION pair.
- Every kubectl call the page runs goes through `kubectlArgs` (`src/shared/k8s/kubectl.js`): `--context`, `--request-timeout`, and `--kubeconfig` when the cluster has a file. A terminal's argv carries the same `--kubeconfig/--context/-n` flags (no `--request-timeout`: it would cut `logs -f`).
- The page's only writes are `delete pod <name> -n <ns> --wait=false` and `rollout restart deployment/<name> -n <ns>`. Each runs once, only from the confirm's own button, never from the refresh tick, never retried automatically, and never from a command (`herdr-app do`) or a key.
- The confirm is inline in the panel (never a modal) and names the object, the namespace and the cluster's name. Changing cluster, namespace, tab or the selected row, or closing the panel, cancels an open confirm.
- Logs: `--tail <logLines>`; `logLines` is kept within 10 to 5000 (default 200). The text shown is at most the last `logLines` lines and 256 KiB; a line longer than 2000 characters is cut with "…". Logs never go to `setShared`, a file or a toast.
- Terminals: `run("tab.new", { name, argv })` then `showTerminal()` (`src/mods/_page.js`), named `logs <pod>` / `sh <pod>`.
- Shell argv: `exec -it <pod> -c <container> -- sh -c 'command -v bash >/dev/null && exec bash || exec sh'`; on Windows (`window().platform === "windows"`) plain `sh` (PowerShell quoting).
- No `structuredClone`. Only element methods in `tests/fixtures/gpui-element-methods.json`, with the argument counts it records.
- Layout rules from Phase 1's fixes: every scrolling area is `scrollArea`/`scrollContent` (`tables.js`); rows in it are `flex_none`; widths that depend on the page come from `page.mainW` (`on_size_change`), not guesses.
- Every UI task ends with an on-screen check in Herdr driven by commands, at full width and with the right panel shown (`dock-core.right`), reading each shot for the "could not be re-rendered" banner. A state that can't be reached by an existing command gets a command (never one that confirms a write).
- Nothing work-specific in code, defaults, tests, fixtures or README.
- Commits: repo style `feat(k8s): …` / `test(k8s): …`; this plan goes in with the first commit.

## Review Focus

1. **A container with no logs to give** (waiting to start, or `--previous` with no earlier run): the Logs tab shows one plain line ("<container> hasn't started yet" / "No previous run of <container>"), not a red kubectl dump and not the last container's text. → Task 1 test `classifies logs errors`, Task 3 test `previous with no earlier run says so`.
2. **Very large output** (a container printing megabytes, or one 5 MB line): the text is cut to the caps before it is drawn; the tab says "showing the last N lines". → Task 1 test `logText caps lines, bytes and line length`.
3. **The pod changes under an open confirm or a slow logs call** (selected another pod, switched namespace, pod replaced): the confirm closes and a late reply is dropped; a restart never lands on a pod other than the one named. → Task 5 tests `switching pod cancels the confirm`, `a late logs reply for another pod is dropped`.
4. **Double press on the confirm, or pressing it while a call is running**: one kubectl call. → Task 5 test `the confirm runs one call`.
5. **The write is refused or the pod is already gone** (`Forbidden`, `NotFound`, signed out): the panel says which, nothing else changes, the rows refresh once. → Task 5 test `a refused delete says why`, Task 6 test `a pod already gone says so`.

---

### Task 1: Calls, log text and terminal argv (pure)

**Files:**
- Modify: `src/shared/k8s/kubectl.js`, `src/shared/k8s/settings.js`
- Create: `src/shared/k8s/logs.js`
- Test: `tests/k8s-kubectl.test.mjs`, `tests/k8s-logs.test.mjs` (new), `tests/k8s-settings.test.mjs`

**Interfaces:**
- Produces (kubectl.js):
  - `logsCall(ns, pod, container, lines, previous) -> string[]` = `["logs", pod, "-c", container, "-n", ns, "--tail", String(lines), ...(previous ? ["--previous"] : [])]`
  - `deletePodCall(ns, name) -> ["delete", "pod", name, "-n", ns, "--wait=false"]`
  - `rsOwnerCall(ns, rs) -> ["get", "rs", rs, "-n", ns, "-o", "jsonpath={.metadata.ownerReferences[0].kind}/{.metadata.ownerReferences[0].name}"]`
  - `rolloutRestartCall(ns, deployment) -> ["rollout", "restart", "deployment/" + deployment, "-n", ns]`
  - `deploymentCall(ns, name) -> ["get", "deployment", name, "-n", ns, "-o", "json"]`
  - `podsBySelectorCall(ns, selector) -> ["get", "pods", "-n", ns, "-l", selector, "-o", "jsonpath=" + PODS_TEMPLATE]`
  - `eventsCall(ns, name, kind = "Pod")` (existing; gains `kind` for `involvedObject.kind=<kind>`)
  - `terminalArgv(settings, cluster, rest) -> string[]` = `[settings.kubectl, ...(kubeconfig ? ["--kubeconfig", f] : []), "--context", ctx, ...rest]`
  - `followRest(ns, pod, container, lines) -> ["logs", "-f", pod, "-c", container, "-n", ns, "--tail", String(lines)]`
  - `shellRest(ns, pod, container, platform) -> ["exec", "-it", pod, "-c", container, "-n", ns, "--", ...]` with the `sh -c` line, or `["sh"]` on `"windows"`
  - `classifyError` gains kinds `"not-found"` (`/\(NotFound\)|not found$/` on a pod/deployment/rs) and, for logs, `"no-logs"` (`/is waiting to start|ContainerCreating|PodInitializing/`) and `"no-previous"` (`/previous terminated container .* not found/`); texts: `"<name> is already gone"`, `"<container> hasn't started yet"`, `"No previous run of <container>"` (the caller passes `container` in `c`).
- Produces (settings.js): `logLinesOf(settings) -> number` (10 to 5000, default 200); `checkK8sSettings` refuses a `logLines` outside it with `"Log lines must be 10 to 5000"`.
- Produces (logs.js): `logText(stdout, lines) -> { lines: string[], cut: boolean }` — strips `\r`, drops one trailing empty line, keeps the last `lines` lines within 256 KiB (dropping from the top), cuts a line over 2000 chars to 2000 + "…"; `cut` true when anything was dropped or cut. `LOG_MAX_BYTES = 262144`, `LOG_MAX_LINE = 2000`.

- [ ] **Step 1: Write the failing tests** — `k8s-kubectl.test.mjs`: each builder's exact array (values above); `terminalArgv` with and without a kubeconfig carries `--context` and no `--request-timeout`; `shellRest(..., "windows")` ends `["--", "sh"]`, others end `["--", "sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"]`; `classifies logs errors` (the three kinds with the texts above, real kubectl wording: `Error from server (BadRequest): container "api" in pod "p" is waiting to start: ContainerCreating`, `Error from server (BadRequest): previous terminated container "api" in pod "p" not found`, `Error from server (NotFound): pods "p" not found`). `k8s-logs.test.mjs`: `logText caps lines, bytes and line length` (300 lines → last 200, `cut` true; a 3000-char line → 2001 chars; 400 KiB of 1 KiB lines → under 256 KiB; CRLF stripped; empty stdout → `{ lines: [], cut: false }`). `k8s-settings.test.mjs`: `logLinesOf` bounds and the refusal text.
- [ ] **Step 2: Run** `/opt/homebrew/opt/node@23/bin/node --test tests/k8s-kubectl.test.mjs tests/k8s-logs.test.mjs tests/k8s-settings.test.mjs` — Expected: the new tests FAIL (missing exports).
- [ ] **Step 3: Implement** the exports above.
- [ ] **Step 4: Run the same command** — Expected: PASS.
- [ ] **Step 5: Commit** (after Adam's yes): `feat(k8s): Phase 2 calls — logs, restart, owner lookup, terminal argv`.

### Task 2: Settings → Log lines

**Files:**
- Modify: `src/mods/dock-k8s/settings-tab.js`, `src/mods/dock-k8s/main.js` (`NUMBER_FIELDS`), `README.md` (Kubernetes page → Settings, and the `k8s.json` key list)
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `logLinesOf`, `checkK8sSettings` (Task 1).
- Produces: a **Log lines** number field (id `k8s-set-logLines`) between Refresh and Check while hidden, hint "Lines the Logs tab asks for; 10 to 5000."

- [ ] **Step 1: Failing tests** — `Log lines: Save writes the number; 5 is refused with "Log lines must be 10 to 5000"`.
- [ ] **Step 2: Run** the class tests — FAIL.
- [ ] **Step 3: Implement** (as the other number fields).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: On-screen check**: `dock-k8s.tab-settings` at both widths.
- [ ] **Step 6: Commit** (after yes): `feat(k8s): Settings — Log lines`.

### Task 3: The panel's Logs tab

**Files:**
- Modify: `src/mods/dock-k8s/main.js`, `src/mods/dock-k8s/detail.js`, `src/mods/dock-k8s/tables.js` (`panelWidth`)
- Create: `src/mods/dock-k8s/logs-tab.js`
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `logsCall`, `logText`, `logLinesOf`, `classifyError` kinds (Task 1); `scrollArea`, `ScrollHandle` pattern (`page.podScroll`).
- Produces (main.js state and methods):
  - `this.panelTab: "detail" | "logs"` (back to `"detail"` when another row opens); `showPanelTab(tab, cx)`.
  - `this.logs: null | { container, previous, loading, lines, cut, error, at }`; `loadLogs(cx)`; `setLogContainer(name, cx)`; `toggleLogPrevious(cx)`. First container: the first not-ready one of the detail model, else the first main one. A reply is used only while `placeKey()`, `selected`, container and previous are still the ones asked (a sequence number, as `loadDetail`).
  - Logs load when the Logs tab is first shown for the pod, on container or Previous change, and on the panel's ⟳ while Logs is shown; never on the tick.
  - `this.logScroll = ScrollHandle.new()`; after a load `scroll_to_item(lines.length - 1)` (the newest line in view).
  - `panelWidth(mainW) -> 400`, or `560` when `mainW !== null && mainW - 560 >= 640`; `podsTable` and `detailPanel` both use it (replaces the `PANEL_W` constant).
  - Commands: `detail`, `logs` (the panel's tabs), `logs-container` (next container), `logs-previous` (toggle).
- Produces (logs-tab.js): `logsTab(page, t)` — a bar (`k8s-logs-bar`: a chip per container, the chosen one `selected`, init/sidecar labelled; `k8s-logs-previous` toggle "Previous run"; `k8s-logs-follow`; "showing the last N lines" when `cut`), then `scrollArea("k8s-logs", …, page.logScroll)` with one `flex_none` row per line: `font_family` monospace as dock-render's code blocks use, `text_size(11.5)`, `whitespace_normal()` (a long line wraps), and a single dim line for empty/`no-logs`/`no-previous`/loading.
- `detailPanel` header gains the two tab buttons (`k8s-panel-detail`, `k8s-panel-logs`) under the title row; its body is `scrollContent("k8s-detail-body", …)` or `logsTab`.

- [ ] **Step 1: Failing tests** — `the Logs tab asks for the last logLines lines of the first not-ready container`; `changing container or Previous asks again with that flag`; `previous with no earlier run says so`; `a late logs reply for another pod is dropped`; `the tick never asks for logs`; `logs text never reaches setShared` (no shared key holds a log line); `opening another pod goes back to Detail`; `a wide page gives the panel 560, a narrow one 400` (via `k8s-main:on_size_change`); `commands detail / logs / logs-container / logs-previous`.
- [ ] **Step 2: Run** the class tests — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the class tests, then the full suite — PASS.
- [ ] **Step 5: On-screen check** at both widths: open a pod (`next`), `logs`, `logs-container`, `logs-previous` on a crash-looping pod (its previous run has text) and on a healthy pod ("No previous run"); the newest line is in view; the table beside it keeps its columns per width.
- [ ] **Step 6: Commit** (after yes): `feat(k8s): pod panel — Logs tab`.

### Task 4: Follow and Shell in a terminal

**Files:**
- Modify: `src/mods/dock-k8s/main.js`, `src/mods/dock-k8s/logs-tab.js`, `src/mods/dock-k8s/detail.js`
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `terminalArgv`, `followRest`, `shellRest` (Task 1); `run` from `herdr`; `showTerminal` from `../_page.js`.
- Produces: `followLogs(cx)` → `run("tab.new", { name: "logs " + pod, argv })`; `openShell(container, cx)` → `run("tab.new", { name: "sh " + pod, argv })`; each then `showTerminal()`; a throw from `run` shows in the panel (`this.panelMessage = { ok: false, text: "Couldn't open the tab: …" }`). Buttons: `k8s-logs-follow` in the Logs bar ("Follow in terminal"), `k8s-shell-<i>` on each running container in Detail ("Shell").

- [ ] **Step 1: Failing tests** — `Follow opens a tab named "logs <pod>" with -f, the context and the kubeconfig, and no --request-timeout`; `Shell opens "sh <pod>" for that container; on windows the command is plain sh`; `Shell isn't offered for a container that isn't running`; `a refused tab says why`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** class tests and full suite — PASS.
- [ ] **Step 5: On-screen check**: the buttons at both widths (no press: pressing opens a terminal in Adam's space — he presses once to confirm it works, listed in the hand-over).
- [ ] **Step 6: Commit** (after yes): `feat(k8s): Follow logs and Shell in a terminal`.

### Task 5: Restart pod, behind a confirm

**Files:**
- Modify: `src/mods/dock-k8s/main.js`, `src/mods/dock-k8s/detail.js`
- Create: `src/mods/dock-k8s/confirm.js`
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `deletePodCall`, `classifyError` `not-found` (Task 1).
- Produces (main.js): `this.confirm: null | { action: "restart-pod" | "restart-deployment", kind, name, namespace, cluster }`; `askRestartPod(cx)`; `cancelConfirm(cx)`; `runConfirm(cx)` (ignored while `this.acting`; checks the confirm still names the selected row, namespace and cluster; one kubectl call; then `this.panelMessage = { ok, text }`, `confirm = null`, `refreshNow`). `dropDetail`, `selectCluster`, `selectNamespace`, `showTab` and opening another row set `confirm = null`. Commands: `restart` (opens the confirm), `cancel` (closes it); there is no command that runs it.
- Produces (confirm.js): `confirmBox(page, t)` — inline under the panel's header, `k8s-confirm`: for a pod with an owner "Restart pod **<name>**? Its <owner kind> starts a replacement." and button **Restart pod**; for a pod with no owner the header button reads **Delete pod**, the text "Delete pod **<name>**? It has no controller, so it won't come back.", button **Delete pod**; then "Namespace <ns> · cluster <cluster name>"; buttons `k8s-confirm-yes` (disabled, "Working…" while acting) and `k8s-confirm-no` (**Cancel**).
- Messages: success "Restart asked: a replacement is starting" (owned) / "Pod deleted" (no owner); `not-found` → "<name> is already gone"; `forbidden` → kubectl's first line after "no permission:"; others → the error's text.

- [ ] **Step 1: Failing tests** — `Restart pod opens a confirm naming the pod, namespace and cluster, and runs nothing`; `the confirm runs one call` (two presses, and a press while acting → one `delete pod web-1 -n team --wait=false`); `Cancel runs nothing`; `a pod with no controller reads Delete pod and says it won't come back`; `switching pod cancels the confirm` (also namespace, cluster, tab, ×); `a refused delete says why` (Forbidden: message shown, rows untouched, one refresh); `a pod already gone says so`; `no command runs a write` (`restart` then every other command: no delete call).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** class tests and full suite — PASS.
- [ ] **Step 5: On-screen check** at both widths: `next`, `restart` (the confirm shows the right names), `cancel`. The real delete is not run by the builder: Adam names a pod that is safe to restart, or presses it himself (hand-over).
- [ ] **Step 6: Commit** (after yes): `feat(k8s): Restart pod behind an inline confirm`.

### Task 6: Restart deployment from a pod

**Files:**
- Modify: `src/mods/dock-k8s/main.js`, `src/mods/dock-k8s/detail.js`, `src/mods/dock-k8s/confirm.js`
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `rsOwnerCall`, `rolloutRestartCall` (Task 1); Task 5's confirm.
- Produces: after a pod's detail loads with owner kind `ReplicaSet`, one `rsOwnerCall`; `detail.deployment = "<name>"` when it answers `Deployment/<name>`, else `null` (also on any failure: the button is just not offered). `askRestartDeployment(cx)`; confirm text "Restart deployment **<name>**? Every pod of it is replaced, one by one."; success "Restart asked: <name> is rolling out". Button `k8s-restart-deployment` in the panel header's action row, only when `detail.deployment`.

- [ ] **Step 1: Failing tests** — `a ReplicaSet-owned pod looks up its Deployment once and offers Restart deployment`; `a StatefulSet pod, or a ReplicaSet with no owner, doesn't`; `the confirm runs rollout restart deployment/<name> once`; `a failed owner lookup hides the button and shows no error`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** class tests and full suite — PASS.
- [ ] **Step 5: On-screen check**: a Deployment-owned pod shows both actions; a Job's pod shows Restart pod only.
- [ ] **Step 6: Commit** (after yes): `feat(k8s): Restart deployment from its pod`.

### Task 7: Deployment detail panel

**Files:**
- Modify: `src/mods/dock-k8s/main.js`, `src/mods/dock-k8s/tables.js`, `src/mods/dock-k8s/detail.js`
- Create: `src/shared/k8s/deployment-detail.js`
- Test: `tests/k8s-deployment-detail.test.mjs` (new), `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `deploymentCall`, `podsBySelectorCall`, `eventsCall(ns, name, "Deployment")`, `rolloutRestartCall` (Task 1); `parsePods`; Tasks 5-6's confirm.
- Produces (deployment-detail.js): `deploymentDetail(jsonText) -> { name, namespace, replicas: { desired, ready, updated, available }, strategy, selector: "k=v,k2=v2" | "", images: string[], conditions: [{ type, status, reason, message }], created }`; throws `"deployment: not JSON"`.
- Produces (main.js): `this.selectedKind: "pod" | "deployment"`; `openDeployment(name, cx)` → `deploymentCall`, then (when `selector`) `podsBySelectorCall`, then events; detail `{ loading, model, pods, events, error }`. Deployment rows get `onClick` and `selected`; the Deployments table narrows to NAME and READY beside the panel on a narrow page (`fitCols`, drop order AGE, AVAILABLE, UP-TO-DATE). `next` / `prev` step deployments on the Deployments tab. The panel shows replicas, strategy, images, conditions, its pods (name, ready, status; a click opens Pods with that pod's panel), events, and **Restart** (`askRestartDeployment`). No Logs tab for a deployment.

- [ ] **Step 1: Failing tests** — parser: a real-shaped deployment JSON → the model above; no selector → `""`; not JSON throws. Class: `clicking a deployment loads it, its pods by selector and its events`; `Restart on the deployment panel uses the same confirm`; `a pod in the deployment panel opens the Pods tab on it`; `next and prev step deployments`; `a narrow page keeps NAME and READY beside the panel`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** class tests and full suite — PASS.
- [ ] **Step 5: On-screen check** at both widths: `tab-deployments`, `next` × several, `restart`, `cancel`, `close`.
- [ ] **Step 6: Commit** (after yes): `feat(k8s): Deployment detail panel`.

### Task 8: README, deploy, hand-over

**Files:**
- Modify: `README.md` (Kubernetes page: Logs, Follow, Shell, Restart pod / Delete pod, Restart deployment, Deployment detail, the new commands, `logLines`; the sentence "read-only" becomes "reads, and restarts a pod or a deployment when you confirm")

- [ ] **Step 1:** Update the README.
- [ ] **Step 2:** `npm run build:app`; full suite (`/opt/homebrew/opt/node@23/bin/node --test`) — Expected: 0 fail; `npm run deploy`.
- [ ] **Step 3:** Final on-screen pass of every tab and panel state at both widths.
- [ ] **Step 4:** Hand-over to Adam, listing what only he can press: Follow, Shell, one real Restart pod on a pod he names, one real Restart deployment.
- [ ] **Step 5: Commit and push** (after yes): `docs(k8s): README for Phase 2` and the `app/` rebuild.
