// The pod detail panel, right of the Pods table (which narrows beside it): the pod's name and namespace with ⟳ and ×;
// then its owner, node, IP, QoS, start time, conditions, each container (init and sidecar ones first, labelled so;
// image, state, reason, ready, restarts, the last termination's reason and exit code) and that pod's events. It loads on a row click and on ⟳, never on the
// refresh tick. A failed call shows here; the table and its error are left as they are. `page` is the K8s view:
// selected, detail, namespace, now(), closeDetail(cx), reloadDetail(cx), run(cx, f), button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { age } from "../../shared/k8s/age.js";
import { isBad } from "../../shared/k8s/pods.js";
import { WARN, agoOf, bad, panelAlone, panelWidth, scrollContent } from "./tables.js";
import { logsTab } from "./logs-tab.js";
import { confirmBox } from "./confirm.js";

const LABEL_W = 116;
const CONDITION_W = 180; // "PodReadyToStartContainers" on one line

export const heading = (t, text) => div().pt(12).pb(4).flex_none().text_size(11).text_color(t.dim).child(text);
export const line = (t, text, color) => div().flex_none().text_size(12.5).whitespace_normal().text_color(color ?? t.dim).child(text);

// One "label  value" line; the value wraps.
export function field(t, label, value, color) {
  return h_flex().flex_none().gap(10).items_start().text_size(12.5)
    .child(div().w(LABEL_W).flex_none().text_color(t.dim).child(label))
    .child(div().flex_1().min_w(0).whitespace_normal().text_color(color ?? t.foreground).child(value));
}

// "2026-06-01 10:00:00 UTC · 2h ago" from the pod's startTime.
export function startedText(iso, now) {
  if (!iso) return "";
  const ago = age(iso, now);
  const when = iso.replace("T", " ").replace(/Z$/, " UTC");
  return ago ? `${when} · ${ago} ago` : when;
}

// The pod's status as its table row has it (so it follows every refresh): "CrashLoopBackOff · 0/1 ready".
function statusField(row, t) {
  const color = isBad(row.status) ? bad(t) : row.ready < row.total && row.status !== "Completed" ? WARN : null;
  return field(t, "Status", `${row.status} · ${row.ready}/${row.total} ready`, color);
}

function podFields(m, t, now, row) {
  return [
    ...(row ? [statusField(row, t)] : []),
    field(t, "Owner", m.owner ? `${m.owner.kind} ${m.owner.name}` : "none"),
    field(t, "Node", m.node),
    field(t, "IP", m.ip),
    field(t, "QoS", m.qos),
    field(t, "Started", startedText(m.started, now)),
  ];
}

// `stacked` (a panel standing alone on a narrow main area): three columns would leave the reason a letter wide, so it
// goes on its own line under the condition.
function conditions(m, t, stacked) {
  if (m.conditions.length === 0) return [line(t, "None")];
  if (stacked) {
    return m.conditions.map((c, i) => v_flex().flex_none().gap(2).pb(2).text_size(12.5)
      .child(h_flex().flex_none().gap(10).items_start()
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.type))
        .child(div().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status)))
      .when(Boolean(c.reason), (el) => el.child(div().id(`k8s-cond-reason-${i}`).flex_none().whitespace_normal().text_color(t.dim).child(c.reason))));
  }
  return m.conditions.map((c) => h_flex().flex_none().gap(10).items_start().text_size(12.5)
    .child(div().w(CONDITION_W).flex_none().truncate().text_color(t.foreground).child(c.type))
    .child(div().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status))
    .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.dim).child(c.reason)));
}

