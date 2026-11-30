// The Jira page's tab row, under the header: one tab per search (src/shared/jira/views.js tabList), its name and its
// count, the shown one raised; then, set apart after All, the Settings tab (not one of tabs(), so tab-next / tab-prev
// never land on it). `page` is the Jira view: tabs(), tab(), counts, showTab(id, cx), settingsShown, draft,
// openSettings(cx).
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { countTip, countTone, tabCountText } from "../../shared/jira/views.js";

export function tabBar(page, t) {
  const shown = page.settingsShown ? null : page.tab().id;
  const tab = (x) => {
    const on = x.id === shown;
    const c = page.counts.get(x.id);
    const count = tabCountText(c);
    const tip = countTip(c);
    return h_flex().id(`jira-tab-${x.id}`).h(28).px(10).gap(6).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
      .when(on, (el) => el.bg(t.raised ?? t.selected).text_color(t.foreground))
      .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
      // A failed search says why on its "!" (the tab itself shows it in full); a count in red, how many need attention.
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_click((_e, cx) => page.showTab(x.id, cx))
      .child(div().child(x.name))
      // Red when its search failed, or when some of its tickets need attention now (countTone).
      .when(count !== "", (el) => el.child(div().text_size(11).text_color(countTone(c) === "plain" ? t.dim : t.blocked).child(count)));
  };
  // Marked while the draft has unsaved changes.
  const settings = h_flex().id("jira-settings-tab").h(28).px(10).flex_none().items_center().rounded(7).text_size(12.5).cursor_pointer()
    .when(page.settingsShown, (el) => el.bg(t.raised ?? t.selected).text_color(t.foreground))
    .when(!page.settingsShown, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => page.openSettings(cx))
    .child(page.draft?.dirty ? "Settings •" : "Settings");
  return div().id("jira-tabs").flex().flex_row().flex_none().h(40).px(12).gap(4).items_center().overflow_x_scrollbar()
    .border_b(1).border_color(t.border).children(page.tabs().map(tab))
    .child(div().flex_none().w(1).h(20).mx(4).bg(t.border))
    .child(settings);
}
