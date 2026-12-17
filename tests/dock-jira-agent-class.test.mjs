// Loads dock-jira's real class against stubbed host modules: the agent pill beside Start work picks the agent the next
// Start work, Start in…, Finish or row ▶ launches; after one launch it is Claude again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resetHost, handlers, texts, clearTexts } from "./fixtures/host-stubs.mjs";

const herdr = await import("herdr");
const { default: Jira } = await import("../src/mods/dock-jira/main.js");
const { issueDetail } = await import("../src/shared/jira/model.js");

const t = herdr.theme();
const settingsPath = "C:/home/app/herdr-dock/jira-work.json";
const tokenPath = "C:/home/app/herdr-dock/secrets/jira-work.token";
const KNOWN = [
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true, icon: "icons/claude.svg", tint: false },
  { key: "codex", name: "Codex", run: ["codex"], installed: true, icon: "icons/codex.svg", tint: true },
];

function makeCx() {
  const cx = { spawn: (f) => { cx.tasks.push(f(cx)); }, tasks: [], notify() {}, stop_propagation() {},
    timer: { every() {} }, focus_handle: () => ({ focus() {} }), sleep: async () => {} };
  return cx;
}
const settle = async (cx) => { while (cx.tasks.length) await cx.tasks.shift(); };

// A connected page with `extra` settings, Herdr knowing `known` agents (loaded), and the probe finding every folder.
async function page({ extra = {}, known = KNOWN } = {}) {
  resetHost();
  herdr.data.files.set(settingsPath, JSON.stringify({ v: 1, baseUrl: "https://j.example.com", startTask: "go {key}", actions: [{ finish: "fin {key}" }], ...extra }));
  herdr.data.files.set(tokenPath, "tok");
  herdr.data.knownAgents = known;
  herdr.data.exec = async (_c, args) => ({ code: 0, stdout: JSON.stringify({ home: "/home/u", exists: args.slice(3).map(() => true) }) });
  const cx = makeCx();
  const p = new Jira(); p.init({}, cx);
  await p.load();
  await p.loadAgents();
  p.connected = true;
  p.state(p.tab().id).fetchedAt = Date.now();
  herdr.data.checking = false;
  return { p, cx };
}

const MAPPED = { projects: { K: "/work/k" } };
const row = (key) => ({ key, summary: `summary ${key}`, status: "To Do", type: "Task", project: "K" });
const detail = (key) => issueDetail({ key, fields: { summary: `summary ${key}`, status: { name: "To Do" }, issuetype: { name: "Task" }, description: "d" } }, "https://j.example.com");
const lastArgv = () => herdr.data.runs.at(-1)?.[1]?.argv;

test("the pill lists Claude and installed agents; Claude by default", async () => {
  const { p } = await page();
  p.detail = detail("K-1"); p.selected = "K-1";
  clearTexts();
  p.detailView(t);
  assert.ok(handlers()["jira-agent-claude:on_click"]);
  assert.ok(handlers()["jira-agent-codex:on_click"]);
  assert.ok(texts().includes("Claude Code"));
  assert.equal(p.agentChoice().key, "claude");
});

test("picking in the menu sets the pill and closes the menu", async () => {
  const { p, cx } = await page();
  p.detail = detail("K-1"); p.selected = "K-1";
  p.agentOpen = true;
  p.detailView(t);
  handlers()["jira-agent-codex:on_click"]({}, cx);
  assert.equal(p.agentChoice().key, "codex");
  assert.equal(p.agentOpen, false);
});

test("Start work launches the picked agent, then the pill is Claude again", async () => {
  const { p, cx } = await page({ extra: MAPPED });
  p.pickAgent("codex", cx);
  p.startWork(detail("K-1"), cx);
  await settle(cx);
  assert.deepEqual(lastArgv(), ["codex"]);
  assert.equal(herdr.data.runs.at(-1)[1].task, "go K-1");
  assert.equal(p.agentPick, null);
  p.startWork(detail("K-1"), cx);
  await settle(cx);
  assert.deepEqual(lastArgv(), ["claude"]);
});

test("Finish launches the picked agent, then back to Claude", async () => {
  const { p, cx } = await page({ extra: MAPPED });
  p.pickAgent("codex", cx);
  p.finishWork(detail("K-1"), cx);
  await settle(cx);
  const [, args] = herdr.data.runs.at(-1);
  assert.deepEqual(args.argv, ["codex"]);
  assert.equal(args.tab ?? args.name, "K-1 finish");
  assert.equal(p.agentPick, null);
});

test("row ▶ launches the picked agent", async () => {
  const { p, cx } = await page({ extra: MAPPED });
  p.pickAgent("codex", cx);
  p.row(t, row("K-1"), 0, 80);
  handlers()["jira-start-K-1:on_click"]({}, cx);
  await settle(cx);
  assert.deepEqual(lastArgv(), ["codex"]);
  assert.equal(p.agentPick, null);
});

test("Esc in the folder picker keeps the pick; the next pick there launches it", async () => {
  const { p, cx } = await page();
  p.pickAgent("codex", cx);
  p.startWork(detail("K-1"), cx);
  await settle(cx);
  assert.ok(p.picker);
  p.pickerKeyDown({ key: "escape" }, cx);
  assert.equal(p.picker, null);
  assert.equal(herdr.data.runs.length, 0);
  assert.equal(p.agentPick, "codex");
  p.startWork(detail("K-1"), cx);
  await settle(cx);
  p.pickEntry(p.picker.rows.length, cx); // Here
  assert.deepEqual(lastArgv(), ["codex"]);
  assert.equal(p.agentPick, null);
});

test("a refused launch keeps the pick", async () => {
  const { p, cx } = await page({ extra: MAPPED });
  p.pickAgent("codex", cx);
  herdr.data.runThrows = "no";
  p.startWork(detail("K-1"), cx);
  await settle(cx);
  assert.equal(p.agentPick, "codex");
  assert.equal(p.actionMsg.ok, false);
});

test("knownAgents fails: only Claude, Start launches claude", async () => {
  const { p, cx } = await page({ extra: MAPPED, known: new Error("down") });
  assert.deepEqual(p.agents.map((a) => a.key), ["claude"]);
  p.pickAgent("codex", cx); // not listed: Claude
  p.startWork(detail("K-1"), cx);
  await settle(cx);
  assert.deepEqual(lastArgv(), ["claude"]);
});

test("an agy pick launches agy -i", async () => {
  const { p, cx } = await page({ extra: MAPPED, known: [...KNOWN, { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true }] });
  p.pickAgent("antigravity", cx);
  p.startWork(detail("K-1"), cx);
  await settle(cx);
  assert.deepEqual(lastArgv(), ["agy", "-i"]);
});

test("tooltips name the picked agent", async () => {
  const { p, cx } = await page();
  p.pickAgent("codex", cx);
  assert.equal(p.agentChoice().name, "Codex");
});

test("the agent command opens and closes the pill's menu on the open issue", async () => {
  const { p, cx } = await page();
  p.command("agent", cx);
  assert.equal(p.agentOpen, false); // no issue open
  p.detail = detail("K-1");
  p.command("agent", cx);
  assert.equal(p.agentOpen, true);
  p.command("agent", cx);
  assert.equal(p.agentOpen, false);
});