function container(page, c, t, i) {
  const warn = c.ready ? null : WARN;
  return v_flex().id(`k8s-detail-container-${i}`).flex_none().gap(2).pt(6)
    .child(h_flex().flex_none().gap(8).items_center()
      .child(div().min_w(0).truncate().text_size(12.5).font_semibold().text_color(warn ?? t.foreground).child(c.name))
      .when(c.kind === "init" || c.kind === "sidecar", (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(c.kind)))
      .child(div().flex_1())
      .when(c.state === "running", (el) => el.child(page.button(t, `k8s-shell-${c.name}`, "Shell", (cx) => page.openShell(c.name, cx), { tip: `Opens a terminal tab with a shell in ${c.name}` }))))
    .child(field(t, "Image", c.image))
    .child(field(t, "State", c.state, warn))
    .when(Boolean(c.reason), (el) => el.child(field(t, "Reason", c.reason, warn)))
    .child(field(t, "Ready", c.ready ? "yes" : "no", warn))
    .child(field(t, "Restarts", String(c.restarts), c.restarts > 0 ? WARN : null))
    .when(c.lastTermination !== null, (el) => el
      .child(field(t, "Last termination", c.lastTermination.reason || "unknown", WARN))
      .child(field(t, "Exit code", String(c.lastTermination.exitCode ?? ""), WARN)));
}

function event(e, t, i, now) {
  const warn = e.type === "Warning";
  return v_flex().id(`k8s-detail-event-${i}`).flex_none().gap(2).pt(6)
    .child(h_flex().flex_none().gap(8).items_center().text_size(12.5)
      .child(div().flex_1().min_w(0).truncate().text_color(warn ? WARN : t.foreground).child(e.reason))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`×${e.count} · ${agoOf(e.lastSeen, now)}`)))
    .child(line(t, e.message.replace(/\s+/g, " ")));
}

function eventLines(d, t, now, what = "pod") {
  if (d.events === null) return d.loading ? [line(t, "Loading…")] : [];
  if (d.events.length === 0) return [line(t, `No events for this ${what}`)];
  return d.events.map((e, i) => event(e, t, i, now));
}

// Whether what the panel shows is loading, or how long ago it loaded (`state`: { loading, loadedAt }): at the right
// end of the row under the title (the title row has no room beside a pod's name).
export function loadedText(page, t, state) {
  const when = state?.loading ? "Loading…" : state?.loadedAt ? `loaded ${agoOf(state.loadedAt, page.now())} ago` : "";
  return div().id("k8s-detail-when").flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(when);
}

// The panel's first row: the object's name and namespace, ⟳ and ×.
export function titleRow(page, t, tip) {
  return h_flex().id("k8s-detail-header").h(40).px(14).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
    .child(div().min_w(0).truncate().text_size(13).font_semibold().child(page.selected ?? ""))
    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(`· ${page.namespace ?? ""}`))
    .child(page.button(t, "k8s-detail-refresh", "⟳", (cx) => page.run(cx, (cx) => page.reloadDetail(cx)), { tip }))
    .child(page.button(t, "k8s-detail-close", "×", (cx) => page.closeDetail(cx), { tip: "Close" }));
}

export const message = (page, t) => div().id("k8s-panel-message").flex_none().px(14).py(8).border_b(1).border_color(t.border)
  .text_size(12).whitespace_normal().text_color(page.panelMessage.ok ? t.foreground : bad(t)).child(page.panelMessage.text);

// One pod of the deployment: its name, ready count and status; a click opens it on Pods.
function deploymentPod(page, p, t) {
  const color = p.ready < p.total && p.status !== "Completed" ? WARN : null;
  return h_flex().id(`k8s-dep-pod-${p.name}`).flex_none().h(26).gap(10).items_center().rounded(5).text_size(12.5).cursor_pointer()
    .hover((s) => s.bg(t.hover)).tooltip("Open this pod").on_click((_e, cx) => page.openPodFromDeployment(p.name, cx))
    .child(div().flex_1().min_w(0).truncate().text_color(color ?? t.foreground).child(p.name))
    .child(div().w(36).flex_none().text_right().text_color(color ?? t.dim).child(`${p.ready}/${p.total}`))
    .child(div().max_w(130).flex_none().truncate().text_color(color ?? t.dim).child(p.status));
}

