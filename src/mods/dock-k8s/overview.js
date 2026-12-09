// The Kubernetes page's Overview: for the namespace shown, the pods by status (Running, Pending, Failed, Succeeded,
// Not ready, Crash looping; each opens Pods filtered to it), the deployments not at their desired replicas (opens
// Deployments) and the newest five Warning events of the last hour. `page` is the K8s view: rows, loaded, busy,
// namespace, now(), openOverviewFilter(key, cx), showTab(id, cx).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { overviewModel } from "../../shared/k8s/overview.js";
import { FILTER_NAMES, WARN, agoOf, bad } from "./tables.js";

const KEYS = ["Running", "Pending", "Failed", "Succeeded", "notReady", "crashLooping"];
const TONE = { Failed: "bad", crashLooping: "bad", Pending: "warn", notReady: "warn" };

function tile(page, t, key, n) {
  const tone = n > 0 ? TONE[key] : null;
  const color = tone === "bad" ? bad(t) : tone === "warn" ? WARN : t.foreground;
  return v_flex().id(`k8s-overview-${key}`).w(132).flex_none().px(12).py(10).gap(2).rounded(8).border_1().border_color(t.border)
    .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`Pods: ${FILTER_NAMES[key]}`)
    .on_click((_e, cx) => page.openOverviewFilter(key, cx))
    .child(div().text_size(22).font_semibold().text_color(color).child(String(n)))
    .child(div().text_size(11.5).text_color(t.dim).child(FILTER_NAMES[key]));
}

const heading = (t, text) => div().text_size(12.5).font_semibold().text_color(t.muted).child(text);

export function overviewTab(page, t) {
  const now = page.now();
  const m = overviewModel(page.rows.pods, page.rows.deployments, page.rows.events, now);
  const loaded = page.loaded.pods;
  const behind = m.deploymentsBehind;
  const warnings = m.warnings.map((e, i) => h_flex().id(`k8s-overview-warning-${i}`).h(26).gap(10).flex_none().items_center().text_size(12.5)
    .child(div().w(130).flex_none().truncate().text_color(WARN).child(e.reason))
    .child(div().w(200).flex_none().truncate().child(e.object))
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(e.message.replace(/\s+/g, " ")))
    .child(div().w(56).flex_none().text_right().text_color(t.dim).child(agoOf(e.lastSeen, now))));
  return v_flex().id("k8s-overview").flex_1().min_w(0).min_h(0).overflow_y_scrollbar().p(16).gap(16)
    .when(!loaded, (el) => el.child(div().text_size(12.5).text_color(t.dim).child(page.busy ? "Loading…" : "")))
    .child(v_flex().gap(8)
      .child(heading(t, `Pods in ${page.namespace}`))
      .child(h_flex().gap(8).flex_wrap().children(KEYS.map((k) => tile(page, t, k, m.counts[k])))))
    .child(h_flex().id("k8s-overview-deployments").gap(8).items_center().cursor_pointer().tooltip("Show Deployments")
      .on_click((_e, cx) => page.showTab("deployments", cx))
      .child(div().text_size(12.5).font_semibold().text_color(behind > 0 ? WARN : t.foreground).child(String(behind)))
      .child(div().text_size(12.5).text_color(t.muted).child(behind === 1 ? "deployment not at desired replicas" : "deployments not at desired replicas")))
    .child(v_flex().gap(4)
      .child(heading(t, "Warnings in the last hour"))
      .when(warnings.length === 0, (el) => el.child(div().text_size(12.5).text_color(t.dim).child(page.loaded.events ? "None" : "")))
      .children(warnings));
}
