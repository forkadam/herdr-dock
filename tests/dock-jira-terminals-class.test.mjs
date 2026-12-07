// Loads dock-jira's real class against stubbed host modules: a ticket's Claude terminals (found by tab name) as a
// marker on its list row and board card and as lines in the detail pane; a click shows that terminal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts, bgs } from "./fixtures/host-stubs.mjs";

const herdr = await import("herdr");
const { default: Jira } = await import("../src/mods/dock-jira/main.js");
const { issueDetail } = await import("../src/shared/jira/model.js");
const { PAGE_KEY } = await import("../src/shared/panel.js");

const t = herdr.theme();
const settingsPath = "C:/home/app/herdr-dock/jira-work.json";
const tokenPath = "C:/home/app/herdr-dock/secrets/jira-work.token";
const FILE = JSON.stringify({ v: 1, baseUrl: "https://j.example.com" });
const AGENTS = [
  { tab_name: "K-1", status: "idle", pane: "p1", space_name: "herdr-dock" },
  { tab_name: "K-1 finish", status: "blocked", pane: "p9", space_name: "herdr-dock" },
];

// A cx that records stop_propagation, so a test can see a marker keeps its click from the row or card under it.
function makeCx() {
  const cx = { stopped: 0, spawn: (f) => { cx.tasks.push(f(cx)); }, tasks: [], notify() {}, stop_propagation() { cx.stopped++; },
    timer: { every() {} }, focus_handle: () => ({ focus() {} }), sleep: async () => {} };
  return cx;
}

// A connected page whose shown tab counts as loaded (nothing asks Jira), with `agents` running, drawn once so it has
// read them.
async function page(agents = AGENTS) {
  resetHost();
  herdr.data.files.set(settingsPath, FILE);
  herdr.data.files.set(tokenPath, "tok");
  const cx = makeCx();
  const p = new Jira(); p.init({}, cx);
  await p.load();
  p.connected = true;
  p.state(p.tab().id).fetchedAt = Date.now();
  herdr.data.checking = false;
  herdr.data.agents = agents;
  p.render();
  return { p, cx };
}

const row = (key) => ({ key, summary: `summary ${key}`, status: "To Do", type: "Task" });
const detail = (key) => issueDetail({ key, fields: { summary: `summary ${key}`, status: { name: "To Do" }, issuetype: { name: "Task" } } }, "https://j.example.com");

test("row and card: a marker for a ticket with a terminal, none without", async () => {
  const { p } = await page();
  p.row(t, row("K-1"), 0, 80);
  p.card(t, row("K-1"));
  assert.ok(handlers()["jira-row-term-K-1:on_click"]);
  assert.ok(handlers()["jira-card-term-K-1:on_click"]);
  p.row(t, row("K-2"), 0, 80);
  p.card(t, row("K-2"));
  assert.equal(handlers()["jira-row-term-K-2:on_click"], undefined);
  assert.equal(handlers()["jira-card-term-K-2:on_click"], undefined);
});

test("the page reads the agents when it draws: a terminal opened later shows on the next draw", async () => {
  const { p } = await page([]);
  p.row(t, row("K-1"), 0, 80);
  assert.equal(handlers()["jira-row-term-K-1:on_click"], undefined);
  herdr.data.agents = AGENTS;
  p.render();
  p.row(t, row("K-1"), 0, 80);
  assert.ok(handlers()["jira-row-term-K-1:on_click"]);
});

// The stub calls only the marker's own handlers, never the card's or row's under it, so what these prove is that the
// marker stops its press and click from going on (the card's press arms a drag, its click and the row's select).
test("a card's marker: shows the most urgent terminal; its press and click stop at the marker", async () => {
  const { p, cx } = await page();
  p.card(t, row("K-1"));
  handlers()["jira-card-term-K-1:on_mouse_down:left"]({ position: { x: 0, y: 0 } }, cx);
  assert.equal(cx.stopped, 1, "the press stops at the marker");
  handlers()["jira-card-term-K-1:on_click"]({}, cx);
  assert.equal(cx.stopped, 2, "the click stops at the marker");
  assert.deepEqual(herdr.data.runs.at(-1), ["pane.focus", { pane: "p9" }]);
});

test("a row's marker: shows the terminal and the page; its click stops at the marker", async () => {
  const { p, cx } = await page();
  herdr.data.shared.set(PAGE_KEY, "dock-jira");
  p.row(t, row("K-1"), 0, 80);
  handlers()["jira-row-term-K-1:on_click"]({}, cx);
  assert.equal(cx.stopped, 1);
  assert.deepEqual(herdr.data.runs.at(-1), ["pane.focus", { pane: "p9" }]);
  assert.equal(herdr.data.shared.get(PAGE_KEY), null, "back to the terminal");
});

test("detail pane: a Terminals section lists each terminal, most urgent first; a line click shows it", async () => {
  const { p, cx } = await page();
  p.selected = "K-1";
  p.detail = detail("K-1");
  clearTexts();
  p.detailView(t);
  const shown = texts().slice(texts().indexOf("Terminals")); // the header above names the ticket too
  assert.equal(shown[0], "Terminals");
  assert.ok(shown.indexOf("K-1 finish") < shown.indexOf("K-1"), "the blocked terminal comes first");
  assert.ok(shown.includes("Needs you"));
  assert.ok(shown.includes("Idle"));
  handlers()["jira-detail-term-p1:on_click"]({}, cx);
  assert.deepEqual(herdr.data.runs.at(-1), ["pane.focus", { pane: "p1" }]);
});

test("detail pane: no Terminals section for a ticket without one", async () => {
  const { p } = await page();
  p.selected = "K-2";
  p.detail = detail("K-2");
  clearTexts();
  p.detailView(t);
  assert.equal(texts().includes("Terminals"), false);
});

test("a pane that closed: the page stays, opens that ticket and says so under it, not a throw", async () => {
  const { p, cx } = await page();
  herdr.data.shared.set(PAGE_KEY, "dock-jira");
  p.row(t, row("K-1"), 0, 80);
  herdr.data.runs = { push() { throw new Error("no pane p9"); } };
  handlers()["jira-row-term-K-1:on_click"]({}, cx);
  assert.equal(herdr.data.shared.get(PAGE_KEY), "dock-jira", "the page isn't hidden for a terminal that can't be shown");
  assert.equal(p.selected, "K-1");
  assert.equal(p.actionMsg.ok, false);
  assert.match(p.actionMsg.message, /Couldn't show K-1's terminal: no pane p9/);
});

// The theme stub names each token after itself, so a chip's tint reads "<token>26".
test("the marker is a chip tinted by its status: idle in the accent, blocked in red", async () => {
  const { p } = await page([{ tab_name: "K-1", status: "idle", pane: "p1", space_name: "s" }, { tab_name: "K-2 finish", status: "blocked", pane: "p2", space_name: "s" }]);
  p.row(t, row("K-1"), 0, 80);
  p.card(t, row("K-2"));
  assert.equal(bgs()["jira-row-term-K-1"], "accent26");
  assert.equal(bgs()["jira-card-term-K-2"], "blocked26");
});
