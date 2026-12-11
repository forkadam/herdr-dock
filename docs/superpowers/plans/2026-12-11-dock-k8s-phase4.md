# Kubernetes page — Phase 4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In a ConfigMap's or Secret's panel, edit one key's value, review the diff, and apply it; an object that changed on the cluster since it was read is refused, never overwritten.

**Architecture:** Edit opens an editor (`EditorState`) on one key. Review draws the line diff of that key and is the write's confirm (key, object, namespace, cluster). Apply writes a merge patch holding that one key and the `resourceVersion` the value was read at into a private temp file, runs `kubectl patch --type merge --patch-file <file>`, and deletes the file whatever happened. The API server refuses a patch whose `resourceVersion` is no longer current (Task 1 checks this before anything is built on it).

**Tech Stack:** Herdr mod API (`herdr`: `exec`, `writeTextFile`; `gpui-base`: `Editor`, `EditorState`), `src/shared/jira/diff.js` (`lineDiff`, `foldDiff`, `diffStats`), `node --test` with `tests/fixtures/host-stubs.mjs`, `npm run build:app`, `npm run deploy`.

**Spec:** `docs/superpowers/specs/2026-12-09-dock-k8s-design.md` — Goal 8 (Phase 4), Calls table row "Apply (P4)", Anti-goals "Secret values never leave the detail panel" and "No write without a confirm", Constraints "Phase 4's temp file holds a Secret".

## Calls this plan makes beyond the spec (Adam can overrule)

