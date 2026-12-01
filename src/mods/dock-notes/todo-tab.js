// The Notes page's To-do tab: the add box on top (Enter adds), the open items in file order, then the done ones dimmed,
// each with an "agent" tag when an agent added it, and Clear done when any are done. `page` is the Notes view:
// resolved, todos (parseTodos items), todoLoaded, todoMessage, todoInput, run(cx, f), toggle, addTodoItem,
// clearDoneItems, showTab, button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";

const WARN = "#d29922";

function todoRow(page, t, item, i) {
  return h_flex().id(`todo-row-${i}`).flex_none().px(10).py(7).gap(10).items_center().rounded(7).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .when(item.done, (el) => el.opacity(0.5))
    .on_click((_e, cx) => page.run(cx, (cx) => page.toggle(item, cx)))
    .child(h_flex().id(`todo-box-${i}`).w(16).h(16).flex_none().items_center().justify_center().rounded(4).border_1().border_color(t.muted)
      .when(item.done, (el) => el.bg(t.solid).text_color(t.solid_foreground).text_size(11).child("✓")))
    .child(div().flex_1().min_w(0).text_size(13).child(item.text))
    .when(item.agent, (el) => el.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.dim).child("agent")));
}

export function todoTab(page, t) {
  const r = page.resolved;
  const open = page.todos.filter((x) => !x.done);
  const done = page.todos.filter((x) => x.done);
  const rows = [...open, ...done];
  const header = v_flex().flex_none().p(12).gap(6).border_b(1).border_color(t.border)
    .child(Input.new(page.todoInput).h(32).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground))
    .when(Boolean(page.todoMessage), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(page.todoMessage)));
  if (!r.ok) {
    return v_flex().id("todo-tab").flex_1().min_h(0).min_w(0).p(24).gap(8)
      .child(div().text_size(12.5).text_color(WARN).child(r.problem))
      .child(h_flex().child(page.button(t, "todo-go-settings", "Settings", (cx) => page.showTab("settings", cx))));
  }
  return v_flex().id("todo-tab").flex_1().min_h(0).min_w(0)
    .child(header)
    .child(v_flex().id("todo-list").flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(2)
      .when(page.todoLoaded && rows.length === 0, (el) => el.child(div().p(10).text_size(12.5).text_color(t.dim).child("Nothing to do. Type one above and press Enter.")))
      .children(rows.map((item, i) => todoRow(page, t, item, i)))
      .when(done.length > 0, (el) => el.child(h_flex().flex_none().p(8)
        .child(page.button(t, "todo-clear-done", "Clear done", (cx) => page.run(cx, (cx) => page.clearDoneItems(cx)))))));
}
