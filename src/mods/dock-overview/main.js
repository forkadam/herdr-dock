// The Overview page: every agent in every space, grouped by status (needs you first), as cards. Clicking one
// brings the terminal back with that agent focused. Its Pages badge is how many agents need you. Under the counts, the
// quota report (report.js): Claude and Codex in a line each, Antigravity's estimated Google Cloud spend in detail.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import * as fs from "fs/promises";
import { agents, appHome, checking, nextCommand, readTextFile, run, setShared, shared, theme, writeTextFile } from "herdr";
import { showTerminal } from "../_page.js";
import { slashPath } from "../../shared/path.js";
import { parseLimit, pieKey, pieNeedsWrite, pieSlices, pieSvg, withLimit } from "../../shared/quota-report.js";
import { STATUS_ORDER, STATUS_TITLE, overviewModel } from "./view.js";
import { columnSel, defaultSel, reportCommand, reportView, stepMonth } from "./report-view.js";
import { PIE_PX, modelColors, reportEl } from "./report.js";

const BADGE_KEY = "dock.page.badge.dock-overview";
// Quotas' shares: Antigravity's per-day history (quota-report.js reportShare) and every provider's reading.
const REPORT_KEY = "dock.quotas.agyReport";
const READINGS_KEY = "dock.quotas.readings";
// The report's pies, under the app home (the helper deletes ones older than 7 days).
const PIE_REL = "herdr-dock/report";

