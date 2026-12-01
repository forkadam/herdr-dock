import test from "node:test";
import assert from "node:assert/strict";
import { obsidianConfigPaths, parseVaultList, obsidianOpenUrl } from "../src/shared/notes/obsidian.js";

test("vault list: open first, then newest", () => {
  const text = JSON.stringify({ vaults: {
    a: { path: "/h/A", ts: 300 },
    b: { path: "/h/B", ts: 100, open: true },
    c: { path: "/h/C/", ts: 200 },
  } });
  assert.deepEqual(parseVaultList(text), [
    { path: "/h/B", name: "B", open: true },
    { path: "/h/A", name: "A", open: false },
    { path: "/h/C", name: "C", open: false },
  ]);
});
test("windows paths get a last-segment name", () =>
  assert.deepEqual(parseVaultList('{"vaults":{"x":{"path":"C:\\\\Users\\\\a\\\\My Vault"}}}'),
    [{ path: "C:/Users/a/My Vault", name: "My Vault", open: false }]));
test("bad JSON or no vaults gives []", () => {
  assert.deepEqual(parseVaultList("{nope"), []);
  assert.deepEqual(parseVaultList("{}"), []);
  assert.deepEqual(parseVaultList(null), []);
  assert.deepEqual(parseVaultList('{"vaults":{"x":{"ts":1}}}'), []);
});
test("macOS config path", () =>
  assert.deepEqual(obsidianConfigPaths("macos", "/h"), ["/h/Library/Application Support/obsidian/obsidian.json"]));
test("linux config paths", () =>
  assert.deepEqual(obsidianConfigPaths("linux", "/h"), ["/h/.config/obsidian/obsidian.json", "/h/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json"]));
test("windows config path", () => assert.deepEqual(obsidianConfigPaths("windows", "C:/Users/a"), ["C:/Users/a/AppData/Roaming/obsidian/obsidian.json"]));
test("open url encodes spaces and non-ASCII", () =>
  assert.equal(obsidianOpenUrl("/h/My Vault/筆記.md"), "obsidian://open?path=%2Fh%2FMy%20Vault%2F%E7%AD%86%E8%A8%98.md"));
