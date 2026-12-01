// The dock-notes agent skill: where it lives per tool, how to tell it is ours, how its template is filled in.
// Pure (no host or Node imports): the Notes page uses it for the skill status.
import { slashPath } from "../path.js";

export const NOTES_SKILL_MARK = "<!-- herdr-dock: dock-notes -->";
export const NOTES_SKILL_DIR = "dock-notes";

// [{ name, file }] for each tool's SKILL.md under the given home folder.
export function notesSkillFiles(home) {
  const h = slashPath(home);
  return [
    { name: "Claude Code", file: `${h}/.claude/skills/${NOTES_SKILL_DIR}/SKILL.md` },
    { name: "Codex", file: `${h}/.codex/skills/${NOTES_SKILL_DIR}/SKILL.md` },
    { name: "Antigravity", file: `${h}/.gemini/config/skills/${NOTES_SKILL_DIR}/SKILL.md` },
  ];
}

// True when the marker line is among the first 8 lines.
export function isOurSkill(text) {
  if (typeof text !== "string") return false;
  return text.split(/\r?\n/).some((l, i) => i < 8 && l.trim() === NOTES_SKILL_MARK);
}

// The template with {{NOTES}} replaced by the command that runs notes.mjs (a slash path).
export function notesSkillText(template, notesMjsPath) {
  return template.replaceAll("{{NOTES}}", `node "${slashPath(notesMjsPath)}"`);
}
