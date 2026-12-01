import test from "node:test";
import assert from "node:assert/strict";
import { dayOf, nextName, noteFileName, noteText, parseNote, safeTitle, stamp } from "../src/shared/notes/note.js";

test("agent header in order", () => assert.equal(
  noteText({ created: "2026-12-01T14:02", source: "agent", repo: "herdr-dock", branch: "main", body: "Hi" }),
  "---\ntype: quick-note\ncreated: 2026-12-01T14:02\nsource: agent\nrepo: herdr-dock\nbranch: main\ntags: [quick-note]\nrelated_notes: []\n---\n\nHi\n"));
test("my note has no repo/branch", () => assert.ok(!noteText({ created: "x", source: "me", body: "" }).includes("repo:")));
test("repo only when known", () => {
  const t = noteText({ created: "x", source: "agent", repo: "r", body: "b" });
  assert.ok(t.includes("repo: r\n") && !t.includes("branch:"));
});
test("body kept exactly, one trailing newline", () => {
  assert.ok(noteText({ created: "x", source: "me", body: "a\n\n b  \n" }).endsWith("---\n\na\n\n b  \n"));
  assert.ok(noteText({ created: "x", source: "me", body: "a" }).endsWith("\n\na\n"));
});
test("stamp and dayOf use local time", () => {
  const d = new Date(2026, 11, 1, 9, 5);
  assert.equal(stamp(d), "2026-12-01T09:05");
  assert.equal(dayOf(d), "2026-12-01");
});
test("round trip", () => {
  const p = parseNote(noteText({ created: "2026-12-01T14:02", source: "agent", repo: "r", branch: "main", body: "Hi" }));
  assert.equal(p.header.type, "quick-note");
  assert.equal(p.header.created, "2026-12-01T14:02");
  assert.equal(p.header.repo, "r");
  assert.deepEqual(p.header.tags, ["quick-note"]);
  assert.deepEqual(p.header.related_notes, []);
  assert.equal(p.body, "Hi\n");
});
test("CRLF header parses", () => assert.equal(parseNote("---\r\nsource: me\r\ntags: [a, b]\r\n---\r\nB").header.tags[1], "b"));
test("leading BOM tolerated", () => assert.equal(parseNote("﻿---\nsource: me\n---\nB").header.source, "me"));
test("quoted values are unquoted", () => {
  const h = parseNote("---\ncreated: \"2026-12-01T14:02\"\nsource: 'me'\n---\nB").header;
  assert.equal(h.created, "2026-12-01T14:02");
  assert.equal(h.source, "me");
});
test("no header", () => assert.equal(parseNote("just text").header, null));
test("no header keeps text as body", () => assert.equal(parseNote("just text").body, "just text"));
test("unclosed header is not a header", () => assert.equal(parseNote("---\nsource: me\nbody").header, null));
test("body after header", () => assert.equal(parseNote("---\nsource: me\n---\nline1\nline2").body, "line1\nline2"));
for (const [t, want] of [["a/b: c?", "ab c"], ["  ", "Untitled"], ["con", "_con"], ["end. ", "end"], ["a  b", "a b"], ["x\u0001y", "xy"], ["COM3", "_COM3"], ["lpt9", "_lpt9"], ["console", "console"], ["", "Untitled"]])
  test(`safeTitle ${JSON.stringify(t)}`, () => assert.equal(safeTitle(t), want));
test("safeTitle caps at 120", () => assert.equal(safeTitle("a".repeat(300)).length, 120));
test("file name", () => assert.equal(noteFileName("{date} {title}.md", { date: new Date(2026, 11, 1, 9), title: "Idea" }), "2026-12-01 Idea.md"));
test("file name adds .md", () => assert.equal(noteFileName("{title}", { date: new Date(2026, 11, 1), title: "Idea" }), "Idea.md"));
test("first try keeps the name", () => assert.equal(nextName("2026-12-01 Idea.md", 1), "2026-12-01 Idea.md"));
test("second try", () => assert.equal(nextName("2026-12-01 Idea.md", 2), "2026-12-01 Idea 2.md"));
test("third try", () => assert.equal(nextName("Idea.md", 3), "Idea 3.md"));
test("title with replacement patterns is kept literally", () => assert.equal(noteFileName("{date} {title}.md", { date: new Date(2026, 11, 1), title: "$$ ideas $&" }), "2026-12-01 $$ ideas $&.md"));
test("safeTitle cap never splits an emoji", () => {
  const t = safeTitle("a".repeat(119) + "\u{1F600}\u{1F600}");
  assert.equal(Array.from(t).length, 120);
  assert.equal(t, "a".repeat(119) + "\u{1F600}");
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(t));
});
