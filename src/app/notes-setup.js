// Installs the dock-notes skill for the agent tools found on this machine. Bundled as
// mods/dock-notes/herdr-notes-setup.mjs and run with node:
//
//   node herdr-notes-setup.mjs [--remove]
//
// Writes <tool skills>/dock-notes/SKILL.md for every tool whose folder exists, leaving a dock-notes skill that isn't
// ours alone; --remove deletes only skills that are ours. The template sits next to this script and the command is notes.mjs in the same folder. Exit code 0.
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { installSkills, removeSkills, skillTargets } from "./browser-install.js";
import { NOTES_SKILL_DIR, NOTES_SKILL_MARK, notesSkillText } from "../shared/notes/skill.js";

const readOrNull = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const defaultIo = () => ({ out: (s) => console.log(s), err: (s) => console.error(s) });

// deps (tests): env, io, template, here (the folder holding the template and notes.mjs). -> exit code.
export async function main(argv, deps = {}) {
  const env = deps.env ?? process.env;
  const io = deps.io ?? defaultIo();
  const here = deps.here ?? dirname(fileURLToPath(import.meta.url));
  const targets = skillTargets({ env });
  const opts = { dir: NOTES_SKILL_DIR, mark: NOTES_SKILL_MARK, say: io.out };
  if (argv.includes("--remove")) {
    removeSkills({ targets, ...opts });
    return 0;
  }
  const template = deps.template ?? readOrNull(join(here, "notes-skill.md"));
  if (template == null) {
    io.err("no notes-skill.md beside this script; the skill was not written");
    return 1;
  }
  installSkills({ targets, text: notesSkillText(template, join(here, "notes.mjs")), ...opts });
  return 0;
}

// Run directly, also through a symlink (node reports the real path in import.meta.url, argv[1] keeps the link).
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