1. **`patch` with one key, not `replace` with the whole object.** The spec says `replace -f` of the object as read. That would make the page fetch every value of a Secret and write them all to the temp file. A merge patch `{ metadata: { resourceVersion }, data | stringData: { <key>: <text> } }` holds the one edited value, and the server still refuses it when the object changed. If Task 1's check shows the server does not refuse a stale `resourceVersion`, this plan stops and goes back to Adam (the fallback is the spec's `replace`).
2. **A Secret is written through `stringData`**, so the page never base64-encodes. A Secret value that isn't text can't be edited here.
3. **Only an existing key's value is edited.** No adding, renaming or removing keys, no `binaryData`, no editing the object's YAML.
4. **Not editable, with the reason shown:** a value over 256 KB; a value the editor reads back differently from what was fetched (it would change line endings without being asked); a binary value; a key whose name fails `KEY_OK`.
5. **A Secret's Edit fetches the value and its `resourceVersion` in one call**, so the version always belongs to the value shown in the editor. A ConfigMap uses the `resourceVersion` of the panel's own read.
6. **An open edit survives the page being hidden** (unlike a revealed value, which Phase 3 drops): losing typed text on every page switch would make editing unusable. The typed text and the fetched value live in the view object only and are dropped on Cancel, ×, another row, tab, namespace or cluster, and after a successful Apply. Attacker's side: someone at the screen when the page is shown again sees a Secret value in the open editor; the user opened that editor and left it open.
7. **After a conflict, Reload fetches the key again and keeps the typed text in the editor**; Review then shows the diff against the new value. (The spec: "keeps the typed text to copy".)
8. **A failed Secret write shows the page's own words**, never kubectl's output (as Phase 3's `secretErrorText`).
9. **Leftover temp files are deleted when the page loads** (a crash between write and delete).
10. **Commands:** `edit` (opens the editor on a ConfigMap's first editable key), `review`, and the existing `cancel`. No command applies, and no command opens a Secret's editor.

## Global Constraints

- Work directly on `main`. Each commit and push needs Adam's yes; `app/` is rebuilt with `npm run build:app` and committed with its VERSION pair.
- Every kubectl call goes through `kubectlArgs` / `runKubectl`.
- **The page's writes are Phase 2's two and this one patch.** The patch runs only from the Review screen's Apply button, once per press: never from the tick, a command or a key.
- **A Secret value** (fetched or typed) exists only in `page.edit` and its `EditorState`, and in the one temp file between write and delete. It never reaches `setShared`, a toast, an error text, a log, `VIEW_STORE`, kubectl's argv, or a test fixture taken from a real cluster.
- **The temp file**: `<app home>/herdr-dock/secrets/k8s-apply-<ms>-<n>.json`; the folder made `0700` and the file `0600` through `exec("node", …)` as `src/shared/jira/store.js:7-9` does (Windows: the profile folder is private already); deleted through `exec("node", …)` in a `finally`.
- A key name is checked against `KEY_OK` before it goes into a go-template or a patch.
- No `structuredClone`. Only element methods in `tests/fixtures/gpui-element-methods.json`, with its argument counts. An `EditorState` is made in an event handler or a spawned task, never in render (`src/mods/dock-notes/notes-tab.js:14`).
- Layout rules from Phases 1–3: `scrollArea`/`scrollContent` with `flex_none` children; widths from `page.mainW`; the panel is `panelWidth(page.mainW)` wide.
- Every UI task ends with an on-screen check in Herdr at full width and with the right panel shown (`dock-core.right`), each shot read for the "could not be re-rendered" banner. Claude opens the editor on ConfigMaps only, never applies, and never opens a Secret's editor. The first real Apply, and a Secret's edit, are Adam's presses.
- Nothing work-specific in code, defaults, tests, fixtures or README.
- Commits: `feat(k8s): …`; this plan goes in with the first commit.

## Review Focus

1. **A stale object is overwritten**: the object changed between read and Apply. The patch carries the read's `resourceVersion`; a Conflict answer writes nothing, says so, and offers Reload. → Task 1 server check; Task 3 test `a conflict writes nothing and offers Reload`.
2. **The temp file outlives the call**: kubectl fails, times out or can't start; the write succeeds but chmod fails. The file is deleted in every case, and Apply reports a delete that failed. → Task 2 tests `the file is deleted when kubectl fails`, `… when exec rejects`, `a failed delete is reported`.
3. **A typed or fetched Secret value leaks**: across edit, review, a failed apply and a successful one, no `setShared` argument, panel message, error text or kubectl argv holds it; `writeTextFile` is called once, with the temp path. → Task 3 test `a Secret edit reaches the editor, the diff and the temp file only`.
4. **The wrong object is written**: the namespace, cluster or selection changed while the editor was open, or Apply is pressed twice. → Task 3 tests `an edit is dropped when what is shown changes`, `a second Apply while one runs does nothing`.
5. **A value is changed without being edited**: a trailing newline or CRLF lost between fetch, editor and patch. → Task 1 test `the edit reply keeps a trailing newline`; Task 3 test `a value the editor changes on its own can't be edited`.

---

### Task 1: Calls and pure helpers, and the server check

**Files:**
- Modify: `src/shared/k8s/kubectl.js`, `src/shared/k8s/config.js`
- Test: `tests/k8s-kubectl.test.mjs`, `tests/k8s-config.test.mjs`

**Interfaces — Produces:**
- `kubectl.js`:
  - `secretEditCall(ns, name, key)` → `["get", "secret", name, "-n", ns, "-o", "go-template={{.metadata.resourceVersion}}{{\"\\n\"}}{{range $k, $v := .data}}{{if eq $k \"<key>\"}}V{{$v | base64decode}}.{{end}}{{end}}"]`; throws `Error("key")` when the key fails `KEY_OK`. (The closing `.` is an end mark, so a value's own trailing newline survives whatever `exec` trims.)
  - `patchCall(kind, ns, name, file)` → `["patch", "configmap"|"secret", name, "-n", ns, "--type", "merge", "--patch-file", file]`; `kind` is `"configmap"` or `"secret"`, anything else throws.
  - `classifyError` gains `{ kind: "conflict", text: "<object> changed on the cluster since it was read" }` for stderr matching `/\(Conflict\)|the object has been modified/`, tested before `not-found`.
- `config.js`:
  - `configMapDetail(...)` result gains `resourceVersion` (string, `""` when missing).
  - `secretEditOf(stdout)` → `{ resourceVersion, found, value }`: the first line is the version; the rest must start with `V` and end with `.` (after an optional trailing `\r?\n`), the value is what lies between; otherwise `found: false`.
  - `patchBody(kind, resourceVersion, key, text)` → JSON text of `{ metadata: { resourceVersion }, data: { [key]: text } }` for a ConfigMap, `stringData` for a Secret; throws on a key failing `KEY_OK` or an empty `resourceVersion`.
  - `EDIT_MAX_BYTES = 262144`; `editRefusal(text)` → `null` or the reason (`"binary value"`, `"over 256 KB"`).

- [ ] **Step 1: the server check (needs Adam's yes; writes nothing).** On a ConfigMap Adam names, with a patch file in the scratchpad: (a) `kubectl patch configmap <name> -n <ns> --type merge --patch-file <f> --dry-run=server` with `metadata.resourceVersion: "1"` → Expected: exit 1, stderr holds `Conflict` / `the object has been modified`. (b) the same with the current `resourceVersion` → Expected: exit 0, `configmap/<name> patched (server dry run)`. (c) `get configmap <name> -o jsonpath={.metadata.resourceVersion}` before and after → Expected: equal. If (a) exits 0, stop and report.
- [ ] **Step 2: failing tests** in the two test files: `secretEditCall builds one template and refuses a bad key`; `patchCall names the kind, the object and the file, and no value`; `a Conflict is classified before NotFound`; `configMapDetail carries the resourceVersion`; `secretEditOf reads version and value` (cases: `"12\nVabc."` → `abc`; `"12\nVa\n."` → `"a\n"`; `"12\nVa.\n"` → `a`; `"12\n"` → not found; `"12\nV."` → found, `""`; a value holding `.` and `V`); `the edit reply keeps a trailing newline`; `patchBody holds one key and the version` (ConfigMap → `data`, Secret → `stringData`, parsed back and compared; bad key and empty version throw); `editRefusal names a binary and an oversize value`.
- [ ] **Step 3:** run both files. Expected: the new tests fail on missing exports.
- [ ] **Step 4:** implement. **Step 5:** run both files. Expected: pass.

### Task 2: The private temp file and the apply call

**Files:**
- Create: `src/shared/k8s/apply.js`
- Test: `tests/k8s-apply.test.mjs` (new)

**Interfaces:**
- Consumes: `patchCall`, `runKubectl`, `patchBody`.
- Produces:
  - `applyPaths(appHome)` → `{ secretsDir, file(ms, n) }`.
  - `applyPatch(io, settings, cluster, { kind, namespace, name, key, resourceVersion, text }, stamp)` → `{ ok: true }` or `{ ok: false, error: { kind, text }, wrote: false }`; with `leftover: <path>` added when the delete failed. `io` = `{ appHome, platform, writeTextFile, exec }`; `stamp` = `{ ms, n }` for the file name. Order: make the folder private; `writeTextFile(path, body, null)`; chmod `0600` (not on Windows; a failure deletes the file and returns an error without calling kubectl); `runKubectl(..., patchCall(...), { object: name })`; delete in `finally`.
  - `sweepApplyFiles(io)` → deletes every `k8s-apply-*.json` in the folder; returns the count; never throws.

- [ ] **Step 1: failing tests** with a fake `io` that records calls in order: `the patch file is written once, private, and deleted after kubectl`; `kubectl gets the file's path and never the value` (every recorded argv searched for the text); `the file is deleted when kubectl fails`; `the file is deleted when exec rejects`; `a chmod failure deletes the file and never calls kubectl`; `a failed delete is reported with the path`; `a Conflict comes back as kind conflict`; `Windows skips chmod`; `sweepApplyFiles deletes leftovers and survives a missing folder`.
- [ ] **Step 2:** run `tests/k8s-apply.test.mjs`. Expected: fail, module missing.
- [ ] **Step 3:** implement. **Step 4:** run. Expected: pass.

### Task 3: The edit flow in the page

**Files:**
- Modify: `src/mods/dock-k8s/main.js`
- Test: `tests/dock-k8s-class.test.mjs` (block "Phase 4: editing")

**Interfaces — Produces (on the K8s view):**
- `this.edit` = `null` or `{ kind, name, namespace, clusterId, clusterName, key, base (the value as read), resourceVersion, state (EditorState), step: "edit" | "review", applying, error: null | { kind, text }, loading }`; `this.editSeq`.
- `startEdit(key, cx)` — ConfigMap: base and version from `this.detail.model`; Secret: `secretEditCall`. Refuses per `editRefusal` or when `state.value() !== base` (sets `secretNote` / a note on the key, opens nothing). One edit at a time.
- `reviewEdit(cx)`, `backToEdit(cx)`, `cancelEdit(cx)`, `applyEdit(cx)`, `reloadEdit(cx)` (after a conflict: fetch base and version again, keep the typed text, step `"edit"`).
- `editDiff()` → `{ ops, added, removed, changed }` from `lineDiff(base, state.value())`.
- `dropEdit()` — blanks the editor state, sets `this.edit = null`, bumps `editSeq`; called from `dropPanelState`, `showTab`, a namespace or cluster change, and after a successful apply (which then reloads the panel; a Secret's values stay hidden). Not called when the page is hidden.
- `applyEdit` runs only when `step === "review"`, the diff has a change, `applying` is false, and the edit still names the cluster, namespace and object shown; else it does nothing or drops the edit. On success: `panelMessage = { ok: true, text: "Saved <key> in <name>" }`. On failure: `edit.error`; for a Secret the text comes from the error's kind, never from kubectl. The panel object marked `gone` disables Apply and keeps the text.
- `sweepApplyFiles` is called once when the page loads its settings.
- Commands: `edit`, `review`; `cancel` also cancels an edit.

- [ ] **Step 1: failing tests:** `Edit on a config map key opens an editor holding its value`; `Edit on a secret key fetches version and value in one call`; `Review with no change can't be applied`; `Apply patches the one key with the version read` (the fake `writeTextFile`'s body parsed and compared; the kubectl argv checked); `a second Apply while one runs does nothing`; `a conflict writes nothing and offers Reload` then `Reload keeps the typed text and takes the new version`; `an edit is dropped when what is shown changes` (another row, tab, namespace, cluster, ×; a late fetch or apply reply after the drop changes nothing); `an edit survives the page being hidden`; `a value the editor changes on its own can't be edited`; `a binary or oversize value can't be edited`; `a Secret edit reaches the editor, the diff and the temp file only` (every `setShared` argument, `panelMessage`, `edit.error` and exec argv searched for the fetched and the typed text; one failed and one successful apply); `a failed Secret apply shows the page's own words`; `no command applies or opens a Secret's editor` (command names read from `main.js`; `edit` on a Secret panel does nothing); `a gone object can't be applied to`.
- [ ] **Step 2:** run the class test. Expected: the new tests fail.
- [ ] **Step 3:** implement. **Step 4:** run the class test. Expected: pass.

### Task 4: Drawing the editor, the diff and the confirm

**Files:**
- Create: `src/mods/dock-k8s/edit-view.js`
- Modify: `src/mods/dock-k8s/config-detail.js`
- Test: `tests/dock-k8s-class.test.mjs` (block "Phase 4: the edit panel")

**What is drawn** (ids in brackets):
- Each editable key gets **Edit** (`k8s-cfg-edit-<key>`, `k8s-sec-edit-<key>`), disabled while another edit is open; a key that can't be edited shows why in a dim line when Edit is pressed.
- Step `edit`, in place of that key's value (`k8s-edit`): the `Editor` (mono font, fixed height from the panel's height, at least 160 px), then **Review** (`k8s-edit-review`) and **Cancel** (`k8s-edit-cancel`). The other keys stay drawn below.
- Step `review` (`k8s-edit-review-box`): "Change `<key>` in `<name>`?", "Namespace `<ns>` · cluster `<cluster>`", "+N −M lines" and the folded diff (added lines with "+", removed with "−", drawn as `src/mods/dock-jira/brief-view.js:32` draws one), then **Apply** (`k8s-edit-apply`, primary; "Working…" while applying; disabled with "No changes" when nothing changed), **Back to editing** (`k8s-edit-back`), **Cancel**.
- An error (`k8s-edit-error`) above the buttons; for a conflict, **Reload** (`k8s-edit-reload`) beside it and Apply disabled.

- [ ] **Step 1: failing tests** on the rendered tree: `each editable key has Edit, and one edit disables the others`; `the editor replaces the key's value`; `the review names key, object, namespace and cluster and shows the diff`; `Apply is disabled with no change, while applying, and after a conflict`; `a conflict shows Reload`; `a Secret's review draws the typed text only inside k8s-edit-review-box`.
- [ ] **Step 2:** run. Expected: fail. **Step 3:** implement. **Step 4:** run the class test, then the full suite `/opt/homebrew/opt/node@23/bin/node --test`. Expected: pass, 0 fail.
- [ ] **Step 5: on screen** (`npm run build:app`, `npm run deploy`): on a ConfigMap, `edit` then a shot, `review` then a shot (the "No changes" state), `cancel` then a shot; all three again with the right panel shown. Expected: no banner, the editor and buttons inside the panel, the list still scrolls. A Review with a real change can't be typed in by a command: covered by the rendered-tree tests, and by Adam's first use.

### Task 5: README, build, review

**Files:** `README.md` (Kubernetes section: editing, what is refused, where the temp file lives and when it is deleted, the new commands), `app/` rebuild.

- [ ] Full suite; `npm run build:app`; `npm run deploy`; one fresh whole-change review on the most capable model with this plan's Review Focus; fixes test-first; report to Adam with what he must press: one real Apply on a ConfigMap, one on a Secret, and one conflict (edit, change the object with kubectl in a terminal, Apply).
