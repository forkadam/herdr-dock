# Kubernetes page (`dock-k8s`) — design

Date: 2026-12-09. Status: drafted, awaiting the user's approval. Builds on the dock pages (`README.md` → Dock pages,
`src/mods/_page.js`), the Jira page's settings pattern (`src/shared/jira/settings.js`, `src/shared/jira/store.js`,
`src/mods/dock-jira/settings-*.js`) and Jira Start's way of opening a terminal (`src/shared/jira/start-in.js:128`,
`run("tab.new", { space, folder, name, argv })`).

## Intent

A Kubernetes page in the dock that the user uses **instead of OpenLens**, and eventually uninstalls OpenLens for.
Day to day it is for **monitoring**: is everything in my namespace running, what is crashing, what do the events
say. Sometimes for **basic operations** (read logs, restart a pod), occasionally to **look at and edit config**
(ConfigMaps, Secrets), rarely to edit a deployment.

The user's five uses, which define "done": **pod status, pod logs, restarting pods, events, ConfigMaps/Secrets.**

The user showed OpenLens screenshots as a starting point for layout (not something to copy): cluster switcher top
left, a left list of resource kinds, a table with namespace filter / search / item count / warnings marker, a detail
panel that opens on the right, a Secret detail with values hidden behind an eye button.

It is a **general herdr-dock page**, like Notes: any herdr-dock user with `kubectl` can add it. Nothing in it knows
about the user's employer, clusters or namespaces.

## Decisions the user made

- **kubectl underneath**, not the Kubernetes API directly ("I'm trying to move away from OpenLens eventually").
- **One cluster at a time.** Each cluster has a **default namespace**; the user switches namespace as needed.
  **Nothing loads all namespaces at once** (their cluster has 782 pods across all namespaces).
- **Approach B** (below): a slim list refreshed on a timer, full detail fetched only for the row clicked.
- **A Settings tab like the Jira page's**, so the refresh time and the like are the user's to set.
- **Phases** in this order (by how often each is used):

| Phase | Delivers | User's asks it covers |
|---|---|---|
| 1 | Add a cluster from a kubeconfig file; cluster + namespace switch; Overview, Pods, Deployments, Events; pod detail panel (status, containers, events); Settings | connect with a config file, pod status, events, default namespace, refresh time |
| 2 | Logs in the detail panel (last N lines) + **Follow** in a terminal; **Shell**; **Restart pod**; **Restart deployment** | pod logs, restarting pods |
| 3 | ConfigMaps and Secrets: lists and read-only detail; Secret values hidden until revealed one key at a time | check ConfigMaps / Secrets |
| 4 | Edit a ConfigMap or Secret value, see the diff, apply | occasionally edit config |
| later | Editing a Deployment's YAML; any other kind (Nodes, StatefulSets, Jobs, Services, …) | "rarely edit the deployment directly" |

Each phase is planned and shipped on its own; this design covers all four so later phases don't force a redesign.

## Goals

1. **A dock page `dock-k8s`** ("Kubernetes"), region `pages`, with its own icon in the Pages bar.
2. **Layout** (from the OpenLens screenshots, cut to what the user uses):

```
┌───────────────────────────────────────────────────────────────────────┐
│ qcloud-dev ▾   ns: qcloud ▾   / search         142 pods  ▲3  4s ago ⟳ │
├────────────┬────────────────────────────┬─────────────────────────────┤
│ Overview   │ NAME           STATUS   RST│ api-7f9c-x2k · qcloud     × │
│ Pods       │ api-7f9c-x2k   CrashLoop 14│ owner ReplicaSet api-7f9c   │
│ Deployments│ acc-mf-server… Running    0│ events                      │
│ Events  ▲3 │ alloy-2hn9b    Running    0│ Back-off restarting    2m   │
│ ConfigMaps │ web-66b-ltz    Pending    0│ logs · last 200             │
│ Secrets    │ ...                        │ panic: config key missing   │
│ Settings   │                            │ [Follow] [Shell] [Delete]   │
│            │                            │ [Restart deployment]        │
└────────────┴────────────────────────────┴─────────────────────────────┘
```

   - **Header**: cluster switcher (the clusters in Settings), namespace switcher (the cluster's namespaces, the
     default first), search (filters the current list by name, client-side), item count, warnings count, "N s ago",
     a refresh button.
   - **Left list**: Overview, Pods, Deployments, Events (Phase 1); ConfigMaps, Secrets (Phase 3); Settings. Kinds
     from later phases are absent until their phase ships, not greyed.
   - **Table** for the selected kind; **problem rows first** (Pods: not Running/Succeeded, or not all containers
     ready, or restarts in the last refresh window going up; Deployments: ready < desired), then by name.
   - **Detail panel** opens on the right when a row is clicked, closes with ×; the table narrows, never hides.
