// The Kubernetes page's settings store, with the file calls handed in (no host or Node imports):
// io = { appHome, readTextFile, writeTextFile(path, text, expected), exec }. writeTextFile replaces a file only if it
// still holds `expected` (null: it must not exist yet), rejecting with /stale/i otherwise, and may not create folders,
// so the folder is made with node first.
import { ensureFolder } from "../notes/store.js";
import { checkK8sSettings, formatK8sSettings, k8sPaths, parseK8sSettings } from "./settings.js";

const msg = (e) => String(e?.message ?? e);

// Whether a failed write of `path` was refused as stale; the path and its folder are taken out of the message first,
// so a folder named "Stale …" isn't mistaken for one.
function isStale(e, path) {
  let text = msg(e);
  const p = String(path ?? "");
  for (const x of [p, p.slice(0, Math.max(0, p.lastIndexOf("/")))]) {
    if (x === "") continue;
    text = text.split(x).join("").split(x.replace(/\//g, "\\")).join("");
  }
  return /stale/i.test(text);
}

// -> { settings, settingsText (null: no file), problem (null, or why the file was ignored) }
export async function loadK8sSettings(io) {
  const settingsText = await io.readTextFile(k8sPaths(io.appHome).settingsPath).catch(() => null);
  const parsed = parseK8sSettings(settingsText);
  return {
    settings: parsed.settings,
    settingsText,
    problem: parsed.ok ? null : `herdr-dock/k8s.json: ${parsed.error}; the page works from the defaults`,
  };
}

// `expectedText`: the text it was loaded from (null: no file yet), so an edit made elsewhere isn't overwritten.
export async function saveK8sSettings(io, settings, expectedText) {
  const problem = checkK8sSettings(settings);
  if (problem) return { ok: false, error: problem };
  if (typeof expectedText === "string" && !parseK8sSettings(expectedText).ok) {
    return { ok: false, error: "k8s.json isn't valid JSON; fix it first" };
  }
  const paths = k8sPaths(io.appHome);
  const err = await ensureFolder(io, paths.dir);
  if (err) return { ok: false, error: `couldn't create ${paths.dir}: ${err}` };
  const text = formatK8sSettings(settings);
  try {
    await io.writeTextFile(paths.settingsPath, text, expectedText ?? null);
    return { ok: true, text };
  } catch (e) {
    if (isStale(e, paths.settingsPath)) return { ok: false, stale: true, error: "k8s.json changed on disk meanwhile; reopen Settings and save again" };
    return { ok: false, error: `couldn't save: ${msg(e)}` };
  }
}
