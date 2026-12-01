// Notes settings file and path resolution (pure: no host or Node imports, so the Herdr mod and a Node CLI can both bundle it).
import { slashPath, isAbsolutePath } from "../path.js";

export const NOTES_DEFAULTS = {
  v: 1,
  vault: "",
  notesFolder: "Quick Notes",
  todoFile: "Quick Notes/To-do.md",
  noteName: "{date} {title}.md",
};

export function notesPaths(appHome) {
  const dir = slashPath(appHome) + "/herdr-dock";
  return { dir, settingsPath: dir + "/notes.json" };
}

export function parseNotesSettings(text) {
  const fail = (error) => ({ ok: false, error, settings: { ...NOTES_DEFAULTS } });
  const src = String(text ?? "").replace(/^﻿/, "");
  if (src.trim() === "") return { ok: true, settings: { ...NOTES_DEFAULTS } };
  let data;
  try {
    data = JSON.parse(src);
  } catch (e) {
    return fail(`notes.json is not valid JSON: ${e.message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return fail("notes.json must be a JSON object");
  for (const key of Object.keys(NOTES_DEFAULTS)) {
    if (key in data && typeof data[key] !== typeof NOTES_DEFAULTS[key]) {
      return fail(`${key} must be a ${typeof NOTES_DEFAULTS[key]}`);
    }
  }
  return { ok: true, settings: { ...NOTES_DEFAULTS, ...data } };
}

export function formatNotesSettings(settings) {
  return JSON.stringify(settings, null, 2) + "\n";
}

function expandHome(p, home) {
  const s = slashPath(p);
  if (s === "~") return slashPath(home);
  if (s.startsWith("~/")) return slashPath(home) + s.slice(1);
  return s;
}

function insideVault(rel) {
  if (isAbsolutePath(rel)) return false;
  return !String(rel).replace(/\\/g, "/").split("/").includes("..");
}

export function resolveNotes(settings, home) {
  const vaultRaw = String(settings.vault ?? "").trim();
  if (vaultRaw === "") return { ok: false, problem: "Choose a folder in Settings" };
  for (const key of ["notesFolder", "todoFile"]) {
    if (!insideVault(settings[key] ?? "")) return { ok: false, problem: `${key} must be inside the vault` };
  }
  if (/[\\/]|\.\./.test(String(settings.noteName ?? ""))) return { ok: false, problem: "New note name can't contain folders" };
  const vault = expandHome(vaultRaw, home);
  const join = (rel) => {
    const r = slashPath(rel).replace(/^\.?\/+/, "");
    return r === "" || r === "/" ? vault : vault.replace(/\/$/, "") + "/" + r;
  };
  const todoPath = join(settings.todoFile);
  return { ok: true, vault, notesDir: join(settings.notesFolder), todoPath, todoName: todoPath.split("/").pop() };
}
