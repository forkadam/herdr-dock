import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTES_DEFAULTS, notesPaths, parseNotesSettings, formatNotesSettings, resolveNotes,
} from "../src/shared/notes/settings.js";

test("defaults when the file is absent", () => assert.deepEqual(parseNotesSettings(null), { ok: true, settings: NOTES_DEFAULTS }));
test("empty text gives defaults", () => assert.deepEqual(parseNotesSettings("  "), { ok: true, settings: NOTES_DEFAULTS }));
test("defaults are copied, not shared", () => {
  const r = parseNotesSettings(null);
  r.settings.vault = "x";
  assert.equal(NOTES_DEFAULTS.vault, "");
});
test("a BOM is stripped and missing keys take defaults", () => {
  const r = parseNotesSettings('\uFEFF{"vault":"/v"}');
  assert.deepEqual(r, { ok: true, settings: { ...NOTES_DEFAULTS, vault: "/v" } });
});
test("a wrong-typed key names the key", () => {
  const r = parseNotesSettings('{"vault":5}');
  assert.equal(r.ok, false);
  assert.match(r.error, /vault/);
  assert.deepEqual(r.settings, NOTES_DEFAULTS);
});
test("bad JSON and non-objects are errors with defaults", () => {
  for (const t of ["{nope", "[1]", "3"]) {
    const r = parseNotesSettings(t);
    assert.equal(r.ok, false);
    assert.deepEqual(r.settings, NOTES_DEFAULTS);
  }
});
test("unknown keys survive a round trip", () => {
  const { settings } = parseNotesSettings('{"v":1,"vault":"/v","extra":7}');
  assert.equal(JSON.parse(formatNotesSettings(settings)).extra, 7);
});
test("format is 2-space JSON with a newline", () => {
  const s = formatNotesSettings(NOTES_DEFAULTS);
  assert.equal(s, JSON.stringify(NOTES_DEFAULTS, null, 2) + "\n");
});
test("notesPaths", () => assert.deepEqual(notesPaths("/a/b"), { dir: "/a/b/herdr-dock", settingsPath: "/a/b/herdr-dock/notes.json" }));
test("a todoFile outside the vault is a problem", () =>
  assert.equal(resolveNotes({ ...NOTES_DEFAULTS, vault: "/v", todoFile: "../x.md" }, "/h").ok, false));
test("problem names the key", () =>
  assert.deepEqual(resolveNotes({ ...NOTES_DEFAULTS, vault: "/v", todoFile: "../x.md" }, "/h"), { ok: false, problem: "todoFile must be inside the vault" }));
test("an absolute notesFolder is a problem", () =>
  assert.deepEqual(resolveNotes({ ...NOTES_DEFAULTS, vault: "/v", notesFolder: "/etc" }, "/h"), { ok: false, problem: "notesFolder must be inside the vault" }));
test("a windows-style absolute path is absolute", () =>
  assert.equal(resolveNotes({ ...NOTES_DEFAULTS, vault: "C:/Users/a/Vault", notesFolder: "D:/x" }, "C:/Users/a").ok, false));
test("a windows vault is accepted as is", () =>
  assert.equal(resolveNotes({ ...NOTES_DEFAULTS, vault: "C:/Users/a/Vault" }, "C:/Users/a").vault, "C:/Users/a/Vault"));
test("an empty vault asks for a folder", () =>
  assert.deepEqual(resolveNotes(NOTES_DEFAULTS, "/h"), { ok: false, problem: "Choose a folder in Settings" }));
test("~ and spaces resolve", () =>
  assert.deepEqual(resolveNotes({ ...NOTES_DEFAULTS, vault: "~/My Vault" }, "/h"),
    { ok: true, vault: "/h/My Vault", notesDir: "/h/My Vault/Quick Notes", todoPath: "/h/My Vault/Quick Notes/To-do.md", todoName: "To-do.md" }));
test("a lone ~ is the home folder", () => assert.equal(resolveNotes({ ...NOTES_DEFAULTS, vault: "~" }, "/h").vault, "/h"));
test("M4: a new note name with a folder in it is a problem", () => {
  for (const noteName of ["sub/{title}.md", "sub\\{title}.md", "../{title}.md", "..", "{title}..md"]) {
    assert.deepEqual(resolveNotes({ ...NOTES_DEFAULTS, vault: "/v", noteName }, "/h"), { ok: false, problem: "New note name can't contain folders" }, noteName);
  }
  assert.equal(resolveNotes({ ...NOTES_DEFAULTS, vault: "/v", noteName: "{date} {title}.md" }, "/h").ok, true);
});
