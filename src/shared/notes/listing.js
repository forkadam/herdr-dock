// Listing the notes folder (pure, no host or Node imports): NODE_LIST is a script string run with `node -e`; its one
// JSON line is turned into rows here. Paths arrive as argv, never inside the script text. Each file's `head` is only its
// header block (a first line `---` to the closing `---`, at most 4096 code points), or "" with no header: the body is
// never sent, so a folder of many notes stays well under Herdr's exec output cap.
import { parseNote } from "./note.js";

export const NODE_LIST = [
  "const fs=require('fs'),path=require('path');",
  "const dir=process.argv[1];",
  "try{",
  "const files=[];",
  "for(const e of fs.readdirSync(dir,{withFileTypes:true})){",
  "if(!/\\.md$/i.test(e.name))continue;",
  "const p=path.join(dir,e.name);",
  "try{",
  "const st=fs.statSync(p);if(!st.isFile())continue;",
  "const fd=fs.openSync(p,'r');let head='';",
  "try{const buf=Buffer.alloc(16384);const n=fs.readSync(fd,buf,0,buf.length,0);",
  "const m=/^---\\r?\\n(?:[\\s\\S]*?\\r?\\n)?---(?:\\r?\\n|$)/.exec(buf.toString('utf8',0,n).replace(/^\\uFEFF/,''));",
  "head=m?Array.from(m[0]).slice(0,4096).join(''):''}finally{fs.closeSync(fd)}",
  "files.push({name:e.name,mtimeMs:st.mtimeMs,size:st.size,head});",
  "}catch{}",
  "}",
  "console.log(JSON.stringify({ok:true,files}));",
  "}catch(e){",
  "console.log(JSON.stringify(e&&e.code==='ENOENT'?{ok:false,missing:true}:{ok:false,missing:false,error:String(e&&e.message||e)}));",
  "}",
].join("");

const MAX_NOTE_BYTES = 1048576;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// "today 14:02", "yesterday 09:10", "Nov 29", or "Nov 29, 2025" in another year.
export function whenText(ms, now) {
  const d = new Date(ms);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const today = startOfDay(now);
  const day = startOfDay(d);
  if (day === today) return `today ${time}`;
  if (day === startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return `yesterday ${time}`;
  const date = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? date : `${date}, ${d.getFullYear()}`;
}

// -> { ok: true, notes: NoteRow[] } (newest first, the to-do file left out) | { ok: false, missing, error? }
export function parseListing(stdout, { todoName, now }) {
  let data;
  try {
    data = JSON.parse(String(stdout ?? "").trim().split("\n").pop());
  } catch {
    return { ok: false, missing: false, error: "couldn't read the folder listing" };
  }
  if (!data || data.ok !== true || !Array.isArray(data.files)) {
    return data?.error ? { ok: false, missing: Boolean(data.missing), error: String(data.error) } : { ok: false, missing: Boolean(data?.missing) };
  }
  const notes = [];
  for (const f of data.files) {
    if (f.name === todoName) continue;
    const { header } = parseNote(String(f.head ?? ""));
    const created = header?.created ? Date.parse(header.created) : NaN;
    const createdMs = Number.isNaN(created) ? f.mtimeMs : created;
    const source = header?.source === "me" || header?.source === "agent" ? header.source : null;
    notes.push({
      name: f.name,
      title: f.name.replace(/\.md$/i, "").replace(/^\d{4}-\d{2}-\d{2} /, ""),
      createdMs,
      when: whenText(createdMs, now),
      source,
      repo: header?.repo ? String(header.repo) : null,
      tooBig: f.size > MAX_NOTE_BYTES,
    });
  }
  notes.sort((a, b) => b.createdMs - a.createdMs);
  return { ok: true, notes };
}
