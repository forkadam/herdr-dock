// The Settings tab's Tabs section: the page's tabs in the order they stand (Today, your tabs, Mine, All) and, under
// the one being edited (`page.openView`, its index in the draft's `views`), its name, id, JQL with Test, grouping,
// buttons and severity block. Text fields are inputs from the pool (settings-inputs.js); everything else edits the
// draft through `page.edit`, which brings the pool in line, so a new button's or level's inputs exist before they draw.
// `page`: the Jira view (draft, openView, fieldInputs, jsonEditors, jsonErrors, jqlTests, button(), shapeButton(),
// edit(), problemsAt(), problemKeys(), testJql(), toggleJson(), applyJson()).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { COLOR_NAMES, colorOf } from "../../shared/jira/severity.js";
import {
  addView, builtinIndex, effectiveGroup, ensureBuiltin, getAt, insertAt, moveAt, moveOwnView, ownViews, removeAt, resetBuiltin, setAt, setGroup,
} from "../../shared/jira/settings-draft.js";
import { BUILTIN_TABS } from "../../shared/jira/views.js";
import { poolField, problemLines } from "./settings-general.js";
import { jsonBox } from "./settings-tab.js";

const WARN = "#d29922";
const BUILTINS = ["mine", "all"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// ---- the open view across edits ----

// `page.openView` while it names a view in the draft, else null (the draft was reverted or reloaded under it).
const openIndex = (page) => (Number.isInteger(page.openView) && isObj(getAt(page.draft, ["views", page.openView])) ? page.openView : null);

// The open view's index once views[gone] is removed: null when it was that one, one less when it came after.
const afterRemove = (open, gone) => (open == null || open < gone ? open : open === gone ? null : open - 1);

// The open view's index once your tabs move (moveOwnView's `from` / `to`, places among your tabs): the own tabs keep
// the slots of `views` they held, so the open one goes to the slot of its new place.
function afterMove(draft, open, from, to) {
  const own = ownViews(draft);
  const at = own.findIndex((o) => o.index === open);
  if (at < 0) return open;
  const order = own.map((_o, i) => i);
  order.splice(to, 0, order.splice(from, 1)[0]);
  return own[order.indexOf(at)].index;
}

function removeView(page, index, cx) {
  page.edit((d) => removeAt(d, ["views", index]), cx);
  page.openView = afterRemove(page.openView, index);
}

function moveView(page, from, to, cx) {
  page.openView = afterMove(page.draft, page.openView, from, to);
  page.edit((d) => moveOwnView(d, from, to), cx);
}

// Mine / All: Edit opens its override, made from the built-in when the file has none; Edit again closes it.
function editBuiltin(page, id, cx) {
  const at = builtinIndex(page.draft, id);
  if (at >= 0 && openIndex(page) === at) { page.openView = null; cx.notify(); return; }
  let index = at;
  page.edit((d) => { const r = ensureBuiltin(d, id); index = r.index; return r.draft; }, cx);
  page.openView = index;
}

function resetView(page, id, cx) {
  const at = builtinIndex(page.draft, id);
  if (at < 0) return;
  page.edit((d) => resetBuiltin(d, id), cx);
  page.openView = afterRemove(page.openView, at);
}

function toggleOpen(page, index, cx) {
  page.openView = openIndex(page) === index ? null : index;
  cx.notify();
}

// ---- small parts ----

const hint = (t, text) => div().text_size(11).text_color(t.dim).child(text);
const label = (t, text) => div().text_size(11.5).text_color(t.dim).child(text);

// A block's problems, every key under it ("views[2]", "views[2].buttons[0]", "views[2].severity"…).
const problemsUnder = (page, key) => page.problemKeys().some((k) => k === key || k.startsWith(`${key}.`));

// ▲ ▼ ✕ for a row: `up` / `down` / `remove` are what each does (null: that one is off, at an end of the list).
function rowControls(page, t, id, { up, down, remove }) {
  return h_flex().gap(4).flex_none()
    .child(page.shapeButton(t, `${id}-up`, "▲", up ?? (() => {}), { enabled: Boolean(up), tip: "Move up" }))
    .child(page.shapeButton(t, `${id}-down`, "▼", down ?? (() => {}), { enabled: Boolean(down), tip: "Move down" }))
    .child(page.shapeButton(t, `${id}-remove`, "✕", remove, { tip: "Remove" }));
}

// ▲ ▼ ✕ for item `j` of the list at `listPath` (buttons, levels).
const itemControls = (page, t, id, listPath, j, count) => rowControls(page, t, id, {
  up: j > 0 ? (cx) => page.edit((d) => moveAt(d, listPath, j, j - 1), cx) : null,
  down: j < count - 1 ? (cx) => page.edit((d) => moveAt(d, listPath, j, j + 1), cx) : null,
  remove: (cx) => page.edit((d) => removeAt(d, [...listPath, j]), cx),
});

// A choice among a few (group): the picked one raised; `off` ones dim, with why.
function choice(page, t, id, text, { picked, off, offTip, onPick, readOnly }) {
  const live = !readOnly && !off;
  return h_flex().id(id).h(26).px(10).items_center().rounded(6).text_size(12)
    .when(live, (el) => el.cursor_pointer().on_click((_e, cx) => onPick(cx)))
    .when(picked, (el) => el.bg(t.raised ?? t.selected).border_1().border_color(t.border).text_color(t.foreground))
    .when(!picked, (el) => el.text_color(off ? t.dim : t.muted).when(live, (e) => e.hover((st) => st.bg(t.hover))))
    .when(Boolean(off && offTip), (el) => el.tooltip(offTip))
    .child(text);
}

// The colour swatches for the item at `path` (its `color`): the palette by name and, with `withDefault`, one that
// clears it (the theme's accent). The hex field beside them takes any #rrggbb.
function swatches(page, t, id, path, { withDefault = false, readOnly }) {
  const current = String(getAt(page.draft, [...path, "color"]) ?? "").trim().toLowerCase();
  const swatch = (name) => {
    const c = name ? colorOf(name) : null;
    const ink = c ? (c.theme ? t[c.theme] ?? t.accent : c.hex) : t.accent;
    const picked = name ? current === name : current === "";
    return div().id(`${id}-color-${name ?? "default"}`).size(18).flex_none().rounded_full().bg(ink).border_2()
      .border_color(picked ? t.foreground : t.background)
      .when(!readOnly, (el) => el.cursor_pointer().on_click((_e, cx) => page.edit((d) => setAt(d, [...path, "color"], name ?? ""), cx)))
      .tooltip(name ?? "Default: the theme's accent");
  };
  return h_flex().gap(6).items_center().flex_none().children([...(withDefault ? [null] : []), ...COLOR_NAMES].map(swatch));
}

// A block in JSON mode (pathKey `key`, at `path`): its box, Apply's error under it, Apply and Cancel.
function jsonEditing(page, t, id, key, path) {
  const error = page.jsonErrors.get(key);
  return v_flex().gap(6)
    .child(jsonBox(page.jsonEditors.get(key), t))
    .when(Boolean(error), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(error)))
    .child(h_flex().gap(8)
      .child(page.button(t, `${id}-json-apply`, "Apply", (cx) => page.applyJson(key, path, cx), { primary: true }))
      .child(page.button(t, `${id}-json-cancel`, "Cancel", (cx) => page.toggleJson(key, path, cx), { tip: "Close the box; the fields stay as they were" })));
}

