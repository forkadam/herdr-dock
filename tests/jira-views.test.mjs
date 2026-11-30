// The Jira page's tab model (src/shared/jira/views.js, pure): which tabs the page shows, which one is picked, the
// sections a tab's rows are split into, and the count on a tab.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_JQL, BUILTIN_TABS, attentionFailure, attentionRejected, attentionTip, countTip, countTone, dropAttention, keepAttention, listSections, pickTab, sectionsFor, stepTab, tabAttentionJql, tabCountText, tabList,
  tabReload, todayCount, withAttention,
} from "../src/shared/jira/views.js";
import { attentionJql, parseSeverity, severitySections } from "../src/shared/jira/severity.js";
import { BUILTIN_FILTERS } from "../src/shared/jira/jql.js";

const views = [{ id: "sec", name: "Security", jql: "project = SEC", group: "type" }, { id: "all", name: "Everything", jql: "assignee = currentUser()", group: null }];

test("tabList: Today, views, Mine, All; a view can replace a built-in", () => {
  const tabs = tabList(views, { today: true });
  assert.deepEqual(tabs.map((t) => t.id), ["today", "sec", "mine", "all"]);
  assert.equal(tabs[3].name, "Everything");
  assert.equal(tabs[3].filters, true);
  assert.deepEqual(tabList([], { today: false }).map((t) => t.id), ["mine", "all"]);
});

test("tabList: the built-in tabs and what a view replaces", () => {
  const [today, sec, mine, all] = tabList(views, { today: true });
  assert.deepEqual(today, { id: "today", name: "Today", kind: "today", jql: null, group: null, filters: false, buttons: [], severity: null });
  assert.deepEqual(sec, { id: "sec", name: "Security", kind: "search", jql: "project = SEC", group: "type", filters: false, buttons: [], severity: null });
  assert.deepEqual(mine, { id: "mine", name: "Mine", kind: "search", jql: BUILTIN_FILTERS[0].jql, group: null, filters: false, buttons: [], severity: null });
  assert.deepEqual(all, { id: "all", name: "Everything", kind: "search", jql: "assignee = currentUser()", group: null, filters: true, buttons: [], severity: null });
  assert.equal(ALL_JQL, "assignee = currentUser() ORDER BY updated DESC");
  const [m, a] = tabList([], { today: false });
  assert.deepEqual(m, mine);
  assert.deepEqual(a, { id: "all", name: "All", kind: "search", jql: ALL_JQL, group: null, filters: true, buttons: [], severity: null });
});

test("tabList: a view's buttons ride on its tab, a built-in's too", () => {
  const b = [{ label: "Triage all", task: "/triage", color: "red" }];
  const tabs = tabList([{ id: "sec", name: "Security", jql: "x", group: null, buttons: b }, { id: "all", name: "All", jql: "y", group: null, buttons: b }], { today: true });
  assert.deepEqual(tabs.map((t) => [t.id, t.buttons]), [["today", []], ["sec", b], ["mine", []], ["all", b]]);
});

test("BUILTIN_TABS are Mine's and All's defaults", () => {
  const tabs = tabList([], { today: true });
  assert.equal(BUILTIN_TABS.mine.jql, tabs.find((t) => t.id === "mine").jql);
  assert.equal(BUILTIN_TABS.all.name, "All");
});

test("tabList: a view's severity rides on its tab, a built-in's too, and is null otherwise", () => {
  const sev = { field: "customfield_10001", unrated: "No severity", levels: [{ values: ["High"], label: "S1", color: "red", attention: true }] };
  const tabs = tabList([
    { id: "sec", name: "Security", jql: "x", group: "severity", buttons: [], severity: sev },
    { id: "mine", name: "My bugs", jql: "y", group: "severity", buttons: [], severity: sev },
    { id: "ops", name: "Ops", jql: "z", group: null, buttons: [], severity: null },
    { id: "web", name: "Web", jql: "w", group: null },
  ], { today: true });
  assert.deepEqual(tabs.map((t) => [t.id, t.group, t.severity]), [["today", null, null], ["sec", "severity", sev], ["ops", null, null], ["web", null, null], ["mine", "severity", sev], ["all", null, null]]);
});

test("tabList: a view with id mine replaces Mine in place, keeping its filters", () => {
  const tabs = tabList([{ id: "mine", name: "My bugs", jql: "type = Bug", group: "type" }], { today: false });
  assert.deepEqual(tabs.map((t) => t.id), ["mine", "all"]);
  assert.deepEqual(tabs[0], { id: "mine", name: "My bugs", kind: "search", jql: "type = Bug", group: "type", filters: false, buttons: [], severity: null });
});

