// The Notes page's tab row, like the Jira page's: Notes and To-do with their counts, the shown one raised; then,
// set apart, Settings (marked while the draft has unsaved changes). `page` is the Notes view: tab, counts
// ({ notes, todo }: a number, or null before it is known), draft.dirty, showTab(id, cx).
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

export const TABS = [
  { id: "notes", name: "Notes" },
  { id: "todo", name: "To-do" },
];

export function tabBar(page, t) {
  const raise = (el, on) => (on
    ? el.bg(t.raised ?? t.selected).text_color(t.foreground)
    : el.text_color(t.muted).hover((s) => s.bg(t.hover)));
  const tab = (x) => {
    const count = page.counts[x.id];
    return raise(h_flex().id(`notes-tab-${x.id}`).h(28).px(10).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer(), page.tab === x.id)
      .on_click((_e, cx) => page.showTab(x.id, cx))
      .child(div().child(x.name))
      .when(typeof count === "number", (el) => el.child(div().text_size(11).text_color(t.dim).child(String(count))));
  };
  const settings = raise(h_flex().id("notes-tab-settings").h(28).px(10).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer(), page.tab === "settings")
    .on_click((_e, cx) => page.showTab("settings", cx))
    .child(page.draft.dirty ? "Settings •" : "Settings");
  return div().id("notes-tabs").flex().flex_row().flex_none().h(40).px(12).gap(4).items_center().overflow_x_scrollbar()
    .border_b(1).border_color(t.border).children(TABS.map(tab))
    .child(div().flex_none().w(1).h(20).mx(4).bg(t.border))
    .child(settings);
}
