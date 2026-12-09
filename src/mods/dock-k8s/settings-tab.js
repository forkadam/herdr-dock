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
import { h_flex, v_flex, Input } from "gpui-base";

const WARN = "#d29922";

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

// A pickable row of the Add flow (a context or a namespace).
function choice(t, id, label, on, onClick) {
  return h_flex().id(id).px(10).py(6).items_center().rounded(7).cursor_pointer().border_1().text_size(12.5)
    .border_color(on ? t.accent : t.border)
    .when(on, (el) => el.bg(t.raised ?? t.selected))
    .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

function contextList(page, t, kubeconfig, contexts) {
  return v_flex().gap(6).children(contexts.map((name, i) =>
    choice(t, `k8s-add-ctx-${i}`, name, false, (cx) => page.run(cx, (cx) => page.pickContext(kubeconfig, name, cx)))));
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
  return labelled(t, "Context", `In ${f.kubeconfig}`, contextList(page, t, f.kubeconfig, f.contexts));
}

function detailsStep(page, t, f) {
  const editing = Boolean(page.editing);
  const nsHint = f.namespaces.length > 0 ? "Pick one or type it."
    : page.addBusy ? "Asking the cluster for its namespaces…" : "Type it (this context can't list namespaces).";
  return v_flex().gap(10)
    .child(h_flex().gap(8).items_center()
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.dim).child(`Context ${f.context} · ${f.kubeconfig || "default kubeconfig"}`))
      .when(editing, (el) => el.child(page.button(t, "k8s-add-change", "Change context…", (cx) => page.run(cx, (cx) => page.changeContext(cx))))))
    .child(labelled(t, "Name", "How the cluster is shown in the page's header.", input(t, page.inputs.clusterName)))
    .child(labelled(t, "Default namespace", nsHint, v_flex().gap(6)
      .child(input(t, page.inputs.clusterNamespace))
      .when(f.namespaces.length > 0, (el) => el.child(v_flex().id("k8s-add-namespaces").max_h(200).overflow_y_scrollbar().gap(4)
        .children(f.namespaces.map((ns, i) => choice(t, `k8s-add-ns-${i}`, ns, f.namespace === ns, (cx) => page.setAddNamespace(ns, cx))))))))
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
    .child(v_flex().id("k8s-settings").flex_1().min_w(0).min_h(0).overflow_y_scrollbar().py(24).px(24)
      .child(v_flex().w_full().max_w(640).gap(18)
        .child(div().text_size(18).font_semibold().child(first ? "Set up Kubernetes" : "Settings"))
        .when(Boolean(page.problem), (el) => el.child(div().text_size(11.5).text_color(WARN).child(page.problem)))
        .child(clustersSection(page, t))
        .child(labelled(t, "Refresh every (s)", "While the page is shown; at least 3.", input(t, page.inputs.refreshSeconds)))
        .child(labelled(t, "Check while hidden", "Keeps the Pages bar badge current.", toggle(page, t)))
        .child(labelled(t, "kubectl timeout (s)", "Per call.", input(t, page.inputs.timeoutSeconds)))
        .child(labelled(t, "kubectl path", "kubectl from PATH, or a full path.", input(t, page.inputs.kubectl)))
        .child(h_flex().gap(8).items_center()
          .child(page.button(t, "k8s-save", page.saving ? "Saving…" : "Save", (cx) => page.run(cx, (cx) => page.saveSettings(cx)), { primary: true, enabled: !page.saving }))
          .child(page.button(t, "k8s-revert", "Revert", (cx) => page.run(cx, (cx) => page.revertDraft(cx)), { enabled: page.draft.dirty && !page.saving }))
          .child(page.button(t, "k8s-open-json", "Open k8s.json", (cx) => page.openSettingsFile(cx))))
        .when(Boolean(page.formMessage) && !page.addFlow, (el) => el.child(div().text_size(12.5).text_color(t.blocked).child(page.formMessage)))));
}
