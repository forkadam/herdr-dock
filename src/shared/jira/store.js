// Reads and writes the Jira page's settings and token with Herdr's file calls handed in (no host imports):
// io = { appHome, platform, readTextFile, writeTextFile(path, text, expected), exec }. Herdr's writeTextFile
// replaces a file only if it still holds `expected` (null: it must not exist yet) and may not create folders, so
// folders are made with node (which herdr-dock needs anyway).
import { curlConfig } from "./transport.js";
import { formatSettings, jiraPaths, parseSettings, validateToken } from "./settings.js";

const NODE_MKDIR = "const fs=require('fs');fs.mkdirSync(process.argv[1],{recursive:true,mode:process.argv[2]==='private'?0o700:0o755});if(process.argv[2]==='private')fs.chmodSync(process.argv[1],0o700)";
const NODE_CHMOD = "const fs=require('fs');for(const p of process.argv.slice(1))fs.chmodSync(p,0o600)";

async function makeFolder(io, dir, kind) {
  try {
    const r = await io.exec("node", ["-e", NODE_MKDIR, dir, kind]);
    return r.code === 0 ? null : (r.stderr || `node exit ${r.code}`).trim();
  } catch (e) {
    return `couldn't run node: ${e?.message ?? e}`;
  }
}

// Writes `text` whatever the file holds now (read first, then replace that), creating it if needed.
async function put(io, path, text) {
  const now = await io.readTextFile(path).catch(() => null);
  if (now === text) return;
  await io.writeTextFile(path, text, now);
}

// -> { paths, settings, settingsText, token (null: none), problem (null, or why the settings file was ignored) }
export async function loadJira(io, site) {
  const paths = jiraPaths(io.appHome, site);
  const settingsText = await io.readTextFile(paths.settingsPath).catch(() => null);
  const parsed = parseSettings(settingsText);
  const raw = await io.readTextFile(paths.tokenPath).catch(() => null);
  const token = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  return {
    paths, settings: parsed.settings, settingsText,
    token, problem: parsed.ok ? null : `herdr-dock/${paths.settingsPath.split("/").pop()} ${parsed.error}; the page works from the defaults; Settings shows the file to fix (it is never overwritten)`,
  };
}

// Writes the settings file's text. `expectedText`: the text it was loaded from, so an edit made elsewhere meanwhile
// isn't overwritten (undefined: write whatever is there, making the folder if needed). Refused for that reason, the
// answer says `stale: true`.
async function writeSettingsText(io, paths, text, expectedText) {
  try {
    if (expectedText === undefined) {
      try { await put(io, paths.settingsPath, text); } catch {
        const err = await makeFolder(io, paths.dir, "plain");
        if (err) return { ok: false, error: `couldn't create ${paths.dir}: ${err}` };
        await put(io, paths.settingsPath, text);
      }
    } else {
      await io.writeTextFile(paths.settingsPath, text, expectedText);
    }
    return { ok: true, text };
  } catch (e) {
    if (/stale/i.test(String(e?.message ?? e))) return { ok: false, stale: true, error: "the settings changed on disk meanwhile; reopen Settings and save again" };
    return { ok: false, error: `couldn't save: ${e?.message ?? e}` };
  }
}

// Saves the settings. `expectedText`: the text they were loaded from (undefined: write whatever is there). A file
// that was loaded but isn't valid JSON is never replaced; it has to be fixed first (saveRawSettings).
export async function saveSettings(io, site, settings, expectedText) {
  if (typeof expectedText === "string" && !parseSettings(expectedText).ok) {
    return { ok: false, error: "the settings file isn't valid JSON; fix it in Settings first" };
  }
  return writeSettingsText(io, jiraPaths(io.appHome, site), formatSettings(settings), expectedText);
}

// Saves hand-edited text as typed, only if it parses and holds no token (that goes to secrets/ only). Same stale
// check as saveSettings.
export async function saveRawSettings(io, site, text, expectedText) {
  const parsed = parseSettings(text);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  let raw = null;
  try { raw = JSON.parse(String(text).replace(/^﻿/, "")); } catch { /* empty text: parses as defaults */ }
  if (raw && typeof raw === "object" && Object.hasOwn(raw, "token")) return { ok: false, error: "a token never goes in this file; paste it in the token field" };
  return writeSettingsText(io, jiraPaths(io.appHome, site), text, expectedText);
}

// Saves the token: the secrets folder made private first (only you can open it), then the token and its curl
// config, then both files made private too. Nothing is written if the folder can't be made private.
export async function saveToken(io, site, text) {
  const v = validateToken(text);
  if (!v.ok) return { ok: false, error: v.error };
  const paths = jiraPaths(io.appHome, site);
  const err = await makeFolder(io, paths.secretsDir, "private");
  if (err) return { ok: false, error: `couldn't make the secrets folder private: ${err}` };
  try {
    await put(io, paths.tokenPath, `${v.token}\n`);
    await put(io, paths.curlConfigPath, curlConfig(v.token));
  } catch (e) {
    return { ok: false, error: `couldn't save the token: ${e?.message ?? e}` };
  }
  return lockFiles(io, paths);
}

// Makes the curl config match the token file (the one the page reads), after a hand edit of either or a save that
// failed between its two writes: curl and fetch must use the same token. -> { ok, changed } or { ok: false, error }.
export async function syncCurlConfig(io, site, token) {
  const paths = jiraPaths(io.appHome, site);
  const want = curlConfig(token);
  const now = await io.readTextFile(paths.curlConfigPath).catch(() => null);
  if (now === want) return { ok: true, changed: false };
  const err = await makeFolder(io, paths.secretsDir, "private");
  if (err) return { ok: false, error: `couldn't make the secrets folder private: ${err}` };
  try { await put(io, paths.curlConfigPath, want); } catch (e) { return { ok: false, error: `couldn't update the curl config: ${e?.message ?? e}` }; }
  const locked = await lockFiles(io, paths);
  return locked.ok ? { ok: true, changed: true } : locked;
}

// Disconnect: both files emptied (Herdr has no delete).
export async function clearToken(io, site) {
  const paths = jiraPaths(io.appHome, site);
  try {
    for (const p of [paths.tokenPath, paths.curlConfigPath]) {
      const now = await io.readTextFile(p).catch(() => null);
      if (now) await io.writeTextFile(p, "", now);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `couldn't clear the token: ${e?.message ?? e}` };
  }
}

// Files written by replacement get the default permissions: set 600 again after every write (the folder is 700,
// so they were never readable by others meanwhile). On Windows the profile folder is already private.
async function lockFiles(io, paths) {
  if (io.platform === "windows") return { ok: true };
  try {
    const r = await io.exec("node", ["-e", NODE_CHMOD, paths.tokenPath, paths.curlConfigPath]);
    return r.code === 0 ? { ok: true } : { ok: false, error: `token saved, but couldn't make it private: ${(r.stderr || "").trim()}` };
  } catch (e) {
    return { ok: false, error: `token saved, but couldn't make it private: ${e?.message ?? e}` };
  }
}
