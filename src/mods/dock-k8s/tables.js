// The Kubernetes page's lists: Pods (name, ready, status, restarts, owner kind, node, age), Deployments (name,
// ready/desired, up-to-date, available, age), Events (type, reason, object, message, count, last seen), and ConfigMaps
// and Secrets (name, a Secret's type, the key names, age; never a value). Problem rows
// come first (the parsers sort them) and draw in the warning colour, a failed or crash looping pod in the error colour.
// Search filters by name (an event by its object), Overview's count by its filter. An empty list says why. A pod row
// opens the detail panel (detail.js); while it is open that row stays highlighted and the table drops the columns the
// panel shows (owner, node).
// `page` is the K8s view: rows, loaded, prevRestarts, search, podFilter, namespace, busy, selected, now(),
// clearPodFilter(cx), openPod(name, cx), run(cx, f).
import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar } from "gpui-base";
import { isBad, isProblem } from "../../shared/k8s/pods.js";
import { deploymentProblem } from "../../shared/k8s/deployments.js";
import { podFilter } from "../../shared/k8s/overview.js";
import { age } from "../../shared/k8s/age.js";

export const WARN = "#d29922";
export const bad = (t) => t.blocked ?? "#e5484d"; // the Pages badge's "bad" colour
export const FILTER_NAMES = { Running: "Running", Pending: "Pending", Failed: "Failed", Succeeded: "Succeeded", notReady: "Not ready", crashLooping: "Crash looping" };

const has = (page, text) => text.toLowerCase().includes(page.search.trim().toLowerCase());
export const agoOf = (ms, now) => (ms ? age(new Date(ms).toISOString(), now) : "");

// The rows each list shows (search and Overview's filter applied).
export const shownPods = (page) => page.rows.pods.filter((p) => has(page, p.name) && (page.podFilter ? podFilter(page.podFilter)(p) : true));
export const shownDeployments = (page) => page.rows.deployments.filter((d) => has(page, d.name));
export const shownEvents = (page) => page.rows.events.filter((e) => has(page, e.object));
export const shownConfigMaps = (page) => page.rows.configmaps.filter((x) => has(page, x.name));
export const shownSecrets = (page) => page.rows.secrets.filter((x) => has(page, x.name));

// Column `w` px wide, or the rest (`flex`, at least `min`); a `shrink` column gives way first when the page is narrow
// (the browser beside it, say). The cell's text truncates.
const cell = (col, text, color) => div().flex_none().min_w(col.min ?? 0).truncate()
  .when(Boolean(col.flex), (el) => el.flex_1())
  .when(!col.flex, (el) => el.w(col.w))
  .when(Boolean(col.shrink), (el) => el.flex_shrink_1())
  .when(Boolean(col.right), (el) => el.text_right())
  .when(Boolean(color), (el) => el.text_color(color))
  .child(text);

function titles(t, cols) {
  return h_flex().h(28).px(12).gap(10).flex_none().items_center().border_b(1).border_color(t.border).text_size(11).text_color(t.dim)
    .children(cols.map((c) => cell(c, c.title)));
}

function row(t, id, cols, values, color, { selected = false, onClick = null } = {}) {
  return h_flex().id(id).h(28).px(12).gap(10).flex_none().items_center().border_b(1).border_color(t.border).text_size(12.5)
    .text_color(color ?? t.foreground).hover((s) => s.bg(t.hover))
    .when(selected, (el) => el.bg(t.selected))
    .when(Boolean(onClick), (el) => el.cursor_pointer().on_click((_e, cx) => onClick(cx)))
    .children(cols.map((c, i) => cell(c, values[i])));
}

// Why a list is empty: not loaded yet, nothing in the namespace, or nothing matching.
function emptyLine(page, t, kind, loaded, total) {
  // kubectl lists nothing, without an error, for a namespace that doesn't exist: say so when the cluster's own list
  // (known, and for this cluster) doesn't have it.
  const unknown = !page.nsTyped && !page.nsFailed && page.nsFor === page.clusterId && page.namespaces.length > 0 && !page.namespaces.includes(page.namespace);
  const none = unknown ? `${page.namespace} isn't a namespace on this cluster; pick another` : `No ${kind} in ${page.namespace}`;
  const text = !loaded ? (page.busy ? "Loading…" : "") : total === 0 ? none : `No ${kind} match`;
  return div().id(`k8s-${kind}-empty`).flex_none().px(16).py(12).text_size(12.5).text_color(t.dim).child(text);
}

