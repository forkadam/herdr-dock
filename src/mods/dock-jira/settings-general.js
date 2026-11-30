// The Settings tab's Connection and General sections, drawn from the page's draft. Each text field is an input from
// the pool (settings-inputs.js) by its key; typing goes to the draft through the pool's change handler. `page`: the
// Jira view (draft, fieldInputs, tokenInput, boardInput, boardChoice, boardHits, button(), edit(), problemsAt(),
// problemKeys(), pickBoard(), disconnect(), detail, shown(), options, jira, site). The later sections reuse `field`
// and `poolField`.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { fitHeight, textHeight } from "../../shared/fit-height.js";
import { previewTask, startTemplate } from "../../shared/jira/page.js";
import { DEFAULT_BRIEF_BUGS, DEFAULT_HIGH_PRIORITIES } from "../../shared/jira/settings.js";
import { getAt, insertAt, removeAt, setAt } from "../../shared/jira/settings-draft.js";
import { inputFor } from "./settings-inputs.js";

const WARN = "#d29922";
const BOARD_HITS_MAX_H = 200;
const BOARD_HITS_W = 640; // the section's width at most: the width a note there wraps at

// What stops a save, under the field it belongs to: a line each, for the problems placed at `keys`.
const problemLines = (page, keys) => keys.flatMap((k) => page.problemsAt(k)).map((p) => div().text_size(11.5).text_color(WARN).child(p));

const box = (t, input) =>
  Input.new(input).h(34).px(10).rounded(8).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.8).text_color(t.foreground);

// A labelled input with its hint and the problems placed at `keys`.
export function field(page, t, label, input, hint, keys = []) {
  return v_flex().gap(5)
    .child(div().text_size(11.5).text_color(t.dim).child(label))
    .child(box(t, input))
    .when(Boolean(hint), (el) => el.child(div().text_size(11).text_color(t.dim).child(hint)))
    .children(problemLines(page, keys));
}

// A draft field's input from the pool, by key (nothing when the draft has no such field).
export function poolField(page, t, key, label, hint) {
  const input = inputFor(page.fieldInputs, key);
  return input ? field(page, t, label, input, hint, [key]) : div();
}

// ---- Connection ----

export function connectionSection(page, t, { first = false } = {}) {
  const transport = getAt(page.draft, ["transport"]) ?? "fetch";
  const choice = (value, label) => h_flex().id(`jira-transport-${value}`).h(26).px(10).items_center().rounded(6).text_size(12)
    .cursor_pointer().on_click((_e, cx) => page.edit((d) => setAt(d, ["transport"], value), cx))
    .when(transport === value, (el) => el.bg(t.raised ?? t.selected).border_1().border_color(t.border).text_color(t.foreground))
    .when(transport !== value, (el) => el.text_color(t.muted).hover((st) => st.bg(t.hover)))
    .child(label);
  return v_flex().gap(16)
    // The first-run screen is the only place that says what to bring.
    .when(first, (el) => el.child(div().text_size(12.5).text_color(t.muted).child("Your company's Jira Server / Data Center, with a personal access token (Jira → Profile → Personal Access Tokens). Your Jira MCP's JIRA_URL and JIRA_PERSONAL_TOKEN work here.")))
    .child(poolField(page, t, "baseUrl", "Jira address", null))
    .child(field(page, t, page.jira?.token ? "Personal access token (saved; paste a new one to replace it)" : "Personal access token", page.tokenInput,
      `Kept only on this PC, in ${page.jira ? `herdr-dock/secrets/jira-${page.site}.token` : "a private file"}, readable by you alone.`))
    .child(v_flex().gap(5)
      .child(div().text_size(11.5).text_color(t.dim).child("Connection"))
      .child(h_flex().gap(4).p(2).rounded(8).bg(t.background).border_1().border_color(t.border).w_full().max_w(260)
        .child(choice("fetch", "Herdr (fetch)")).child(choice("curl", "curl")))
      .child(div().text_size(11).text_color(t.dim).child("Use curl if Jira's certificate isn't trusted by Herdr: curl uses this computer's certificates."))
      .children(problemLines(page, ["transport"])))
    .when(transport === "curl", (el) => el.child(poolField(page, t, "caFile", "Company CA file", "Only if curl doesn't trust Jira's certificate either.")))
    .when(Boolean(page.jira?.token), (el) => el.child(h_flex()
      .child(page.button(t, "jira-disconnect", "Disconnect", (cx) => page.disconnect(cx), { tip: "Forget the token on this PC" }))));
}

// ---- General ----

// What Start work would send for the open issue (else the first one listed): its action rule's message, else as typed.
function preview(page, t) {
  const issue = page.detail ?? page.shown().rows[0];
  if (!issue) return div();
  const typed = String(getAt(page.draft, ["startTask"]) ?? "");
  const template = startTemplate(page.options.actions, issue, typed);
  const text = previewTask(issue, template);
  return v_flex().gap(4).p(10).rounded(8).bg(t.surface ?? t.chrome).border_1().border_color(t.border)
    .child(div().text_size(11).text_color(t.dim).child(template === typed ? `Preview for ${issue.key}` : `Preview for ${issue.key}, from its action rule`))
    .children(text.split("\n").map((l) => div().text_size(12).text_color(t.muted).child(l || " ")));
}

