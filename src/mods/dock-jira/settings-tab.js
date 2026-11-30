// The Jira page's Settings tab: a list of sections on the left, the shown section's body, a bar when the settings
// file changed under unsaved edits, and Save / Revert at the bottom. Everything edits `page.draft`
// (src/shared/jira/settings-draft.js) until Save. `page` is the Jira view: draft, settingsSection, conflict,
// jsonEditors, formError, formBusy, tokenInput, problemsAt(key), problemKeys(), saveDraft(cx), revertDraft(cx), button(), shapeButton(), fileNote().
import { div } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState } from "gpui-base";
import { canSave } from "../../shared/jira/settings-draft.js";
import { connectionSection, generalSection } from "./settings-general.js";
import { projectsSection, rulesSection } from "./settings-rules.js";
import { viewsSection } from "./settings-views.js";

const WARN = "#d29922";

export const SECTIONS = [
  { id: "connection", label: "Connection" },
  { id: "general", label: "General" },
  { id: "tabs", label: "Tabs" },
  { id: "rules", label: "Start/Finish" },
  { id: "projects", label: "Projects" },
];

// The section that draws a problem placed at `key` (a draftProblems key): its item in the section list is marked.
// General draws the problems no other section can ("views" that isn't a list, "" ...).
export function sectionOf(key) {
  if (/^(baseUrl|caFile|transport)$/.test(key)) return "connection";
  if (key.startsWith("views[")) return "tabs";
  if (key.startsWith("actions[")) return "rules";
  if (key.startsWith("projects[")) return "projects";
  return "general";
}

// Every JSON text box's state is made here (the broken file's, and later a block's "Edit as JSON"), so the widget
// behind them can change in one place. Like InputState.new, only in init or an event handler.
export const makeJsonState = (text) => EditorState.new({ language: "json", value: text });

export const jsonBox = (state, t, { h = 260 } = {}) =>
  Editor.new(state).h(h).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12.5);

// The shown section's body: `first` on the first-run screen, `readOnly` while the file isn't valid JSON (only the token
// field and Disconnect stay live).
function sectionBody(page, t, section, { first, readOnly }) {
  if (!page.draft) return div();
  if (section === "connection") return connectionSection(page, t, { first, readOnly });
  if (section === "general") return generalSection(page, t, { readOnly });
  if (section === "tabs") return viewsSection(page, t, { readOnly });
  if (section === "rules") return rulesSection(page, t, { readOnly });
  if (section === "projects") return projectsSection(page, t, { readOnly });
  return div();
}

// The settings file isn't valid JSON: why, and its text to fix here (Save writes it back once it parses).
function brokenBox(page, t) {
  const box = page.jsonEditors.get("#file");
  return v_flex().gap(6)
    .child(div().text_size(12.5).text_color(t.blocked).child(`The settings file isn't valid JSON: ${page.draft.broken.error}`))
    .child(div().text_size(11.5).text_color(t.dim).child("Fix it here and Save. The other settings can't be changed until it's fixed; the token can."))
    .when(Boolean(box), (el) => el.child(jsonBox(box, t)));
}

function conflictBar(page, t) {
  return h_flex().id("jira-conflict").flex_none().px(16).py(8).gap(8).items_center().border_b(1).border_color(WARN)
    .child(div().flex_1().min_w(0).text_size(12.5).text_color(WARN).child("The settings file changed outside the form."))
    .child(page.button(t, "jira-conflict-load", "Load file", (cx) => page.revertDraft(cx), { tip: "Drop your unsaved changes and show the file" }))
    .child(page.button(t, "jira-conflict-keep", "Keep editing", (cx) => { page.conflict = false; cx.notify(); }, { tip: "Saving over the changed file is refused until you load it" }));
}

function saveBar(page, t, first) {
  const d = page.draft;
  const typed = page.tokenInput.value().trim() !== "";
  const saveable = Boolean(d) && (Boolean(d.broken) || canSave(d) || typed) && !page.formBusy;
  const label = first ? (page.formBusy ? "Connecting…" : "Connect") : page.formBusy ? "Saving…" : "Save";
  // Save is off because of problems, maybe in a section not shown: the marks in the section list say where.
  const held = !first && !saveable && Boolean(d) && !d.broken && d.dirty && page.problemKeys().length > 0;
  return h_flex().flex_none().min_h(52).px(16).py(10).gap(8).items_center().border_t(1).border_color(t.border)
    // Off while a block's JSON box is open (its text isn't in the draft yet).
    .child(page.shapeButton(t, "jira-save", label, (cx) => page.saveDraft(cx), { primary: true, enabled: saveable }))
    .when(!first, (el) => el.child(page.button(t, "jira-revert", "Revert", (cx) => page.revertDraft(cx), { enabled: Boolean(d?.dirty) && !page.formBusy })))
    .when(Boolean(page.formError), (el) => el.child(div().flex_1().min_w(0).text_size(12.5).text_color(t.blocked).child(page.formError)))
    .when(!page.formError && held, (el) => el.child(div().flex_1().min_w(0).text_size(12.5).text_color(WARN).child("Fix the problems marked in the sections first")));
}

// `first`: the first-run screen, Connection only, titled "Connect Jira", with no section list.
export function settingsTab(page, t, { first = false } = {}) {
  const d = page.draft;
  const section = first ? "connection" : page.settingsSection;
  const keys = page.problemKeys();
  const marked = new Set(keys.map(sectionOf));
  // Marked when the section has a problem: Save can be off for one in a section not shown.
  const item = (s) => h_flex().id(`jira-settings-section-${s.id}`).h(28).px(10).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
    .when(s.id === section, (el) => el.bg(t.raised ?? t.selected).text_color(t.foreground))
    .when(s.id !== section, (el) => el.text_color(t.muted).hover((st) => st.bg(t.hover)))
    .on_click((_e, cx) => { page.settingsSection = s.id; cx.notify(); })
    .child(s.label)
    .when(marked.has(s.id), (el) => el.child(div().ml(6).text_color(WARN).child("•")));
  // The first-run screen shows Connection only: the other sections' problems are listed at the top instead, with the
  // key they belong to, so Connect is never refused with nothing shown.
  const elsewhere = first ? keys.filter((k) => k !== "" && sectionOf(k) !== "connection").flatMap((k) => page.problemsAt(k).map((p) => `${k}: ${p}`)) : [];
  const title = first ? "Connect Jira" : SECTIONS.find((s) => s.id === section)?.label ?? "";
  const body = v_flex().id("jira-settings").flex_1().min_w(0).min_h(0).overflow_y_scrollbar().py(24).px(24)
    .child(v_flex().w_full().max_w(640).gap(16)
      .child(div().text_size(18).font_semibold().child(title))
      .when(Boolean(d?.broken), (el) => el.child(brokenBox(page, t)))
      // Problems no field can show.
      .children([...page.problemsAt(""), ...elsewhere].map((p) => div().text_size(11.5).text_color(WARN).child(p)))
      .child(sectionBody(page, t, section, { first, readOnly: Boolean(d?.broken) }))
      .child(page.fileNote(t)));
  return v_flex().flex_1().min_h(0)
    .when(page.conflict, (el) => el.child(conflictBar(page, t)))
    .child(div().flex().flex_row().flex_1().min_h(0)
      .when(!first, (el) => el.child(v_flex().w(168).flex_none().p(12).gap(2).border_r(1).border_color(t.border).children(SECTIONS.map(item))))
      .child(body))
    .child(saveBar(page, t, first));
}
