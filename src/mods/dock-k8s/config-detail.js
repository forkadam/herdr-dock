// The ConfigMap and Secret panels, right of their tables. A ConfigMap: each key with its value as text (the first
// lines until "Show all"), Copy, and a binaryData key's size. A Secret: each key with its value hidden; Show fetches
// and draws that one key's value, Hide drops it, Copy copies it (fetching it when hidden, and keeping nothing). A
// Secret's value is drawn here and nowhere else. `page` is the K8s view: selected, selectedKind, detail, valueAll,
// copied, secretValues, secretBusy, secretNote, mono, now(), toggleValueAll(key, cx), copyValue(key, cx),
// revealSecret(key, cx), hideSecret(key, cx), copySecret(key, cx), run(cx, f), button(...). Each key that can be
// edited has Edit (edit-view.js draws the editor and the review in place of its value): valueEdit, editBusy, editNote,
// panelMessage, startValueEdit(key, cx).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { KEY_OK } from "../../shared/k8s/kubectl.js";
import { valueView } from "../../shared/k8s/config.js";
import { WARN, bad, panelWidth, scrollContent } from "./tables.js";
import { field, heading, line, loadedText, message, startedText, titleRow } from "./detail.js";
import { editBox } from "./edit-view.js";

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

// The edit open on this panel's object, or null.
const editOf = (page) => (page.valueEdit && page.valueEdit.kind === page.selectedKind && page.valueEdit.name === page.selected ? page.valueEdit : null);
const canEdit = (page) => page.valueEdit === null && page.editBusy === null && page.secretBusy === null && !page.detail?.gone;
const editNote = (page, t, key) => (page.editNote?.key === key
  ? [div().id(`k8s-edit-note-${key}`).flex_none().text_size(12).whitespace_normal().text_color(WARN).child(page.editNote.text)] : []);

function configMapKeys(page, m, t) {
  const e = editOf(page);
  return [
    ...(e && !m.data.some((x) => x.key === e.key) ? [keyBlock(t, `k8s-cfg-key-${e.key}`, e.key, [], [editBox(page, t)])] : []), // its key left the object: the typed text stays reachable
    ...m.data.map(({ key, value }) => (e?.key === key ? keyBlock(t, `k8s-cfg-key-${key}`, key, [], [editBox(page, t)]) : keyBlock(t, `k8s-cfg-key-${key}`, key,
      [
        ...(KEY_OK.test(key) ? [page.button(t, `k8s-cfg-edit-${key}`, "Edit", (cx) => page.run(cx, (cx) => page.startValueEdit(key, cx)), { enabled: canEdit(page), tip: "Edit this value; nothing is written until Apply" })] : []),
        page.button(t, `k8s-cfg-copy-${key}`, page.copied === key ? "Copied" : "Copy", (cx) => page.copyValue(key, cx), { tip: "Copy the whole value" }),
      ],
      [valueBox(page, t, key, value), ...editNote(page, t, key)]))),
    ...m.binary.map(({ key, bytes }) => keyBlock(t, `k8s-cfg-key-${key}`, key, [], [line(t, `binary, ${plural(bytes, "byte")}`)])),
  ];
}

function secretKey(page, key, t) {
  if (!KEY_OK.test(key)) return keyBlock(t, `k8s-sec-key-${key}`, key, [], [line(t, "This key's name can't be read here")]);
  if (editOf(page)?.key === key) return keyBlock(t, `k8s-sec-key-${key}`, key, [], [editBox(page, t)]);
  const free = page.editBusy === null; // a fetch for the editor holds this panel's other buttons
  const shown = page.secretValues.has(key);
  const busy = page.secretBusy === key;
  const note = page.secretNote?.key === key ? page.secretNote.text : null;
  return keyBlock(t, `k8s-sec-key-${key}`, key, [
    page.button(t, `k8s-sec-eye-${key}`, busy ? "…" : shown ? "Hide" : "Show",
      (cx) => (shown ? page.hideSecret(key, cx) : page.run(cx, (cx) => page.revealSecret(key, cx))),
      { enabled: free && (shown || page.secretBusy === null), primary: shown, tip: shown ? "Hide this value and forget it" : "Fetch this one key's value and show it" }),
    page.button(t, `k8s-sec-copy-${key}`, page.copied === key ? "Copied" : "Copy", (cx) => page.run(cx, (cx) => page.copySecret(key, cx)),
      { enabled: free && page.secretBusy === null, tip: shown ? "Copy this value" : "Fetch this one key's value and copy it; it isn't shown or kept" }),
    page.button(t, `k8s-sec-edit-${key}`, page.editBusy === key ? "…" : "Edit", (cx) => page.run(cx, (cx) => page.startValueEdit(key, cx)),
      { enabled: canEdit(page), tip: "Fetch this one key's value into an editor; nothing is written until Apply" }),
  ], [
    shown ? valueBox(page, t, key, page.secretValues.get(key)) : line(t, DOTS),
    ...(note ? [div().id(`k8s-sec-note-${key}`).flex_none().text_size(12).whitespace_normal().text_color(WARN).child(note)] : []),
    ...editNote(page, t, key),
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
      .children(m.changed ? [field(t, "Changed", startedText(m.changed, now))] : []) // the newest write; no line when the cluster gives none
      .child(field(t, "Keys", plural(count, "key")))
      .child(heading(t, secret ? "KEYS · VALUES HIDDEN UNTIL SHOWN" : "DATA"))
      .when(count === 0 && !editOf(page), (x) => x.child(line(t, "No keys")))
      .children(secret ? [...(editOf(page) && !m.keys.includes(editOf(page).key) ? [editOf(page).key] : []), ...m.keys].map((key) => secretKey(page, key, t)) : configMapKeys(page, m, t)));
  return v_flex().id("k8s-detail").w(panelWidth(page.mainW)).flex_none().min_h(0).border_l(1).border_color(t.border)
    .child(titleRow(page, t, d.loading ? "Loading…" : `Load this ${what} again`))
    .child(h_flex().id("k8s-panel-when").h(28).px(14).flex_none().items_center().border_b(1).border_color(t.border).child(loadedText(page, t, d)))
    .when(page.panelMessage != null, (el) => el.child(message(page, t)))
    .child(scrollContent("k8s-detail-body", body()));
}