test("pickTab: a removed tab falls back to the first", () => {
  const tabs = tabList(views, { today: true });
  assert.equal(pickTab(tabs, "sec").id, "sec");
  assert.equal(pickTab(tabs, "gone").id, "today");
  assert.equal(pickTab(tabs, undefined).id, "today");
});

test("stepTab wraps", () => {
  const tabs = tabList(views, { today: true });
  assert.equal(stepTab(tabs, "all", 1), "today");
  assert.equal(stepTab(tabs, "today", -1), "all");
  assert.equal(stepTab(tabs, "sec", 1), "mine");
  assert.equal(stepTab(tabs, "sec", -1), "today");
});

test("stepTab from an id that is gone starts from the first tab", () => {
  const tabs = tabList(views, { today: true });
  assert.equal(stepTab(tabs, "gone", 1), "sec");
});

test("sectionsFor: by issue type, then status category", () => {
  const rows = [{ key: "SEC-1", type: "Task", category: "new" }, { key: "SEC-2", type: "Bug", category: "indeterminate" }, { key: "SEC-3", type: "Task", category: "done" }];
  const s = sectionsFor(rows, "type");
  assert.deepEqual(s.map((x) => x.title), ["Task", "Bug"]);
  assert.deepEqual(s[0].parts.map((p) => p.category), ["new", "done"]);
  assert.equal(sectionsFor(rows, null)[0].title, null);
});

test("sectionsFor: no group is one section over every row; a missing type is Other", () => {
  const rows = [{ key: "A-1", type: "Task", category: "done" }, { key: "A-2", type: null, category: "new" }];
  const one = sectionsFor(rows, null);
  assert.equal(one.length, 1);
  assert.deepEqual(one[0].parts.map((p) => p.category), ["new", "done"]);
  assert.deepEqual(sectionsFor(rows, "type").map((x) => x.title), ["Task", "Other"]);
  assert.deepEqual(sectionsFor([], "type"), []);
});

test("tabCountText", () => {
  assert.equal(tabCountText({}), "");
  assert.equal(tabCountText({ total: 9 }), "9");
  assert.equal(tabCountText({ total: 157 }), "99+");
  assert.equal(tabCountText({ total: 9, problem: { kind: "jql" } }), "!");
});

test("tabCountText: the edges", () => {
  assert.equal(tabCountText(), "");
  assert.equal(tabCountText({ total: 0 }), "0");
  assert.equal(tabCountText({ total: 99 }), "99");
  assert.equal(tabCountText({ total: 100 }), "99+");
  assert.equal(tabCountText({ problem: { kind: "auth" } }), "!");
  assert.equal(tabCountText({ total: 9, loading: true }), "9");
  assert.equal(tabCountText({ loading: true }), "");
});

test("todayCount: the brief's unread number, and '!' while Today's board or brief has a problem of its own", () => {
  const timeout = { kind: "timeout", message: "Jira took too long to answer." };
  const forbidden = { kind: "forbidden", message: "Jira says you don't have permission for this." };
  assert.deepEqual(todayCount({ count: 3, tone: "info" }, []), { total: 3 });
  assert.deepEqual(todayCount(null, [null, undefined]), { total: undefined });
  assert.equal(tabCountText(todayCount(null, [])), "");
  assert.deepEqual(todayCount({ count: 3, tone: "warn" }, [null, timeout]), { total: 3, problem: timeout });
  assert.equal(tabCountText(todayCount({ count: 3, tone: "warn" }, [null, timeout])), "!");
  assert.equal(todayCount(null, [forbidden, timeout]).problem, forbidden); // the board's first, then the brief's
  assert.equal(tabCountText(todayCount(null, [forbidden])), "!");
  assert.deepEqual(todayCount(undefined, undefined), { total: undefined });
});

// ---- Tabs on the page ----
import { countsDue, tabFilters, tabLayout } from "../src/shared/jira/views.js";
import { HIDDEN_EVERY_MS } from "../src/shared/jira/page.js";

test("countsDue: every searching tab but the shown one, every HIDDEN_EVERY_MS (at once the first time)", () => {
  const tabs = tabList(views, { today: true });
  const now = 1_000_000_000;
  assert.deepEqual(countsDue(tabs, "sec", undefined, now).map((t) => t.id), ["mine", "all"]);
  assert.deepEqual(countsDue(tabs, "mine", now - HIDDEN_EVERY_MS + 1, now), []);
  assert.deepEqual(countsDue(tabs, "mine", now - HIDDEN_EVERY_MS, now).map((t) => t.id), ["sec", "all"]);
  assert.deepEqual(countsDue(tabList([], { today: false }), "gone", null, now).map((t) => t.id), ["mine", "all"]);
});

