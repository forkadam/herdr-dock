// Overview's quota report, drawn (report-view.js says what): a header with the month switcher and Month | Day, Claude
// and Codex as one line each, then Antigravity's estimated Google Cloud spend: the limit line (click to edit), a
// column per day stacked by model, and the pie (an SVG file, quota-report.js pieSvg) with its legend; then the same
// month or day's tokens on both plans: an in / cached / out bar and a row per model and plan.
import { div, image } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { quotaBar, levelColor } from "../dock-quotas/draw.js";
import { barLevel } from "../dock-quotas/view.js";
import { monthLabel } from "../../shared/quota-report.js";
import { columnTip, shortModel as short, tokenText as tokens } from "./report-view.js";

// Below this width the pie and its legend go under the columns.
export const REPORT_NARROW_PX = 680;
export const PIE_PX = 140;
const COLUMNS_PX = 120;

// A model's colour: its place in the order over all days, so it keeps it in every month and day.
export const modelColors = (t, order) => {
  const tones = [t.accent, t.done, t.working, t.blocked, t.muted];
  return (family) => tones[Math.max(0, order.indexOf(family)) % tones.length] ?? t.muted;
};
const money = (usd) => `$${usd.toFixed(2)}`;

function textButton(t, id, label, on, active = false) {
  return div().id(id).px(8).py(2).rounded(5).text_size(12).cursor_pointer()
    .text_color(active ? t.foreground : t.dim).when(active, (el) => el.bg(t.border))
    .hover((st) => st.bg(t.hover)).on_click((_e, cx) => on(cx)).child(label);
}

// ‹ or ›: the text colour with a hover when there is a month that way, else muted grey (legible), no hover, and a
// tooltip saying why it does nothing.
function stepButton(t, id, label, can, tip, off, on) {
  const el = div().id(id).px(8).py(2).rounded(5).text_size(14).font_medium();
  return can
    ? el.cursor_pointer().text_color(t.foreground).hover((st) => st.bg(t.hover)).tooltip(tip).on_click((_e, cx) => on(cx)).child(label)
    : el.text_color(t.muted).tooltip(off).child(label);
}

function header(t, v, ui) {
  const a = v.agy;
  const shown = a ? a.month.month : null;
  return h_flex().flex_none().gap(8).items_center()
    .child(div().text_size(14).font_semibold().child("Quota report"))
    .child(div().flex_1())
    .when(Boolean(a), (el) => el
      .child(stepButton(t, "qr-older", "‹", a.canOlder, "Previous month", "No earlier month with Antigravity use", (cx) => ui.on.step(-1, cx)))
      .child(div().min_w(72).flex().justify_center().text_size(12.5).text_color(t.foreground).child(monthLabel(shown)))
      .child(stepButton(t, "qr-newer", "›", a.canNewer, "Next month", "No later month", (cx) => ui.on.step(1, cx)))
      .child(div().w(8))
      .child(textButton(t, "qr-month", "Month", (cx) => ui.on.mode("month", cx), !a.day))
      .child(textButton(t, "qr-day", "Day", (cx) => ui.on.mode("day", cx), Boolean(a.day))));
}

function otherLines(t, v) {
  if (!v.others.length) return null;
  return h_flex().flex_none().gap(20).flex_wrap().children(v.others.map((o) => h_flex().gap(8).items_center()
    .child(div().text_size(12).text_color(t.muted).child(o.title))
    .children(o.items.map((it) => div().text_size(12).text_color(it.level === "ok" ? t.foreground : levelColor(t, it.level)).child(`${it.short} ${it.usage}`)))));
}

function limitLine(t, a, ui) {
  const m = a.month;
  const editing = ui.editing;
  const limitEl = editing
    ? h_flex().gap(6).items_center()
      .child(Input.new(ui.limitInput).w(110).h(26).px(8).rounded(6).border_1().border_color(t.accent).bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(div().text_size(11.5).text_color(t.dim).child("Enter to save"))
      .child(textButton(t, "qr-limit-cancel", "Cancel", (cx) => ui.on.cancelLimit(cx)))
    : div().id("qr-limit").text_size(13).font_medium().cursor_pointer().text_color(a.limit.usd ? t.foreground : t.accent)
      .hover((st) => st.text_color(t.accent)).tooltip(a.limit.usd ? "Click to change the monthly limit" : "Click to set the monthly limit")
      .on_click((_e, cx) => ui.on.editLimit(cx)).child(a.limit.text);
  const percent = m.usedPercent;
  return v_flex().gap(4)
    .child(h_flex().gap(12).items_center()
      .child(limitEl)
      .when(!editing && percent != null, (el) => el.child(quotaBar(t, { percent, pace: a.pace }, 180)))
      .when(!editing && percent != null, (el) => el.child(div().text_size(12).text_color(levelColor(t, barLevel(percent))).child(`${Math.round(percent)}%`)))
      .when(!editing && m.paceUsd != null && m.usd > 0, (el) => el.child(div().text_size(12).text_color(t.dim).child(`on pace for ${money(m.paceUsd)}`))))
    .when(Boolean(ui.limitError), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(ui.limitError)));
}

