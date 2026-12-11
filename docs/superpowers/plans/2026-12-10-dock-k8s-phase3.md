# Kubernetes page — Phase 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the `dock-k8s` page, list a namespace's ConfigMaps and Secrets and read one: a ConfigMap's values as text, a Secret's keys with each value hidden until that one key is revealed or copied.

**Architecture:** Two new kinds join the left list, the refresh loop and the detail panel. Lists come from one go-template that prints names and key names, never values. A ConfigMap's detail is its JSON. A Secret's detail is a go-template of its key names; a value is fetched by its own call for one key, decoded by kubectl (`base64decode`), kept only in the view object while shown, and dropped on hide, close, reload, any switch, or the page being hidden. Phase 3 has no writes.

**Tech Stack:** Herdr mod API (`herdr`: `exec`; `gpui-kit`, `gpui-base`; `cx.write_to_clipboard`), `node --test` with `tests/fixtures/host-stubs.mjs`, `npm run build:app`, `npm run deploy`.

**Spec:** `docs/superpowers/specs/2026-12-09-dock-k8s-design.md` — Goal 7 (Phase 3), the Calls table rows marked P3, Anti-goal "Secret values never leave the detail panel", Testing ("Secret values never reach `setShared` or a file").

## Calls this plan makes beyond the spec (Adam can overrule)

