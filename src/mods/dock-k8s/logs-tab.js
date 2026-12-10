// The pod panel's Logs tab: a chip per container (the chosen one filled; init and sidecar ones say so), "Previous run"
// (the container's run before its last restart), and the text: the last lines kubectl gave, newest at the bottom and
// in view, each line wrapping. A container with nothing to give says why in one line. `page` is the K8s view: logs,
// detail, mono, logScroll, setLogContainer(name, cx), toggleLogPrevious(cx), followLogs(cx), button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { bad, scrollArea } from "./tables.js";

const note = (t, id, text, color) => div().id(id).flex_none().px(14).py(10).text_size(12.5).whitespace_normal().text_color(color ?? t.dim).child(text);

// -> the tab's elements, top to bottom (the panel's children).
export function logsTab(page, t) {
  const l = page.logs;
  const d = page.detail;
  // Not loaded: the pod itself is still loading, or failed to (its containers aren't known).
  if (!l) return [note(t, "k8s-logs-wait", d?.error ?? "Loading…", d?.error ? bad(t) : null), div().flex_1()];
  const containers = d?.model?.containers ?? [];
  const chips = h_flex().id("k8s-logs-containers").flex_wrap().gap(6).items_center()
    .children(containers.map((c) => page.button(t, `k8s-logs-c-${c.name}`, c.kind === "main" ? c.name : `${c.name} (${c.kind})`,
      (cx) => page.setLogContainer(c.name, cx), { primary: c.name === l.container })));
  const count = l.loading ? "Loading…" : l.cut ? `Last ${l.lines.length} lines` : l.lines.length === 1 ? "1 line" : `${l.lines.length} lines`;
  const bar = v_flex().id("k8s-logs-bar").flex_none().px(14).py(8).gap(8).border_b(1).border_color(t.border)
    .child(chips)
    .child(h_flex().gap(8).items_center()
      .child(page.button(t, "k8s-logs-previous", "Previous run", (cx) => page.toggleLogPrevious(cx),
        { primary: l.previous, tip: l.previous ? "Showing the run before the last restart; press for the current one" : "Show the run before the last restart" }))
      .child(page.button(t, "k8s-logs-follow", "Follow in terminal", (cx) => page.followLogs(cx), { tip: `Opens a terminal tab running kubectl logs -f for ${l.container}` }))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(count)));
  const out = [bar];
  if (l.error) out.push(note(t, "k8s-logs-error", l.error, bad(t)));
  if (l.note) out.push(note(t, "k8s-logs-note", l.note));
  else if (!l.loading && !l.error && l.lines.length === 0) out.push(note(t, "k8s-logs-note", "No output"));
  out.push(scrollArea("k8s-logs", v_flex().py(6).font_family(page.mono).text_size(11.5)
    .children(l.lines.map((line) => div().flex_none().px(14).whitespace_normal().child(line === "" ? " " : line))), page.logScroll));
  return out;
}
