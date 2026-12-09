// The pod detail panel, right of the Pods table (which narrows beside it): the pod's name and namespace with ⟳ and ×;
// then its owner, node, IP, QoS, start time, conditions, each container (init and sidecar ones first, labelled so;
// image, state, reason, ready, restarts, the last termination's reason and exit code) and that pod's events. It loads on a row click and on ⟳, never on the
// refresh tick. A failed call shows here; the table and its error are left as they are. `page` is the K8s view:
// selected, detail, namespace, now(), closeDetail(cx), reloadDetail(cx), run(cx, f), button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { age } from "../../shared/k8s/age.js";
import { PANEL_W, WARN, agoOf, bad, scrollContent } from "./tables.js";

const LABEL_W = 116;
const CONDITION_W = 180; // "PodReadyToStartContainers" on one line

const heading = (t, text) => div().pt(12).pb(4).flex_none().text_size(11).text_color(t.dim).child(text);
const line = (t, text, color) => div().flex_none().text_size(12.5).whitespace_normal().text_color(color ?? t.dim).child(text);

// One "label  value" line; the value wraps.
function field(t, label, value, color) {
  return h_flex().flex_none().gap(10).items_start().text_size(12.5)
    .child(div().w(LABEL_W).flex_none().text_color(t.dim).child(label))
    .child(div().flex_1().min_w(0).whitespace_normal().text_color(color ?? t.foreground).child(value));
}

// "2026-06-01 10:00:00 UTC · 2h ago" from the pod's startTime.
function startedText(iso, now) {
  if (!iso) return "";
  const ago = age(iso, now);
  const when = iso.replace("T", " ").replace(/Z$/, " UTC");
  return ago ? `${when} · ${ago} ago` : when;
}

function podFields(m, t, now) {
  return [
    field(t, "Owner", m.owner ? `${m.owner.kind} ${m.owner.name}` : "none"),
    field(t, "Node", m.node),
    field(t, "IP", m.ip),
    field(t, "QoS", m.qos),
    field(t, "Started", startedText(m.started, now)),
  ];
}

function conditions(m, t) {
  if (m.conditions.length === 0) return [line(t, "None")];
  return m.conditions.map((c) => h_flex().flex_none().gap(10).items_start().text_size(12.5)
    .child(div().w(CONDITION_W).flex_none().truncate().text_color(t.foreground).child(c.type))
    .child(div().w(44).flex_none().text_color(c.status === "True" ? t.foreground : WARN).child(c.status))
    .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.dim).child(c.reason)));
}

function container(c, t, i) {
  const warn = c.ready ? null : WARN;
  return v_flex().id(`k8s-detail-container-${i}`).flex_none().gap(2).pt(6)
    .child(h_flex().flex_none().gap(8).items_center()
      .child(div().min_w(0).truncate().text_size(12.5).font_semibold().text_color(warn ?? t.foreground).child(c.name))
      .when(c.kind === "init" || c.kind === "sidecar", (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(c.kind))))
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

function eventLines(d, t, now) {
  if (d.events === null) return d.loading ? [line(t, "Loading…")] : [];
  if (d.events.length === 0) return [line(t, "No events for this pod")];
  return d.events.map((e, i) => event(e, t, i, now));
}

export function detailPanel(page, t) {
  const d = page.detail ?? { loading: false, model: null, events: null, error: null };
  const m = d.model;
  const now = page.now();
  const top = h_flex().id("k8s-detail-header").h(40).px(14).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
    .child(div().min_w(0).truncate().text_size(13).font_semibold().child(page.selected ?? ""))
    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(`· ${page.namespace ?? ""}`))
    .child(page.button(t, "k8s-detail-refresh", "⟳", (cx) => page.run(cx, (cx) => page.reloadDetail(cx)), { tip: d.loading ? "Loading…" : "Load this pod again" }))
    .child(page.button(t, "k8s-detail-close", "×", (cx) => page.closeDetail(cx), { tip: "Close" }));
  const body = v_flex().px(14).pb(14)
    .when(Boolean(d.gone), (el) => el.child(div().id("k8s-detail-gone").pt(10).flex_none().text_size(12).whitespace_normal().text_color(WARN).child("This pod is gone from the namespace")))
    .when(Boolean(d.error), (el) => el.child(div().id("k8s-detail-error").pt(10).flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(d.error)))
    .when(m === null && d.loading, (el) => el.child(div().pt(10).child(line(t, "Loading…"))))
    .when(m !== null, (el) => el
      .children(podFields(m, t, now))
      .child(heading(t, "CONDITIONS"))
      .children(conditions(m, t))
      .child(heading(t, "CONTAINERS"))
      .children(m.containers.map((c, i) => container(c, t, i)))
      .child(heading(t, "EVENTS"))
      .children(eventLines(d, t, now)));
  return v_flex().id("k8s-detail").w(PANEL_W).flex_none().min_h(0).border_l(1).border_color(t.border)
    .child(top)
    .child(scrollContent("k8s-detail-body", body));
}
