// The Kubernetes page's Settings tab: the clusters (each with Edit and Remove) and Add cluster (kubectl's default
// contexts, Choose file…, or a typed kubeconfig path; then a context; then a name and a default namespace; Edit opens
// the same box on a cluster's details, with Change context… back to the first step), the refresh and
// kubectl fields, Save / Revert / Open k8s.json with the refusal message under them, and the bar shown when k8s.json
// changed outside the form while the draft has unsaved edits (Load file / Keep editing, as Jira Settings).
// Everything edits `page.draft` until Save. `page` is the K8s view: settings, draft, conflict, problem, formMessage,
// saving, addFlow, addBusy, editing, inputs, setField(), saveSettings(), revertDraft(), openSettingsFile(), startAdd(),
// startEdit(), changeContext(), cancelAdd(), chooseKubeconfig(), useKubeconfig(), pickContext(), setAddNamespace(),
// finishAdd(), removeCluster(),
// run(cx, f), button(t, id, label, onClick, options).
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar } from "gpui-base";
import { WARN, scrollContent } from "./tables.js";


const input = (t, state) => Input.new(state).h(34).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground);

function labelled(t, label, hint, body) {
  return v_flex().gap(4)
    .child(div().text_size(12.5).font_semibold().child(label))
    .child(body)
    .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(hint)));
}

function conflictBar(page, t) {
  return h_flex().id("k8s-conflict").flex_none().px(16).py(8).gap(8).items_center().border_b(1).border_color(WARN)
    .child(div().flex_1().min_w(0).text_size(12.5).text_color(WARN).child("k8s.json changed outside this form"))
    .child(page.button(t, "k8s-conflict-load", "Load file", (cx) => page.run(cx, (cx) => page.revertDraft(cx)), { tip: "Drop your unsaved changes and show the file" }))
    .child(page.button(t, "k8s-conflict-keep", "Keep editing", (cx) => { page.conflict = false; cx.notify(); }, { tip: "Saving over the changed file is refused until you load it" }));
}

function clusterRow(page, t, c) {
  const where = `${c.context} · ${c.namespace} · ${c.kubeconfig || "default kubeconfig"}`;
  return h_flex().id(`k8s-cluster-${c.id}`).px(10).py(6).gap(8).items_center().rounded(7).border_1().border_color(t.border)
    .child(div().flex_none().text_size(12.5).font_semibold().child(c.name))
    .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(where))
    .child(page.button(t, `k8s-cluster-edit-${c.id}`, "Edit", (cx) => page.run(cx, (cx) => page.startEdit(c.id, cx))))
    .child(page.button(t, `k8s-cluster-remove-${c.id}`, "Remove", (cx) => page.removeCluster(c.id, cx)));
}

// A context to pick: a button row with an arrow, so it doesn't read as a filled-in field. flex_none: rows keep their
// height, so a long list overflows (and scrolls) instead of squeezing.
function contextRow(t, id, label, onClick) {
  return h_flex().id(id).flex_none().px(10).py(7).gap(8).items_center().rounded(7).cursor_pointer().border_1().border_color(t.border)
    .text_size(12.5).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => onClick(cx))
    .child(div().flex_1().min_w(0).truncate().child(label))
    .child(div().flex_none().text_color(t.dim).child("›"));
}

const NS_ROW = 26; // a namespace line's height
const NS_MAX = 200; // the namespace box's most height; more lines scroll

// A namespace in the list: a compact line (not a box like the inputs), the chosen one marked.
function namespaceRow(t, id, label, on, onClick) {
  return h_flex().id(id).flex_none().h(NS_ROW).px(8).gap(6).items_center().rounded(5).cursor_pointer().text_size(12.5)
    .when(on, (el) => el.bg(t.raised ?? t.selected).text_color(t.accent))
    .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => onClick(cx))
    .child(div().flex_1().min_w(0).truncate().child(label))
    .when(on, (el) => el.child(div().flex_none().child("✓")));
}

