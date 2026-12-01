import test from "node:test";
import assert from "node:assert/strict";
import { addTodo, clearDone, openCount, parseTodos, toggleTodo } from "../src/shared/notes/todo.js";

const F = "# To-do\r\n- [ ] a\r\n- [x] b #agent\r\nnotes\r\n";
test("parse", () => assert.deepEqual(parseTodos(F).map((t) => [t.text, t.done, t.agent]), [["a", false, false], ["b", true, true]]));
test("parse gives line index and raw without line ending", () => {
  const t = parseTodos(F);
  assert.deepEqual(t.map((x) => [x.line, x.raw]), [[1, "- [ ] a"], [2, "- [x] b #agent"]]);
});
test("parse accepts * bullets, indent and capital X; ignores non-tasks", () => {
  const t = parseTodos("  * [X] deep\n- [] no\n-[ ] no\n- [ ]no\ntext - [ ] x\n");
  assert.deepEqual(t.map((x) => [x.text, x.done, x.line]), [["deep", true, 0]]);
});
test("toggle by text keeps CRLF and other lines", () => assert.equal(toggleTodo(F, { raw: "- [ ] a" }, true), "# To-do\r\n- [x] a\r\n- [x] b #agent\r\nnotes\r\n"));
test("toggle back to open keeps indent, bullet, agent tag", () =>
  assert.equal(toggleTodo("x\n  * [X] b #agent\n", { raw: "  * [X] b #agent" }, false), "x\n  * [ ] b #agent\n"));
test("toggle a vanished line → null", () => assert.equal(toggleTodo(F, { raw: "- [ ] zzz" }, true), null));
test("toggle hits the first equal line only, keeps missing final newline and mixed endings", () =>
  assert.equal(toggleTodo("- [ ] a\n- [ ] a\r\n- [ ] a", { raw: "- [ ] a" }, true), "- [x] a\n- [ ] a\r\n- [ ] a"));
test("toggle last line without newline", () => assert.equal(toggleTodo("- [ ] a", { raw: "- [ ] a" }, true), "- [x] a"));
test("add as agent", () => assert.equal(addTodo("- [ ] a", "x\ny", { agent: true }), "- [ ] a\n- [ ] x y #agent\n"));
test("add plain, to a file already ending in newline", () => assert.equal(addTodo("- [ ] a\n", "b", { agent: false }), "- [ ] a\n- [ ] b\n"));
test("add uses CRLF when the file does", () => assert.equal(addTodo("# T\r\n- [ ] a", "b\r\nc", { agent: false }), "# T\r\n- [ ] a\r\n- [ ] b c\r\n"));
test("add to empty file", () => assert.equal(addTodo("", "a", { agent: false }), "- [ ] a\n"));
test("clear done", () => assert.equal(clearDone(F), "# To-do\r\n- [ ] a\r\nnotes\r\n"));
test("clear done keeps the rest byte for byte", () => assert.equal(clearDone("- [x] a\n- [ ] b\nend"), "- [ ] b\nend"));
test("clear done drops a done last line without newline", () => assert.equal(clearDone("- [ ] a\n- [x] b"), "- [ ] a\n"));
test("open count", () => assert.equal(openCount(F), 1));
