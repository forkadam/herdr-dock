// Editing one key of a config map or secret, in its panel, where that key's value was: the editor with Review and
// Cancel, then the review (what will change, where, and the diff) with Apply, Back to editing and Cancel. The review
// is the write's confirm: it names the key, the object, the namespace and the cluster. A secret's value is drawn in
// the editor and in the review's diff, nowhere else. `page` is the K8s view: valueEdit, editDiff(), mono,
// reviewEdit(cx), backToEdit(cx), cancelEdit(cx), applyEdit(cx), reloadEdit(cx), run(cx, f), button(...).
// The editor's state is made in an event handler or a spawned task, never in render.
import { div } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState } from "gpui-base";
import { foldDiff } from "../../shared/jira/diff.js";
import { VALUE_MAX_LINE } from "../../shared/k8s/config.js";
import { WARN, bad } from "./tables.js";

const EDITOR_H = 280;
const CONTEXT = 2; // the unchanged lines kept on each side of a change
const DIFF_ROWS = 400; // a longer diff is cut: the count above it still says how much changes
const green = (t) => t.ansi2 ?? "#46a758";
const red = (t) => t.ansi1 ?? "#e5484d";

export const makeValueEditor = (text) => EditorState.new({ value: text, soft_wrap: true, line_numbers: true, folding: false });

// The editor's text is emptied before it is let go: a secret's value doesn't stay in a state nobody draws.
export function releaseValueEditor(state) {
  try { state.set_value(""); } catch { /* already gone */ }
  state.release?.();
}

const isCut = (s) => s.length > VALUE_MAX_LINE;
const cutLine = (s) => (isCut(s) ? `${s.slice(0, VALUE_MAX_LINE - 1)}… ${s.length - (VALUE_MAX_LINE - 1)} more chars` : s);

// The folded line diff: added lines with "+", removed ones with "−" and struck through.
function diffRows(page, t, ops) {
  const folded = foldDiff(ops, CONTEXT);
  const shown = folded.slice(0, DIFF_ROWS);
  const row = (o) => {
    if (o.op === "skip") return div().flex_none().px(8).py(2).text_color(t.dim).child(`⋯ ${o.count} unchanged line${o.count === 1 ? "" : "s"}`);
    const add = o.op === "add", del = o.op === "del";
    return h_flex().flex_none().items_start().gap(6).px(8).min_h(18)
      .when(add, (el) => el.bg(`${green(t)}18`)).when(del, (el) => el.bg(`${red(t)}18`))
      .child(div().w(10).flex_none().text_color(add ? green(t) : del ? red(t) : t.dim).child(add ? "+" : del ? "−" : " "))
      .child(div().flex_1().min_w(0).whitespace_normal().text_color(add || del ? t.foreground : t.muted).when(del, (el) => el.line_through()).child(cutLine(o.text) || " "));
  };
  return v_flex().id("k8s-edit-diff").flex_none().py(4).rounded(6).border_1().border_color(t.border).bg(t.background).font_family(page.mono).text_size(11.5)
    .children(shown.map(row))
    .when(folded.length > shown.length, (el) => el.child(div().flex_none().px(8).py(2).text_color(t.dim).child(`… ${folded.length - shown.length} more rows not drawn`)))
    .when(shown.some((o) => (o.op === "add" || o.op === "del") && isCut(o.text)), (el) => el.child(div().id("k8s-edit-cut").flex_none().px(8).py(2).whitespace_normal().text_color(WARN).child("Long lines are cut; the change may be in the part not drawn")));
}

const errorLine = (t, e) => div().id("k8s-edit-error").flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(e.error.text);

// What stands in place of the edited key's value.
export function editBox(page, t) {
  const e = page.valueEdit;
  const idle = !e.applying && !e.loading;
  const cancel = page.button(t, "k8s-edit-cancel", "Cancel", (cx) => page.cancelEdit(cx), { enabled: idle, tip: "Forget the typed text" });
  const reload = () => page.button(t, "k8s-edit-reload", e.loading ? "Loading…" : "Reload", (cx) => page.run(cx, (cx) => page.reloadEdit(cx)),
    { enabled: idle, tip: "Read this key again; the typed text stays in the editor" });
  if (e.step === "edit") {
    return v_flex().id("k8s-edit").flex_none().gap(6)
      .child(Editor.new(e.state).h(EDITOR_H).w_full().rounded(6).border_1().border_color(t.border).bg(t.background).text_size(12))
      .when(e.error !== null, (el) => el.child(errorLine(t, e)))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(page.button(t, "k8s-edit-review", "Review", (cx) => page.reviewEdit(cx), { primary: true, enabled: idle, tip: "See what would change; nothing is written yet" }))
        .children(e.error !== null ? [reload()] : [])
        .child(cancel)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child("Nothing is written until Apply")));
  }
  const d = page.editDiff();
  const stale = e.error?.kind === "conflict";
  const what = !d.changed ? "No changes" : d.added + d.removed === 0 ? "Only line endings differ" : `+${d.added} −${d.removed} lines${d.endings ? ` · line endings change too (${d.endings})` : ""}`;
  return v_flex().id("k8s-edit-review-box").flex_none().p(10).gap(6).rounded(6).border_1().border_color(t.border).bg(t.hover)
    .child(div().flex_none().text_size(12.5).font_semibold().whitespace_normal().text_color(WARN).child(`Change ${e.key} in ${e.name}?`))
    .child(div().flex_none().text_size(12).whitespace_normal().text_color(t.dim).child(`Namespace ${e.namespace} · cluster ${e.clusterName}`))
    .child(div().flex_none().text_size(12).child(what))
    .when(d.changed, (el) => el.child(diffRows(page, t, d.ops)))
    .when(e.error !== null, (el) => el.child(errorLine(t, e)))
    .child(h_flex().flex_none().pt(2).gap(8).items_center()
      .child(page.button(t, "k8s-edit-apply", e.applying ? "Working…" : "Apply", (cx) => page.run(cx, (cx) => page.applyEdit(cx)),
        { primary: true, enabled: idle && d.changed && !stale, tip: stale ? "It changed on the cluster: Reload first" : "Write this one key to the cluster" }))
      .children(e.error !== null ? [reload()] : [])
      .child(page.button(t, "k8s-edit-back", "Back to editing", (cx) => page.backToEdit(cx), { enabled: idle }))
      .child(cancel));
}
