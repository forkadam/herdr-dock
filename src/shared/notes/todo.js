// Markdown to-do lines. Pure: lines are matched and rewritten one at a time, so
// every byte outside a changed line (line endings included) is kept.

const TASK = /^\s*[-*] \[( |x|X)\] /;
const BOX = /^(\s*[-*] \[)[ xX](\] )/;
const AGENT_TAG = / #agent$/;

// Splits into lines, each { body, eol } where eol is "\r\n", "\n" or "" (last line only).
function splitLines(text) {
  const out = [];
  const re = /([^\n]*?)(\r?\n|$)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === "") break;
    out.push({ body: m[1], eol: m[2] });
  }
  return out;
}

function parseLine(body, line) {
  const m = TASK.exec(body);
  if (!m) return null;
  const rest = body.slice(m[0].length);
  const agent = AGENT_TAG.test(rest);
  return { line, done: m[1] !== " ", text: agent ? rest.replace(AGENT_TAG, "") : rest, agent, raw: body };
}

export function parseTodos(text) {
  const items = [];
  splitLines(text).forEach((l, i) => {
    const item = parseLine(l.body, i);
    if (item) items.push(item);
  });
  return items;
}

export function toggleTodo(fileText, item, done) {
  const lines = splitLines(fileText);
  const at = lines.findIndex((l) => l.body === item.raw && TASK.test(l.body));
  if (at < 0) return null;
  lines[at].body = lines[at].body.replace(BOX, `$1${done ? "x" : " "}$2`);
  return lines.map((l) => l.body + l.eol).join("");
}

export function addTodo(fileText, text, { agent } = {}) {
  const eol = fileText.includes("\r\n") ? "\r\n" : "\n";
  const clean = String(text).replace(/\r\n|\r|\n/g, " ");
  const lead = fileText === "" || /\n$/.test(fileText) ? "" : eol;
  return `${fileText}${lead}- [ ] ${clean}${agent ? " #agent" : ""}${eol}`;
}

export function clearDone(fileText) {
  return splitLines(fileText)
    .filter((l) => {
      const m = TASK.exec(l.body);
      return !(m && m[1] !== " ");
    })
    .map((l) => l.body + l.eol)
    .join("");
}

export function openCount(fileText) {
  return parseTodos(fileText).filter((t) => !t.done).length;
}
