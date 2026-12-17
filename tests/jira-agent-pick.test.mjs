// The Jira page's agent pill, its pure part: which agents the menu lists, the picked one, and a launch command with
// that agent's argv.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE, agentChoices, pickedAgent, taskArgv, withAgent } from "../src/shared/jira/agent-pick.js";

const codex = { key: "codex", name: "Codex", run: ["codex"], installed: true, icon: "icons/codex.svg", tint: true };
const claude = { key: "claude", name: "Claude Code", run: ["claude"], installed: true, icon: "icons/claude.svg", tint: false };
const known = [codex, claude, { key: "gemini", name: "Gemini", run: ["gemini"], installed: false }, { key: "x", name: "X", run: [], installed: true }];

test("agentChoices: installed agents with a run, Claude first", () => {
  const c = agentChoices(known);
  assert.deepEqual(c.map((a) => a.key), ["claude", "codex"]);
  assert.equal(c[0].name, "Claude Code");
  assert.equal(c[0].icon, "icons/claude.svg");
  assert.deepEqual(c[1], { key: "codex", name: "Codex", run: ["codex"], icon: "icons/codex.svg", tint: true });
});

test("agentChoices: nothing known gives Claude alone", () => {
  for (const k of [undefined, null, [], "x"]) assert.deepEqual(agentChoices(k), [CLAUDE]);
});

test("agentChoices: Claude missing from known is still first", () => {
  const c = agentChoices([codex]);
  assert.deepEqual(c.map((a) => a.key), ["claude", "codex"]);
  assert.equal(c[0], CLAUDE);
});

test("agentChoices: a repeated key keeps the first", () => {
  const c = agentChoices([codex, { ...codex, run: ["codex", "--other"] }]);
  assert.deepEqual(c.filter((a) => a.key === "codex").map((a) => a.run), [["codex"]]);
});

test("agentChoices: an agy entry runs with -i", () => {
  const c = agentChoices([{ key: "antigravity", name: "Antigravity", run: ["agy"], installed: true }]);
  assert.deepEqual(c.find((a) => a.key === "antigravity").run, ["agy", "-i"]);
});

test("taskArgv: agy gets -i once, others unchanged", () => {
  const plain = ["agy"];
  assert.deepEqual(taskArgv(plain), ["agy", "-i"]);
  assert.deepEqual(plain, ["agy"]);
  assert.deepEqual(taskArgv(["agy", "-i"]), ["agy", "-i"]);
  assert.deepEqual(taskArgv(["/opt/bin/agy.exe", "--x"]), ["/opt/bin/agy.exe", "--x", "-i"]);
  assert.deepEqual(taskArgv(["C:\\tools\\agy.exe"]), ["C:\\tools\\agy.exe", "-i"]);
  assert.deepEqual(taskArgv(["codex"]), ["codex"]);
  assert.deepEqual(taskArgv(["gemini"]), ["gemini"]);
});

test("taskArgv: opencode gets --prompt (its extra word is otherwise a project folder)", () => {
  assert.deepEqual(taskArgv(["opencode"]), ["opencode", "--prompt"]);
  assert.deepEqual(taskArgv(["opencode", "--prompt"]), ["opencode", "--prompt"]);
});

test("pickedAgent: a key not listed is Claude", () => {
  const c = agentChoices(known);
  assert.equal(pickedAgent(c, "agy").key, "claude");
  assert.equal(pickedAgent(c, null).key, "claude");
  assert.equal(pickedAgent(c, "codex").key, "codex");
});

test("withAgent: swaps argv in tab.new and space.new, leaves the rest", () => {
  const tab = { command: "tab.new", args: { name: "K-1", argv: ["claude"], task: "go", folder: "/f", space: "s1" } };
  assert.deepEqual(withAgent(tab, ["codex"]), { command: "tab.new", args: { name: "K-1", argv: ["codex"], task: "go", folder: "/f", space: "s1" } });
  assert.deepEqual(tab.args.argv, ["claude"]);
  const space = { command: "space.new", args: { name: "app", folder: "/f", tab: "K-1", argv: ["claude"], task: "go" } };
  assert.deepEqual(withAgent(space, ["agy", "-i"]).args, { name: "app", folder: "/f", tab: "K-1", argv: ["agy", "-i"], task: "go" });
  assert.equal(withAgent(null, ["codex"]), null);
});
