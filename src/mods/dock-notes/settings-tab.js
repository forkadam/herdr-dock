// The Notes page's Settings tab: the vault (Obsidian's list, or any folder), three text fields, the agents' skill
// status with Set up / Remove, Open notes.json, and Cancel / Save with the refusal message under them. Everything edits
// `page.draft` until Save. `page` is the Notes view: draft, vaults, inputs, agents, agentsMessage, formMessage, problem,
// saving, settingsText, setField(key, value, cx), chooseFolder(cx), runSetup(remove, cx), openSettingsFile(cx),
// saveSettings(cx), cancelSettings(cx), button(t, id, label, onClick, options).
import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";

const WARN = "#d29922";

const input = (t, state) => Input.new(state).h(34).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground);

function labelled(t, label, hint, body) {
  return v_flex().gap(4)
    .child(div().text_size(12.5).font_semibold().child(label))
    .child(body)
    .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(hint)));
}

function vaultRow(page, t, v, i) {
  const on = page.draft.vault === v.path;
  return h_flex().id(`notes-vault-${i}`).px(10).py(6).gap(8).items_center().rounded(7).cursor_pointer().border_1()
    .border_color(on ? t.accent : t.border)
    .when(on, (el) => el.bg(t.raised ?? t.selected))
    .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => page.setField("vault", v.path, cx))
    .child(div().text_size(12.5).font_semibold().child(v.name))
    .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(v.path))
    .when(v.open, (el) => el.child(div().text_size(11).text_color(t.accent).child("open in Obsidian")));
}

function vaultSection(page, t) {
  const v = page.draft.vault;
  return labelled(t, "Vault", "Notes are kept in a folder inside it. Pick one Obsidian knows, or any folder.", v_flex().gap(6)
    .children(page.vaults.map((x, i) => vaultRow(page, t, x, i)))
    .child(h_flex().gap(8).items_center()
      .child(page.button(t, "notes-choose-folder", "Choose folder…", (cx) => page.chooseFolder(cx)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(v ? t.muted : t.dim).child(v ? `Chosen: ${v}` : "No folder chosen yet"))));
}

function agentsSection(page, t) {
  const installed = page.agents.some((a) => a.installed);
  return labelled(t, "Agents", "Installs a skill that tells an agent how to add a note or a to-do. It changes none of the tool's settings.", v_flex().gap(6)
    .children(page.agents.map((a) => div().text_size(12.5).text_color(a.installed ? t.foreground : t.muted)
      .child(`${a.name}: ${a.installed ? "installed" : a.other ? "a different dock-notes skill is there (left alone)" : "not installed"}`)))
    .child(h_flex().gap(8)
      .child(page.button(t, "notes-setup", page.setupBusy ? "Working…" : "Set up", (cx) => page.runSetup(false, cx), { enabled: !page.setupBusy }))
      .child(page.button(t, "notes-setup-remove", "Remove", (cx) => page.runSetup(true, cx), { enabled: !page.setupBusy && installed })))
    .when(Boolean(page.agentsMessage), (el) => el.child(div().text_size(11.5).text_color(WARN).child(page.agentsMessage))));
}

export function settingsTab(page, t) {
  const first = !page.settings?.vault;
  return v_flex().id("notes-settings").flex_1().min_w(0).min_h(0).overflow_y_scrollbar().py(24).px(24)
    .child(v_flex().w_full().max_w(640).gap(18)
      .child(div().text_size(18).font_semibold().child(first ? "Set up Notes" : "Settings"))
      .when(Boolean(page.problem), (el) => el.child(div().text_size(11.5).text_color(WARN).child(page.problem)))
      .child(vaultSection(page, t))
      .child(labelled(t, "Notes folder", "Inside the vault; made on Save if it is missing.", input(t, page.inputs.notesFolder)))
      .child(labelled(t, "To-do file", "Inside the vault.", input(t, page.inputs.todoFile)))
      .child(labelled(t, "New note name", "{date} is YYYY-MM-DD; {title} is what you typed.", input(t, page.inputs.noteName)))
      .child(agentsSection(page, t))
      .child(h_flex().gap(8).items_center()
        .child(page.button(t, "notes-save", page.saving ? "Saving…" : "Save", (cx) => page.saveSettings(cx), { primary: true, enabled: !page.saving }))
        .child(page.button(t, "notes-cancel", "Cancel", (cx) => page.cancelSettings(cx), { enabled: page.draft.dirty && !page.saving }))
        .child(page.button(t, "notes-open-json", "Open notes.json", (cx) => page.openSettingsFile(cx))))
      .when(Boolean(page.formMessage), (el) => el.child(div().text_size(12.5).text_color(t.blocked).child(page.formMessage))));
}
