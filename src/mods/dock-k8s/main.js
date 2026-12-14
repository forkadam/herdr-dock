// The Kubernetes page: a left list (Overview | Pods | Deployments | Events, then Settings); over the lists a header
// (cluster and namespace switches, search, count, ▲ warnings of the last hour, age, ⟳); the tables and Overview; the
// refresh loop (a 1 s tick: the shown kind then events while the page is shown, a pods-only check every 60 s while it
// is hidden, for the Pages badge); the settings file (<app home>/herdr-dock/k8s.json) with its draft, Save / Revert,
// the "changed outside this form" bar, and the Add cluster flow (kubectl's default contexts, Choose file…, or a typed
// kubeconfig path; a context; a name and a default namespace), which Edit opens on a cluster's details. A pod row opens the detail panel (detail.js) on the
// right: the pod's JSON then its events, loaded on the click and on the panel's ⟳ (never on the tick).
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, ScrollHandle } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, pickFiles, readTextFile, run, setShared, theme, window, writeTextFile } from "herdr";
import { pageShown, showTerminal } from "../_page.js";
import { slashPath } from "../../shared/path.js";
import { openUrlCommand } from "../../shared/platform.js";
import { K8S_DEFAULTS, checkK8sSettings, k8sPaths, newClusterId, logLinesOf, refreshSecondsOf, timeoutSecondsOf } from "../../shared/k8s/settings.js";
import { loadK8sSettings, saveK8sSettings } from "../../shared/k8s/store.js";
import { classifyError, configMapCall, configMapsCall, contextsArgs, deletePodCall, deploymentCall, deploymentsCall, eventsCall, followRest, logsCall, namespacesCall, podCall, podsBySelectorCall, podsCall, rolloutRestartCall, rsOwnerCall, runKubectl, secretEditCall, secretKeysCall, secretValueCall, secretsCall, shellRest, terminalArgv, KEY_OK, NAME_OK } from "../../shared/k8s/kubectl.js";
import { parseDeployments, parseNamespaces } from "../../shared/k8s/deployments.js";
import { parsePods, podBadge, sortPods } from "../../shared/k8s/pods.js";
import { parseEvents } from "../../shared/k8s/events.js";
import { podDetail } from "../../shared/k8s/detail.js";
import { logText } from "../../shared/k8s/logs.js";
import { deploymentDetail } from "../../shared/k8s/deployment-detail.js";
import { dueAction } from "../../shared/k8s/poll.js";
import { configMapDetail, editRefusal, isBinaryText, parseConfigList, secretDetail, secretEditOf, secretValueOf, valueView } from "../../shared/k8s/config.js";
import { applyPatch, sweepApplyFiles } from "../../shared/k8s/apply.js";
import { diffStats, lineDiff } from "../../shared/jira/diff.js";
import { TABS, sidebar } from "./sidebar.js";
import { settingsTab } from "./settings-tab.js";
import { header, switchMenu } from "./header.js";
import { bad, configMapsTable, deploymentsTable, eventsTable, panelAlone, podsTable, secretsTable, shownConfigMaps, shownDeployments, shownPods, shownSecrets } from "./tables.js";
import { overviewTab } from "./overview.js";
import { detailPanel } from "./detail.js";
import { configPanel } from "./config-detail.js";
import { makeValueEditor, releaseValueEditor } from "./edit-view.js";

const MOD = "dock-k8s";
const BADGE_KEY = `dock.page.badge.${MOD}`;
const VIEW_STORE = "dock-k8s.view"; // this PC's last cluster, and the namespace last shown per cluster
const TICK_MS = 30000; // how often k8s.json is read again for hand edits
const FAST_MS = 2000; // after a restart went through, the refresh comes this often…
const FAST_FOR_MS = 20000; // …for this long, so the old pod going and the new one starting are seen
const LOOP_MS = 1000; // the refresh loop's tick (dueAction decides what each one does)
// One refresh by tab: the kinds asked for, in order (one call each, one after another).
const REFRESH = { overview: ["pods", "deployments", "events"], pods: ["pods", "events"], deployments: ["deployments", "events"], events: ["events"],
  configmaps: ["configmaps", "events"], secrets: ["secrets", "events"], settings: [] };
const CALLS = { pods: podsCall, deployments: deploymentsCall, events: (ns) => eventsCall(ns), configmaps: configMapsCall, secrets: secretsCall };
const PARSE = { pods: parsePods, deployments: parseDeployments, events: parseEvents, configmaps: parseConfigList, secrets: parseConfigList };
const emptyRows = () => ({ pods: [], deployments: [], events: [], configmaps: [], secrets: [] });
const noneLoaded = () => ({ pods: false, deployments: false, events: false, configmaps: false, secrets: false });
// The lists whose rows open a panel: what `selectedKind` is on each tab, its shown rows and its scroll handle.
const LISTS = {
  pods: { kind: "pod", shown: shownPods, scroll: "podScroll" },
  deployments: { kind: "deployment", shown: shownDeployments, scroll: "depScroll" },
  configmaps: { kind: "configmap", shown: shownConfigMaps, scroll: "cmScroll" },
  secrets: { kind: "secret", shown: shownSecrets, scroll: "secretScroll" },
};
const TAB_OF = { pod: "pods", deployment: "deployments", configmap: "configmaps", secret: "secrets" }; // where a kind's panel is drawn
const FIELDS = Object.keys(K8S_DEFAULTS).filter((k) => k !== "v"); // the draft's fields
const NUMBER_FIELDS = ["refreshSeconds", "logLines", "timeoutSeconds"]; // typed in a text box
const TEXT_FIELDS = [...NUMBER_FIELDS, "kubectl"]; // each has an input
const msg = (e) => String(e?.message ?? e);
const copy = (x) => JSON.parse(JSON.stringify(x)); // no structuredClone in Herdr
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// One context per line ("\r\n" too), blanks dropped.
const contextLines = (stdout) => String(stdout ?? "").split("\n").map((l) => l.replace(/\r$/, "").trim()).filter(Boolean);