3. **Overview** (the landing view): for the current namespace, pod counts by status (Running, Pending, Failed,
   Succeeded, plus "not ready" and "crash looping"), deployments not at desired replicas, and the latest Warning
   events. Each count is clickable and opens Pods filtered to it.
4. **Pods table**: name, ready (`1/2`), status (computed the way `kubectl get pods` computes STATUS: a waiting or
   terminated container's reason wins, then Terminating, then phase), restarts, owner kind, node, age.
   **Deployments table**: name, ready/desired, up-to-date, available, age. **Events table**: type (Warning first),
   reason, object (`Pod/api-7f9c-x2k`), message, count, last seen.
5. **Pod detail panel**: owner, node, IP, QoS, start time, conditions, each container (image, state, reason,
   restarts, last termination reason/exit code), and that pod's events. Phase 2 adds logs and actions.
6. **Phase 2 — logs and actions**:
   - **Logs**: the last *N* lines (Settings → Log lines) of a chosen container, `--previous` toggle for a crashed
     container. **Follow** opens a Herdr terminal tab running `kubectl … logs -f`.
   - **Shell**: opens a terminal tab running `kubectl … exec -it <pod> -c <container> -- sh -c 'command -v bash >/dev/null && exec bash || exec sh'`.
   - **Restart pod** (OpenLens's "Remove pod"): runs `kubectl delete pod`; the pod's controller (ReplicaSet,
     StatefulSet, DaemonSet, Job) starts a replacement, so this restarts that one pod. Shown for every pod. For a
     pod with **no controller** the button reads **Delete pod** and its confirm says the pod won't come back.
   - **Restart deployment**: `rollout restart` on the pod's owning Deployment (found through its ReplicaSet's
     owner); replaces every pod of the Deployment, one by one. Shown only when the owner chain leads to a
     Deployment.
   - Both ask first with an inline confirm in the panel, naming the object, namespace and cluster; never a modal
     dialog.
   - Deployment detail panel (Phase 2): its pods, conditions, events, and **Restart**.
7. **Phase 3 — ConfigMaps and Secrets**: lists (name, keys, age; Secrets also type). ConfigMap detail: each key's
   value read-only (text; a value over the display limit shows its size and a "show all"). Secret detail: each key
   with its value **hidden**; an eye button reveals that one key (decoded), a copy button copies it; hiding it, or
   closing the panel, drops the value from memory.
8. **Phase 4 — edit**: in a ConfigMap or Secret detail, **Edit** turns one key's value into an editor
   (`EditorState`); **Review** shows the diff of that key; **Apply** writes it. If the object changed on the cluster
   since it was read, apply is refused and the panel offers "Reload" (keeps the typed text to copy).
9. **Settings tab**: one draft with **Save / Revert**, and the "changed outside the form" bar (**Load file** /
   **Keep editing**), the same behaviour as Jira Settings (`src/mods/dock-jira/settings-tab.js:60-77`):

| Setting | Default | Notes |
|---|---|---|
| Clusters | none | **Add** offers: the contexts already in `~/.kube/config` and in each file of `$KUBECONFIG` (as kubectl reads it in the user's environment); **Choose file…** (`pickFiles`); or a typed path (macOS's picker hides `~/.kube` unless Cmd+Shift+. is pressed). Then pick one of the file's contexts → display name (defaults to the context) → default namespace (a list from the cluster, or typed). Edit / Remove per cluster. |
| Refresh every | 10 s | Minimum 3 s. While the page is shown. |
| Check while hidden | on, every 60 s | Pods list only, for the badge (Goal 10). |
| Log lines | 200 | Phase 2. |
| kubectl timeout | 15 s | Per call. |
| kubectl path | `kubectl` (from PATH) | For machines where it lives elsewhere. |
| Open k8s.json | button | As Notes' "Open notes.json" (`src/mods/dock-notes/settings-tab.js:66`). |

   Confirm-before-restart/delete is **not** a setting; it is always on.
10. **Pages bar badge** (`dock.page.badge.dock-k8s`): the number of problem pods in the current cluster and
    namespace, tone `bad` when any is crash looping or failed, else `warn`; none when 0 or never loaded. While the
    page is hidden it is kept current by the slow pods-only check (Settings → Check while hidden); with that off,
    the badge clears when the page is hidden rather than show an old count.
11. **The warnings marker** (▲N in the header and beside Events) counts **Warning events in the current namespace
    from the last hour**.

## Non-goals

- Nodes, cluster overview, StatefulSets/DaemonSets/Jobs/CronJobs, Services/Ingress, Storage, Helm, RBAC, CRDs,
  metrics (CPU/memory). The left list makes adding a kind cheap later.
- Watching several clusters or all namespaces at once; any cross-cluster view.
- Port-forward. Creating resources. Scaling (not on the user's list; trivial to add in Phase 2 if asked).
- Editing Deployments or any YAML other than ConfigMap/Secret values (later, if ever).
- Connecting by typing a server URL and token, or pasting a kubeconfig: the page never stores credentials; it
  only points at kubeconfig files.
- Running kubectl on another machine (`exec`'s `on`): the page runs kubectl on this PC.

## Anti-goals

- **Never change the user's kubectl state.** Every call passes `--context <ctx>`, and `--kubeconfig <file>` whenever the cluster names a file (a cluster added from kubectl's default config stores `kubeconfig: ""` and lets kubectl use `$KUBECONFIG` or `~/.kube/config` as it always does; user-approved 2026-12-09); the page
  never runs `kubectl config use-context`/`set-*`, never writes the kubeconfig, never copies it.
- **Secret values never leave the detail panel.** They are not written to `k8s.json`, shared state (`setShared`),
  logs, toasts, notifications, error text, or a file, except the private temp file Phase 4's apply needs (deleted
  right after, see Constraints). Lists never fetch Secret values at all.
- **No write without a confirm** that names the object, namespace and cluster.
- **The page never freezes** on a slow or unreachable cluster: calls have a timeout, at most one refresh is in
  flight, and the last good data stays on screen marked stale.
- **Nothing work-specific** in code, defaults, tests or README (no cluster names, namespaces or company terms).

## Approaches considered

All three share: kubectl with `--kubeconfig/--context/-n`, only the kind shown (plus the events list for the warnings marker), only the namespace picked, only
while the page is shown (except the 60 s pods-only check for the badge).

1. **A. Poll full JSON** (`kubectl get pods -n <ns> -o json` every few seconds; detail uses data already loaded).
   Simplest, one code path; heaviest — every pod's full object on every refresh.
2. **B. Slim list, detail on click (chosen by the user).** The list refresh asks kubectl only for the columns shown
   (`-o jsonpath` / `-o go-template`); a click fetches that one object's full JSON, its events and (Phase 2) its
   logs. Light (the list is a few KB), two code paths (list and detail), both testable as pure parsers over sample
   kubectl output, the way the Jira and CI parsers are.
3. **C. Live watch** (a detached `kubectl get -w` writing to a file the page watches). Closest to live and the least
   repeated load, but a long-running process to start, stop and restart, and Herdr's `exec` can't stream, so it
   needs a helper outside the page. Most moving parts. B's refresh loop can be swapped for this later without
   changing the screen.

## How it works (B)

### Calls

Every kubectl call is built by one pure function from `{ kubectlPath, kubeconfig, context, namespace, timeoutS }`
plus the verb, so the `--kubeconfig/--context/--request-timeout` flags can't be forgotten, and is run through
`exec(kubectlPath, args, { timeout })` with `timeout` a little above `--request-timeout`.

| What | Call (shape) | Output |
|---|---|---|
| Contexts in a file | `config get-contexts -o name` | one per line |
| Namespaces | `get namespaces -o jsonpath=…` | names; on Forbidden, the namespace is typed instead |
| Pods list | `get pods -n <ns> -o jsonpath=<template>` | one line per pod: name, phase, deletion mark, owner kind/name, node, created, per-container ready / restarts / waiting reason / terminated reason |
| Deployments list | `get deployments -n <ns> -o jsonpath=<template>` | name, desired, ready, updated, available, created |
| Events list | `get events -n <ns> -o json` | JSON, because messages are free text (may hold tabs/newlines) |
| Pod detail | `get pod <name> -n <ns> -o json` + `get events -n <ns> --field-selector involvedObject.name=<name> -o json` | JSON |
| Logs (P2) | `logs <pod> -c <c> -n <ns> --tail <N> [--previous]` | text, capped |
| Restart pod (P2) | `delete pod <name> -n <ns> --wait=false` | |
| Restart (P2) | `get rs <owner> -n <ns> -o jsonpath={.metadata.ownerReferences[0]…}` then `rollout restart deployment/<d> -n <ns>` | |
| ConfigMaps / Secrets list (P3) | `get configmaps|secrets -n <ns> -o go-template=<template>` | name, type, key names (go-template ranges over `.data` keys; values are not printed), created |
| One Secret / ConfigMap (P3) | `get secret|configmap <name> -n <ns> -o json` | JSON; Secret values decoded only for the key revealed |
| Apply (P4) | `replace -f <private temp file>` | the object as read, with `resourceVersion`, and the one key changed; a conflict is refused by the API server |

The list templates use tab and newline as separators: pod, deployment and namespace names, phases and reasons
can't contain them. Anything free-text uses JSON.

### Refresh loop

- A timer at the Settings interval while `pageShown("dock-k8s")`; showing the page refreshes at once.
- **One refresh** is a short sequence of calls run one after another: the kind shown, then the events list (for
  the warnings marker). Overview's refresh is pods, deployments, events. **One refresh in flight at a time**; a
  tick while one is running is skipped, not queued.
- **While hidden** (and Check while hidden is on): every 60 s, the pods list only, to keep the badge current. No
  events, no detail.
- Changing cluster, namespace or kind cancels interest in the old answer (a late reply for the old view is dropped)
  and refreshes at once.
- On error the table keeps its last rows, the header shows the error in one line and "N s ago" turns to stale.
- The detail panel loads on click and has its own ⟳; it is not re-fetched on every tick (the row's status in the
  table is).

### Settings file

Per PC, `<app home>/herdr-dock/k8s.json` (kubeconfig paths differ between the user's macOS, Linux and Windows
machines, so never in the synced `config/dock.json`). Read/written the way `src/shared/jira/store.js` does
(`writeTextFile` with the expected old text; unknown keys kept; hand edits re-read when the file changes; a broken
file is shown, never overwritten).

```json
{
  "v": 1,
  "clusters": [
    { "id": "c1", "name": "dev", "kubeconfig": "/Users/me/.kube/dev.yaml", "context": "dev-admin", "namespace": "default" }
  ],
  "refreshSeconds": 10,
  "logLines": 200,
  "timeoutSeconds": 15,
  "kubectl": "kubectl"
}
```

The cluster and namespace last shown are remembered per PC outside the settings draft (so switching never
touches the draft or the file the user may be editing); the builder picks where (see "Left to the builder").

The README's Kubernetes page section documents every key (the repo's place for per-page config examples, as for
`jira-work.json`).

