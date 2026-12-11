// ConfigMaps and Secrets for the Kubernetes page (pure: no host or Node imports): the two lists (names and key names,
// from one go-template), a ConfigMap's detail from its JSON, a Secret's keys, one Secret value's reply, and the part of
// a value that is drawn. A Secret's value is never part of a list or of its detail.

const field = (s) => (s === "<no value>" ? "" : s ?? ""); // what a go-template prints for a missing field
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const keysOf = (s) => String(s ?? "").split(",").filter(Boolean);

// `get configmaps|secrets -o go-template=CONFIG_LIST_TEMPLATE` -> [{ name, type ("" for a ConfigMap), keys, created }]
export function parseConfigList(stdout) {
  const out = [];
  for (const raw of String(stdout || "").replace(/\r/g, "").split("\n")) {
    const f = raw.split("\t");
    if (f.length < 4 || !f[0]) continue;
    out.push({ name: f[0], type: field(f[1]), keys: keysOf(f[2]), created: field(f[3]) });
  }
  return out.sort((a, b) => byName(a.name, b.name));
}

const base64Bytes = (s) => { const t = String(s ?? "").replace(/\s/g, ""); return Math.max(0, Math.floor((t.length * 3) / 4) - (t.endsWith("==") ? 2 : t.endsWith("=") ? 1 : 0)); };

// `get configmap <name> -o json` -> { name, namespace, created, data: [{ key, value }], binary: [{ key, bytes }] }
export function configMapDetail(jsonText) {
  let o;
  try { o = JSON.parse(jsonText); } catch { throw new Error("configmap: not JSON"); }
  if (!o || typeof o !== "object") throw new Error("configmap: not JSON");
  const m = o.metadata || {};
  return {
    name: m.name ?? "", namespace: m.namespace ?? "", created: m.creationTimestamp ?? "",
    data: Object.keys(o.data || {}).sort(byName).map((key) => ({ key, value: String(o.data[key] ?? "") })),
    binary: Object.keys(o.binaryData || {}).sort(byName).map((key) => ({ key, bytes: base64Bytes(o.binaryData[key]) })),
  };
}

// `get secret <name> -o go-template=SECRET_KEYS_TEMPLATE` -> { name, type, created, keys }
export function secretDetail(stdout) {
  const f = String(stdout || "").replace(/\r/g, "").split("\n")[0].split("\t");
  if (f.length < 4 || !f[0]) throw new Error("secret: unexpected output");
  return { name: f[0], type: field(f[1]), created: field(f[2]), keys: keysOf(f[3]).sort(byName) };
}

// The one-key call's reply: "V" then the value when the key is there, nothing when it isn't.
export const secretValueOf = (stdout) => {
  const s = String(stdout ?? "");
  return s.startsWith("V") ? { found: true, value: s.slice(1) } : { found: false, value: "" };
};

export const VALUE_LINES = 20; // a value's first lines…
export const VALUE_CHARS = 2000; // …within this many characters, until "Show all"
export const VALUE_MAX_LINES = 2000; // shown in full: at most this many lines
export const VALUE_MAX_LINE = 2000; // a longer line is cut with "…"

// The lines of `text` that are drawn -> { lines, cut (something isn't shown), total: { lines, chars } }.
export function valueView(text, all) {
  const s = String(text ?? "");
  const every = s.replace(/\r/g, "").split("\n");
  let cut = false;
  const lines = [];
  let chars = 0;
  for (const raw of every) {
    if (lines.length >= (all ? VALUE_MAX_LINES : VALUE_LINES)) { cut = true; break; }
    let line = raw;
    if (line.length > VALUE_MAX_LINE) { line = line.slice(0, VALUE_MAX_LINE - 1) + "…"; cut = true; }
    if (!all && lines.length > 0 && chars + line.length > VALUE_CHARS) { cut = true; break; }
    lines.push(line);
    chars += line.length;
  }
  return { lines, cut, total: { lines: every.length, chars: s.length } };
}

// A decoded value that isn't text: kubectl's output held bytes that aren't UTF-8, or a NUL.
export const isBinaryText = (text) => /[�\0]/.test(String(text ?? ""));