export default class K8s extends View {
  init(_props, cx) {
    this.tab = "overview"; // "overview" | "pods" | "deployments" | "events" | "settings"
    this.settings = null; // the loaded k8s.json (with the defaults filled in); null before load()
    this.settingsText = null; // its text (null: no file), what Save is checked against
    this.seenText = null; // the text on disk last seen by reloadSettings (a change already flagged isn't flagged again)
    this.problem = null; // k8s.json couldn't be read as it is: why
    this.draft = { ...pick(copy(K8S_DEFAULTS)), dirty: false };
    this.conflict = false; // k8s.json changed on disk while the draft had unsaved edits
    this.formMessage = null; // under Save / Revert (or in the Add box while it is open): why something was refused
    this.saving = false;
    // null | { step: "source", contexts, error } | { step: "context", kubeconfig, contexts }
    //      | { step: "details", kubeconfig, context, name, namespace, namespaces }
    this.addFlow = null;
    this.addBusy = false; // a kubectl call of the Add flow is running
    this.editing = null; // the Add box edits a cluster: { id, kubeconfig, name, namespace } (null: it adds one)
    this.addSeq = 0; // the latest Add step; an older one that finishes later gives way
    this.saveMessage = null; // why Save did nothing (the Add box is open), shown under Save
    this.authPaused = false; // signed out: the automatic refresh and badge check wait for ⟳ or a switch
    // What `selected` names, its panel drawn on that kind's tab: "pod" | "deployment" | "configmap" | "secret".
    this.selectedKind = "pod";
    this.valueAll = new Set(); // the keys of the panel's config map or secret whose value is shown in full
    this.copied = null; // the key whose value was copied last (its button says so)
    // A secret's values that are shown now: key -> text. They live here and nowhere else: never in the shared state,
    // a file, the view store, a toast or an error text; Copy is the one way out. Hide, ×, ⟳, another row, tab,
    // namespace or cluster, and the page being hidden all empty it (dropSecretValues).
    this.secretValues = new Map();
    this.secretSeq = 0; // bumped by every drop: a value call still running is then for nothing
    this.secretBusy = null; // the key whose value is being fetched (one at a time)
    this.secretNote = null; // { key, text }: why that key's value isn't shown (gone, binary, refused)
    // One key's value being edited in the panel (a config map's or a secret's), null when none: { kind, name, namespace,
    // clusterId, clusterName, target, key, base (the value as read), resourceVersion (what `base` was read at), state
    // (the editor), step: "edit" | "review", applying, loading (Reload is running), error: null | { kind, text } }.
    // The typed text and `base` live here and in the patch file while kubectl runs, nowhere else: never in the shared
    // state, the view store, a toast, an error text or kubectl's argv. It stays while the page is hidden (typed text
    // isn't thrown away by a page switch); Cancel, ×, another row, tab, namespace or cluster and a saved change drop
    // it (dropEdit). The write runs only from applyEdit, on the review step's own button: never from a command.
    this.valueEdit = null;
    this.editSeq = 0; // bumped by every drop: a fetch for an edit still running is then for nothing
    this.editBusy = null; // the secret key whose value is being fetched for the editor
    this.editNote = null; // { key, text }: why that key can't be edited
    // How a write went whose edit was gone when kubectl answered (the panel closed, another row, namespace or cluster):
    // { ok, text }, drawn under the header until dismissed, since no panel is left to say it.
    this.writeOutcome = null;
    this.applyN = 0; // numbers the patch files
    this.swept = false; // patch files a crash left behind were looked for
    this.panelTab = "detail"; // the panel's tab: "detail" | "logs" (a pod's; another row opens on Detail)
    // The Logs tab's text: null before it is first shown for the pod, else { container, previous, loading, lines, cut,
    // note (why there is nothing to show), error }. Loaded when the tab is shown, on a container or Previous change and
    // on the panel's ⟳; never on the refresh tick. It stays in this view: never in the shared state, a file or a toast.
    this.logs = null;
    this.panelMessage = null; // { ok, text }: how the panel's last action went (a tab that couldn't open, a restart)
    // A write waiting for its yes, drawn in the panel (confirm.js): { action: "restart-pod" | "restart-deployment",
    // name, namespace, clusterId, clusterName, target, owned, ownerKind }. The page's writes run only from
    // runConfirm, once each: never from the tick, a command or a key. Another pod, namespace, cluster or tab, the
    // panel's other tab and × all drop it.
    this.confirm = null;
    this.acting = false; // the confirmed write is running
    this.fastUntil = 0; // ms: until then the refresh comes every FAST_MS and reloads the panel too (after a restart)
    this.logSeq = 0; // the latest logs load; an older one that answers later is dropped
    this.mono = "monospace"; // the theme's code face, read in render
    this.mainW = null; // the main area's width, measured when drawn: the pod table keeps the columns that fit
    this.clusterId = null; // the cluster shown
    this.target = null; // its kubeconfig and context when it was shown (targetOf): the same id with others is another cluster
    this.namespace = null; // the namespace shown
    // The lists of the cluster and namespace shown, and how the last refresh went.
    this.rows = emptyRows(); // pods (problems first), deployments, events (Warning first)
    this.loaded = noneLoaded(); // which kinds have an answer for this cluster and namespace (an empty list says so)
    this.prevRestarts = new Map(); // pod name -> restarts at the refresh before the rows' (restarts going up is a problem)
    this.loadedAt = null; // ms of the last refresh that went through; null before one
    this.error = null; // { kind, text } of the last refresh, null when it went through
    this.busy = false; // a refresh or the badge check is running (a tick then does nothing)
    this.busyToken = 0; // which run holds busy (a run that gave way to a newer one leaves it alone)
    this.view = null; // "<clusterId>|<namespace>|<tab>" of the last refresh started; a reply for another is dropped
    this.search = ""; // the shown list filtered by name (contains, any case)
    this.podFilter = null; // an Overview count opened Pods filtered to it (overview.js podFilter keys)
    this.namespaces = []; // the namespace switch: the cluster's default first
    this.nsTyped = false; // the cluster may not list its namespaces (Forbidden): one is typed instead
    this.nsFailed = false; // listing them failed otherwise: the list is the default and the shown one, asked again
    this.nsSeq = 0;
    this.nsFor = null; // the cluster the namespace list was asked of (a tick asks again for another)
    this.menu = null; // the switch list open: "cluster" | "ns" | null
    this.selected = null; // the pod the detail panel is open on; null: closed
    this.detail = null; // { loading, model (podDetail), events (parseEvents), error (text) } of `selected`
    this.detailSeq = 0; // the latest detail load; an older one's replies are dropped
    this.wasShown = false;
    this.lastFullAt = 0; // 0, not undefined: dueAction subtracts it
    this.lastBadgeAt = 0;
    this.badgeClearedNoCluster = false; // the tick cleared the badge for having no cluster
    // Host calls: made here and in event handlers, never in render.
    this.podScroll = ScrollHandle.new(); // the pod table's position: `next` and `prev` bring the pod into view
    this.depScroll = ScrollHandle.new(); // the deployment table's, as podScroll
    this.cmScroll = ScrollHandle.new(); // the config map table's
    this.secretScroll = ScrollHandle.new(); // the secret table's
    this.logScroll = ScrollHandle.new(); // the Logs tab's position: a load brings the newest line into view
    this.inputs = {};
    for (const key of TEXT_FIELDS) {
      this.inputs[key] = InputState.new({ placeholder: String(K8S_DEFAULTS[key]) });
      this.inputs[key].on("change", (_e, cx) => this.setField(key, this.inputs[key].value(), cx));
    }
    this.inputs.kubeconfigPath = InputState.new({ placeholder: "~/.kube/other.yaml" });
    this.inputs.kubeconfigPath.on("submit", (_e, cx) => {
      const path = this.inputs.kubeconfigPath.value();
      this.run(cx, (cx) => this.useKubeconfig(path, cx));
    });
    this.inputs.clusterName = InputState.new({ placeholder: "Name" });
    this.inputs.clusterName.on("change", (_e, cx) => this.setAddField("name", this.inputs.clusterName.value(), cx));
    this.inputs.clusterNamespace = InputState.new({ placeholder: "default" });
    this.inputs.clusterNamespace.on("change", (_e, cx) => this.setAddField("namespace", this.inputs.clusterNamespace.value(), cx));
    this.inputs.search = InputState.new({ placeholder: "Search by name" });
    this.inputs.search.on("change", (_e, cx) => this.setSearch(this.inputs.search.value(), cx));
    this.inputs.namespace = InputState.new({ placeholder: "Type a namespace, Enter" });
    this.inputs.namespace.on("submit", (_e, cx) => this.selectNamespace(this.inputs.namespace.value(), cx));

    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.load(cx);
      cx.notify();
      await this.loadNamespaces(cx);
    });
    cx.timer.every(TICK_MS, (cx) => cx.spawn(async (cx) => this.reloadSettings(cx)));
    cx.timer.every(LOOP_MS, (cx) => this.tick(cx)); // does nothing until load() has the settings
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        try { this.command(c, cx); } catch (e) { console.log(`dock-k8s: command ${c} failed: ${msg(e)}`); }
        cx.notify();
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
      const j = i < 0 ? (c === "next" ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, i + (c === "next" ? 1 : -1)));
      if (i >= 0 && j === i) return;
      this[l.scroll].scroll_to_item(j); // the rows are the scroll area's children, in this order
      this.run(cx, (cx) => this.openRow(l.kind, order[j], cx));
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
    }
    else if (c === "cancel") {
      if (this.valueEdit) this.cancelEdit(cx);
      else this.cancelConfirm(cx);
    } else if (c === "edit") {
      const key = this.selectedKind === "configmap" && this.detail?.kind === "configmap" ? this.detail.model?.data.find((x) => KEY_OK.test(x.key))?.key : null;
      if (key) this.run(cx, (cx) => this.startValueEdit(key, cx));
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
    cx.spawn(async (cx) => {
      try {
        await f(cx);
      } catch (e) {
        console.log(`dock-k8s: ${msg(e)}`);
        this.formMessage = msg(e);
      }
      cx.notify();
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
    this.dropSecretValues(); // a secret's panel waits on its tab with nothing revealed
    if (changed) this.dropEdit();
    if (changed) this.refreshNow(cx);
    cx.notify();
  }

  // The settings; the first-run page (no clusters) opens on Settings.
  async load(_cx) {
    const first = this.settings === null;
    if (!this.swept) { this.swept = true; sweepApplyFiles(this.io()); } // never throws; no edit can be running yet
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
      const before = new Map((prev ?? []).map((c) => [c.id, targetOf(c)]));
      for (const id of Object.keys(ns)) {
        const c = clusters.find((x) => x.id === id);
        if (!c || (before.has(id) && before.get(id) !== targetOf(c))) delete ns[id];
      }
    }
    const cur = clusters.find((c) => c.id === this.clusterId) ?? null;
    const same = cur !== null && targetOf(cur) === this.target;
    if (cur && !same) delete ns[cur.id];
    if (Object.keys(ns).length !== Object.keys(saved.ns).length) writeView({ cluster: saved.cluster, ns });
    if (same) return;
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
    this.nsSeq++; // a list still being asked for is for the old one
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
      if (text === this.seenText) return; // already flagged (Keep editing keeps the bar down)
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
    if (TEXT_FIELDS.includes(key) && this.inputs[key].value() !== String(value)) this.inputs[key].set_value(String(value)); // typing already says it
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
    this.resetDraft(); // also when the file is broken (applyLoaded kept the last good settings)
    cx.notify();
  }

  async saveSettings(cx) {
    if (this.saving) return;
    this.saveMessage = null;
    if (this.addFlow) {
      // Saving now would write the list without the cluster in the box.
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
    cx.spawn(async () => { await exec(c.command, c.args).catch(() => null); });
  }

  removeCluster(id, cx) {
    if (this.editing?.id === id) this.cancelAdd(cx); // the cluster being edited goes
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
      r = await exec(s.kubectl, contextsArgs(kubeconfig), { timeout: (timeoutS + 5) * 1000 });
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
    try { picked = await pickFiles({ prompt: "Choose a kubeconfig" }); } catch (e) {
      this.formMessage = `The file dialog failed: ${msg(e)}`;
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
      this.formMessage = "Type a kubeconfig path, or Choose file…";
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
      else if (r.contexts.length === 1) await this.pickContext(p, r.contexts[0], cx); // nothing to pick from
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
      const entry = { name, kubeconfig: f.kubeconfig, context: f.context, namespace };
      this.draft.clusters = editId !== null
        ? this.draft.clusters.map((c) => (c.id === editId ? { ...c, ...entry } : c))
        : [...this.draft.clusters, { id: newClusterId(this.draft.clusters), ...entry }];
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
    this.view = null; // a refresh still running is for the old view (also when its key is the same: another cluster)
    this.rows = emptyRows();
    this.loaded = noneLoaded();
    this.prevRestarts = new Map();
    this.loadedAt = null;
    this.error = null;
    this.fastUntil = 0;
    this.dropDetail();
    setShared(BADGE_KEY, null);
  }

  selectCluster(id, cx) {
    const c = this.settings?.clusters.find((x) => x.id === id);
    this.menu = null;
    if (!c || c.id === this.clusterId) return cx.notify(); // the one shown: nothing to do
    const saved = readView();
    this.showCluster(c, saved.ns[c.id] || c.namespace);
    writeView({ cluster: c.id, ns: { ...saved.ns, [c.id]: this.namespace } });
    this.refreshNow(cx);
    cx.spawn(async (cx) => this.loadNamespaces(cx));
    cx.notify();
  }

  selectNamespace(ns, cx) {
    const name = String(ns ?? "").trim();
    this.menu = null;
    if (name === "" || !this.cluster() || name === this.namespace) return cx.notify(); // the one shown: nothing to do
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
    this.namespaces = [c.namespace, ...listed.filter((n) => n !== c.namespace)];
    cx?.notify();
  }

  // A namespace list that failed (not Forbidden) is asked again, once at a time (the mark is set again if it fails).
  retryNamespaces(cx) {
    if (!this.nsFailed || !this.cluster()) return;
    this.nsFailed = false;
    cx.spawn(async (cx) => this.loadNamespaces(cx));
  }

  setSearch(text, cx) {
    this.search = String(text ?? "");
    if (this.inputs.search.value() !== this.search) this.inputs.search.set_value(this.search); // typing already says it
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
    if (!this.cluster() || !NAME_OK.test(String(name ?? ""))) return; // a name kubectl could misread never becomes the selection
    if (name !== this.selected || this.selectedKind !== "pod") this.dropPanelState(); // another pod opens on Detail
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
    this.run(cx, (cx) => this.openPod(name, cx));
  }

  // What belongs to the object the panel showed: its logs, its confirm and how its last action went.
  dropPanelState() {
    this.dropLogs();
    this.panelMessage = null;
    this.confirm = null;
    this.valueAll = new Set();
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
    const values = this.selectedKind === "configmap" ? this.detail.model.data.map((x) => [x.key, x.value])
      : this.selectedKind === "secret" ? [...this.secretValues] : [];
    const first = values.find(([key, value]) => this.valueAll.has(key) || valueView(value, false).cut);
    if (first) this.toggleValueAll(first[0], cx);
  }

  // A config map's Copy: the whole value, not the part drawn.
  copyValue(key, cx) {
    const entry = this.selectedKind === "configmap" ? this.detail?.model?.data?.find((x) => x.key === key) : null;
    if (!entry) return;
    cx.write_to_clipboard(entry.value);
    this.copied = key;
    cx.notify();
  }

  // One key's value of the secret shown, by its own kubectl call -> the text, or null (secretNote says why, unless
  // the panel moved on meanwhile: that reply is dropped). One call at a time. The note is never kubectl's own output:
  // a template that fails makes kubectl print the object it was given.
  async fetchSecretValue(key, cx, use = () => {}) {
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
    let note = null;
    try {
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, secretValueCall(ns, name, key), { object: name });
      if (!r.ok) note = secretErrorText(r.error, "key");
      else {
        const v = secretValueOf(r.stdout);
        if (!v.found) note = `${name} has no key ${key} now; ⟳ loads its keys again`;
        else if (isBinaryText(v.value)) note = "binary value, not shown";
        else value = v.value;
      }
    } catch {
      note = "kubectl couldn't read this key";
    }
    if (!current()) { cx.notify(); return null; }
    this.secretBusy = null;
    if (note) this.secretNote = { key, text: note };
    if (value !== null) use(value); // in this same step: nothing can run between the check above and the value's use
    cx.notify();
    return value;
  }

  // Show: the key's value is fetched and kept while it is shown.
  async revealSecret(key, cx) {
    await this.fetchSecretValue(key, cx, (value) => { this.secretValues.set(key, value); }); // not called when the panel moved on meanwhile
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
    const take = (value) => { cx.write_to_clipboard(value); this.copied = key; };
    if (this.secretValues.has(key)) { take(this.secretValues.get(key)); cx.notify(); return; }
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
      if (!v.found || !v.resourceVersion) return { ok: false, text: `${key} couldn't be read from ${name}: it may be gone; ⟳ loads its keys again` };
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
    if (!c || !name || (kind !== "configmap" && kind !== "secret") || this.valueEdit || this.editBusy !== null || this.secretBusy !== null) return;
    if (!KEY_OK.test(String(key ?? ""))) return;
    const m = this.detail?.kind === kind ? this.detail.model : null;
    if (!m || m.name !== name || this.detail.gone) return;
    const ns = this.namespace;
    const refuse = (text) => { this.editNote = { key, text }; cx.notify(); };
    this.editNote = null;
    let base;
    let resourceVersion;
    if (kind === "configmap") {
      const entry = m.data.find((x) => x.key === key);
      if (!entry) return;
      base = entry.value;
      resourceVersion = m.resourceVersion;
    } else {
      if (!m.keys.includes(key)) return;
      const place = this.placeKey();
      const seq = this.editSeq;
      this.editBusy = key;
      cx.notify();
      const got = await this.readSecretKey(c, ns, name, key);
      if (seq !== this.editSeq || this.selected !== name || this.selectedKind !== kind || this.placeKey() !== place) { cx.notify(); return; }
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
    const crlf = (s) => s.includes("\r\n"); // the diff counts "\r\n" as "\n", so a change of endings is told apart here
    return { ops, ...diffStats(ops), changed: text !== e.base, endings: crlf(e.base) === crlf(text) ? null : crlf(e.base) ? "CRLF → LF" : "LF → CRLF" };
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
    if (!this.valueEdit || this.valueEdit.applying) return; // the call is out; its answer ends the edit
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
    if (!this.editHolds(e)) { this.dropEdit(); cx.notify(); return; }
    if (e.error?.kind === "conflict") return;
    const text = e.state.value();
    if (text === e.base) return;
    if (this.detail?.gone) { e.error = { kind: "gone", text: `${e.name} is gone from the namespace. Nothing was written.` }; cx.notify(); return; }
    const why = editRefusal(text);
    if (why) { e.error = { kind: "refused", text: `The new text can't be written (${why.split(":")[0]}). Nothing was written.` }; cx.notify(); return; }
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
        this.run(cx, (cx) => this.loadDetail(cx));
      } else this.writeOutcome = said; // the panel moved on: the page says it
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
    if (!this.editHolds(e)) { this.dropEdit(); cx.notify(); return; }
    const c = this.cluster();
    e.loading = true;
    cx.notify();
    let got;
    if (e.kind === "configmap") {
      const used = await this.loadConfig(cx);
      const d = this.detail;
      const entry = d?.kind === "configmap" && !d.error ? d.model?.data.find((x) => x.key === e.key) : null;
      got = !used ? { ok: false, text: "another load took over; Reload again" }
        : d?.error ? { ok: false, text: d.error }
        : entry ? { ok: true, value: entry.value, resourceVersion: d.model.resourceVersion }
          : { ok: false, text: `${e.name} has no key ${e.key} now` };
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
    if (!this.selected || (tab === "logs" && this.selectedKind !== "pod")) return; // a deployment has no Logs tab
    if (tab !== this.panelTab) this.confirm = null;
    this.panelTab = tab;
    if (tab === "logs" && this.logs === null) this.run(cx, (cx) => this.loadLogs(cx));
    cx.notify();
  }

  // Another container's logs: the text shown goes at once (it was the other container's).
  setLogContainer(name, cx) {
    if (!this.logs || this.logs.container === name || !NAME_OK.test(String(name ?? ""))) return;
    this.logs = { ...this.logs, container: name, lines: [], cut: false, note: null, error: null, loadedAt: null };
    this.logSeq++; // a reply still coming is the other container's
    this.run(cx, (cx) => this.loadLogs(cx));
    cx.notify();
  }

  // The container's previous run (kubectl logs --previous), or back to the current one.
  toggleLogPrevious(cx) {
    if (!this.logs) return;
    this.logs = { ...this.logs, previous: !this.logs.previous, lines: [], cut: false, note: null, error: null, loadedAt: null };
    this.logSeq++; // a reply still coming is the other run's
    this.run(cx, (cx) => this.loadLogs(cx));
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
    const name = this.selectedKind === "deployment" ? (this.detail?.model?.name === this.selected ? this.selected : null) : this.detail?.deployment;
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
    const same = this.rows.pods.filter((p) => p.name !== this.selected && p.owner?.kind === owner.kind && p.owner?.name === owner.name);
    return same.sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0))[0]?.name ?? null;
  }

  // The object the panel shows is gone from its list: a confirm about it has nothing left to act on. One whose call
  // is already out stays until its answer.
  dropGoneConfirm() {
    if (this.confirm !== null && !this.acting) this.confirm = null;
  }

  cancelConfirm(cx) {
    if (this.acting) return; // the call is out; its answer closes the confirm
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
    if (!this.confirmHolds(k)) { this.confirm = null; cx.notify(); return; }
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
      // No answer isn't a refusal: the cluster may have taken the call.
      result = r.ok ? { ok: true, text: done }
        : { ok: false, text: r.error.kind === "timeout" ? `${r.error.text}: the restart may still have gone through; the list shows what is there now` : r.error.text };
    } catch (err) {
      result = { ok: false, text: msg(err) };
    }
    this.acting = false;
    if (this.confirm === k) this.confirm = null;
    this.panelMessage = result; // it names the object, so it reads right on whatever panel is open now
    this.refreshNow(cx);
    if (result.ok) {
      // What happens next is the point: the panel loads again now, and for a while the refresh comes quickly.
      this.fastUntil = this.now() + FAST_FOR_MS;
      if (this.selected) this.run(cx, (cx) => this.loadDetail(cx));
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
      this.panelMessage = { ok: false, text: `Couldn't open the tab: ${msg(e)}` };
    }
    cx.notify();
  }

  // "Follow in terminal": `kubectl logs -f` of the Logs tab's container, starting from the last lines.
  followLogs(cx) {
    if (!this.selected || !this.logs) return;
    this.openTab(`logs ${this.selected}`, followRest(this.namespace, this.selected, this.logs.container, logLinesOf(this.settings)), cx);
  }

  // "Shell": a shell in the container (bash when it has one).
  openShell(container, cx) {
    if (!this.selected || !NAME_OK.test(String(container ?? ""))) return;
    this.openTab(`sh ${this.selected}`, shellRest(this.namespace, this.selected, container, this.io().platform), cx);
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
    const container = this.logs?.container ?? (containers.find((x) => !x.ready) ?? containers.find((x) => x.kind === "main") ?? containers[0])?.name;
    if (!container) return;
    const previous = this.logs?.previous ?? false;
    const ns = this.namespace;
    const place = this.placeKey();
    const seq = ++this.logSeq;
    const lines = logLinesOf(this.settings);
    this.logs = { container, previous, loading: true, lines: this.logs?.lines ?? [], cut: this.logs?.cut ?? false, note: null, error: null, loadedAt: this.logs?.loadedAt ?? null };
    cx.notify();
    const current = () => seq === this.logSeq && this.selected === name && this.placeKey() === place;
    try {
      const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, logsCall(ns, name, container, lines, previous), { container, object: name });
      if (!current()) return;
      if (r.ok) {
        const text = logText(r.stdout, lines);
        this.logs.lines = text.lines;
        this.logs.cut = text.cut;
        this.logs.loadedAt = this.now();
        if (text.lines.length > 0) this.logScroll.scroll_to_item(text.lines.length - 1); // the rows are the scroll area's children
      } else if (r.error.kind === "no-logs" || r.error.kind === "no-previous") {
        this.logs.lines = [];
        this.logs.cut = false;
        this.logs.note = r.error.text;
        this.logs.loadedAt = this.now();
      } else this.logs.error = r.error.text;
    } catch (err) {
      if (current()) this.logs.error = msg(err);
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
    // deployment: the Deployment behind the pod's ReplicaSet (null: none, or not known); rs: the ReplicaSet whose
    // owner was asked (once per pod: ⟳ doesn't ask again unless that lookup failed).
    this.detail = { loading: true, model: kept?.model ?? null, events: kept?.events ?? null, error: null, deployment: kept?.deployment ?? null, rs: kept?.rs ?? null,
      gone: kept?.gone ?? false, loadedAt: kept?.loadedAt ?? null };
    cx.notify();
    const current = () => seq === this.detailSeq && this.selected === name && this.selectedKind === "pod" && this.placeKey() === place;
    const at = { ...c, namespace: ns };
    try {
      const r = await runKubectl(this.io(), this.settings, at, podCall(ns, name), { object: name });
      if (!current()) return;
      if (!r.ok) { this.detail.error = r.error.text; return; }
      this.detail.model = podDetail(r.stdout);
      this.detail.loadedAt = this.now();
      cx.notify();
      if (this.panelTab === "logs" && this.logs === null) this.run(cx, (cx) => this.loadLogs(cx)); // Logs was shown before the containers were known
      const e = await runKubectl(this.io(), this.settings, at, eventsCall(ns, name));
      if (!current()) return;
      if (!e.ok) this.detail.error = e.error.text;
      else this.detail.events = parseEvents(e.stdout);
      // Whose ReplicaSet it is, for "Restart deployment". A lookup that fails just leaves the button out.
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
      if (current()) this.detail.error = msg(err);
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
      if (!r.ok) { this.detail.error = secret ? secretErrorText(r.error, "secret") : r.error.text; return true; }
      this.detail.model = secret ? secretDetail(r.stdout) : configMapDetail(r.stdout);
      this.detail.loadedAt = this.now();
      return true;
    } catch (err) {
      if (!current()) return false;
      this.detail.error = secret ? "kubectl couldn't read this secret" : msg(err);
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
    this.detail = { kind: "deployment", loading: true, model: kept?.model ?? null, pods: kept?.pods ?? null, events: kept?.events ?? null, error: null,
      gone: kept?.gone ?? false, loadedAt: kept?.loadedAt ?? null };
    cx.notify();
    const current = () => seq === this.detailSeq && this.selected === name && this.selectedKind === "deployment" && this.placeKey() === place;
    const at = { ...c, namespace: ns };
    try {
      const r = await runKubectl(this.io(), this.settings, at, deploymentCall(ns, name), { object: name });
      if (!current()) return;
      if (!r.ok) { this.detail.error = r.error.text; return; }
      this.detail.model = deploymentDetail(r.stdout);
      this.detail.loadedAt = this.now();
      cx.notify();
      if (this.detail.model.selector) {
        const p = await runKubectl(this.io(), this.settings, at, podsBySelectorCall(ns, this.detail.model.selector));
        if (!current()) return;
        if (!p.ok) this.detail.error = p.error.text;
        else this.detail.pods = sortPods(parsePods(p.stdout), new Map());
      } else this.detail.pods = [];
      const e = await runKubectl(this.io(), this.settings, at, eventsCall(ns, name, "Deployment"));
      if (!current()) return;
      if (!e.ok) this.detail.error = e.error.text;
      else this.detail.events = parseEvents(e.stdout);
    } catch (err) {
      if (current()) this.detail.error = msg(err);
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
    if ((this.secretValues.size > 0 || this.secretBusy !== null) && !pageShown(MOD)) this.dropSecretValues(); // out of sight: forgotten
    if (!this.settings) return;
    if (!this.cluster()) {
      // No cluster to count: the badge goes, once (not every second).
      if (!this.badgeClearedNoCluster) setShared(BADGE_KEY, null);
      this.badgeClearedNoCluster = true;
      return;
    }
    this.badgeClearedNoCluster = false;
    const shown = pageShown(MOD);
    if (shown && this.nsFor !== this.clusterId) cx.spawn(async (cx) => this.loadNamespaces(cx)); // another cluster after Save
    // Signed out: nothing is asked again until ⟳ or a switch (a kubeconfig's sign-in helper would otherwise be started
    // on every refresh).
    if (this.busy || this.authPaused) {
      if (shown) cx.notify();
      return;
    }
    const now = this.now();
    const fast = now < this.fastUntil; // a restart just went through
    const refreshMs = refreshSecondsOf(this.settings) * 1000;
    const action = dueAction({
      shown, wasShown: this.wasShown, now, lastFullAt: this.lastFullAt, lastBadgeAt: this.lastBadgeAt,
      refreshMs: fast ? Math.min(FAST_MS, refreshMs) : refreshMs, checkHidden: this.settings.checkHidden !== false, busy: this.busy,
    });
    this.wasShown = shown;
    if (action === "full") {
      this.lastFullAt = now;
      cx.spawn(async (cx) => this.refresh(cx));
      // The panel follows too while the restart plays out (a pod that is gone has nothing more to load).
      if (fast && this.selected && this.detail && !this.detail.kind?.match(/configmap|secret/) && !this.detail.gone && !this.detail.loading) cx.spawn(async (cx) => this.loadDetail(cx));
    } else if (action === "badge") {
      this.lastBadgeAt = now;
      cx.spawn(async (cx) => this.badgeCheck(cx));
    } else if (action === "clear") setShared(BADGE_KEY, null);
    if (shown) cx.notify();
  }

  // A refresh now (a switch, or ⟳): it takes over from one running, whose reply is then dropped. A namespace list
  // that failed is asked again too.
  refreshNow(cx) {
    if (!this.cluster() || this.tab === "settings") return;
    this.authPaused = false;
    this.lastFullAt = this.now();
    cx.spawn(async (cx) => this.refresh(cx));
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
      // `partial`: the tab's own list came and a later one failed (events on a cluster that forbids them, say): the
      // rows are fresh, so the header doesn't say stale; the error names the list that failed.
      const failed = (kind, e) => (kind === kinds[0] ? e : { ...e, text: e.text.startsWith(`${kind}:`) ? e.text : `${kind}: ${e.text}`, partial: true });
      for (const kind of kinds) {
        const r = await runKubectl(this.io(), this.settings, { ...c, namespace: ns }, CALLS[kind](ns));
        if (this.view !== view || this.viewKey() !== view) return; // another view now: dropped
        // The secrets list's failure is said in the page's own words, as every other secret call's is.
        if (!r.ok) { error = failed(kind, kind === "secrets" ? { ...r.error, text: secretListErrorText(r.error, ns) } : r.error); break; }
        let list;
        try { list = PARSE[kind](r.stdout); } catch (e) { error = failed(kind, { kind: "other", text: msg(e) }); break; }
        this.applyRows(kind, list);
      }
      this.error = error;
      if (error?.kind === "unauthorized") this.authPaused = true;
      if (!error || error.partial) this.loadedAt = this.now();
      if (!error) this.retryNamespaces(cx); // its own task: the table doesn't wait for it
    } finally {
      this.releaseBusy(token);
      cx.notify();
    }
  }

  applyRows(kind, list) {
    if (kind === "pods") {
      const before = new Map(this.rows.pods.map((p) => [p.name, p.restarts]));
      this.prevRestarts = before;
      this.rows.pods = sortPods(list, before);
      if (this.selected && this.detail && this.selectedKind === "pod") {
        this.detail.gone = !list.some((p) => p.name === this.selected); // the panel says so
        if (this.detail.gone) this.dropGoneConfirm();
      }
      setShared(BADGE_KEY, podBadge(list));
    } else {
      this.rows[kind] = list;
      const sel = LISTS[kind]?.kind; // the kind of row this list holds, when its rows open a panel
      if (sel && this.selected && this.detail && this.selectedKind === sel) {
        this.detail.gone = !list.some((d) => d.name === this.selected);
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
        setShared(BADGE_KEY, null);
        if (r.error.kind === "unauthorized") this.authPaused = true;
        return;
      }
      setShared(BADGE_KEY, podBadge(parsePods(r.stdout)));
    } finally {
      this.releaseBusy(token);
    }
  }

  // ---- drawing ----

  button(t, id, label, onClick, { primary = false, enabled = true, tip } = {}) {
    return h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(7).text_size(12.5)
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (el) => el.border_1().border_color(t.border).text_color(t.foreground))
      .when(enabled, (el) => el.cursor_pointer().on_click((_e, cx) => onClick(cx)).hover((s) => (primary ? s.opacity(0.9) : s.bg(t.hover))))
      .when(!enabled, (el) => el.opacity(0.45))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(label);
  }

  // No cluster yet: what to do first.
  noClusters(t) {
    return v_flex().id("k8s-no-clusters").flex_1().min_w(0).p(24).gap(6)
      .child(div().text_size(18).font_semibold().child("Kubernetes"))
      .child(div().text_size(12.5).text_color(t.dim).child("No clusters yet: add one in Settings"));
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
    // The panel of the row selected, on its own tab (the table narrows beside it).
    const panel = this.selected !== null && this.tab === TAB_OF[this.selectedKind];
    return v_flex().id("k8s-main").flex_1().min_w(0).min_h(0)
      .on_size_change((size, cx) => { if (Math.abs((size?.width ?? 0) - (this.mainW ?? 0)) > 2) { this.mainW = size.width; cx.notify(); } })
      .child(header(this, t))
      .when(this.writeOutcome !== null, (el) => el.child(h_flex().id("k8s-write-outcome").flex_none().px(14).py(6).gap(10).items_center().border_b(1).border_color(t.border).bg(t.hover)
        .child(div().flex_1().min_w(0).text_size(12).whitespace_normal().text_color(this.writeOutcome.ok ? t.foreground : bad(t)).child(this.writeOutcome.text))
        .child(this.button(t, "k8s-write-outcome-dismiss", "Dismiss", (cx) => this.dismissWriteOutcome(cx)))))
      .when(!panel, (el) => el.child(this.body(t)))
      // items_stretch: h_flex centers its children vertically, so the table and the panel got their content's height
      // (rows spilled over the header, or the table collapsed to its titles) instead of the split's.
      .when(panel, (el) => el.child(h_flex().id("k8s-split").flex_1().min_w(0).min_h(0).items_stretch()
        .children(panelAlone(this.mainW) ? [] : [this.body(t)]) // too narrow for both: the panel alone, × brings the list back
        .child(this.selectedKind === "configmap" || this.selectedKind === "secret" ? configPanel(this, t) : detailPanel(this, t))));
  }

  render(cx) {
    const t = theme();
    try { this.mono = cx?.theme?.()?.typography?.mono || "monospace"; } catch { this.mono = "monospace"; }
    return div().id("dock-k8s").relative().flex().flex_row().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(sidebar(this, t))
      .child(this.main(t))
      .when(this.menu !== null && this.tab !== "settings" && this.cluster() !== null, (el) => el.child(switchMenu(this, t)));
  }
}