// A scrolling area that fills the space it is given: a box that takes the space, `inner` absolutely inside it and
// scrolling, with a drawn bar (as dock-changes' list). overflow_y_scrollbar on a flex_1 element doesn't get its height
// in Herdr: beside the detail panel the pod rows spilled over the header. `inner`'s children must be flex_none (they
// are the rows `handle.scroll_to_item` counts).
export function scrollArea(id, inner, handle = null) {
  return div().flex_1().min_w(0).min_h(0).relative()
    .child(inner.id(id).absolute().inset_0().overflow_y_scroll().when(handle !== null, (el) => el.track_scroll(handle)))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

// scrollArea around one block of content (kept at its own height).
export const scrollContent = (id, content) => scrollArea(id, v_flex().child(content.flex_none()));

function list(page, t, kind, cols, rows, loaded, total, above, handle = null) {
  return v_flex().id(`k8s-${kind}`).flex_1().min_w(0).min_h(0).overflow_hidden() // columns too wide are cut, not drawn over the panel
    .when(Boolean(above), (el) => el.child(above))
    .child(titles(t, cols))
    .child(scrollArea(`k8s-${kind}-rows`, v_flex()
      .when(rows.length === 0, (el) => el.child(emptyLine(page, t, kind, loaded, total)))
      .children(rows), handle));
}

const POD_COLS = [
  { title: "NAME", flex: true, min: 200, get: (p) => p.name },
  { title: "READY", w: 52, get: (p) => `${p.ready}/${p.total}` },
  { title: "STATUS", w: 150, get: (p) => p.status },
  { title: "RESTARTS", w: 64, right: true, get: (p) => String(p.restarts) },
  { title: "OWNER", w: 96, shrink: true, get: (p) => p.owner?.kind ?? "" },
  { title: "NODE", w: 140, shrink: true, get: (p) => p.node },
  { title: "AGE", w: 56, right: true, get: (p, now) => age(p.created, now) },
];
// The narrowest table: beside the detail panel on a narrow page (the panel shows the rest).
const POD_SMALL_COLS = [
  { title: "NAME", flex: true, min: 120, get: (p) => p.name },
  { title: "STATUS", w: 110, get: (p) => p.status },
];
const POD_DROP = ["NODE", "OWNER", "AGE", "RESTARTS", "READY"]; // first to go first
const colsWidth = (cols) => 24 + 10 * (cols.length - 1) + cols.reduce((n, c) => n + (c.flex ? c.min : c.w), 0); // px(12), gap(10)

// The columns of `all` that fit `width` px (null: not measured yet, every column), dropping `drop`'s titles in turn;
// when even those don't fit, `small` (or what is left: the cells truncate).
function fitCols(all, drop, width, small = null) {
  if (width === null) return all;
  let cols = all;
  for (const title of drop) {
    if (colsWidth(cols) <= width) return cols;
    cols = cols.filter((c) => c.title !== title);
  }
  return colsWidth(cols) <= width ? cols : small ?? cols;
}
// The detail panel's width (detail.js): wider (its log lines read better) only where the whole pod table still fits
// beside it.
// A main area under PANEL_ALONE_BELOW px has no room for a list beside it (400 for the panel, 120 for names): the
// panel then stands alone, as wide as the area, so it is never cut at the right edge.
const PANEL_ALONE_BELOW = 520;
export const panelAlone = (mainW) => mainW !== null && mainW < PANEL_ALONE_BELOW;
export const panelWidth = (mainW) => (panelAlone(mainW) ? mainW : mainW !== null && mainW - 560 >= colsWidth(POD_COLS) ? 560 : 400);
export const podCols = (width) => fitCols(POD_COLS, POD_DROP, width, POD_SMALL_COLS);

function filterBar(page, t) {
  if (!page.podFilter) return null;
  return h_flex().id("k8s-filter").h(32).px(12).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
    .child(div().text_size(12).text_color(t.dim).child("Filtered:"))
    .child(h_flex().id("k8s-filter-clear").h(22).px(8).gap(6).items_center().rounded(6).bg(t.selected).cursor_pointer().text_size(12)
      .tooltip("Show every pod").on_click((_e, cx) => page.clearPodFilter(cx))
      .child(FILTER_NAMES[page.podFilter] ?? page.podFilter)
      .child(div().text_color(t.dim).child("×")));
}

export function podsTable(page, t) {
  const now = page.now();
  const open = page.selected != null && page.selectedKind === "pod";
  // The table's width: the page's main area (measured by main.js; before that the panel is taken to leave little).
  const cols = podCols(page.mainW === null ? (open ? 0 : null) : page.mainW - (open ? panelWidth(page.mainW) : 0));
  const rows = shownPods(page).map((p) => {
    const color = isBad(p.status) ? bad(t) : isProblem(p, page.prevRestarts.get(p.name)) ? WARN : null;
    return row(t, `k8s-pod-${p.name}`, cols, cols.map((c) => c.get(p, now)), color,
      { selected: open && p.name === page.selected, onClick: (cx) => page.run(cx, (cx) => page.openPod(p.name, cx)) });
  });
  return list(page, t, "pods", cols, rows, page.loaded.pods, page.rows.pods.length, filterBar(page, t), page.podScroll ?? null);
}

const DEPLOY_COLS = [
  { title: "NAME", flex: true, min: 200, get: (d) => d.name },
  { title: "READY", w: 64, right: true, get: (d) => `${d.ready}/${d.desired}` },
  { title: "UP-TO-DATE", w: 80, right: true, get: (d) => String(d.updated) },
  { title: "AVAILABLE", w: 76, right: true, get: (d) => String(d.available) },
  { title: "AGE", w: 56, right: true, get: (d, now) => age(d.created, now) },
];
// Beside its panel on a narrow page (the panel shows the rest).
const DEPLOY_SMALL_COLS = [{ title: "NAME", flex: true, min: 120, get: (d) => d.name }, DEPLOY_COLS[1]];
const DEPLOY_DROP = ["AGE", "AVAILABLE", "UP-TO-DATE"];

export function deploymentsTable(page, t) {
  const now = page.now();
  const open = page.selected != null && page.selectedKind === "deployment";
  const cols = fitCols(DEPLOY_COLS, DEPLOY_DROP, page.mainW === null ? (open ? 0 : null) : page.mainW - (open ? panelWidth(page.mainW) : 0), DEPLOY_SMALL_COLS);
  const rows = shownDeployments(page).map((d) => row(t, `k8s-deploy-${d.name}`, cols, cols.map((c) => c.get(d, now)), deploymentProblem(d) ? WARN : null,
    { selected: open && d.name === page.selected, onClick: (cx) => page.run(cx, (cx) => page.openDeployment(d.name, cx)) }));
  return list(page, t, "deployments", cols, rows, page.loaded.deployments, page.rows.deployments.length, null, page.depScroll ?? null);
}

const EVENT_COLS = [
  { title: "TYPE", w: 64, get: (e) => e.type },
  { title: "REASON", w: 130, get: (e) => e.reason },
  { title: "OBJECT", w: 200, get: (e) => e.object },
  { title: "MESSAGE", flex: true, min: 220, get: (e) => e.message.replace(/\s+/g, " ") },
  { title: "COUNT", w: 52, right: true, get: (e) => String(e.count) },
  { title: "LAST SEEN", w: 72, right: true, get: (e, now) => agoOf(e.lastSeen, now) },
];
const EVENT_MAX = 300;
const EVENT_DROP = ["TYPE", "COUNT"]; // a Warning's row is coloured; the message matters more than the count

export function eventsTable(page, t) {
  const now = page.now();
  const cols = fitCols(EVENT_COLS, EVENT_DROP, page.mainW);
  const all = shownEvents(page);
  // The page redraws every second while shown: a long list is cut (search narrows it).
  const rows = all.slice(0, EVENT_MAX).map((e, i) => row(t, `k8s-event-${i}`, cols, cols.map((c) => c.get(e, now)), e.type === "Warning" ? WARN : null));
  if (all.length > EVENT_MAX) {
    rows.push(div().id("k8s-events-more").flex_none().px(12).py(8).text_size(12).text_color(t.dim)
      .child(`Showing ${EVENT_MAX} of ${all.length} events; search by name to narrow them`));
  }
  return list(page, t, "events", cols, rows, page.loaded.events, page.rows.events.length);
}

// "3 · a.conf, b.conf, c.conf" (the cell truncates).
const keysText = (x) => (x.keys.length === 0 ? "0" : `${x.keys.length} · ${x.keys.join(", ")}`);
const CONFIG_COLS = [
  { title: "NAME", flex: true, min: 200, get: (x) => x.name },
  { title: "KEYS", flex: true, min: 160, get: keysText },
  { title: "AGE", w: 56, right: true, get: (x, now) => age(x.created, now) },
];
const SECRET_COLS = [CONFIG_COLS[0], { title: "TYPE", w: 190, get: (x) => x.type }, CONFIG_COLS[1], CONFIG_COLS[2]];
const CONFIG_SMALL_COLS = [{ title: "NAME", flex: true, min: 120, get: (x) => x.name }]; // beside its panel on a narrow page
const CONFIG_DROP = ["AGE", "TYPE", "KEYS"];

// One of the two lists. `kind`: "configmap" | "secret".
function configTable(page, t, kind, tab, all, shown, idOf, handle) {
  const now = page.now();
  const open = page.selected != null && page.selectedKind === kind;
  const cols = fitCols(all, CONFIG_DROP, page.mainW === null ? (open ? 0 : null) : page.mainW - (open ? panelWidth(page.mainW) : 0), CONFIG_SMALL_COLS);
  const rows = shown.map((x) => row(t, idOf(x.name), cols, cols.map((c) => c.get(x, now)), null,
    { selected: open && x.name === page.selected, onClick: (cx) => page.run(cx, (cx) => page.openConfig(kind, x.name, cx)) }));
  return list(page, t, tab, cols, rows, page.loaded[tab], page.rows[tab].length, null, handle ?? null);
}

export const configMapsTable = (page, t) => configTable(page, t, "configmap", "configmaps", CONFIG_COLS, shownConfigMaps(page), (n) => `k8s-cm-${n}`, page.cmScroll);
export const secretsTable = (page, t) => configTable(page, t, "secret", "secrets", SECRET_COLS, shownSecrets(page), (n) => `k8s-secret-${n}`, page.secretScroll);