function columns(t, a, ui, colorOf) {
  const cols = a.month.columns;
  const max = Math.max(...cols.map((c) => c.usd), 0);
  const picked = a.day?.day ?? null;
  const axis = (n) => div().text_size(10.5).text_color(t.dim).child(String(n));
  return v_flex().flex_1().min_w(0).gap(4)
    .child(div().text_size(11.5).text_color(t.dim).child(max > 0 ? `per day, by model · tallest ${money(max)}` : "per day, by model"))
    .child(h_flex().id("qr-columns").h(COLUMNS_PX).gap(2).items_end().children(cols.map((c) => {
      const h = max > 0 ? Math.round((c.usd / max) * (COLUMNS_PX - 4)) : 0;
      const priced = c.models.filter((x) => x.usd != null && x.usd > 0);
      const tip = columnTip(c, a.dayTokens[c.n - 1] ?? 0);
      return v_flex().id(`qr-col-${c.n}`).flex_1().min_w(2).h_full().justify_end().cursor_pointer().rounded(2)
        // Day mode: the picked day stands out, the others dimmed (a tall bar would hide a background).
        .when(picked === c.day, (el) => el.bg(t.border)).when(picked != null && picked !== c.day, (el) => el.opacity(0.4))
        .hover((st) => st.bg(t.hover)).tooltip(tip).on_click((_e, cx) => ui.on.column(c.day, cx))
        .children([...priced].reverse().map((x) => div().flex_none().h(Math.max(1, Math.round((x.usd / c.usd) * h))).bg(colorOf(x.family))));
    })))
    // A dot under a day with tokens but no Google Cloud spend (no bar to show it), so it can be found and clicked.
    .child(h_flex().h(4).gap(2).children(cols.map((c) => div().flex_1().min_w(2).flex().justify_center()
      .when(c.usd === 0 && (a.dayTokens[c.n - 1] ?? 0) > 0, (el) => el.child(div().size(4).rounded(2).bg(t.dim))))))
    // Day numbers under their own columns (1, 10, 20 and the last).
    .child(h_flex().gap(2).children(cols.map((c) => div().flex_1().min_w(2)
      .when([1, 10, 20, cols.length].includes(c.n), (el) => el.child(axis(c.n))))));
}

function pieAndLegend(t, a, ui, colorOf) {
  const f = a.focus;
  const priced = f.models.filter((x) => x.usd != null && x.usd > 0);
  const total = priced.reduce((s, x) => s + x.usd, 0);
  return v_flex().flex_none().gap(6)
    .child(div().text_size(11.5).text_color(t.dim).child(`share of ${f.label} · ${money(f.usd)}`))
    .child(h_flex().gap(14).items_center()
      .child(ui.pieFile
        ? image(ui.pieFile).size(PIE_PX)
        : div().size(PIE_PX).rounded(PIE_PX / 2).border_1().border_color(t.border).flex().items_center().justify_center()
          .text_size(11).text_color(t.dim).child(priced.length ? "…" : "no $"))
      .child(v_flex().gap(4).children(f.models.map((x) => h_flex().gap(8).items_center()
        .child(div().size(8).rounded(4).bg(x.usd != null ? colorOf(x.family) : t.border))
        .child(div().w(80).truncate().text_size(12).text_color(t.foreground).child(short(x.family)))
        .child(div().w(64).flex().justify_end().text_size(12).text_color(t.foreground).child(x.usd != null ? money(x.usd) : `${tokens(x.tokens)} tok`))
        .child(div().w(36).flex().justify_end().text_size(12).text_color(t.dim).child(x.usd != null && total > 0 ? `${Math.round((x.usd / total) * 100)}%` : ""))))));
}

const TOKEN_BAR_PX = 240;
const PLAN = { cloud: "Google Cloud", other: "subscription" };
const percentText = (share) => (share > 0 && Math.round(share * 100) === 0 ? "<1%" : `${Math.round(share * 100)}%`);

