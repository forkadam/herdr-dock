// The Settings tab's draft: a copy of the settings file the person edits until they Save. Pure, no host imports.
// Every edit returns a new draft (never changes the one it was given) with `dirty: true`; paths are arrays such as
// ["views", 0, "buttons", 1, "label"]. Keys the page doesn't know ride along in `value` and survive a save.
import { jiraOptions, normalizeBaseUrl, parseSettings } from "./settings.js";
import { BUILTIN_TABS } from "./views.js";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isEmpty = (v) => v === "" || v == null || (Array.isArray(v) && v.length === 0);
const BUILTIN_IDS = ["mine", "all"];
// A deep copy. Herdr's JavaScript has no structuredClone; the draft only ever holds what came from a JSON file (and
// strings typed into it), so a JSON round trip copies it exactly.
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---- opening ----

// `settings` as parsed, `settingsText` the file's text (null: no file). Text the parser rejects marks the draft broken,
// so the page can show it and never write over it.
export function openDraft({ settings, settingsText }) {
  const value = clone(settings ?? {});
  for (const v of Array.isArray(value.views) ? value.views : []) {
    if (isObj(v) && isObj(v.button) && !Array.isArray(v.buttons)) v.buttons = [v.button];
    if (isObj(v)) delete v.button;
  }
  const parsed = typeof settingsText === "string" ? parseSettings(settingsText) : { ok: true };
  return {
    base: settingsText ?? null,
    value,
    projects: Object.entries(isObj(settings?.projects) ? settings.projects : {}).map(([key, folder]) => ({ key, folder: String(folder ?? "") })),
    broken: parsed.ok ? null : { text: settingsText, error: parsed.error },
    dirty: false,
  };
}

// A copy of the draft with `value` replaced by `change(clone of value)`; dirty.
const edit = (draft, change) => {
  const value = clone(draft.value);
  change(value);
  return { ...draft, value, dirty: true };
};

// The container that holds the last step of `path`, made on the way when missing.
function parentOf(root, path) {
  let node = root;
  for (let i = 0; i < path.length - 1; i++) {
    if (node[path[i]] == null || typeof node[path[i]] !== "object") node[path[i]] = typeof path[i + 1] === "number" ? [] : {};
    node = node[path[i]];
  }
  return node;
}

// ---- reading and writing a path ----

const getIn = (root, path) => path.reduce((n, step) => n?.[step], root);

export function getAt(draft, path) {
  let node = draft.value;
  for (const step of path) {
    if (node == null) return undefined;
    node = node[step];
  }
  return node;
}

// `""`, null, undefined or [] removes the key (in an object); in a list the slot is set as given. Removing what isn't
// there changes nothing, and never makes the containers on the way.
export function setAt(draft, path, value) {
  const last = path[path.length - 1];
  const parentPath = path.slice(0, -1);
  if (isEmpty(value)) {
    const parent = getIn(draft.value, parentPath);
    if (parent == null || typeof parent !== "object") return draft;
    if (!Array.isArray(parent)) return last in parent ? edit(draft, (root) => { delete getIn(root, parentPath)[last]; }) : draft;
  }
  return edit(draft, (root) => { parentOf(root, path)[last] = value; });
}

const items = (text) => String(text ?? "").split(",").map((s) => s.trim()).filter(Boolean);
export const setList = (draft, path, text) => setAt(draft, path, items(text));
export const listText = (draft, path) => (Array.isArray(getAt(draft, path)) ? getAt(draft, path) : []).join(", ");

export function insertAt(draft, listPath, item, index) {
  return edit(draft, (root) => {
    const parent = parentOf(root, listPath);
    const last = listPath[listPath.length - 1];
    if (!Array.isArray(parent[last])) parent[last] = [];
    parent[last].splice(index ?? parent[last].length, 0, item);
  });
}