// ---- one view ----

// The view's JQL test: Test, and what it found.
function jqlTest(page, t, i, readOnly) {
  const jql = String(getAt(page.draft, ["views", i, "jql"]) ?? "").trim();
  const r = jql ? page.jqlTests.get(jql) : undefined;
  const said = r === "testing" ? { text: "Testing…", color: t.dim }
    : r?.problem ? { text: r.problem, color: t.blocked }
      : r ? { text: `${r.count} issue${r.count === 1 ? "" : "s"}`, color: t.foreground } : null;
  return h_flex().gap(8).items_center()
    .child(page.button(t, `jira-set-view-${i}-test`, "Test", (cx) => page.testJql(i, cx), { enabled: !readOnly && jql !== "", tip: "Run this JQL against Jira and count what it finds" }))
    .when(Boolean(said), (el) => el.child(div().flex_1().min_w(0).text_size(12).text_color(said.color).child(said.text)));
}

function groupField(page, t, i, view, readOnly) {
  const g = effectiveGroup(view);
  const pick = (value) => (cx) => page.edit((d) => setGroup(d, i, value), cx);
  const one = (value, text, off = false) => choice(page, t, `jira-set-view-${i}-group-${value}`, text,
    { picked: g === value, off, offTip: "Add a severity block first", onPick: pick(value), readOnly });
  return v_flex().gap(5)
    .child(label(t, "Group"))
    .child(h_flex().gap(4).p(2).rounded(8).bg(t.background).border_1().border_color(t.border).w_full().max_w(320)
      .child(one("none", "None")).child(one("type", "Type")).child(one("severity", "Severity", !isObj(view.severity))))
    .children(problemLines(page, [`views[${i}].group`]));
}

