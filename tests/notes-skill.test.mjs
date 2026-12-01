import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NOTES_SKILL_DIR, NOTES_SKILL_MARK, isOurSkill, notesSkillFiles, notesSkillText } from "../src/shared/notes/skill.js";
import { installSkills, refreshSkills, removeSkills, skillTargets } from "../src/app/browser-install.js";
import { main } from "../src/app/notes-setup.js";

const tmp = () => mkdtempSync(join(tmpdir(), "dock-ns-"));
const template = readFileSync(new URL("../src/app/notes-skill.md", import.meta.url), "utf8");
const opts = { dir: NOTES_SKILL_DIR, mark: NOTES_SKILL_MARK };
const quiet = () => {};

function homes() {
  const root = tmp();
  mkdirSync(join(root, "claude"));
  mkdirSync(join(root, "codex"));
  return { root, env: { DOCK_CLAUDE_HOME: join(root, "claude"), DOCK_CODEX_HOME: join(root, "codex"), DOCK_AGY_HOME: join(root, "agy") } };
}

test("notesSkillText fills in the command", () => {
  const t = notesSkillText("run {{NOTES}} add; {{NOTES}} todo", "C:\\x y\\notes.mjs");
  assert.equal(t, 'run node "C:/x y/notes.mjs" add; node "C:/x y/notes.mjs" todo');
});

test("template: marker after the frontmatter, heredoc form, exit codes, generic wording", () => {
  assert.ok(isOurSkill(template));
  assert.match(template, /^---\nname: dock-notes\n/);
  assert.match(template, /{{NOTES}} add "[^"]+" <<'EOF'/);
  assert.match(template, /<\/dev\/null/);
  assert.match(template, /{{NOTES}} todo/);
  assert.match(template, /exit 2/i);
  assert.match(template, /exit 3/i);
  for (const w of ["put that in my notes", "keep this in my notes", "add a to-do", "add to my to-do list"]) assert.ok(template.includes(w), w);
  assert.doesNotMatch(template, /Jira|QNAP|00_Inbox/i);
});

test("template description stays narrow", () => {
  const description = template.match(/^description: (.*)$/m)[1];
  assert.doesNotMatch(description, /remember/i);
  assert.match(description, /Not for your own/);
});

test("notesSkillFiles and isOurSkill", () => {
  const files = notesSkillFiles("/h/");
  assert.deepEqual(files, [
    { name: "Claude Code", file: "/h/.claude/skills/dock-notes/SKILL.md" },
    { name: "Codex", file: "/h/.codex/skills/dock-notes/SKILL.md" },
    { name: "Antigravity", file: "/h/.gemini/config/skills/dock-notes/SKILL.md" },
  ]);
  assert.equal(isOurSkill(`---\nname: x\n---\n${NOTES_SKILL_MARK}\n`), true);
  assert.equal(isOurSkill("---\nname: x\n---\nhello\n"), false);
  assert.equal(isOurSkill(`${"\n".repeat(9)}${NOTES_SKILL_MARK}`), false);
  assert.equal(isOurSkill(null), false);
});

test("install then remove round trip", () => {
  const { env } = homes();
  const targets = skillTargets({ env });
  const text = notesSkillText(template, "/a/notes.mjs");
  const r = installSkills({ targets, text, ...opts, say: quiet });
  assert.deepEqual(r.written, ["Claude Code", "Codex"]);
  const file = join(env.DOCK_CLAUDE_HOME, "skills/dock-notes/SKILL.md");
  assert.equal(readFileSync(file, "utf8"), text);
  assert.deepEqual(removeSkills({ targets, ...opts, say: quiet }).removed, ["Claude Code", "Codex"]);
  assert.equal(existsSync(join(env.DOCK_CLAUDE_HOME, "skills/dock-notes")), false);
});

test("removeSkills with the notes mark leaves a folder that isn't ours", () => {
  const { env } = homes();
  const dir = join(env.DOCK_CLAUDE_HOME, "skills/dock-notes");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: dock-notes\n---\nmine\n");
  const r = removeSkills({ targets: skillTargets({ env }), ...opts, say: quiet });
  assert.deepEqual(r.removed, []);
  assert.ok(existsSync(join(dir, "SKILL.md")));
});

test("refreshSkills writes nothing where no skill exists, rewrites ours, leaves foreign ones", () => {
  const { env } = homes();
  const targets = skillTargets({ env });
  assert.deepEqual(refreshSkills({ targets, text: "new", ...opts, say: quiet }).written, []);
  assert.equal(existsSync(join(env.DOCK_CLAUDE_HOME, "skills/dock-notes")), false);
  const ours = join(env.DOCK_CLAUDE_HOME, "skills/dock-notes");
  mkdirSync(ours, { recursive: true });
  writeFileSync(join(ours, "SKILL.md"), `---\nname: dock-notes\n---\n${NOTES_SKILL_MARK}\nold\n`);
  const foreign = join(env.DOCK_CODEX_HOME, "skills/dock-notes");
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, "SKILL.md"), "mine");
  assert.deepEqual(refreshSkills({ targets, text: "new", ...opts, say: quiet }).written, ["Claude Code"]);
  assert.equal(readFileSync(join(ours, "SKILL.md"), "utf8"), "new");
  assert.equal(readFileSync(join(foreign, "SKILL.md"), "utf8"), "mine");
});

test("refreshSkills dry run changes nothing", () => {
  const { env } = homes();
  const ours = join(env.DOCK_CLAUDE_HOME, "skills/dock-notes");
  mkdirSync(ours, { recursive: true });
  writeFileSync(join(ours, "SKILL.md"), `${NOTES_SKILL_MARK}\nold\n`);
  const r = refreshSkills({ targets: skillTargets({ env }), text: "new", ...opts, dry: true, say: quiet });
  assert.deepEqual(r.written, ["Claude Code"]);
  assert.match(readFileSync(join(ours, "SKILL.md"), "utf8"), /old/);
});

test("notes-setup main installs and --remove removes", async () => {
  const { env } = homes();
  const lines = [];
  const io = { out: (s) => lines.push(s), err: (s) => lines.push(s) };
  assert.equal(await main([], { env, io, template }), 0);
  const file = join(env.DOCK_CLAUDE_HOME, "skills/dock-notes/SKILL.md");
  assert.match(readFileSync(file, "utf8"), /node ".*\/notes\.mjs" add/);
  assert.ok(lines.some((l) => /Claude Code/.test(l)));
  assert.equal(await main(["--remove"], { env, io, template }), 0);
  assert.equal(existsSync(file), false);
});