## Constraints

- **Herdr's `exec`** (`~/.config/herdr-app/herdr.d.ts:14`, `AGENTS.md` "Machine"): one result per call, no
  streaming, no stdin; timeout default 30 s, max 10 min; rejects on timeout or if the program can't start. So:
  no `-w`, no `logs -f` in the page (Follow and Shell are terminals), and Phase 4's object goes to kubectl as a
  file, not stdin.
- **Phase 4's temp file holds a Secret.** It is written in a private folder under `<app home>/herdr-dock/secrets/`
  (the folder the Jira token already uses, `src/shared/jira/settings.js:24`), readable only by the user, and
  deleted when `replace` returns, on success or failure. Herdr has no file delete, `writeTextFile` can't create
  folders, and its files get default permissions (`src/shared/jira/store.js:2-9, 112, 126-135`), so making the
  folder, restricting the file and deleting it go through `exec("node", …)` as Jira's store does.
- **Windows runs a terminal's argv through PowerShell**, which has broken quoting before
  (`src/mods/dock-config/browser-view.js:64-65`). Shell's `sh -c '… && … || …'` argument must be checked there;
  if it breaks, Windows runs plain `sh`.
- **Page registration**: `dock-k8s` joins `PAGE_ONLY` in `src/shared/config.js:11`.
- **The kubeconfig may run a credential plugin** (an `exec:` user, e.g. a cloud CLI fetching a token). kubectl
  runs it in the user's environment through Herdr's `exec`; when it fails (CLI missing, login expired), the error
  text from kubectl is shown as is, with "run `kubectl --context <ctx> get ns` in a terminal to sign in" as the
  hint. The page never handles credentials itself.