// Removing an item that isn't there changes nothing.
export function removeAt(draft, path) {
  const last = path[path.length - 1];
  const parentPath = path.slice(0, -1);
  const parent = getIn(draft.value, parentPath);
  if (parent == null || typeof parent !== "object" || !(last in parent)) return draft;
  return edit(draft, (root) => {
    const p = getIn(root, parentPath);
    if (Array.isArray(p)) p.splice(last, 1);
    else delete p[last];
  });
}

// An index outside the list changes nothing.
export function moveAt(draft, listPath, from, to) {
  const list = getAt(draft, listPath);
  if (!Array.isArray(list) || !(from in list) || !Number.isInteger(to) || to < 0 || to >= list.length) return draft;
  return edit(draft, (root) => {
    const l = getIn(root, listPath);
    l.splice(to, 0, l.splice(from, 1)[0]);
  });
}

// ---- tabs ----

const views = (draft) => (Array.isArray(draft.value.views) ? draft.value.views : []);

// The tabs that are the person's own (not the Mine / All overrides), in file order, with their place in `views`.
export const ownViews = (draft) =>
  views(draft).map((view, index) => ({ index, view })).filter((o) => !BUILTIN_IDS.includes(o.view?.id));

// `from` / `to` index ownViews. The reordered own tabs go back into the slots own tabs held, so the Mine / All
// overrides stay where they are. An index outside the own tabs changes nothing.
export function moveOwnView(draft, from, to) {
  const own = ownViews(draft);
  if (!(from in own) || !Number.isInteger(to) || to < 0 || to >= own.length) return draft;
  const order = own.map((o) => o.view);
  order.splice(to, 0, order.splice(from, 1)[0]);
  return edit(draft, (root) => { own.forEach((o, i) => { root.views[o.index] = order[i]; }); });
}

// An id from a tab's name: lower-case words joined by dashes, starting with a letter, 24 characters at most, never
// Mine / All / Today and never one in `taken` (a number is added: bugs-2).
export function viewIdFrom(name, taken = []) {
  let base = String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!base) base = "tab";
  else if (!/^[a-z]/.test(base)) base = `tab-${base}`;
  base = base.slice(0, 24).replace(/-+$/, "");
  const blocked = (id) => [...BUILTIN_IDS, "today", ...taken].includes(id);
  if (!blocked(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const id = base.slice(0, 24 - suffix.length).replace(/-+$/, "") + suffix;
    if (!blocked(id)) return id;
  }
}

export function addView(draft, name = "New tab") {
  const ids = views(draft).map((v) => v?.id);
  const view = { id: viewIdFrom(name, ids), name, jql: "" };
  return { draft: insertAt(draft, ["views"], view), index: views(draft).length };
}

// The ids of the tabs in the file the draft was opened from (its `base` text).
const fileViewIds = (draft) => {
  const list = typeof draft.base === "string" ? parseSettings(draft.base).settings.views : null;
  return Array.isArray(list) ? list.map((v) => v?.id) : [];
};

// A tab's new name. A new tab's id (one the file doesn't have, and not Mine / All) follows its name while it is still
// the id its name gave; once the id is typed by hand, it stays.
export function renameView(draft, i, name) {
  const view = getAt(draft, ["views", i]);
  const renamed = setAt(draft, ["views", i, "name"], name);
  if (!isObj(view) || BUILTIN_IDS.includes(view.id) || fileViewIds(draft).includes(view.id)) return renamed;
  const taken = views(draft).filter((_v, j) => j !== i).map((v) => v?.id);
  if (view.id !== viewIdFrom(view.name, taken)) return renamed;
  return setAt(renamed, ["views", i, "id"], viewIdFrom(name, taken));
}

export const builtinIndex = (draft, id) => views(draft).findIndex((v) => v?.id === id);

// The Mine / All override's index; it is added (with the built-in's name and search) when the file has none.
export function ensureBuiltin(draft, id) {
  const at = builtinIndex(draft, id);
  if (at >= 0) return { draft, index: at };
  return { draft: insertAt(draft, ["views"], { id, ...BUILTIN_TABS[id] }), index: views(draft).length };
}

