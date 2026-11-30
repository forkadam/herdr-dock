// The Settings tab's Start/Finish and Projects sections. Rules live in the draft's `value.actions`, project rows in
// `draft.projects` (key + folder); text fields are inputs from the pool by key, everything else edits the draft through
// `page.edit`. `page`: the Jira view (draft, fieldInputs, jsonEditors, jsonErrors, button(), shapeButton(), edit(),
// problemsAt(), toggleJson(), applyJson()). The JSON-box lock (page.shapeButton) covers the shape buttons here too.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { addProject, getAt, insertAt, moveAt, removeAt, removeProject, setAt } from "../../shared/jira/settings-draft.js";
import { START_HINT, poolField, problemLines } from "./settings-general.js";
import { jsonBox } from "./settings-tab.js";

const label = (t, text) => div().text_size(11.5).text_color(t.dim).child(text);

// ---- Start/Finish ----

// Sub-task: any (no key), yes (true) or no (false), as three choices.
function subtaskField(page, t, i, readOnly) {
  const now = getAt(page.draft, ["actions", i, "subtask"]);
  const picked = now === true ? "yes" : now === false ? "no" : "any";
  const pick = (id, text, value) => h_flex().id(`jira-set-rule-${i}-subtask-${id}`).h(26).px(10).items_center().rounded(6).text_size(12)
    .when(!readOnly, (el) => el.cursor_pointer().on_click((_e, cx) => page.edit((d) => setAt(d, ["actions", i, "subtask"], value), cx)))
    .when(picked === id, (el) => el.bg(t.raised ?? t.selected).border_1().border_color(t.border).text_color(t.foreground))
    .when(picked !== id, (el) => el.text_color(t.muted).when(!readOnly, (e) => e.hover((st) => st.bg(t.hover))))
    .child(text);
  return v_flex().gap(5)
    .child(label(t, "Sub-task"))
    .child(h_flex().gap(4).p(2).rounded(8).bg(t.background).border_1().border_color(t.border).max_w(240)
      .child(pick("any", "Any", null)).child(pick("yes", "Yes", true)).child(pick("no", "No", false)));
}

function ruleRow(page, t, i, count, readOnly) {
  const key = `actions[${i}]`;
  const path = ["actions", i];
  const id = `jira-set-rule-${i}`;
  const jsonOpen = page.jsonEditors.has(key);
  const error = page.jsonErrors.get(key);
  const move = (to) => (cx) => page.edit((d) => moveAt(d, ["actions"], i, to), cx);
  const controls = h_flex().gap(4).flex_none()
    .child(page.shapeButton(t, `${id}-up`, "▲", i > 0 ? move(i - 1) : () => {}, { enabled: i > 0, tip: "Move up" }))
    .child(page.shapeButton(t, `${id}-down`, "▼", i < count - 1 ? move(i + 1) : () => {}, { enabled: i < count - 1, tip: "Move down" }))
    .child(page.shapeButton(t, `${id}-remove`, "✕", (cx) => page.edit((d) => removeAt(d, path), cx), { tip: "Remove" }));
  return v_flex().gap(10).p(12).rounded(8).border_1().border_color(t.border)
    .child(h_flex().gap(8).items_center()
      .child(div().flex_1().text_size(12.5).font_semibold().child(`Rule ${i + 1}`))
      .when(!readOnly && !jsonOpen, (el) => el.child(page.shapeButton(t, `${id}-json`, "Edit as JSON", (cx) => page.toggleJson(key, path, cx))))
      .when(!readOnly, (el) => el.child(controls)))
    .children(problemLines(page, [key]))
    .when(jsonOpen, (el) => el.child(v_flex().gap(6)
      .child(jsonBox(page.jsonEditors.get(key), t, { h: 200 }))
      .when(Boolean(error), (e) => e.child(div().text_size(11.5).text_color(t.blocked).child(error)))
      .child(h_flex().gap(8)
        .child(page.button(t, `${id}-json-apply`, "Apply", (cx) => page.applyJson(key, path, cx), { primary: true }))
        .child(page.button(t, `${id}-json-cancel`, "Cancel", (cx) => page.toggleJson(key, path, cx), { tip: "Close the box; the fields stay as they were" })))))
    .when(!jsonOpen, (el) => el
      .child(h_flex().gap(8).items_start()
        .child(v_flex().w(140).flex_none().child(poolField(page, t, `${key}.project`, "Project", null, readOnly)))
        .child(v_flex().w(140).flex_none().child(poolField(page, t, `${key}.type`, "Type", null, readOnly)))
        .child(v_flex().flex_1().min_w(0).child(poolField(page, t, `${key}.parentType`, "Parent types", "comma-separated", readOnly))))
      .child(subtaskField(page, t, i, readOnly))
      .child(poolField(page, t, `${key}.start`, "Start message", START_HINT, readOnly))
      .child(poolField(page, t, `${key}.finish`, "Finish message", null, readOnly)));
}

// `readOnly` (the settings file isn't valid JSON): drawn as text, with no click handlers.
export function rulesSection(page, t, { readOnly = false } = {}) {
  const list = getAt(page.draft, ["actions"]);
  const rules = Array.isArray(list) ? list : [];
  return v_flex().gap(12)
    .child(div().text_size(12.5).text_color(t.muted).child("The first rule that matches a ticket wins; a rule gives Start, Finish or both."))
    .children(rules.map((_r, i) => ruleRow(page, t, i, rules.length, readOnly)))
    .when(!readOnly, (el) => el.child(h_flex().child(page.shapeButton(t, "jira-set-rule-add", "+ Add rule", (cx) => page.edit((d) => insertAt(d, ["actions"], {}), cx)))));
}

// ---- Projects ----

function projectRow(page, t, i, readOnly) {
  const key = `projects[${i}]`;
  return v_flex().gap(4)
    .child(h_flex().gap(8).items_start()
      .child(v_flex().w(160).flex_none().child(poolField(page, t, `#projects[${i}].key`, "Project key", null, readOnly)))
      .child(v_flex().flex_1().min_w(0).child(poolField(page, t, `#projects[${i}].folder`, "Folder", null, readOnly)))
      .when(!readOnly, (el) => el.child(div().pt(20).child(page.shapeButton(t, `jira-set-project-${i}-remove`, "✕", (cx) => page.edit((d) => removeProject(d, i), cx), { tip: "Remove" })))))
    .children(problemLines(page, [key]));
}

export function projectsSection(page, t, { readOnly = false } = {}) {
  return v_flex().gap(12)
    .child(div().text_size(12.5).text_color(t.muted).child("Start work opens tickets of this project in that folder; ~ works."))
    .children(page.draft.projects.map((_r, i) => projectRow(page, t, i, readOnly)))
    .when(!readOnly, (el) => el.child(h_flex().child(page.shapeButton(t, "jira-set-project-add", "+ Add project", (cx) => page.edit((d) => addProject(d), cx)))));
}