// The Scrum board: the one in the draft (its name), a search box over Jira's scrum boards and the ones found, to pick.
function boardField(page, t) {
  const id = getAt(page.draft, ["board"]);
  const isIt = (b) => b != null && id != null && String(b.id) === String(id);
  const name = isIt(page.boardChoice) ? page.boardChoice.name : isIt(page.sprint?.board) ? page.sprint.board.name : null;
  const hits = page.boardHits;
  const note = (text, color = t.dim) => div().px(8).py(6).text_size(11.5).text_color(color).child(text);
  const hit = (b) => h_flex().id(`jira-board-hit-${b.id}`).h(28).px(8).gap(8).flex_none().items_center().rounded(6).cursor_pointer()
    .hover((st) => st.bg(t.hover)).on_click((_e, cx) => page.pickBoard(b, cx))
    .child(div().flex_1().min_w(0).truncate().child(b.name ?? `Board ${b.id}`))
    .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${b.id}`));
  // A line instead of the boards (searching, a problem, none), else the boards.
  const said = hits === "loading" ? { text: "Searching…" }
    : hits?.problem ? { text: `${hits.problem.message} ${hits.problem.hint ?? ""}`.trim(), color: t.blocked }
      : Array.isArray(hits) && !hits.length ? { text: "No scrum board has that in its name." } : null;
  const found = said ? [note(said.text, said.color)] : Array.isArray(hits) ? hits.map(hit) : [];
  // Boards are 28 with 1 between; the box's padding 4 and border 1 all round; a line is px 8, py 6 (11.5px, wrapping).
  const height = fitHeight({ rows: said ? 0 : found.length, rowH: 28, gap: 1, pad: 10, max: BOARD_HITS_MAX_H,
    extra: said ? textHeight(said.text, { width: BOARD_HITS_W - 2 - 8 - 16, size: 11.5 }) + 12 : 0 });
  return v_flex().gap(5)
    .child(field(page, t, id != null ? `Scrum board: ${name ?? `#${id}`}` : "Scrum board: none", page.boardInput, null, ["board"]))
    .when(found.length > 0, (el) => el.child(v_flex().flex_none().h(height).min_h(0).rounded(8)
      .border_1().border_color(t.border).bg(t.background).text_size(12.5).text_color(t.foreground)
      .child(v_flex().id("jira-board-hits").flex_1().min_h(0).overflow_y_scrollbar().p(4).gap(1).children(found))))
    .child(h_flex().gap(8).items_center()
      .child(div().flex_1().text_size(11).text_color(t.dim).child("With a board, the Today tab shows its current sprint in its own columns under the brief. Type part of its name, then pick it."))
      .when(id != null, (el) => el.child(page.button(t, "jira-board-none", "No board", (cx) => { page.boardChoice = null; page.edit((d) => setAt(d, ["board"], null), cx); }))));
}

// The All tab's extra filters: a row each of name and JQL with Remove, and Add.
function filtersField(page, t) {
  const list = getAt(page.draft, ["filters"]);
  const rows = Array.isArray(list) ? list : [];
  const cell = (key) => { const input = inputFor(page.fieldInputs, key); return input ? box(t, input) : div(); };
  const row = (_f, i) => h_flex().gap(8).items_start()
    .child(v_flex().w(160).flex_none().child(cell(`filters[${i}].name`)))
    .child(v_flex().flex_1().min_w(0).child(cell(`filters[${i}].jql`)))
    .child(page.button(t, `jira-filter-remove-${i}`, "Remove", (cx) => page.edit((d) => removeAt(d, ["filters", i]), cx)));
  return v_flex().gap(5)
    .child(div().text_size(11.5).text_color(t.dim).child("Extra filters for All"))
    .children(rows.map(row))
    .child(h_flex().child(page.button(t, "jira-filter-add", "Add filter", (cx) => page.edit((d) => insertAt(d, ["filters"], { name: "", jql: "" }), cx))))
    .child(div().text_size(11).text_color(t.dim).child("Each one is a name and a JQL search, listed in the All tab's filter menu."))
    .children(problemLines(page, rows.flatMap((_f, i) => [`filters[${i}]`, `filters[${i}].name`, `filters[${i}].jql`])));
}

// Problems under keys no section draws (a views / actions / projects that isn't a list...), shown at the top so Save is
// never disabled with no visible reason. "" is shown by the tab itself; indexed views / actions / projects are drawn by
// their own sections.
const DRAWN = /^(baseUrl|caFile|transport|startTask|board|highPriorities|briefBugs|checkTask|filters(\[.*)?|views\[.*|actions\[.*|projects\[.*)$/;

export function generalSection(page, t) {
  const strays = page.problemKeys().filter((k) => k !== "" && !DRAWN.test(k));
  return v_flex().gap(16)
    .children(problemLines(page, strays))
    .child(poolField(page, t, "startTask", "Start work message", "What Claude gets first. {key} {summary} {url} {type} {status} {priority} {assignee} {description}; \\n for a new line. E.g. /init-ticket {key}"))
    .child(preview(page, t))
    .child(boardField(page, t))
    .child(poolField(page, t, "highPriorities", "High priorities", `Your Jira's names for urgent priorities, comma-separated (e.g. P0, P1), for the brief's High-priority bugs. Empty: ${DEFAULT_HIGH_PRIORITIES.join(", ")}.`))
    .child(poolField(page, t, "briefBugs", "Brief's bugs search", `Empty: ${DEFAULT_BRIEF_BUGS}`))
    .child(poolField(page, t, "checkTask", "Check message", "What Claude gets when you check a changed description. {key} {summary} {when} {mine}"))
    .child(filtersField(page, t));
}
