// The Kubernetes page's header, over the lists: the cluster switch, the namespace switch, search (by name, in this
// PC's memory only), the count of the list shown, ▲ the namespace's Warning events of the last hour, how long ago the
// rows came ("stale · …" after a refresh failed) and ⟳; under it, the last refresh's error in one line. switchMenu is
// a switch's list, drawn over the page as the Jira Start picker is (src/mods/dock-jira/start-picker.js): a press
// outside it closes it. `page` is the K8s view: settings, clusterId, namespace, namespaces, nsTyped, nsFailed, menu, rows,
// loaded, loadedAt, error, busy, inputs, tab, now(), cluster(), toggleMenu(which, cx), selectCluster(id, cx),
// selectNamespace(ns, cx), refreshNow(cx), button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { warningsLastHour } from "../../shared/k8s/events.js";
import { fitHeight } from "../../shared/fit-height.js";
import { WARN, bad, shownConfigMaps, shownDeployments, shownEvents, shownPods, shownSecrets } from "./tables.js";

const SCRIM = "#00000033";
const HEADER_H = 44;
const SIDEBAR_W = 168; // sidebar.js
const MENU_W = 280;
const ROW_H = 30;
const MENU_MAX_H = 320;

// "N s ago", or "stale · N s ago" after a refresh failed; before any: loading, or stale.
// Stale: the tab's own list failed (a later list failing, `partial`, leaves the rows fresh).
const isStale = (page) => page.error !== null && !page.error.partial;

export function ageText(page) {
  if (page.loadedAt === null) return page.busy ? "loading…" : page.error ? "stale" : "";
  const n = Math.max(0, Math.floor((page.now() - page.loadedAt) / 1000));
  return isStale(page) ? `stale · ${n}s ago` : `${n}s ago`;
}

const counted = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

// The count of the list shown: "142 pods".
function countText(page) {
  if (page.tab === "deployments") return page.loaded.deployments ? `${shownDeployments(page).length} deployments` : "";
  if (page.tab === "events") return page.loaded.events ? `${shownEvents(page).length} events` : "";
  if (page.tab === "configmaps") return page.loaded.configmaps ? counted(shownConfigMaps(page).length, "config map") : "";
  if (page.tab === "secrets") return page.loaded.secrets ? counted(shownSecrets(page).length, "secret") : "";
  return page.loaded.pods ? `${page.tab === "pods" ? shownPods(page).length : page.rows.pods.length} pods` : "";
}

// On a narrow page (the browser open beside it) the search box gives way first, then the cluster switch; the
// namespace switch keeps its width (at most 220).
function switchButton(page, t, id, which, label, shrink) {
  const open = page.menu === which;
  return h_flex().id(id).h(28).px(10).gap(6).flex_shrink(shrink).min_w(64).max_w(220).items_center().rounded(7).border_1().border_color(t.border)
    .text_size(12.5).cursor_pointer().bg(open ? t.selected : t.background).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => page.toggleMenu(which, cx))
    .child(div().min_w(0).truncate().child(label))
    .child(div().flex_none().text_color(t.dim).child("▾"));
}

export function header(page, t) {
  const c = page.cluster();
  const warnings = warningsLastHour(page.rows.events, page.now());
  const stale = isStale(page);
  const failed = page.error !== null;
  const top = h_flex().id("k8s-header").h(HEADER_H).px(12).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
    .child(switchButton(page, t, "k8s-cluster", "cluster", c?.name ?? "", 1))
    .child(switchButton(page, t, "k8s-ns", "ns", `ns: ${page.namespace ?? ""}`, 0))
    .child(h_flex().id("k8s-search").w(220).min_w(80).h(28).px(8).gap(6).flex_shrink(4).items_center().rounded(7).border_1().border_color(t.input ?? t.border)
      .child(div().flex_none().text_size(12).text_color(t.dim).child("/"))
      .child(Input.new(page.inputs.search).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
    .child(div().flex_1())
    .child(div().flex_none().text_size(12).text_color(t.muted).child(countText(page)))
    .when(warnings > 0, (el) => el.child(div().id("k8s-warnings").flex_none().text_size(12).text_color(WARN)
      .tooltip("Warning events in this namespace in the last hour").child(`▲${warnings}`)))
    .child(div().flex_none().text_size(12).text_color(stale ? WARN : t.dim).child(ageText(page)))
    .child(page.button(t, "k8s-refresh", "⟳", (cx) => page.refreshNow(cx), { enabled: !page.busy, tip: page.busy ? "Refreshing…" : "Refresh now" }));
  return v_flex().flex_none()
    .child(top)
    .when(failed, (el) => el.child(div().id("k8s-error").px(12).py(6).flex_none().truncate().border_b(1).border_color(t.border)
      .text_size(12).text_color(page.error?.kind === "timeout" ? WARN : bad(t)).child(page.error?.text ?? "")));
}

// One entry of a switch's list.
function entry(t, id, label, note, on, onClick) {
  return h_flex().id(id).h(ROW_H).px(10).gap(8).flex_none().items_center().rounded(6).cursor_pointer()
    .bg(on ? t.selected : t.popover).hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(label))
    .when(Boolean(note), (el) => el.child(div().flex_none().max_w(140).truncate().text_size(11).text_color(t.dim).child(note)));
}

function clusterEntries(page, t) {
  return page.settings.clusters.map((c, i) => entry(t, `k8s-cluster-${i}`, c.name, c.context, c.id === page.clusterId,
    (cx) => page.selectCluster(c.id, cx)));
}

function nsEntries(page, t) {
  return page.namespaces.map((n, i) => entry(t, `k8s-ns-${i}`, n, i === 0 ? "default" : "", n === page.namespace,
    (cx) => page.selectNamespace(n, cx)));
}

export function switchMenu(page, t) {
  const cluster = page.menu === "cluster";
  const rows = cluster ? clusterEntries(page, t) : nsEntries(page, t);
  const typed = !cluster && page.nsTyped;
  const box = v_flex().id("k8s-menu").absolute().top(HEADER_H - 4).left(cluster ? SIDEBAR_W + 12 : SIDEBAR_W + 160).w(MENU_W).p(6).gap(4)
    .rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_color(t.foreground)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()) // a press in the box isn't the scrim's
    .when(!cluster && page.nsFailed, (el) => el
      .child(div().px(4).text_size(11.5).text_color(t.dim).child("Couldn't list this cluster's namespaces; ⟳ asks again")))
    .when(typed, (el) => el
      .child(div().px(4).text_size(11.5).text_color(t.dim).child("This cluster won't list its namespaces: type one"))
      .child(Input.new(page.inputs.namespace).h(30).px(8).rounded(6).border_1().border_color(t.input ?? t.border).text_size(12.5)))
    .child(v_flex().flex_none().h(fitHeight({ rows: rows.length, rowH: ROW_H, gap: 1, max: MENU_MAX_H })).min_h(0)
      .child(v_flex().id("k8s-menu-rows").flex_1().min_h(0).overflow_y_scrollbar().gap(1).children(rows)));
  return div().id("k8s-menu-scrim").absolute().inset_0().bg(SCRIM)
    .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); page.toggleMenu(null, cx); })
    .child(box);
}
