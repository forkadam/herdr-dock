// The Settings tab's draft: a copy of the settings file the person edits until they Save. Pure, no host imports.
// Every edit returns a new draft (never changes the one it was given) with `dirty: true`; paths are arrays such as
// ["views", 0, "buttons", 1, "label"]. Keys the page doesn't know ride along in `value` and survive a save.
import { parseSettings } from "./settings.js";
import { BUILTIN_TABS } from "./views.js";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isEmpty = (v) => v === "" || v == null || (Array.isArray(v) && v.length === 0);
const BUILTIN_IDS = ["mine", "all"];

// ---- opening ----

// `settings` as parsed, `settingsText` the file's text (null: no file). Text the parser rejects marks the draft broken,
// so the page can show it and never write over it.
export function openDraft({ settings, settingsText }) {
  const value = structuredClone(settings ?? {});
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
  const value = structuredClone(draft.value);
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

// The settings to write: `value` with `projects` rebuilt from the rows (a row without a key or without a folder is
// left out, the key too when none is left) and one way to say buttons (`button` goes where `buttons` is).
export function toSettings(draft) {
  const out = structuredClone(draft.value);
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