test("tabLayout: the tab's own choice, else the layout before tabs, else the list", () => {
  assert.equal(tabLayout("board", "list"), "board");
  assert.equal(tabLayout("list", "board"), "list");
  assert.equal(tabLayout(undefined, "board"), "board");
  assert.equal(tabLayout(null, undefined), "list");
  assert.equal(tabLayout("junk", "board"), "board");
  assert.equal(tabLayout(undefined, "junk"), "list");
});

test("tabFilters: the All tab's own search first, then the page's filters", () => {
  const list = [{ id: "mine", name: "Assigned to me", jql: BUILTIN_FILTERS[0].jql, source: "builtin" }];
  const all = tabList([], { today: false })[1];
  assert.deepEqual(tabFilters(all, list), [{ id: "all", name: "All my issues", jql: ALL_JQL, source: "builtin" }, ...list]);
  // A view that replaces All: its search, under its name.
  const replaced = tabList(views, { today: false }).find((t) => t.id === "all");
  assert.deepEqual(tabFilters(replaced, list)[0], { id: "all", name: "Everything", jql: "assignee = currentUser()", source: "builtin" });
});

test("countTone / attentionTip", () => {
  assert.equal(countTone({ total: 3, attention: 1 }), "attention");
  assert.equal(countTone({ problem: { message: "x" }, attention: 2 }), "problem");
  assert.equal(countTone({ total: 3, attention: 0 }), "plain");
  assert.equal(attentionTip({ attention: 2 }), "2 need attention now");
  assert.equal(attentionTip({ total: 2 }), null);
});

test("countTone / attentionTip: no count at all, and a count that never heard of attention", () => {
  assert.equal(countTone(undefined), "plain");
  assert.equal(countTone(null), "plain");
  assert.equal(countTone({}), "plain");
  assert.equal(countTone({ total: 4 }), "plain");
  assert.equal(attentionTip(undefined), null);
  assert.equal(attentionTip({ attention: 0 }), null);
  assert.equal(attentionTip({ attention: 1 }), "1 needs attention now");
});

const severity = parseSeverity({ field: "customfield_10001", levels: [
  { values: ["Highest", "High"], label: "S1", color: "red", attention: true },
  { values: ["Medium"], label: "S2", color: "orange" },
  { values: ["Low"], label: "S3", color: "gray" } ] }, "v").severity;

test("tabAttentionJql: a tab with severity asks for its source's open tickets at an attention level; any other, nothing", () => {
  const jql = "project = X ORDER BY updated DESC";
  assert.equal(tabAttentionJql({ id: "sec", severity }, jql), attentionJql(jql, severity));
  assert.equal(tabAttentionJql({ id: "mine", severity: null }, jql), null);
  const calm = { ...severity, levels: severity.levels.map((l) => ({ ...l, attention: false })) };
  assert.equal(tabAttentionJql({ id: "sec", severity: calm }, jql), null);
});

test("keepAttention: a tab's new count keeps the attention number it had until its own attention search answers", () => {
  const problem = { kind: "badjql", message: "x" };
  assert.deepEqual(keepAttention({ total: 3, attention: 2 }, { total: 4 }, true), { total: 4, attention: 2 });
  assert.deepEqual(keepAttention({ total: 3, attention: 2 }, { problem }, true), { problem, attention: 2 });
  assert.deepEqual(keepAttention({ total: 3, attention: 0 }, { total: 4 }, true), { total: 4, attention: 0 });
  assert.deepEqual(keepAttention({ total: 3 }, { total: 4 }, true), { total: 4 });
  assert.deepEqual(keepAttention(undefined, { total: 4 }, true), { total: 4 });
  // A tab with no attention search (now): none kept.
  assert.deepEqual(keepAttention({ total: 3, attention: 2 }, { total: 4 }, false), { total: 4 });
});

test("withAttention: the attention search's answer on the tab's count; no count, or no number, changes nothing", () => {
  assert.deepEqual(withAttention({ total: 4, loading: true }, 2), { total: 4, loading: true, attention: 2 });
  assert.deepEqual(withAttention({ total: 4, attention: 2 }, 0), { total: 4, attention: 0 });
  assert.deepEqual(withAttention({ total: 4, attention: 2 }, undefined), { total: 4, attention: 2 });
  assert.equal(withAttention(undefined, 2), undefined);
});