function buttonsField(page, t, i, readOnly) {
  const list = getAt(page.draft, ["views", i, "buttons"]);
  const rows = Array.isArray(list) ? list : [];
  const listPath = ["views", i, "buttons"];
  const row = (_b, j) => {
    const key = `views[${i}].buttons[${j}]`;
    const id = `jira-set-view-${i}-button-${j}`;
    return v_flex().gap(8).p(10).rounded(8).border_1().border_color(t.border)
      .child(h_flex().gap(8).items_start()
        .child(v_flex().w(160).flex_none().child(poolField(page, t, `${key}.label`, "Label", null, readOnly)))
        .child(v_flex().flex_1().min_w(0).child(poolField(page, t, `${key}.task`, "Task", null, readOnly)))
        .when(!readOnly, (el) => el.child(itemControls(page, t, id, listPath, j, rows.length))))
      .child(h_flex().gap(10).items_end()
        .child(v_flex().gap(5).child(label(t, "Colour")).child(h_flex().h(34).items_center().child(swatches(page, t, id, [...listPath, j], { withDefault: true, readOnly }))))
        .child(v_flex().w(140).flex_none().child(poolField(page, t, `${key}.color`, "or #rrggbb", null, readOnly))))
      .children(problemLines(page, [key]));
  };
  return v_flex().gap(8)
    .child(label(t, "Buttons"))
    .child(hint(t, "In the tab's header. Each opens a Claude tab with its task as the first message; {key} {summary} {url} work there."))
    .children(rows.map(row))
    .when(!readOnly, (el) => el.child(h_flex().child(page.shapeButton(t, `jira-set-view-${i}-button-add`, "+ Add button",
      (cx) => page.edit((d) => insertAt(d, listPath, { label: "", task: "" }), cx)))))
    .children(problemLines(page, [`views[${i}].buttons`]));
}

// One severity level: its Jira values and label, colour, Attention, ▲ ▼ ✕.
function levelRow(page, t, i, l, count, readOnly) {
  const listPath = ["views", i, "severity", "levels"];
  const key = `views[${i}].severity.levels[${l}]`;
  const id = `jira-set-view-${i}-sev-level-${l}`;
  const attention = getAt(page.draft, [...listPath, l, "attention"]) === true;
  const toggle = h_flex().id(`${id}-attention`).h(34).px(8).gap(6).items_center().rounded(6).text_size(12)
    .text_color(attention ? t.foreground : t.muted)
    .when(!readOnly, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => page.edit((d) => setAt(d, [...listPath, l, "attention"], attention ? undefined : true), cx)))
    .tooltip("Tickets at this level need attention now: the tab counts them")
    .child(attention ? "☑ Attention" : "☐ Attention");
  return v_flex().gap(8).p(10).rounded(8).border_1().border_color(t.border)
    .child(h_flex().gap(8).items_start()
      .child(v_flex().flex_1().min_w(0).child(poolField(page, t, `${key}.values`, "Jira values", "Comma-separated, as Jira shows them", readOnly)))
      .child(v_flex().w(160).flex_none().child(poolField(page, t, `${key}.label`, "Label", null, readOnly)))
      .when(!readOnly, (el) => el.child(itemControls(page, t, id, listPath, l, count))))
    .child(h_flex().gap(10).items_end()
      .child(v_flex().gap(5).child(label(t, "Colour")).child(h_flex().h(34).items_center().child(swatches(page, t, id, [...listPath, l], { readOnly }))))
      .child(v_flex().w(140).flex_none().child(poolField(page, t, `${key}.color`, "or #rrggbb", null, readOnly)))
      .child(toggle));
}