// The focus period's tokens (report-view.js tokens): a header with the total, the in / cached / out bar with its
// figures, and a row per model and plan (hover: its in / cached / out).
function tokensBlock(t, a, colorOf) {
  const k = a.tokens;
  const head = h_flex().id("qr-tokens").gap(8).items_center()
    .child(div().text_size(11.5).text_color(t.dim).child(`Tokens · ${k.label}`))
    .child(div().flex_1())
    .when(!k.empty, (el) => el.child(div().text_size(12).text_color(t.foreground).child(tokens(k.total))));
  if (k.empty) return v_flex().gap(6).child(head).child(div().text_size(12).text_color(t.dim).child(k.empty));
  const parts = [["in", t.accent], ["cached", t.muted], ["out", t.done]];
  const bar = h_flex().flex_none().w(TOKEN_BAR_PX).h(8).rounded(4).overflow_hidden().bg(t.border)
    .children(parts.filter(([key]) => k[key] > 0).map(([key, tone]) => div().flex_none().h_full()
      .w(Math.max(1, Math.round((k[key] / k.total) * TOKEN_BAR_PX))).bg(tone)));
  const legend = h_flex().gap(10).children(parts.map(([key, tone]) => h_flex().gap(4).items_center()
    .child(div().size(6).rounded(3).bg(tone))
    .child(div().text_size(12).text_color(t.dim).child(`${key} ${tokens(k[key])}`))));
  return v_flex().gap(6)
    .child(head)
    .child(h_flex().gap(12).items_center().flex_wrap().child(bar).child(legend))
    .child(v_flex().gap(4).children(k.rows.map((r, i) => h_flex().id(`qr-tok-${i}`).gap(8).items_center()
      .tooltip(`in ${tokens(r.in)} · cached ${tokens(r.cached)} · out ${tokens(r.out)}${r.plan === "other" ? " · counted outside the Google Cloud spans the status line recorded" : ""}`)
      .child(div().size(8).rounded(4).bg(colorOf(r.family)))
      .child(div().w(80).truncate().text_size(12).text_color(t.foreground).child(short(r.family)))
      .child(div().w(96).truncate().text_size(12).text_color(t.dim).child(PLAN[r.plan] ?? r.plan))
      .child(div().w(64).flex().justify_end().text_size(12).text_color(t.foreground).child(tokens(r.tokens)))
      .child(div().w(36).flex().justify_end().text_size(12).text_color(t.dim).child(percentText(r.share))))));
}

// The whole section. ui: { width, editing, limitInput, limitError, pieFile, on: { step, mode, column, editLimit,
// cancelLimit } }.
export function reportEl(t, v, ui) {
  const a = v.agy;
  const colorOf = a ? modelColors(t, a.order) : null;
  const narrow = (ui.width ?? 1000) < REPORT_NARROW_PX;
  return v_flex().id("quota-report").flex_none().mx(24).mb(16).p(14).gap(12).rounded(10).bg(t.surface ?? t.chrome).border_1().border_color(t.border)
    .child(header(t, v, ui))
    .when(v.others.length > 0, (el) => el.child(otherLines(t, v)))
    .when(Boolean(a), (el) => el
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(12.5).font_medium().text_color(t.muted).child("Antigravity · Google Cloud $, est. · tokens on both plans"))
        .when(a.stale, (h) => h.child(div().text_size(11).text_color(t.working).tooltip("Quotas hasn't summed Antigravity's transcripts for a while; these figures may be behind")
          .child(`stale · as of ${a.asOf}`)))
        .when(Boolean(a.problem), (h) => h.child(div().text_size(11).text_color(t.working).tooltip(a.problem).child("rates problem"))))
      .child(limitLine(t, a, ui))
      // No Google Cloud spend: the columns stay (their dots pick a day with tokens), the empty line takes the pie's place.
      .child((narrow ? v_flex().gap(14) : h_flex().gap(24).items_start())
        .child(columns(t, a, ui, colorOf))
        .child(a.empty ? div().w(PIE_PX * 2).text_size(12).text_color(t.dim).child(a.empty) : pieAndLegend(t, a, ui, colorOf)))
      .child(tokensBlock(t, a, colorOf)))
    .when(!a && !v.others.length, (el) => el.child(div().text_size(12).text_color(t.dim).child("No quota readings yet. They come from the Quotas panel.")));
}
