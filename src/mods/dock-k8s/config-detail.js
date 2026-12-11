// The ConfigMap and Secret panels, right of their tables. A ConfigMap: each key with its value as text (the first
// lines until "Show all"), Copy, and a binaryData key's size. A Secret: each key with its value hidden; Show fetches
// and draws that one key's value, Hide drops it, Copy copies it (fetching it when hidden, and keeping nothing). A
// Secret's value is drawn here and nowhere else. `page` is the K8s view: selected, selectedKind, detail, valueAll,
// copied, secretValues, secretBusy, secretNote, mono, now(), toggleValueAll(key, cx), copyValue(key, cx),
// revealSecret(key, cx), hideSecret(key, cx), copySecret(key, cx), run(cx, f), button(...).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { KEY_OK } from "../../shared/k8s/kubectl.js";
import { valueView } from "../../shared/k8s/config.js";
import { WARN, bad, panelWidth, scrollContent } from "./tables.js";
import { field, heading, line, loadedText, startedText, titleRow } from "./detail.js";

const DOTS = "••••••••";
const plural = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

// A value's drawn lines in the mono font, with "Show all" / "Show less" when it is long.
function valueBox(page, t, key, text) {
  const all = page.valueAll.has(key);
  const v = valueView(text, all);
  const long = all || v.cut;
  return v_flex().flex_none().gap(4)
    .child(v_flex().flex_none().p(8).rounded(6).bg(t.raised ?? t.selected).font_family(page.mono).text_size(11.5)
      .children(v.lines.map((l) => div().flex_none().whitespace_normal().child(l === "" ? " " : l))))
    .when(long, (el) => el.child(h_flex().flex_none().gap(8).items_center()
      .child(page.button(t, `k8s-cfg-all-${key}`, all ? "Show less" : "Show all", (cx) => page.toggleValueAll(key, cx)))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .child(all && v.cut ? `The first ${v.lines.length} of ${plural(v.total.lines, "line")}; Copy takes all of it` : `${plural(v.total.lines, "line")} · ${v.total.chars} chars`))));
}

// One key's block: its name, what `right` holds (buttons), then `under` (the value, a note).
const keyBlock = (t, id, key, right, under) => v_flex().id(id).flex_none().pt(10).gap(4)
  .child(h_flex().flex_none().gap(6).items_center()
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().child(key))
    .children(right))
  .children(under);

function configMapKeys(page, m, t) {
  return [
    ...m.data.map(({ key, value }) => keyBlock(t, `k8s-cfg-${key}`, key,
      [page.button(t, `k8s-cfg-copy-${key}`, page.copied === key ? "Copied" : "Copy", (cx) => page.copyValue(key, cx), { tip: "Copy the whole value" })],
      [valueBox(page, t, key, value)])),
    ...m.binary.map(({ key, bytes }) => keyBlock(t, `k8s-cfg-${key}`, key, [], [line(t, `binary, ${plural(bytes, "byte")}`)])),
  ];
}

function secretKey(page, key, t) {
  if (!KEY_OK.test(key)) return keyBlock(t, `k8s-sec-${key}`, key, [], [line(t, "This key's name can't be read here")]);
  const shown = page.secretValues.has(key);
  const busy = page.secretBusy === key;
  const note = page.secretNote?.key === key ? page.secretNote.text : null;
  return keyBlock(t, `k8s-sec-${key}`, key, [
    page.button(t, `k8s-sec-eye-${key}`, busy ? "…" : shown ? "Hide" : "Show",
      (cx) => (shown ? page.hideSecret(key, cx) : page.run(cx, (cx) => page.revealSecret(key, cx))),
      { enabled: shown || page.secretBusy === null, primary: shown, tip: shown ? "Hide this value and forget it" : "Fetch this one key's value and show it" }),
    page.button(t, `k8s-sec-copy-${key}`, page.copied === key ? "Copied" : "Copy", (cx) => page.run(cx, (cx) => page.copySecret(key, cx)),
      { enabled: page.secretBusy === null, tip: shown ? "Copy this value" : "Fetch this one key's value and copy it; it isn't shown or kept" }),
  ], [
    shown ? valueBox(page, t, key, page.secretValues.get(key)) : line(t, DOTS),
    ...(note ? [div().id(`k8s-sec-note-${key}`).flex_none().text_size(12).whitespace_normal().text_color(WARN).child(note)] : []),
  ]);
}

export function configPanel(page, t) {
  const secret = page.selectedKind === "secret";
  const what = secret ? "secret" : "config map";
  const d = page.detail?.kind === page.selectedKind ? page.detail : { loading: false, model: null, error: null };
  const m = d.model;
  const now = page.now();
  const count = m === null ? 0 : secret ? m.keys.length : m.data.length + m.binary.length;
  const body = () => v_flex().px(14).pb(14)
    .when(Boolean(d.gone), (el) => el.child(div().id("k8s-detail-gone").pt(10).flex_none().text_size(12).whitespace_normal().text_color(WARN).child(`This ${what} is gone from the namespace`)))
    .when(Boolean(d.error), (el) => el.child(div().id("k8s-detail-error").pt(10).flex_none().text_size(12).whitespace_normal().text_color(bad(t)).child(d.error)))
    .when(m === null && d.loading, (el) => el.child(div().pt(10).child(line(t, "Loading…"))))
    .when(m !== null, (el) => el
      .child(div().pt(10).flex_none())
      .children(secret ? [field(t, "Type", m.type)] : [])
      .child(field(t, "Created", startedText(m.created, now)))
      .child(field(t, "Keys", plural(count, "key")))
      .child(heading(t, secret ? "KEYS · VALUES HIDDEN UNTIL SHOWN" : "DATA"))
      .when(count === 0, (x) => x.child(line(t, "No keys")))
      .children(secret ? m.keys.map((key) => secretKey(page, key, t)) : configMapKeys(page, m, t)));
  return v_flex().id("k8s-detail").w(panelWidth(page.mainW)).flex_none().min_h(0).border_l(1).border_color(t.border)
    .child(titleRow(page, t, d.loading ? "Loading…" : `Load this ${what} again`))
    .child(h_flex().id("k8s-panel-when").h(28).px(14).flex_none().items_center().border_b(1).border_color(t.border).child(loadedText(page, t, d)))
    .child(scrollContent("k8s-detail-body", body()));
}