function severityField(page, t, i, readOnly) {
  const path = ["views", i, "severity"];
  const key = `views[${i}].severity`;
  const id = `jira-set-view-${i}-sev`;
  const sev = getAt(page.draft, path);
  const head = label(t, "Severity");
  const about = hint(t, "Rates each ticket by one Jira field and colours it; the levels go worst first.");
  if (!isObj(sev)) {
    return v_flex().gap(8).child(head).child(about).children(problemLines(page, [key]))
      .when(!readOnly, (el) => el.child(h_flex().child(page.shapeButton(t, `${id}-add`, "Add severity",
        (cx) => page.edit((d) => setAt(d, path, { field: "", levels: [{ values: [], label: "", color: "red" }] }), cx)))));
  }
  // Without its block, a group of "severity" is a problem and "none" is what no group gives: both go with it.
  const removeSeverity = (cx) => page.edit((d) => {
    const next = removeAt(d, path);
    const g = getAt(next, ["views", i, "group"]);
    return g === "severity" || g === "none" ? setAt(next, ["views", i, "group"], undefined) : next;
  }, cx);
  const levels = Array.isArray(sev.levels) ? sev.levels : [];
  const jsonOpen = page.jsonEditors.has(key);
  return v_flex().gap(10).p(12).rounded(8).border_1().border_color(t.border)
    .child(h_flex().gap(8).items_center()
      .child(div().flex_1().child(head))
      .when(!readOnly && !jsonOpen, (el) => el.child(page.shapeButton(t, `${id}-json`, "Edit as JSON", (cx) => page.toggleJson(key, path, cx))))
      .when(!readOnly, (el) => el.child(page.shapeButton(t, `${id}-remove`, "Remove severity", removeSeverity))))
    .child(about)
    .children(problemLines(page, [key]))
    .when(jsonOpen, (el) => el.child(jsonEditing(page, t, id, key, path)))
    .when(!jsonOpen, (el) => el
      .child(poolField(page, t, `${key}.field`, "Field id", "The Jira field that rates a ticket, e.g. customfield_10000", readOnly))
      .child(poolField(page, t, `${key}.unrated`, "Unrated label", "For tickets at no level. Empty: No severity", readOnly))
      .child(label(t, "Levels"))
      .children(levels.map((_l, l) => levelRow(page, t, i, l, levels.length, readOnly)))
      .when(!readOnly, (e) => e.child(h_flex().child(page.shapeButton(t, `${id}-level-add`, "+ Add level",
        (cx) => page.edit((d) => insertAt(d, [...path, "levels"], { values: [], label: "", color: "red" }), cx))))));
}

// The open view's fields, or its JSON box. `builtin`: Mine / All's override, whose id stays as it is.
function viewEditor(page, t, i, { builtin, readOnly }) {
  const key = `views[${i}]`;
  const path = ["views", i];
  const view = getAt(page.draft, path);
  const id = `jira-set-view-${i}`;
  const jsonOpen = page.jsonEditors.has(key);
  return v_flex().gap(14).p(12).rounded(8).border_1().border_color(t.border).bg(t.background)
    .children(problemLines(page, [key]))
    .when(jsonOpen, (el) => el.child(jsonEditing(page, t, id, key, path)))
    .when(!jsonOpen, (el) => el
      .when(!readOnly, (e) => e.child(h_flex().justify_end().child(page.shapeButton(t, `${id}-json`, "Edit as JSON", (cx) => page.toggleJson(key, path, cx)))))
      .child(poolField(page, t, `${key}.name`, "Name", null, readOnly))
      .when(!builtin, (e) => e.child(poolField(page, t, `${key}.id`, "Id", "Changing it resets this tab's remembered list/board choice.", readOnly)))
      .child(v_flex().gap(6).child(poolField(page, t, `${key}.jql`, "JQL", null, readOnly)).child(jqlTest(page, t, i, readOnly)))
      .child(groupField(page, t, i, view, readOnly))
      .child(buttonsField(page, t, i, readOnly))
      .child(severityField(page, t, i, readOnly)));
}

