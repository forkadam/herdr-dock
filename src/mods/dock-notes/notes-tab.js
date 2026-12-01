// The Notes page's Notes tab: on the left the capture box and the notes, newest first (title, when, a me / agent · repo
// tag); on the right the open note with Edit / Preview, Open in Obsidian, Delete (an inline confirm), the conflict bar,
// and the editor or the Markdown preview. `page` is the Notes view: resolved, notes, listing, selected, note, editor,
// mode, previewText, conflict, confirmDelete, noteMessage, saveError, captureMessage, captureInput, vaults, writing,
// run(cx, f), openNote, setMode, keepMine, useTheirs, deleteNote, openInObsidian, showTab, button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Editor, EditorState, TextView } from "gpui-base";
import { parseNote } from "../../shared/notes/note.js";

const WARN = "#d29922";
const MAX_ROWS = 500;

// The note editor is made and drawn only here, so the widget behind it can change in one place. Like InputState.new,
// makeNoteEditor runs only in init, an event handler or a spawned task, never in render.
export const makeNoteEditor = (text) =>
  EditorState.new({ language: "markdown", value: text, soft_wrap: true, line_numbers: false, folding: false });

export const noteEditorElement = (state, t) =>
  Editor.new(state).flex_1().min_h(0).w_full().bg(t.background).text_size(13);

// "me", "agent · <repo>", "agent", or null for a note with no header.
export function noteTag(row) {
  if (row.source === "me") return "me";
  if (row.source === "agent") return row.repo ? `agent · ${row.repo}` : "agent";
  return null;
}

// The header as one line: "agent · herdr-dock · main · 2026-12-01T14:02".
function sourceLine(header) {
  return [header.source, header.repo, header.branch, header.created].filter((x) => typeof x === "string" && x !== "").join(" · ");
}

const dim = (t, text) => div().text_size(12.5).text_color(t.dim).child(text);

function noteRow(page, t, row, i) {
  const on = page.selected === row.name;
  const tag = noteTag(row);
  return v_flex().id(`notes-row-${i}`).flex_none().px(10).py(7).gap(3).rounded(7).cursor_pointer()
    .when(on, (el) => el.bg(t.raised ?? t.selected))
    .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => page.run(cx, (cx) => page.openNote(row.name, cx)))
    .child(div().text_size(12.8).truncate().child(row.title))
    .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
      .child(div().flex_none().child(row.when))
      .when(Boolean(tag), (el) => el.child(div().min_w(0).truncate().px(5).rounded(4).border_1().border_color(t.border).child(tag))));
}

// Why there is no list: no folder chosen, the folder missing, or the listing failed.
function listProblem(page, t) {
  const r = page.resolved;
  const text = !r.ok ? r.problem
    : page.listing?.missing ? `Folder not found: ${r.notesDir}`
    : page.listing ? `Couldn't list the notes: ${page.listing.error ?? "unknown error"}` : null;
  if (!text) return null;
  return v_flex().p(10).gap(8)
    .child(div().text_size(12.5).text_color(WARN).child(text))
    .child(h_flex().child(page.button(t, "notes-go-settings", "Settings", (cx) => page.showTab("settings", cx))));
}

function listColumn(page, t) {
  const problem = listProblem(page, t);
  const rows = page.notes.slice(0, MAX_ROWS);
  return v_flex().id("notes-list-column").w(280).flex_none().min_h(0).border_r(1).border_color(t.border)
    .child(v_flex().flex_none().p(10).gap(4).border_b(1).border_color(t.border)
      .child(Input.new(page.captureInput).h(32).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground))
      .when(Boolean(page.captureMessage), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(page.captureMessage))))
    .child(v_flex().id("notes-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(2)
      .when(Boolean(problem), (el) => el.child(problem))
      .when(!problem && page.notes.length === 0, (el) => el.child(div().p(10).child(dim(t, "No notes yet. Type a title above and press Enter."))))
      .children(rows.map((row, i) => noteRow(page, t, row, i)))
      .when(page.notes.length > MAX_ROWS, (el) => el.child(div().p(10).child(dim(t, `${page.notes.length - MAX_ROWS} older notes not shown; Obsidian has them all.`)))));
}

function modeButton(page, t, mode, label) {
  const on = page.mode === mode;
  return h_flex().id(`notes-mode-${mode}`).h(26).px(10).items_center().rounded(6).text_size(12.5).cursor_pointer()
    .when(on, (el) => el.bg(t.raised ?? t.selected).text_color(t.foreground))
    .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => page.setMode(mode, cx))
    .child(label);
}