export const resetBuiltin = (draft, id) => {
  const at = builtinIndex(draft, id);
  return at < 0 ? draft : removeAt(draft, ["views", at]);
};

// ---- grouping ----

// What a tab groups by: its own `group`, else severity when it has severity levels, else nothing.
const impliedGroup = (view) => (isObj(view?.severity) ? "severity" : "none");
export const effectiveGroup = (view) => view?.group ?? impliedGroup(view);

// The key is written only when it differs from what no key would give.
export function setGroup(draft, i, g) {
  const view = getAt(draft, ["views", i]);
  if (!isObj(view)) return draft;
  const implied = impliedGroup(view);
  return setAt(draft, ["views", i, "group"], g === implied ? undefined : g);
}

// ---- projects (rows: key + folder) ----

const editRows = (draft, change) => {
  const projects = draft.projects.map((r) => ({ ...r }));
  change(projects);
  return { ...draft, projects, dirty: true };
};
export const setProject = (draft, i, { key, folder }) => editRows(draft, (rows) => { rows[i] = { key, folder }; });
export const addProject = (draft) => editRows(draft, (rows) => { rows.push({ key: "", folder: "" }); });
export const removeProject = (draft, i) => editRows(draft, (rows) => { rows.splice(i, 1); });

// ---- back to settings ----

const filled = (v) => String(v ?? "").trim() !== "";

// The settings to write: `value` with `projects` rebuilt from the rows (a row without a key or without a folder is
// left out, the key too when none is left), the All filters without a row that has neither a name nor a JQL (what
// Add filter starts with), and one way to say buttons (`button` goes where `buttons` is).
export function toSettings(draft) {
  const out = clone(draft.value);
  if (Array.isArray(out.filters)) out.filters = out.filters.filter((f) => !isObj(f) || filled(f.name) || filled(f.jql));
  const projects = {};
  for (const { key, folder } of draft.projects) {
    if (String(key).trim() && String(folder).trim()) projects[String(key).trim()] = folder;
  }
  if (Object.keys(projects).length) out.projects = projects;
  else delete out.projects;
  for (const v of Array.isArray(out.views) ? out.views : []) {
    if (!isObj(v)) continue;
    if (Array.isArray(v.buttons)) delete v.button;
    if (Array.isArray(v.buttons) && !v.buttons.length) delete v.buttons;
  }
  return out;
}

// ---- problems, fields, JSON blocks, reloads ----

// ["views", 0, "buttons", 1, "label"] -> "views[0].buttons[1].label": the name the form gives a field or block.
export const pathKey = (path) => path.reduce((out, step) => (typeof step === "number" ? `${out}[${step}]` : out ? `${out}.${step}` : String(step)), "");

// What stops a save, by the block it belongs to (a Map from pathKey to messages; "" when no block is named).
// Empty means the draft can be written.
export function draftProblems(draft) {
  const problems = new Map();
  const add = (key, message) => problems.set(key, [...(problems.get(key) ?? []), message]);

  if (String(draft.value.baseUrl ?? "").trim()) {
    const r = normalizeBaseUrl(draft.value.baseUrl);
    if (!r.ok) add("baseUrl", r.error);
  }

  const rowOf = (key) => draft.projects.findIndex((r) => String(r.key).trim() === key);
  for (const w of jiraOptions(toSettings(draft)).warnings) {
    const at = w.indexOf(": ");
    if (at < 0) { add("", w); continue; }
    let key = w.slice(0, at);
    const message = w.slice(at + 2);
    key = key.replace(/^(views\[\d+\])\.button$/, "$1.buttons[0]");
    if (key.startsWith("projects.")) {
      const row = rowOf(key.slice("projects.".length));
      key = row >= 0 ? `projects[${row}]` : "projects";
    }
    add(key, message);
  }

  // A filter with a name and no JQL, or the reverse, would be dropped when the file is read again.
  (Array.isArray(draft.value.filters) ? draft.value.filters : []).forEach((f, i) => {
    if (isObj(f) && filled(f.name) !== filled(f.jql)) add(`filters[${i}]`, "needs a name and a JQL");
  });

  const seen = new Set();
  draft.projects.forEach((row, i) => {
    const k = String(row.key).trim();
    const folder = String(row.folder).trim();
    if (!k !== !folder) add(`projects[${i}]`, "needs a project key and a folder");
    else if (k && seen.has(k)) add(`projects[${i}]`, "is already listed");
    if (k) seen.add(k);
  });
  return problems;
}