// Why a secret call failed, in words of the page's own (`what`: "key" | "secret"): kubectl's output isn't shown, since
// a failed template prints the object. The texts classifyError builds without stderr pass through.
function secretErrorText(e, what) {
  if (["timeout", "missing", "no-kubeconfig", "no-namespace", "not-found"].includes(e.kind)) return e.text;
  if (e.kind === "forbidden") return "no permission to read this secret";
  if (e.kind === "unauthorized") return "signed out: run kubectl in a terminal to sign in, then press ⟳";
  return `kubectl couldn't read this ${what}`;
}

// Why the secrets list couldn't be read.
function secretListErrorText(e, ns) {
  if (["timeout", "missing", "no-kubeconfig", "no-namespace"].includes(e.kind)) return e.text;
  if (e.kind === "forbidden") return `no permission to list secrets in ${ns}`;
  if (e.kind === "unauthorized") return "signed out: run kubectl in a terminal to sign in, then press ⟳";
  return "kubectl couldn't list the secrets";
}

// Why a write of one key failed. A secret's is in the page's own words, as above.
function editErrorText(e, kind) {
  if (e.kind === "conflict") return `${e.text}. Nothing was written.`;
  if (e.kind === "timeout") return `${e.text}: the change may or may not have gone through; Reload shows what is there now`;
  if (kind !== "secret" || ["missing", "no-kubeconfig", "no-namespace", "not-found", "immutable", "file"].includes(e.kind)) return e.text;
  if (e.kind === "forbidden") return "no permission to change this secret";
  if (e.kind === "unauthorized") return "signed out: run kubectl in a terminal to sign in, then Apply again";
  return "kubectl couldn't change this secret";
}

// What a cluster entry points at: the same id with another kubeconfig or context is another cluster.
const targetOf = (c) => `${c.kubeconfig || ""}\n${c.context}`;

function pick(o) {
  return Object.fromEntries(FIELDS.map((k) => [k, o[k]]));
}

// localStorage "dock-k8s.view": { cluster, ns: { <cluster id>: namespace } }; anything else reads as nothing saved.
function readView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_STORE) ?? "null");
    if (v && typeof v === "object") return { cluster: typeof v.cluster === "string" ? v.cluster : null, ns: v.ns && typeof v.ns === "object" ? v.ns : {} };
  } catch { /* unreadable: nothing saved */ }
  return { cluster: null, ns: {} };
}

function writeView(v) {
  try { localStorage.setItem(VIEW_STORE, JSON.stringify(v)); } catch { /* not kept: the next start shows the default */ }
}
