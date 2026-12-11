// The Kubernetes page's left list: Overview, Pods, Deployments, Events (▲ its Warning events of the last hour),
// ConfigMaps, Secrets, the shown one raised; then, set apart, Settings (marked while the draft has unsaved changes). `page` is the K8s view:
// tab, draft.dirty, rows.events, now(), showTab(id, cx).
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { warningsLastHour } from "../../shared/k8s/events.js";

export const TABS = [
  { id: "overview", name: "Overview" },
  { id: "pods", name: "Pods" },
  { id: "deployments", name: "Deployments" },
  { id: "events", name: "Events" },
  { id: "configmaps", name: "ConfigMaps" },
  { id: "secrets", name: "Secrets" },
];

export function sidebar(page, t) {
  const warnings = page.rows ? warningsLastHour(page.rows.events, page.now()) : 0;
  const item = (id, label) => div().id(`k8s-tab-${id}`).h(28).px(10).flex().flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
    .when(page.tab === id, (el) => el.bg(t.raised ?? t.selected).text_color(t.foreground))
    .when(page.tab !== id, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => page.showTab(id, cx))
    .child(label);
  return v_flex().id("k8s-sidebar").w(168).flex_none().p(12).gap(2).border_r(1).border_color(t.border)
    .children(TABS.map((x) => item(x.id, x.id === "events" && warnings > 0 ? `${x.name} ▲${warnings}` : x.name)))
    .child(div().flex_none().h(1).my(6).bg(t.border))
    .child(item("settings", page.draft.dirty ? "Settings •" : "Settings"));
}
