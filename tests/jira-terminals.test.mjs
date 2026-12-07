// A ticket's terminals (src/shared/jira/terminals.js, pure): Herdr's agents grouped by the ticket key their tab is
// named after (Start work names the tab KEY, Finish "KEY finish").
import test from "node:test";
import assert from "node:assert/strict";
import { markerTone, statusWord, terminalsTip, ticketTerminals } from "../src/shared/jira/terminals.js";

const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true };
const a = (tab_name, status, pane = tab_name, space_name = "herdr-dock") => ({ tab_name, status, pane, space_name, program: CLAUDE });

test("ticketTerminals: Start's and Finish's tabs, most urgent first", () => {
  const m = ticketTerminals([a("TEM61510-123", "idle", "p1"), a("TEM61510-123 finish", "blocked", "p2")]);
  assert.deepEqual(m.get("TEM61510-123").map((x) => x.pane), ["p2", "p1"]);
  assert.deepEqual(m.get("TEM61510-123")[0], { pane: "p2", name: "TEM61510-123 finish", space: "herdr-dock", status: "blocked", program: CLAUDE });
});

test("ticketTerminals: no prefix collision, no lowercase, no bare number", () => {
  const m = ticketTerminals([a("TEM61510-123", "idle"), a("tem61510-12", "idle"), a("3", "idle"), a("TEM61510-12x", "idle")]);
  assert.deepEqual([...m.keys()], ["TEM61510-123"]);
  assert.equal(m.has("TEM61510-12"), false);
});

test("ticketTerminals: ties sort by name; bad input is empty", () => {
  const m = ticketTerminals([a("K-1 b", "working", "pb"), a("K-1 a", "working", "pa")]);
  assert.deepEqual(m.get("K-1").map((x) => x.name), ["K-1 a", "K-1 b"]);
  assert.equal(ticketTerminals(null).size, 0);
  assert.equal(ticketTerminals([{ status: "idle" }]).size, 0);
});

test("ticketTerminals: urgency order is blocked, done, working, idle", () => {
  const m = ticketTerminals([a("K-1 w", "working"), a("K-1 i", "idle"), a("K-1 d", "done"), a("K-1 b", "blocked")]);
  assert.deepEqual(m.get("K-1").map((x) => x.status), ["blocked", "done", "working", "idle"]);
});

test("statusWord / terminalsTip", () => {
  assert.equal(statusWord("blocked"), "Needs you");
  assert.equal(statusWord("done"), "Done");
  assert.equal(statusWord("working"), "Working");
  assert.equal(statusWord("idle"), "Idle");
  assert.equal(terminalsTip(ticketTerminals([a("K-1", "done")]).get("K-1")), "K-1 · herdr-dock · Done");
});

test("markerTone: each status its own theme colour; idle (and anything else) the accent, never the dim idle grey", () => {
  assert.equal(markerTone("blocked"), "blocked");
  assert.equal(markerTone("working"), "working");
  assert.equal(markerTone("done"), "done");
  assert.equal(markerTone("idle"), "accent");
  assert.equal(markerTone(undefined), "accent");
});