export const canSave = (draft) => !draft.broken && draft.dirty && draftProblems(draft).size === 0;

// Every text field the form shows, in page order. `path` is for fieldText / editField; a path that starts with "#projects"
// is a row of draft.projects, not of value. `list` fields are typed as comma-separated text.
export function draftFields(draft) {
  const out = [];
  const field = (path, list = false) => out.push({ key: pathKey(path), path, list });
  for (const k of ["baseUrl", "caFile", "startTask", "briefBugs", "checkTask"]) field([k]);
  field(["highPriorities"], true);
  const each = (path) => (Array.isArray(getAt(draft, path)) ? getAt(draft, path) : []).map((item, i) => [i, item]);
  for (const [i] of each(["filters"])) for (const k of ["name", "jql"]) field(["filters", i, k]);
  for (const [i, view] of each(["views"])) {
    for (const k of ["name", "id", "jql"]) field(["views", i, k]);
    for (const [j] of each(["views", i, "buttons"])) for (const k of ["label", "task", "color"]) field(["views", i, "buttons", j, k]);
    if (!isObj(view?.severity)) continue;
    for (const k of ["field", "unrated"]) field(["views", i, "severity", k]);
    for (const [l] of each(["views", i, "severity", "levels"])) {
      field(["views", i, "severity", "levels", l, "values"], true);
      for (const k of ["label", "color"]) field(["views", i, "severity", "levels", l, k]);
    }
  }
  for (const [i] of each(["actions"])) {
    for (const k of ["project", "type"]) field(["actions", i, k]);
    field(["actions", i, "parentType"], true);
    for (const k of ["start", "finish"]) field(["actions", i, k]);
  }
  draft.projects.forEach((_, i) => { field(["#projects", i, "key"]); field(["#projects", i, "folder"]); });
  return out;
}

export function fieldText(draft, field) {
  if (field.path[0] === "#projects") return String(draft.projects[field.path[1]]?.[field.path[2]] ?? "");
  if (field.list) return listText(draft, field.path);
  return String(getAt(draft, field.path) ?? "");
}

export function editField(draft, field, text) {
  if (field.path[0] === "#projects") {
    const [, i, prop] = field.path;
    return setProject(draft, i, { ...draft.projects[i], [prop]: text });
  }
  if (field.path.length === 3 && field.path[0] === "views" && field.path[2] === "name") return renameView(draft, field.path[1], text);
  return field.list ? setList(draft, field.path, text) : setAt(draft, field.path, text);
}

// One block (a rule, a tab, a button...) as editable JSON, and back. Text that isn't a JSON object changes nothing.
export const blockJson = (draft, path) => JSON.stringify(getAt(draft, path), null, 2);

export function applyBlockJson(draft, path, text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { return { error: `not valid JSON (${e.message})` }; }
  if (!isObj(parsed)) return { error: "not a JSON object" };
  return { draft: setAt(draft, path, parsed) };
}

// The settings file changed on disk: "same" (it is the text the draft started from), "conflict" (the draft has edits,
// so the person chooses) or "load" (nothing to lose: open it afresh).
export const draftReload = (draft, fileText) => (fileText === draft.base ? "same" : draft.dirty ? "conflict" : "load");