function deploymentPods(page, d, t) {
  if (d.pods === null) return d.loading ? [line(t, "Loading…")] : [];
  if (d.pods.length === 0) return [line(t, "No pods match its selector")];
  return d.pods.map((p) => deploymentPod(page, p, t));
}

// `stacked`: as conditions() above, the reason under the condition, then its message.
function deploymentConditions(m, t, stacked) {
  if (m.conditions.length === 0) return [line(t, "None")];
  if (stacked) {
    return m.conditions.map((c, i) => v_flex().flex_none().gap(2).pb(4)
      .child(h_flex().flex_none().gap(10).items_start().text_size(12.5)
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.type))
        .child(div().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status)))
      .when(Boolean(c.reason), (el) => el.child(div().id(`k8s-dep-cond-reason-${i}`).flex_none().text_size(12.5).whitespace_normal().text_color(t.dim).child(c.reason)))
      .when(Boolean(c.message), (el) => el.child(line(t, c.message))));
  }
  return m.conditions.map((c) => v_flex().flex_none().gap(2).pb(4)
    .child(h_flex().flex_none().gap(10).items_start().text_size(12.5)
      .child(div().w(LABEL_W).flex_none().truncate().text_color(t.foreground).child(c.type))
      .child(div().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status))
      .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.dim).child(c.reason)))
    .when(Boolean(c.message), (el) => el.child(line(t, c.message))));
}

// The deployment's panel, right of the Deployments table: replicas, strategy, images, conditions, its pods (a click
// opens one on Pods), its events, and Restart behind the confirm.
function deploymentPanel(page, t) {
  const d = page.detail ?? { loading: false, model: null, pods: null, events: null, error: null };
  const m = d.model;
  const now = page.now();
  const r = m?.replicas;
  const body = () => v_flex().px(14).pb(14)
    .when(Boolean(d.gone), (el) => el.child(div().id("k8s-detail-gone").pt(10).flex_none().text_size(12).whitespace_normal().text_color(WARN).child("This deployment is gone from the namespace")))
    .when(Boolean(d.error), (el) => el.child(div().id("k8s-detail-error").pt(10).flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(d.error)))
    .when(m === null && d.loading, (el) => el.child(div().pt(10).child(line(t, "Loading…"))))
    .when(m !== null, (el) => el
      .child(div().pt(10).flex_none())
      .child(field(t, "Replicas", `${r.ready}/${r.desired} ready · ${r.updated} up to date · ${r.available} available`, r.ready < r.desired ? WARN : null))
      .child(field(t, "Strategy", m.strategy))
      .children(m.images.map((image, i) => field(t, i === 0 ? (m.images.length > 1 ? "Images" : "Image") : "", image)))
      .child(field(t, "Created", startedText(m.created, now)))
      .child(heading(t, "CONDITIONS"))
      .children(deploymentConditions(m, t, panelAlone(page.mainW)))
      .child(heading(t, "PODS"))
      .children(deploymentPods(page, d, t))
      .child(heading(t, "EVENTS"))
      .children(eventLines(d, t, now, "deployment")));
  const actions = () => h_flex().id("k8s-panel-actions").flex_none().px(14).py(8).gap(6).items_center().border_b(1).border_color(t.border)
    .child(page.button(t, "k8s-restart-deployment", "Restart deployment", (cx) => page.askRestartDeployment(cx),
      { enabled: !page.acting, tip: `kubectl rollout restart deployment/${m.name}` }))
    .child(loadedText(page, t, d));
  return v_flex().id("k8s-detail").w(panelWidth(page.mainW)).flex_none().min_h(0).border_l(1).border_color(t.border)
    .child(titleRow(page, t, d.loading ? "Loading…" : "Load this deployment again"))
    .when(page.panelMessage != null, (el) => el.child(message(page, t)))
    .when(page.confirm != null, (el) => el.child(confirmBox(page, t)))
    .when(page.confirm == null && m !== null, (el) => el.child(actions()))
    .child(scrollContent("k8s-detail-body", body()));
}