- **Pages stay mounted while hidden** (README → Dock pages): timers must stop when hidden.
- **No `structuredClone` in Herdr mods** (Node tests won't catch it): copy plain data another way.
- **Terminals** open with `run("tab.new", { space, folder, name, argv })` (as Jira Start does), in the active
  space, named `logs <pod>` / `sh <pod>`; `argv` carries the same `--kubeconfig/--context/-n` flags.
- **`kubectl` missing**: the page shows "kubectl not found at <path>" with a pointer to Settings → kubectl path.

## Errors the page names

| kubectl says | Page shows |
|---|---|
| program not found | kubectl not found at `<path>` (Settings → kubectl path) |
| timeout / `Unable to connect` | cluster didn't answer in N s; last data kept, marked stale |
| `Forbidden` | no permission to list `<kind>` in `<ns>` |
| `Unauthorized` / credential plugin error | kubectl's message + sign-in hint |
| namespace not found | `<ns>` doesn't exist on `<cluster>`; pick another |

## Testing

- Pure modules under `src/shared/k8s/` (args builder, list parsers, status computation, problem sort, settings
  parse/merge, error classification), tested with `node --test` against fixtures of real-shaped kubectl output in
  `tests/fixtures/k8s/`.
- A class test for the mod (`tests/dock-k8s-class.test.mjs`, like `dock-notes-class.test.mjs`) with host stubs:
  the full refresh stops while hidden and only the 60 s pods check runs (none with Check while hidden off, and the
  badge clears), a refresh is skipped while one is in flight, stale replies are dropped, data is kept on error;
  confirm gates every write; Restart pod reads Delete pod for a pod with no controller; Secret values never reach `setShared` or a file outside the temp file.
- A manual check in Herdr against a real cluster for each phase before it is called done.

## Left to the builder

- Module split inside `src/mods/dock-k8s/` and `src/shared/k8s/`, following dock-jira's.
- The exact jsonpath / go-template strings, the status computation details, the display limit for long values.
- Where "last cluster/namespace shown" is remembered per PC.
- The icon.
- Column widths, truncation, how the narrowed table drops columns when the detail panel is open.

## Settled after the builder check

The user accepted these proposals (2026-12-09):
- Add also lists contexts from `~/.kube/config` / `$KUBECONFIG` and takes a typed path; no URL/token connect.
- A 60 s pods-only check while hidden keeps the badge current, with a Settings switch.
- Restart pod (= OpenLens's Remove pod, `delete pod`) for every pod; Delete pod wording and a "won't come back"
  confirm for a pod with no controller; Restart deployment only for Deployment-owned pods.
- ▲N = Warning events in the namespace in the last hour; one refresh = the shown kind, then events.

Calls made while writing this up (the user can overrule): the label **Restart pod** rather than OpenLens's
"Remove pod"; the badge clears while hidden when the check is off; Windows falls back to plain `sh` if the
Shell argument breaks under PowerShell.

## Open questions

None.