function contextList(page, t, kubeconfig, contexts) {
  return v_flex().gap(6).children(contexts.map((name, i) =>
    contextRow(t, `k8s-add-ctx-${i}`, name, (cx) => page.run(cx, (cx) => page.pickContext(kubeconfig, name, cx)))));
}

// The namespaces shown under the box: those containing what is typed, or all when it is empty or an exact name.
function shownNamespaces(f) {
  const q = String(f.namespace ?? "").trim();
  if (q === "" || f.namespaces.includes(q)) return f.namespaces;
  return f.namespaces.filter((ns) => ns.includes(q));
}

function sourceStep(page, t, f) {
  const busy = page.addBusy;
  return v_flex().gap(10)
    .child(labelled(t, "From your kubeconfig", "The contexts kubectl reads by default (~/.kube/config and $KUBECONFIG).",
      f.contexts.length > 0 ? contextList(page, t, "", f.contexts)
        : busy ? div().text_size(12).text_color(t.dim).child("Asking kubectl…")
          : f.error ? div().text_size(12).whitespace_normal().text_color(t.blocked).child(f.error)
            : div().text_size(12).text_color(t.dim).child("kubectl listed no contexts")))
    .child(labelled(t, "Or another kubeconfig file", "Choose one, or type its path (macOS's file dialog hides ~/.kube until Cmd+Shift+. is pressed).", v_flex().gap(6)
      .child(h_flex().gap(8).items_center()
        .child(page.button(t, "k8s-add-file", "Choose file…", (cx) => page.run(cx, (cx) => page.chooseKubeconfig(cx)), { enabled: !busy }))
        .child(div().flex_1().min_w(0).child(input(t, page.inputs.kubeconfigPath)))
        .child(page.button(t, "k8s-add-use", "Use", (cx) => page.run(cx, (cx) => page.useKubeconfig(page.inputs.kubeconfigPath.value(), cx)), { enabled: !busy })))));
}

function contextStep(page, t, f) {
  return labelled(t, "Pick the context to add", `In ${f.kubeconfig}`, contextList(page, t, f.kubeconfig, f.contexts));
}

function detailsStep(page, t, f) {
  const editing = Boolean(page.editing);
  const shown = shownNamespaces(f);
  const nsHint = f.namespaces.length > 0 ? `${f.namespaces.length} namespaces: pick one, or type to filter.`
    : page.addBusy ? "Asking the cluster for its namespaces…" : "Type it (this context can't list namespaces).";
  return v_flex().gap(10)
    .child(h_flex().gap(8).items_center()
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.dim).child(`Context ${f.context} · ${f.kubeconfig || "default kubeconfig"}`))
      .when(editing, (el) => el.child(page.button(t, "k8s-add-change", "Change context…", (cx) => page.run(cx, (cx) => page.changeContext(cx))))))
    .child(labelled(t, "Name", "How the cluster is shown in the page's header.", input(t, page.inputs.clusterName)))
    .child(labelled(t, "Default namespace", nsHint, v_flex().gap(6)
      .child(input(t, page.inputs.clusterNamespace))
      .when(f.namespaces.length > 0 && shown.length === 0, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("No namespace matches; it is added as typed.")))
      // A box of a set height with the list absolutely inside it, scrolling (as dock-changes' list): a scroll area
      // sized by max_h alone gets no height in Herdr and doesn't scroll.
      .when(shown.length > 0, (el) => el.child(div().relative().flex_none().h(Math.min(NS_MAX, shown.length * (NS_ROW + 1) + 8))
        .rounded(8).border_1().border_color(t.border)
        .child(v_flex().id("k8s-add-namespaces").absolute().inset_0().overflow_y_scroll().p(4).gap(1)
          .children(shown.map((ns) => namespaceRow(t, `k8s-add-ns-${ns}`, ns, f.namespace === ns, (cx) => page.setAddNamespace(ns, cx)))))
        .child(Scrollbar.vertical("k8s-add-namespaces").absolute().inset_0())))))
    .child(h_flex().child(page.button(t, "k8s-add-finish", editing ? "Done" : "Add cluster", (cx) => page.finishAdd(cx), { primary: true })));
}