function toolbar(page, t) {
  const note = page.note;
  const title = (page.notes.find((n) => n.name === page.selected)?.title) ?? page.selected.replace(/\.md$/i, "");
  return h_flex().flex_none().h(44).px(14).gap(8).items_center().border_b(1).border_color(t.border)
    .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(title))
    .when(Boolean(page.writing), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child("Saving…")))
    .when(Boolean(note && !note.tooBig && !note.readOnly), (el) => el.child(h_flex().flex_none().gap(2).p(2).rounded(8).border_1().border_color(t.border)
      .child(modeButton(page, t, "edit", "Edit"))
      .child(modeButton(page, t, "preview", "Preview"))))
    .when(Boolean(note) && page.vaults.length > 0, (el) => el.child(page.button(t, "notes-open-obsidian", "Open in Obsidian", (cx) => page.run(cx, (cx) => page.openInObsidian(cx)))))
    .when(Boolean(note), (el) => el.child(page.button(t, "notes-delete", "Delete", (cx) => { page.confirmDelete = true; cx.notify(); })));
}

function bar(t, id, text, buttons) {
  return h_flex().id(id).flex_none().px(14).py(8).gap(8).items_center().border_b(1).border_color(WARN)
    .child(div().flex_1().min_w(0).text_size(12.5).text_color(WARN).child(text))
    .children(buttons);
}

function deleteBar(page, t) {
  return bar(t, "notes-delete-bar", "Move to the vault's .trash?", [
    page.button(t, "notes-delete-confirm", "Delete", (cx) => page.run(cx, (cx) => page.deleteNote(cx)), { primary: true }),
    page.button(t, "notes-delete-cancel", "Cancel", (cx) => { page.confirmDelete = false; cx.notify(); }),
  ]);
}

function conflictBar(page, t) {
  if (page.conflict.tooBig) {
    return bar(t, "notes-conflict", "Now too large to edit here (changed in another app); your typing can't be saved here, so copy it first", [
      page.button(t, "notes-use-theirs", "Use theirs", (cx) => page.run(cx, (cx) => page.useTheirs(cx))),
    ]);
  }
  const gone = page.conflict.diskText === null;
  return bar(t, "notes-conflict", gone ? "Deleted or moved in another app" : "Changed in another app", [
    page.button(t, "notes-use-theirs", gone ? "Discard" : "Use theirs", (cx) => page.run(cx, (cx) => page.useTheirs(cx))),
    page.button(t, "notes-keep-mine", gone ? "Keep mine (save it again)" : "Keep mine", (cx) => page.run(cx, (cx) => page.keepMine(cx)), { primary: true }),
  ]);
}

function preview(page, t) {
  const { header, body } = parseNote(page.previewText);
  const line = header ? sourceLine(header) : "";
  return v_flex().id("notes-preview").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14).gap(10)
    .when(line !== "", (el) => el.child(div().text_size(11.5).text_color(t.dim).child(line)))
    .child(TextView.markdown("notes-preview-body", body).selectable(true));
}

function noteBody(page, t) {
  const note = page.note;
  if (!note) return div().p(18).child(dim(t, "Opening…"));
  if (note.readOnly) return v_flex().p(18).gap(10).child(dim(t, note.readOnly));
  if (note.tooBig && !page.editor) return v_flex().p(18).gap(10).child(dim(t, "Too large to edit here; Open in Obsidian"));
  if (page.mode === "preview" && !note.tooBig) return preview(page, t);
  return page.editor ? noteEditorElement(page.editor, t) : div();
}

function notePane(page, t) {
  const messages = [page.saveError, page.noteMessage].filter(Boolean);
  const pane = v_flex().id("notes-note").flex_1().min_w(0).min_h(0);
  if (!page.selected) {
    return pane.p(24).gap(8)
      .children(messages.map((m) => div().text_size(12.5).text_color(t.blocked).child(m)))
      .child(dim(t, page.notes.length ? "Pick a note, or type a title on the left and press Enter." : "Type a title on the left and press Enter to start a note."));
  }
  return pane
    .child(toolbar(page, t))
    .when(page.confirmDelete, (el) => el.child(deleteBar(page, t)))
    .when(Boolean(page.conflict), (el) => el.child(conflictBar(page, t)))
    .children(messages.map((m) => div().flex_none().px(14).py(6).text_size(12.5).text_color(t.blocked).child(m)))
    .child(noteBody(page, t));
}

export function notesTab(page, t) {
  return div().id("notes-notes").flex().flex_row().flex_1().min_h(0).min_w(0)
    .child(listColumn(page, t))
    .child(notePane(page, t));
}