1. **A Secret's detail never fetches its values.** The spec's table says `get secret <name> -o json`; this plan asks for key names only and fetches one value per reveal. Stricter on the anti-goal; Phase 4 fetches the whole object when it edits.
2. **Copy works on a hidden key**: it fetches, copies and keeps nothing, so the value need not be on screen.
3. **Revealed values are also dropped when the page is hidden** and on the panel's ⟳ (the spec names hide and close).
4. **ConfigMap values get a Copy button too.** Display limit: the first 20 lines or 2000 characters, then "Show all"; shown in full, at most 2000 lines.
5. **No command reveals or copies a Secret value** (as no command answers a confirm). The on-screen check of reveal is Adam's press, or on a Secret he names.
6. The spec says lists "never fetch Secret values at all". With a go-template, kubectl itself still receives the objects from the API server; the page receives names and key names only. Checked 2026-12-10 on the cluster: the template gives 4 tab-separated fields for 94 ConfigMaps and 34 Secrets.
7. **(Found while building.)** When a go-template fails, kubectl prints the whole object it was given. So the one-key call is `{{range $k, $v := .data}}{{if eq $k "<key>"}}V{{$v | base64decode}}{{end}}{{end}}` (it can't fail on a missing key: the reply is `V` + value, or nothing), there is no `no-key` error kind, and a failed Secret call shows the page's own words, never kubectl's output. This replaces Task 1's `index` template and `classifyError` line below.

## Global Constraints

- Work directly on `main`. Each commit and push needs Adam's yes; `app/` is rebuilt with `npm run build:app` and committed with its VERSION pair.
- Every kubectl call goes through `kubectlArgs` / `runKubectl` (`src/shared/k8s/kubectl.js`).
- **Phase 3 adds no write call.** The page's writes stay Phase 2's two.
- **A Secret value** exists only in `page.secretValues` (a `Map` key → text). It never reaches `setShared`, `writeTextFile`, a toast, an error text, a log, `VIEW_STORE` or a test fixture taken from a real cluster. `cx.write_to_clipboard` is the one way out, on the Copy button.
- A key name is checked against `/^[-._a-zA-Z0-9]+$/` before it goes into a go-template; any other key shows "can't be read here" and makes no call.
- go-template prints `<no value>` for a missing field: parsers read it as empty.
- No `structuredClone`. Only element methods in `tests/fixtures/gpui-element-methods.json`, with its argument counts.
- Layout rules from Phases 1–2: scrolling areas are `scrollArea`/`scrollContent` with `flex_none` children; widths come from `page.mainW`; the panel's width is `panelWidth(page.mainW)`.
- Every UI task ends with an on-screen check in Herdr driven by commands at full width and with the right panel shown (`dock-core.right`), each shot read for the "could not be re-rendered" banner. Shots are taken on ConfigMaps and on a Secret's hidden state only.
- Nothing work-specific in code, defaults, tests, fixtures or README.
- Commits: `feat(k8s): …`; this plan goes in with the first commit.

## Review Focus

1. **A value outlives its reveal**: after hide, close, ⟳, another row, tab, namespace or cluster, or the page hidden, `secretValues` is empty and a reveal reply still on its way is dropped. → Task 4 tests `every way out drops the revealed values`, `a late reveal reply is dropped`.
2. **A value leaks sideways**: across a whole reveal-and-copy run, no `setShared` or `writeTextFile` argument and no rendered text outside the key's own row holds the value. → Task 4 test `a revealed value reaches the screen and the clipboard only`.
3. **A binary or huge value**: a Secret value that isn't text (holds U+FFFD or NUL after decoding) shows "binary value, not shown" and can't be copied; a ConfigMap `binaryData` key shows its size; a 1 MB ConfigMap value is cut before it is drawn. → Task 1 tests `valueView cuts a long value`, `a binary value is not shown`.
4. **No permission to read Secrets** (common): the list says "no permission: …", the other tabs keep working, and the events call isn't blamed. → Task 2 test `a forbidden secrets list says so`.
5. **The object changes or goes while its panel is open**: the panel says it is gone; a reveal on a key that no longer exists says so and keeps nothing. → Task 3 test `a config map gone from the list says so`, Task 4 test `a key that is gone says so`.

---

### Task 1: Calls and parsers (pure)

**Files:**
- Modify: `src/shared/k8s/kubectl.js`
- Create: `src/shared/k8s/config.js`
- Test: `tests/k8s-kubectl.test.mjs`, `tests/k8s-config.test.mjs` (new)

**Interfaces — Produces:**
- `kubectl.js`:
  - `CONFIG_LIST_TEMPLATE` = `{{range .items}}{{.metadata.name}}{{"\t"}}{{.type}}{{"\t"}}{{range $k, $v := .data}}{{$k}},{{end}}{{range $k, $v := .binaryData}}{{$k}},{{end}}{{"\t"}}{{.metadata.creationTimestamp}}{{"\n"}}{{end}}`
  - `configMapsCall(ns)` / `secretsCall(ns)` → `["get", "configmaps"|"secrets", "-n", ns, "-o", "go-template=" + CONFIG_LIST_TEMPLATE]`
  - `configMapCall(ns, name)` → `["get", "configmap", name, "-n", ns, "-o", "json"]`
  - `SECRET_KEYS_TEMPLATE` = `{{.metadata.name}}{{"\t"}}{{.type}}{{"\t"}}{{.metadata.creationTimestamp}}{{"\t"}}{{range $k, $v := .data}}{{$k}},{{end}}`
  - `secretKeysCall(ns, name)` → `["get", "secret", name, "-n", ns, "-o", "go-template=" + SECRET_KEYS_TEMPLATE]`
  - `KEY_OK = /^[-._a-zA-Z0-9]+$/`
  - `secretValueCall(ns, name, key)` → `["get", "secret", name, "-n", ns, "-o", 'go-template={{index .data "' + key + '" | base64decode}}']`; throws `Error("key")` when `!KEY_OK.test(key)`.
  - `classifyError`: stderr matching `/map has no entry for key|error calling index/` → `{ kind: "no-key", text: "<object> has no such key now" }` (`c.object`).
- `config.js`:
  - `parseConfigList(stdout)` → `[{ name, type, keys: string[], created }]` sorted by name; `<no value>` → `""`; lines with fewer than 4 fields skipped.
  - `configMapDetail(jsonText)` → `{ name, namespace, created, data: [{ key, value }], binary: [{ key, bytes }] }` (keys sorted; `bytes` from the base64 length); throws `"configmap: not JSON"`.
  - `secretDetail(stdout)` → `{ name, type, created, keys: string[] }`; throws `"secret: unexpected output"` when it has fewer than 4 fields.
  - `VALUE_LINES = 20`, `VALUE_CHARS = 2000`, `VALUE_MAX_LINES = 2000`, `VALUE_MAX_LINE = 2000`
  - `valueView(text, all)` → `{ lines: string[], cut: boolean, total: { lines, chars } }`: not `all` → the first 20 lines within 2000 characters; `all` → at most 2000 lines; each line cut at 2000 characters with "…"; `\r` removed.
  - `isBinaryText(text)` → true when it holds `�` or `\0`.

- [ ] **Step 1: Write the failing tests**

`tests/k8s-kubectl.test.mjs`: `phase 3 calls` (each builder's exact argv from the list above; `secretValueCall("default", "s", 'a" }}{{ .data')` throws); `classifies a missing key` (stderr `error: error executing template "…": template: output:1:2: executing "output" at <index .data "k">: error calling index: …` with `{ object: "db" }` → kind `no-key`, text `db has no such key now`).

`tests/k8s-config.test.mjs`:
```js
test("parseConfigList reads names, types, keys and age, sorted", () => {
  const out = "web\t<no value>\tb.conf,a.conf,\t2026-01-02T03:04:05Z\napi\tOpaque\t\t2026-01-01T00:00:00Z\nbroken\n";
  assert.deepEqual(parseConfigList(out), [
    { name: "api", type: "Opaque", keys: [], created: "2026-01-01T00:00:00Z" },
    { name: "web", type: "", keys: ["b.conf", "a.conf"], created: "2026-01-02T03:04:05Z" },
  ]);
});
test("configMapDetail reads data and binaryData", () => {
  const d = configMapDetail(JSON.stringify({ metadata: { name: "web", namespace: "default", creationTimestamp: "t" }, data: { b: "2", a: "1" }, binaryData: { img: "AAAA" } }));
  assert.deepEqual(d.data, [{ key: "a", value: "1" }, { key: "b", value: "2" }]);
  assert.deepEqual(d.binary, [{ key: "img", bytes: 3 }]);
  assert.throws(() => configMapDetail("nope"), /configmap: not JSON/);
});
test("secretDetail reads keys and never values", () => {
  assert.deepEqual(secretDetail("db\tOpaque\t2026-01-01T00:00:00Z\tpassword,user,"), { name: "db", type: "Opaque", created: "2026-01-01T00:00:00Z", keys: ["password", "user"] });
  assert.throws(() => secretDetail("db"), /secret: unexpected output/);
});
test("valueView cuts a long value", () => {
  const text = Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n");
  const short = valueView(text, false);
  assert.equal(short.lines.length, 20); assert.equal(short.cut, true); assert.equal(short.total.lines, 50);
  assert.equal(valueView(text, true).cut, false);
  assert.equal(valueView("x".repeat(5000), false).lines[0].length, 2000);
  assert.equal(valueView("x\n".repeat(3000), true).lines.length, 2000);
  assert.deepEqual(valueView("a\r\nb", false), { lines: ["a", "b"], cut: false, total: { lines: 2, chars: 4 } });
});
test("a binary value is not shown", () => {
  assert.equal(isBinaryText("ab�c"), true); assert.equal(isBinaryText("a\0b"), true); assert.equal(isBinaryText("plain"), false);
});
```

- [ ] **Step 2: Run them** — `/opt/homebrew/opt/node@23/bin/node --test tests/k8s-kubectl.test.mjs tests/k8s-config.test.mjs`. Expected: FAIL (missing exports / module).
- [ ] **Step 3: Implement** the exports above.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** (with this plan): `feat(k8s): Phase 3 calls and parsers — config map and secret lists, one key's value`.

### Task 2: The two lists

**Files:**
- Modify: `src/mods/dock-k8s/sidebar.js` (`TABS` gains `{ id: "configmaps", name: "ConfigMaps" }`, `{ id: "secrets", name: "Secrets" }` after Events), `src/mods/dock-k8s/main.js` (`REFRESH.configmaps = ["configmaps", "events"]`, `REFRESH.secrets = ["secrets", "events"]`; `CALLS`, `PARSE`, `emptyRows`, `noneLoaded`; `body`; `command`'s `tab-`, `next`/`prev`), `src/mods/dock-k8s/tables.js`, `src/mods/dock-k8s/header.js` (`countText`: "94 config maps" / "34 secrets")
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: Task 1's `configMapsCall`, `secretsCall`, `parseConfigList`.
- Produces: `page.rows.configmaps`, `page.rows.secrets`, `page.loaded.configmaps|secrets`; `shownConfigMaps(page)`, `shownSecrets(page)`; `configMapsTable(page, t)`, `secretsTable(page, t)`; row ids `k8s-cm-<name>`, `k8s-secret-<name>`; scroll handles `page.cmScroll`, `page.secretScroll`; rows call `page.openConfig(kind, name, cx)` (`kind`: `"configmap"` | `"secret"`; Task 3 defines it, Task 2 adds it as a stub that sets `selected`/`selectedKind`).
- Columns: ConfigMaps NAME (flex, min 200), KEYS (flex, min 160: `"3 · a.conf, b.conf, c"`, truncated), AGE (56). Secrets add TYPE (w 190) after NAME. Drop order when narrow: `AGE`, `TYPE`, `KEYS`; beside the panel on a narrow page NAME alone.

- [ ] **Step 1: Write the failing tests** in a `// ---- Phase 3 ----` block:
  - `the left list has ConfigMaps and Secrets` — handlers `k8s-tab-configmaps:on_click`, `k8s-tab-secrets:on_click` exist; `command("tab-secrets")` sets `p.tab`.
  - `config maps list: one refresh asks configmaps then events` — exec fake answers the go-template call; `p.rows.configmaps` has the parsed rows; rendered texts include a row's name and `"2 · a.conf, b.conf"`; header text `"2 config maps"`.
  - `secrets list shows types and no values` — the argv of every call made holds `go-template=` and none holds `-o json`; rendered texts include `Opaque`.
  - `a forbidden secrets list says so` — exit 1, stderr `Error from server (Forbidden): secrets is forbidden: …` → `p.error.kind === "forbidden"`, `p.error.partial` falsy; switching to `tab-pods` refreshes and clears the error.
  - `search narrows the config maps`.
  - `next and prev walk the config maps` — `command("next")` on the tab selects the first row.
- [ ] **Step 2: Run** the class test. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the class test, then the full suite `/opt/homebrew/opt/node@23/bin/node --test`. Expected: PASS, 0 fail.
- [ ] **Step 5: On-screen check** — `npm run build:app && npm run deploy`; drive `tab-configmaps` and `tab-secrets` at both widths; read each shot (columns fit, rows scroll, no banner).
- [ ] **Step 6: Commit**: `feat(k8s): ConfigMaps and Secrets lists`.

### Task 3: ConfigMap detail panel

**Files:**
- Create: `src/mods/dock-k8s/config-detail.js`
- Modify: `src/mods/dock-k8s/main.js` (`openConfig`, `loadConfig`, `loadDetail` dispatch, `main()`'s panel rule by kind → tab: pod→pods, deployment→deployments, configmap→configmaps, secret→secrets; `applyRows` marks `detail.gone` for both kinds; `dropPanelState` resets `valueAll`), `src/mods/dock-k8s/detail.js` (`detailPanel` hands these two kinds to `configPanel`; reuse `titleRow`, `loadedText`)
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `configMapCall`, `configMapDetail`, `valueView`; `panelWidth`, `scrollContent`, `titleRow`, `loadedText`.
- Produces:
  - `page.openConfig(kind, name, cx)`; `page.loadConfig(cx)` under `loadDetail`'s rules (`detailSeq`, `selected`, `selectedKind`, `placeKey()`); `page.detail = { kind, loading, model, error, gone, loadedAt }`.
  - `page.valueAll: Set<string>` (keys shown in full); `page.toggleValueAll(key, cx)`; `page.copyValue(key, cx)` (ConfigMap: `cx.write_to_clipboard(value)`, then `page.copied = key`).
  - `configPanel(page, t)`: title row (name, ⟳ `k8s-detail-reload`, × `k8s-detail-close`), "loaded Ns ago", fields (namespace, age, key count), then per key a block `k8s-cfg-<key>`: the key, its size ("12 lines · 340 chars"), `k8s-cfg-copy-<key>` ("Copy" / "Copied"), the value's lines in the mono font, and `k8s-cfg-all-<key>` ("Show all" / "Show less") when cut. A `binaryData` key shows "binary, N bytes" and no buttons. Gone: "This config map is gone".
  - Commands: `detail`-less; `close`, `refresh` work as for pods.

- [ ] **Step 1: Write the failing tests**
  - `a config map row opens its panel` — click `k8s-cm-web`; the call is `get configmap web -n default -o json`; texts include each key and its value's first line; `k8s-detail-when` is drawn.
  - `a long value is cut until Show all` — a 50-line value: 20 lines drawn and "50 lines"; after `k8s-cfg-all-app.yaml` click, 50 drawn.
  - `Copy puts a config map value on the clipboard` — `cx.write_to_clipboard` stub got the whole value (not the cut one).
  - `binaryData shows its size only`.
  - `a config map gone from the list says so` — the next refresh without it: "This config map is gone".
  - `a late config map reply for another row is dropped`.
  - `the pods table is untouched by a config map panel` — on `tab-pods` no panel is drawn while a config map is selected.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the class test and the full suite. Expected: PASS, 0 fail.
- [ ] **Step 5: On-screen check** at both widths: open a config map (`next`), a long value, Show all via a new command `value-all` (toggles the first cut key), scroll the panel; read each shot.
- [ ] **Step 6: Commit**: `feat(k8s): ConfigMap detail — values read-only, cut when long, copy`.

### Task 4: Secret detail — hidden, reveal, copy

**Files:**
- Modify: `src/mods/dock-k8s/config-detail.js`, `src/mods/dock-k8s/main.js`
- Test: `tests/dock-k8s-class.test.mjs`

**Interfaces:**
- Consumes: `secretKeysCall`, `secretDetail`, `secretValueCall`, `KEY_OK`, `isBinaryText`, `valueView`.
- Produces:
  - `page.secretValues: Map<string, string>`; `page.secretSeq` (bumped by every drop); `page.secretBusy: string | null` (the key being fetched); `page.secretNote: { key, text } | null`.
  - `page.dropSecretValues()` — clears the map, `secretBusy`, `secretNote`, `copied`; bumps `secretSeq`. Called from `dropPanelState`, `dropDetail`, `loadConfig` (⟳), `clearView`, `showTab`, and `tick` when the page isn't shown.
  - `page.fetchSecretValue(key)` → the text or `null` (sets `secretNote` with the error's text; a reply whose `secretSeq`, row or place changed is dropped and returns `null`). One fetch at a time.
  - `page.revealSecret(key, cx)` / `page.hideSecret(key, cx)`; `page.copySecret(key, cx)` — uses the revealed text, or fetches, copies and keeps nothing.
  - Panel, per key `k8s-sec-<key>`: the key, `••••••••` or the value (through `valueView`, with Show all), `k8s-sec-eye-<key>` ("Show" / "Hide" / "…" while fetching), `k8s-sec-copy-<key>`. A binary value: "binary value, not shown", no copy. A key failing `KEY_OK`: "can't be read here", no buttons. `secretNote` under its key. Fields: namespace, type, age, key count. Gone: "This secret is gone".
  - **No command** calls `revealSecret` or `copySecret`.

- [ ] **Step 1: Write the failing tests** (the fake's secret value is a marker string, `S3CR3T-marker`)
  - `a secret row opens with every value hidden` — calls made: the keys template only; no rendered text holds the marker; each key shows `••••••••`.
  - `Show reveals one key` — one call `secretValueCall("default", "db", "password")`; the marker is drawn; the other key stays hidden.
  - `a revealed value reaches the screen and the clipboard only` — record every `setShared` and `writeTextFile` argument from page load through reveal, copy, hide: none holds the marker; `herdr.data` toasts/notifications hold none; after Hide no rendered text holds it and `p.secretValues.size === 0`.
  - `Copy on a hidden key copies and keeps nothing` — clipboard got the marker; `secretValues.size === 0`; no rendered text holds it.
  - `every way out drops the revealed values` — table-driven over: Hide, ×, ⟳, another secret row, `tab-pods`, `selectNamespace`, `selectCluster`, page hidden then `tick`: each leaves `secretValues.size === 0`.
  - `a late reveal reply is dropped` — the value call resolves after ×: map stays empty, nothing drawn.
  - `a key that is gone says so` — the value call fails with the template error: `secretNote.text` is "db has no such key now"; map empty.
  - `a binary value is not shown` — the reply holds `�`: "binary value, not shown"; no copy handler for that key.
  - `a strange key makes no call` — a key `a"b` from the keys output: no value call is made on Show (no handler drawn).
  - `no command reveals a secret` — every command name the page handles, run with a secret selected: no value call.
  - `a failed reveal's error text holds no value` — stderr text is shown as classified; (the fake's stderr never carries the marker; the assertion is on `secretNote` being the classified text).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the class test and the full suite. Expected: PASS, 0 fail.
- [ ] **Step 5: Mutation check** — remove `dropSecretValues()` from one caller at a time (`dropDetail`, `showTab`, the hidden `tick`): `every way out…` must fail each time; restore.
- [ ] **Step 6: On-screen check** at both widths, hidden state only: `tab-secrets`, `next`, read the shots (keys listed, dots, buttons fit, no banner). Reveal and Copy are not pressed by Claude.
- [ ] **Step 7: Commit**: `feat(k8s): Secret detail — values hidden, one key revealed or copied at a time`.

### Task 5: README, build, deploy

**Files:** `README.md` (Kubernetes page section: the two tabs, what the lists fetch, the display limit, how a Secret value is revealed, copied and dropped; the dock-pages line at `README.md:184`), `app/` + VERSION pair.

- [ ] **Step 1:** Update the README.
- [ ] **Step 2:** `npm run build:app`; full suite; `npm run deploy`.
- [ ] **Step 3:** Final whole-branch review by a fresh reviewer on the most capable model, with this plan's Review Focus and the "Calls beyond the spec" list.
- [ ] **Step 4:** Fix Critical/Important findings test-first; list the minors.
- [ ] **Step 5: Commit**: `build(k8s): rebuild app/ for Phase 3`, `docs(k8s): README for Phase 3`. Push after Adam's yes.
- [ ] **Step 6:** Hand Adam the presses that are his: Show and Copy on a real Secret.