function addBox(page, t) {
  const f = page.addFlow;
  const step = f.step === "source" ? sourceStep(page, t, f) : f.step === "context" ? contextStep(page, t, f) : detailsStep(page, t, f);
  return v_flex().id("k8s-add-box").gap(10).p(12).rounded(8).border_1().border_color(t.border)
    .child(h_flex().items_center().gap(8)
      .child(div().flex_1().text_size(12.5).font_semibold().child(page.editing ? "Edit cluster" : "Add cluster"))
      .child(page.button(t, "k8s-add-cancel", "Cancel", (cx) => page.cancelAdd(cx))))
    .child(step)
    .when(Boolean(page.formMessage), (el) => el.child(div().text_size(12.5).text_color(t.blocked).child(page.formMessage)));
}

function clustersSection(page, t) {
  const clusters = page.draft.clusters;
  return labelled(t, "Clusters", null, v_flex().gap(6)
    .when(clusters.length === 0, (el) => el.child(div().text_size(12).text_color(t.dim).child("No clusters yet")))
    .children(clusters.map((c) => clusterRow(page, t, c)))
    .child(page.addFlow ? addBox(page, t)
      : h_flex().child(page.button(t, "k8s-add", "Add cluster…", (cx) => page.run(cx, (cx) => page.startAdd(cx))))));
}

function toggle(page, t) {
  const on = page.draft.checkHidden === true;
  return h_flex().id("k8s-check-hidden").h(30).px(8).gap(6).items_center().rounded(6).text_size(12.5).cursor_pointer()
    .text_color(on ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => page.setField("checkHidden", !on, cx))
    .child(on ? "☑ Check pods every 60 s while the page is hidden" : "☐ Check pods every 60 s while the page is hidden");
}

export function settingsTab(page, t) {
  const first = (page.settings?.clusters ?? []).length === 0;
  return v_flex().flex_1().min_w(0).min_h(0)
    .when(page.conflict, (el) => el.child(conflictBar(page, t)))
    .child(scrollContent("k8s-settings", v_flex().py(24).px(24)
      .child(v_flex().w_full().max_w(640).gap(18)
        .child(div().text_size(18).font_semibold().child(first ? "Set up Kubernetes" : "Settings"))
        .when(Boolean(page.problem), (el) => el.child(div().text_size(11.5).text_color(WARN).child(page.problem)))
        .child(clustersSection(page, t))
        .child(labelled(t, "Refresh every (s)", "While the page is shown; at least 3.", input(t, page.inputs.refreshSeconds)))
        .child(labelled(t, "Log lines", "Lines the Logs tab asks for; 10 to 5000.", input(t, page.inputs.logLines)))
        .child(labelled(t, "Check while hidden", "Keeps the Pages bar badge current.", toggle(page, t)))
        .child(labelled(t, "kubectl timeout (s)", "Per call.", input(t, page.inputs.timeoutSeconds)))
        .child(labelled(t, "kubectl path", "kubectl from PATH, or a full path.", input(t, page.inputs.kubectl)))
        .child(h_flex().gap(8).items_center()
          .child(page.button(t, "k8s-save", page.saving ? "Saving…" : "Save", (cx) => page.run(cx, (cx) => page.saveSettings(cx)), { primary: true, enabled: !page.saving }))
          .child(page.button(t, "k8s-revert", "Revert", (cx) => page.run(cx, (cx) => page.revertDraft(cx)), { enabled: page.draft.dirty && !page.saving }))
          .child(page.button(t, "k8s-open-json", "Open k8s.json", (cx) => page.openSettingsFile(cx))))
        .when(Boolean(page.saveMessage), (el) => el.child(div().text_size(12.5).text_color(t.blocked).child(page.saveMessage)))
        .when(Boolean(page.formMessage) && !page.addFlow, (el) => el.child(div().text_size(12.5).text_color(t.blocked).child(page.formMessage))))));
}
