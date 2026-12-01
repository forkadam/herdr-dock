// The note file format (pure, no host imports): the Obsidian-style header, reading it back, and safe file names.
const pad = (n) => String(n).padStart(2, "0");

export function dayOf(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function stamp(date) {
  return `${dayOf(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function noteText({ created, source, repo, branch, body }) {
  const lines = ["---", "type: quick-note", `created: ${created}`, `source: ${source}`];
  if (repo) lines.push(`repo: ${repo}`);
  if (branch) lines.push(`branch: ${branch}`);
  lines.push("tags: [quick-note]", "related_notes: []", "---", "");
  const text = body ?? "";
  return `${lines.join("\n")}\n${text === "" || text.endsWith("\n") ? text : `${text}\n`}`;
}

function scalar(raw) {
  const v = raw.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) return v.slice(1, -1);
  return v;
}

function value(raw) {
  const v = raw.trim();
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    return inner === "" ? [] : inner.split(",").map(scalar);
  }
  return scalar(v);
}

export function parseNote(text) {
  const src = text.replace(/^\uFEFF/, "");
  const lines = src.split("\n");
  if (lines[0].replace(/\r$/, "") !== "---") return { header: null, body: text };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].replace(/\r$/, "") === "---") { end = i; break; }
  }
  if (end < 0) return { header: null, body: text };
  const header = {};
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z0-9_-]+):(.*)$/.exec(line.replace(/\r$/, ""));
    if (m) header[m[1]] = value(m[2]);
  }
  let rest = lines.slice(end + 1);
  if (rest.length > 1 && rest[0].replace(/\r$/, "") === "") rest = rest.slice(1);
  return { header, body: rest.join("\n") };
}

const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

export function safeTitle(title) {
  let t = String(title ?? "")
    .replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  t = Array.from(t).slice(0, 120).join("").replace(/[. ]+$/, "");
  if (t === "") return "Untitled";
  return RESERVED.test(t) ? `_${t}` : t;
}

export function noteFileName(pattern, { date, title }) {
  const name = pattern.replace(/\{date\}/g, () => dayOf(date)).replace(/\{title\}/g, () => safeTitle(title));
  return /\.md$/i.test(name) ? name : `${name}.md`;
}

export function nextName(name, attempt) {
  if (attempt <= 1) return name;
  const m = /^(.*?)(\.md)?$/i.exec(name);
  return `${m[1]} ${attempt}${m[2] ?? ".md"}`;
}