export function detailPanel(page, t) {
  if (page.selectedKind === "deployment") return deploymentPanel(page, t);
  const d = page.detail ?? { loading: false, model: null, events: null, error: null };
  const m = d.model;
  const now = page.now();
  const logs = page.panelTab === "logs";
  const tabs = h_flex().id("k8s-panel-tabs").h(40).px(14).gap(6).flex_none().items_center().border_b(1).border_color(t.border)
    .child(page.button(t, "k8s-panel-detail", "Detail", (cx) => page.showPanelTab("detail", cx), { primary: !logs }))
    .child(page.button(t, "k8s-panel-logs", "Logs", (cx) => page.showPanelTab("logs", cx), { primary: logs }))
    .child(loadedText(page, t, logs ? page.logs : d));
  // What the panel can do to the pod: each opens a confirm in place of this row.
  const actions = () => h_flex().id("k8s-panel-actions").flex_none().flex_wrap().px(14).py(8).gap(6).items_center().border_b(1).border_color(t.border)
    .child(page.button(t, "k8s-restart-pod", m.owner ? "Restart pod" : "Delete pod", (cx) => page.askRestartPod(cx),
      { enabled: !page.acting, tip: m.owner ? `Deletes the pod; its ${m.owner.kind} starts a replacement` : "Deletes the pod; nothing starts another" }))
    .when(Boolean(d.deployment), (el) => el.child(page.button(t, "k8s-restart-deployment", "Restart deployment", (cx) => page.askRestartDeployment(cx),
      { enabled: !page.acting, tip: `kubectl rollout restart deployment/${d.deployment}` })));
  const top = titleRow(page, t, logs ? (page.logs?.loading ? "Loading…" : "Load the logs again") : d.loading ? "Loading…" : "Load this pod again");
  const row = page.rows.pods.find((p) => p.name === page.selected) ?? null;
  const next = page.replacementPod();
  const body = () => v_flex().px(14).pb(14)
    .when(Boolean(d.gone), (el) => el.child(div().id("k8s-detail-gone").pt(10).flex_none().text_size(12).whitespace_normal().text_color(WARN).child("This pod is gone from the namespace")))
    .when(next !== null, (el) => el.child(v_flex().id("k8s-detail-next").flex_none().pt(8).gap(6).items_start()
      .child(line(t, `Newest pod of ${m.owner.kind} ${m.owner.name}:`))
      .child(page.button(t, "k8s-open-replacement", `Open ${next}`, (cx) => page.run(cx, (cx) => page.openPod(next, cx)), { primary: true }))))
    .when(Boolean(d.error), (el) => el.child(div().id("k8s-detail-error").pt(10).flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(d.error)))
    .when(m === null && d.loading, (el) => el.child(div().pt(10).child(line(t, "Loading…"))))
    .when(m !== null, (el) => el
      .child(div().pt(10).flex_none())
      .children(podFields(m, t, now, row))
      .child(heading(t, "CONDITIONS"))
      .children(conditions(m, t, panelAlone(page.mainW)))
      .child(heading(t, "CONTAINERS"))
      .children(m.containers.map((c, i) => container(page, c, t, i)))
      .child(heading(t, "EVENTS"))
      .children(eventLines(d, t, now)));
  return v_flex().id("k8s-detail").w(panelWidth(page.mainW)).flex_none().min_h(0).border_l(1).border_color(t.border)
    .child(top)
    .child(tabs)
    .when(page.confirm != null, (el) => el.child(confirmBox(page, t)))
    .when(page.confirm == null && m !== null && !logs, (el) => el.child(actions()))
    .when(page.panelMessage != null, (el) => el.child(message(page, t)))
    .when(logs, (el) => el.children(logsTab(page, t)))
    .when(!logs, (el) => el.child(scrollContent("k8s-detail-body", body())));
}