// ---- the list ----

// A tab's row: its name, a note, its controls; the editor under it when it's the open one, else a line when the
// tab has problems (Save is off, and they show once it's opened).
function row(page, t, { name, note, controls, open, problemKey, editor }) {
  return v_flex().gap(6)
    .child(h_flex().min_h(40).px(10).py(6).gap(8).items_center().rounded(8).border_1().border_color(open ? t.foreground : t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(12.8).child(name))
      .when(Boolean(note), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(note)))
      .when(Boolean(controls), (el) => el.child(controls)))
    .when(!open && Boolean(problemKey) && problemsUnder(page, problemKey), (el) => el.child(div().px(10).text_size(11.5).text_color(WARN).child("Has problems: open it to see them")))
    .when(open, (el) => el.child(editor()));
}

// `readOnly` (the settings file isn't valid JSON): the tabs and the open one's fields are drawn as text, with no
// click handlers.
export function viewsSection(page, t, { readOnly = false } = {}) {
  const d = page.draft;
  const open = openIndex(page);
  const own = ownViews(d);
  const openLabel = (index) => (open === index ? "Close" : "Edit");

  const today = row(page, t, { name: "Today", note: "Its options are in General" });
  const ownRow = ({ index, view }, p) => row(page, t, {
    name: String(view?.name ?? "").trim() || "Unnamed tab",
    note: String(view?.id ?? ""),
    open: open === index,
    problemKey: `views[${index}]`,
    controls: readOnly ? null : h_flex().gap(4)
      .child(page.shapeButton(t, `jira-set-view-${index}-edit`, openLabel(index), (cx) => toggleOpen(page, index, cx)))
      .child(rowControls(page, t, `jira-set-view-${index}`, {
        up: p > 0 ? (cx) => moveView(page, p, p - 1, cx) : null,
        down: p < own.length - 1 ? (cx) => moveView(page, p, p + 1, cx) : null,
        remove: (cx) => removeView(page, index, cx),
      })),
    editor: () => viewEditor(page, t, index, { builtin: false, readOnly }),
  });
  const builtinRow = (id) => {
    const at = builtinIndex(d, id);
    const override = at >= 0 ? getAt(d, ["views", at]) : null;
    return row(page, t, {
      name: String(override?.name ?? "").trim() || BUILTIN_TABS[id].name,
      note: override ? "Built in, changed" : "Built in",
      open: at >= 0 && open === at,
      problemKey: at >= 0 ? `views[${at}]` : null,
      controls: readOnly ? null : h_flex().gap(4)
        .child(page.shapeButton(t, `jira-set-builtin-${id}-edit`, at >= 0 ? openLabel(at) : "Edit", (cx) => editBuiltin(page, id, cx)))
        .when(at >= 0, (el) => el.child(page.shapeButton(t, `jira-set-builtin-${id}-reset`, "Reset", (cx) => resetView(page, id, cx), { tip: "Back to the built-in tab" }))),
      editor: () => viewEditor(page, t, at, { builtin: true, readOnly }),
    });
  };

  return v_flex().gap(8)
    .child(hint(t, "Left to right as on the page. Your tabs go between Today and Mine; Mine and All change only once you edit them."))
    .child(today)
    .children(own.map(ownRow))
    .children(BUILTINS.map(builtinRow))
    .when(!readOnly, (el) => el.child(h_flex().child(page.shapeButton(t, "jira-set-view-add", "+ Add tab", (cx) => {
      let index = null;
      page.edit((draft) => { const r = addView(draft); index = r.index; return r.draft; }, cx);
      page.openView = index;
    }))));
}