export default class Overview extends View {
  init(_props, cx) {
    this.sel = defaultSel();
    this.width = null;
    this.editing = false;
    this.limitError = null;
    this.pies = new Map(); // pie key -> when this session wrote it
    this.pieWriting = null;
    this.limitInput = InputState.new({ placeholder: "e.g. 300" });
    this.limitInput.on("submit", (_e, cx) => this.saveLimit(cx));
    // The report follows Quotas' shares; redraw now and then so "today" and the pace move on.
    if (checking()) return;
    cx.timer.every(60000, (cx) => cx.notify());
    // Commands (herdr-app do dock-overview.<name>): report-view.js reportCommand.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        try {
          const months = reportView(shared(REPORT_KEY) ?? null, {}, this.sel, Date.now()).agy?.months ?? [];
          const r = reportCommand(this.sel, c, months, Date.now());
          if (r?.sel) this.sel = r.sel;
          if (r?.edit === true) this.openLimit();
          if (r?.edit === false) { this.editing = false; this.limitError = null; }
          if (r?.limit) { this.openLimit(); this.limitInput.set_value(r.limit); this.saveLimit(cx); }
        } catch (e) { console.log(`dock-overview: command ${c} failed: ${e}`); }
        cx.notify();
      }
    });
  }

  // The limit field, opened with the current limit in it.
  openLimit() {
    const usd = shared(REPORT_KEY)?.budgetUsd ?? null;
    this.editing = true;
    this.limitError = null;
    this.limitInput.set_value(usd ? String(usd) : "");
  }

  // The limit typed in the field -> antigravity.json's monthlyBudgetUsd (other keys kept). A file changed under us:
  // read again and retry once.
  saveLimit(cx) {
    const usd = parseLimit(this.limitInput.value());
    if (usd == null) { this.limitError = "Enter an amount above 0, like 300"; cx.notify(); return; }
    const path = `${slashPath(appHome())}/herdr-dock/antigravity.json`;
    cx.spawn(async (cx) => {
      let error = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const before = await readTextFile(path).catch(() => null);
        const next = withLimit(before, usd);
        if (next.error) { error = next.error; break; }
        try { await writeTextFile(path, next.text, before); error = null; break; } catch (e) { error = `Couldn't save: ${String(e?.message ?? e).slice(0, 120)}`; }
      }
      this.limitError = error;
      if (!error) { this.editing = false; run("dock-quotas.reload-agy"); } // Quotas re-reads it now and shares it
      cx.notify();
    });
  }

  // The pie for the period shown, written once per key this session (under the app home), then shown as an image.
  pieFile(t, v, cx) {
    const a = v.agy;
    if (!a || a.empty) return null;
    const slices = pieSlices(a.focus.models, modelColors(t, a.order));
    if (!slices.length) return null;
    const key = pieKey(slices, PIE_PX);
    const rel = `${PIE_REL}/pie-${key}.svg`;
    const written = this.pies.get(key);
    if (pieNeedsWrite(written, Date.now()) && this.pieWriting !== key && !checking()) {
      this.pieWriting = key;
      const svgText = pieSvg(slices, PIE_PX, t.surface ?? t.chrome ?? t.background);
      cx.spawn(async (cx) => {
        try {
          const dir = `${slashPath(appHome())}/${PIE_REL}`;
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(`${dir}/pie-${key}.svg`, svgText);
          this.pies.set(key, Date.now());
        } catch (e) { console.log(`dock-overview: pie not written: ${e}`); }
        finally { if (this.pieWriting === key) this.pieWriting = null; cx.notify(); }
      });
    }
    return written != null ? rel : null;
  }

  reportUi(t, v, cx) {
    const months = v.agy?.months ?? [];
    return {
      width: this.width, editing: this.editing, limitInput: this.limitInput, limitError: this.limitError, pieFile: this.pieFile(t, v, cx),
      on: {
        step: (dir, cx) => { this.sel = stepMonth(this.sel, months, dir, Date.now()); cx.notify(); },
        mode: (mode, cx) => { this.sel = { ...this.sel, mode, day: mode === "month" ? null : this.sel.day }; cx.notify(); },
        column: (day, cx) => { this.sel = columnSel(this.sel, day); cx.notify(); },
        editLimit: (cx) => { this.openLimit(); cx.notify(); },
        cancelLimit: (cx) => { this.editing = false; this.limitError = null; cx.notify(); },
      },
    };
  }

  render(cx) {
    const t = theme();
    const report = reportView(shared(REPORT_KEY) ?? null, shared(READINGS_KEY) ?? {}, this.sel, Date.now());
    let list = [];
    try { list = agents(); } catch { list = []; }
    const m = overviewModel(list);
    // Mounted while hidden too, so the badge stays current.
    if ((shared(BADGE_KEY)?.count ?? 0) !== m.counts.blocked) setShared(BADGE_KEY, { count: m.counts.blocked, tone: "bad" });
    const stat = (s) => v_flex().flex_1().min_w(0).p(14).gap(4).rounded(10).bg(t.surface ?? t.chrome).border_1().border_color(t.border)
      .child(div().text_size(12).text_color(t.dim).child(STATUS_TITLE[s]))
      .child(div().text_size(26).font_semibold().text_color(m.counts[s] && (s === "blocked" || s === "done") ? t[s] : t.foreground).child(String(m.counts[s])));
    const card = (a, s, i) => h_flex().id(`ov-${s}-${i}`).p(12).gap(10).items_center().rounded(8).bg(t.surface ?? t.chrome)
      .border_1().border_color(s === "blocked" ? t.blocked : t.border).cursor_pointer().hover((st) => st.bg(t.hover))
      .tooltip("Go to this agent")
      .on_click(() => { showTerminal(); run("pane.focus", { pane: a.pane }); })
      .when(Boolean(a.program?.icon), (el) => el.child(a.program.tint ? svg(a.program.icon).size(18).text_color(t.muted) : image(a.program.icon).size(18)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(13.5).text_color(t.foreground).child(a.title))
        .child(div().truncate().text_size(12).text_color(t.dim).child(a.where)))
      .when(s === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(14).text_color(t.working).spin(900)))
      .when(s === "blocked" || s === "done", (el) => el.child(div().size(8).rounded(4).bg(t[s])));
    return v_flex().id("dock-overview").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .on_size_change((size, cx) => { if (Math.abs((size?.width ?? 0) - (this.width ?? 0)) > 2) { this.width = size.width; cx.notify(); } })
      .child(h_flex().flex_none().px(24).pt(20).pb(12).items_baseline().gap(10)
        .child(div().text_size(20).font_semibold().child("Overview"))
        .child(div().text_size(12.5).text_color(t.dim).child(`${list.length} agent${list.length === 1 ? "" : "s"} across all spaces`)))
      .child(h_flex().flex_none().px(24).pb(16).gap(12).children(STATUS_ORDER.map(stat)))
      .child(reportEl(t, report, this.reportUi(t, report, cx)))
      .child(v_flex().id("dock-overview-list").flex_1().min_h(0).overflow_y_scrollbar().px(24).pb(24).gap(16)
        .when(!m.groups.length, (el) => el.child(div().py(24).text_color(t.dim).child("No agents running. Start one in a tab, and it shows here.")))
        .children(m.groups.map((g) => v_flex().gap(8)
          .child(div().text_size(12).font_medium().text_color(t.muted).child(`${g.title} · ${g.agents.length}`))
          .children(g.agents.map((a, i) => card(a, g.status, i))))));
  }
}