test("countTip: a failed search says why; else the attention tip; else none", () => {
  assert.equal(countTip({ problem: { message: "Bad JQL.", hint: "Fix it." }, attention: 2 }), "Bad JQL. Fix it.");
  assert.equal(countTip({ problem: { message: "Bad JQL." } }), "Bad JQL.");
  assert.equal(countTip({ total: 3, attention: 2 }), "2 need attention now");
  assert.equal(countTip({ total: 3, attention: 1 }), "1 needs attention now");
  assert.equal(countTip({ total: 3, attention: 0 }), null);
  assert.equal(countTip({ total: 3 }), null);
  assert.equal(countTip(undefined), null);
});

test("listSections: a tab grouped by severity gets the box and the severity sections; any other, no box and sectionsFor's", () => {
  const rows = [
    { key: "A-1", type: "Bug", severity: "High", category: "new" }, { key: "A-2", type: "Task", severity: "Low", category: "indeterminate" },
    { key: "A-3", type: "Bug", severity: null, category: "done" },
  ];
  assert.deepEqual(listSections(rows, { group: "severity", severity }), severitySections(rows, severity));
  assert.deepEqual(listSections(rows, { group: "type", severity }), { attention: null, sections: sectionsFor(rows, "type") });
  assert.deepEqual(listSections(rows, { group: null, severity: null }), { attention: null, sections: sectionsFor(rows, null) });
  // No level asks for attention: no box, the sections all the same.
  const calm = { ...severity, levels: severity.levels.map((l) => ({ ...l, attention: false })) };
  assert.deepEqual(listSections(rows, { group: "severity", severity: calm }), { attention: null, sections: severitySections(rows, calm).sections });
  // "severity" without a block (the settings never give one): one section over every row, as before.
  assert.deepEqual(listSections(rows, { group: "severity", severity: null }), { attention: null, sections: sectionsFor(rows, null) });
});

test("tabReload: a changed search starts a tab over; a changed severity alone searches it again; else it is kept", () => {
  const tab = { id: "sec", jql: "project = SEC", severity: null };
  // New, or another search: starts over (as before severity).
  assert.equal(tabReload(undefined, tab), "restart");
  assert.equal(tabReload(tab, { ...tab, jql: "project = X" }), "restart");
  assert.equal(tabReload(tab, { ...tab, jql: "project = X", severity }), "restart");
  // Nothing changed, or the same block parsed again (another object): kept.
  assert.equal(tabReload(tab, { ...tab }), "keep");
  assert.equal(tabReload({ ...tab, severity }, { ...tab, severity: JSON.parse(JSON.stringify(severity)) }), "keep");
  // The same search with a block added, removed or changed: searched again.
  assert.equal(tabReload(tab, { ...tab, severity }), "research");
  assert.equal(tabReload({ ...tab, severity }, tab), "research");
  assert.equal(tabReload({ ...tab, severity }, { ...tab, severity: { ...severity, field: "priority" } }), "research");
  const calmer = { ...severity, levels: severity.levels.map((l) => ({ ...l, attention: false })) };
  assert.equal(tabReload({ ...tab, severity }, { ...tab, severity: calmer }), "research");
  const relabelled = { ...severity, levels: severity.levels.map((l, i) => (i ? l : { ...l, label: "Top" })) };
  assert.equal(tabReload({ ...tab, severity }, { ...tab, severity: relabelled }), "research");
});

test("dropAttention: a tab's count without its attention number, the rest kept; no count stays none", () => {
  const problem = { kind: "badjql", message: "x" };
  assert.deepEqual(dropAttention({ total: 4, attention: 2 }), { total: 4 });
  assert.deepEqual(dropAttention({ problem, attention: 2, loading: true }), { problem, loading: true });
  assert.deepEqual(dropAttention({ total: 4 }), { total: 4 });
  assert.equal(dropAttention(undefined), undefined);
});

test("attentionFailure: a rejected or forbidden token takes the page; Jira refusing the search is said; the rest stays quiet", () => {
  assert.equal(attentionFailure("auth"), "page");
  assert.equal(attentionFailure("forbidden"), "page");
  assert.equal(attentionFailure("invalid"), "rejected");
  for (const kind of ["offline", "timeout", "server", "tls", "notfound", "unknown"]) assert.equal(attentionFailure(kind), "quiet", kind);
});

test("attentionRejected: a rejection is said only while the tab asks the same search", () => {
  const rejection = { jql: "(project = X) AND cf[10001] in (\"Critcal\") AND statusCategory != Done", message: "Jira refused the request." };
  assert.equal(attentionRejected(rejection, rejection.jql), "Jira refused the request.");
  assert.equal(attentionRejected(rejection, "(project = X) AND cf[10001] in (\"Critical\") AND statusCategory != Done"), null);
  assert.equal(attentionRejected(rejection, null), null);
  assert.equal(attentionRejected(undefined, rejection.jql), null);
});
