// The Kubernetes page: a left list (Overview | Pods | Deployments | Events, then Settings), the settings file
// (<app home>/herdr-dock/k8s.json) with its draft, Save / Revert, the "changed outside this form" bar, and the Add
// cluster flow (kubectl's default contexts, Choose file…, or a typed kubeconfig path; a context; a name and a default
// namespace). The other tabs are drawn by later tasks from the members here: tab, showTab, io(), settings, clusterId,
// namespace, load(), draft.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { appHome, checking, exec, home, pickFiles, readTextFile, theme, window, writeTextFile } from "herdr";
import { slashPath } from "../../shared/path.js";
import { openUrlCommand } from "../../shared/platform.js";
import { K8S_DEFAULTS, checkK8sSettings, k8sPaths, newClusterId } from "../../shared/k8s/settings.js";
import { loadK8sSettings, saveK8sSettings } from "../../shared/k8s/store.js";
import { classifyError, contextsArgs, namespacesCall, runKubectl } from "../../shared/k8s/kubectl.js";
import { parseNamespaces } from "../../shared/k8s/deployments.js";
import { TABS, sidebar } from "./sidebar.js";
import { settingsTab } from "./settings-tab.js";

const TICK_MS = 30000; // how often k8s.json is read again for hand edits
const FIELDS = Object.keys(K8S_DEFAULTS).filter((k) => k !== "v"); // the draft's fields
const NUMBER_FIELDS = ["refreshSeconds", "timeoutSeconds"]; // typed in a text box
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
    // null | { step: "source", contexts } | { step: "context", kubeconfig, contexts }
    //      | { step: "details", kubeconfig, context, name, namespace, namespaces }
    this.addFlow = null;
    this.addBusy = false; // a kubectl call of the Add flow is running
    this.addSeq = 0; // the latest Add step; an older one that finishes later gives way
    this.clusterId = null; // the cluster shown
    this.namespace = null; // the namespace shown
    // Host calls: made here and in event handlers, never in render.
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

    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.load(cx);
      cx.notify();
    });
    cx.timer.every(TICK_MS, (cx) => cx.spawn(async (cx) => this.reloadSettings(cx)));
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

  showTab(id, cx) {
    this.tab = id;
    cx.notify();
  }

  // The settings; the first-run page (no clusters) opens on Settings.
  async load(_cx) {
    const first = this.settings === null;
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
    this.settings = loaded.settings;
    this.followClusters();
    this.resetDraft();
  }

  // The shown cluster stays when it is still there, else the first one (its default namespace).
  followClusters() {
    const clusters = this.settings.clusters;
    const shown = clusters.find((c) => c.id === this.clusterId);
    if (shown) return;
    this.clusterId = clusters[0]?.id ?? null;
    this.namespace = clusters[0]?.namespace ?? null;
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
    this.applyLoaded(await loadK8sSettings(this.io()));
    this.resetDraft(); // also when the file is broken (applyLoaded kept the last good settings)
    cx.notify();
  }

  async saveSettings(cx) {
    if (this.saving) return;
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
        this.settings = next;
        this.settingsText = s.text;
        this.seenText = s.text;
        this.problem = null;
        this.followClusters();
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
    const c = { kubectl: s.kubectl, context: "", namespace: "", kubeconfig, timeoutS: s.timeoutSeconds };
    let r;
    try {
      r = await exec(s.kubectl, contextsArgs(kubeconfig), { timeout: (s.timeoutSeconds + 5) * 1000 });
    } catch (e) {
      return { ok: false, error: classifyError(e instanceof Error ? e : new Error(String(e)), c).text };
    }
    if (!r || r.code !== 0) return { ok: false, error: r ? classifyError(r, c).text : "kubectl gave no result" };
    return { ok: true, contexts: contextLines(r.stdout) };
  }

  // Add: the box opens at once, then kubectl's default contexts fill it (none when kubectl fails, so Choose file and a
  // typed path still work).
  async startAdd(cx) {
    const seq = ++this.addSeq;
    this.addFlow = { step: "source", contexts: [] };
    this.formMessage = null;
    this.inputs.kubeconfigPath.set_value("");
    this.addBusy = true;
    cx.notify();
    try {
      const r = await this.listContexts("");
      if (seq !== this.addSeq) return;
      this.addFlow = { step: "source", contexts: r.ok ? r.contexts : [] };
    } finally {
      if (seq === this.addSeq) this.addBusy = false;
    }
  }

  cancelAdd(cx) {
    this.addSeq++;
    this.addFlow = null;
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
      else this.addFlow = { step: "context", kubeconfig: p, contexts: r.contexts };
    } finally {
      if (seq === this.addSeq) this.addBusy = false;
    }
  }

  // A context picked: its namespaces from the cluster (none when it may not list them, or doesn't answer: the
  // namespace is typed then), "default" pre-filled, the name the context's.
  async pickContext(kubeconfig, context, cx) {
    const seq = ++this.addSeq;
    this.formMessage = null;
    this.addBusy = true;
    cx.notify();
    try {
      const r = await runKubectl(this.io(), this.callSettings(), { kubeconfig, context, namespace: "" }, namespacesCall());
      if (seq !== this.addSeq) return;
      const namespaces = r.ok ? parseNamespaces(r.stdout) : [];
      if (!r.ok && r.error.kind !== "forbidden") this.formMessage = r.error.text;
      this.addFlow = { step: "details", kubeconfig, context, name: context, namespace: "default", namespaces };
      this.inputs.clusterName.set_value(context);
      this.inputs.clusterNamespace.set_value("default");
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

  // The cluster goes into the draft (Save writes it).
  finishAdd(cx) {
    const f = this.addFlow;
    if (f?.step !== "details") return;
    const name = String(f.name ?? "").trim();
    const namespace = String(f.namespace ?? "").trim();
    if (name === "") this.formMessage = "Give the cluster a name";
    else if (namespace === "") this.formMessage = "Give a default namespace";
    else if (this.draft.clusters.some((c) => c.name === name)) this.formMessage = `A cluster is already named ${name}`;
    else {
      this.draft.clusters = [...this.draft.clusters, { id: newClusterId(this.draft.clusters), name, kubeconfig: f.kubeconfig, context: f.context, namespace }];
      this.addSeq++;
      this.addFlow = null;
      this.formMessage = null;
      this.markDirty();
    }
    cx.notify();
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

  // Until the tables arrive: the tab's name and what to do first.
  placeholder(t) {
    const name = TABS.find((x) => x.id === this.tab)?.name ?? "";
    const none = (this.settings?.clusters ?? []).length === 0;
    return v_flex().id("k8s-placeholder").flex_1().min_w(0).p(24).gap(6)
      .child(div().text_size(18).font_semibold().child(name))
      .child(div().text_size(12.5).text_color(t.dim).child(none ? "No clusters yet: add one in Settings" : "Not drawn yet"));
  }

  render() {
    const t = theme();
    return div().id("dock-k8s").flex().flex_row().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(sidebar(this, t))
      .child(this.tab === "settings" ? settingsTab(this, t) : this.placeholder(t));
  }
}

function pick(o) {
  return Object.fromEntries(FIELDS.map((k) => [k, o[k]]));
}
