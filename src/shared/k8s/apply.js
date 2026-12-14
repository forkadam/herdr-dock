// The Kubernetes page's one-key write (no host imports; io is handed in): the merge patch goes to kubectl as a file,
// since Herdr's exec has no stdin and a value must never ride in argv. For a secret that file holds the typed value,
// so it lives in the private secrets folder (0700, the file 0600), exists only while kubectl runs, and is deleted
// whatever kubectl answered. Herdr can't make a folder, set a mode or delete a file: node does (as jira/store.js).
// io = { appHome, platform, writeTextFile(path, text, expected), exec }.
import { slashPath } from "../path.js";
import { patchCall, runKubectl } from "./kubectl.js";
import { patchBody } from "./config.js";

const NODE_MKDIR = "const fs=require('fs');fs.mkdirSync(process.argv[1],{recursive:true,mode:process.argv[2]==='private'?0o700:0o755});if(process.argv[2]==='private')fs.chmodSync(process.argv[1],0o700);if(process.argv[3]&&fs.existsSync(process.argv[3]))process.exitCode=3";
const NODE_CHMOD = "require('fs').chmodSync(process.argv[1],0o600)";
const NODE_RM = "const fs=require('fs');for(const p of process.argv.slice(1)){try{fs.unlinkSync(p)}catch(e){if(e.code!=='ENOENT'){console.error(e.code||'failed');process.exitCode=1}}}";
// Only files older than SWEEP_AGE_MS: a younger one may belong to a write another window is running.
const SWEEP_AGE_MS = 600000;
const NODE_SWEEP = `const fs=require('fs'),path=require('path');let n=0;try{for(const f of fs.readdirSync(process.argv[1])){if(/^k8s-apply-[-0-9]+\\.json$/.test(f)){try{const p=path.join(process.argv[1],f);if(Date.now()-fs.statSync(p).mtimeMs>${SWEEP_AGE_MS}){fs.unlinkSync(p);n++}}catch(e){}}}}catch(e){}console.log(n)`;
const NODE_TIMEOUT_MS = 10000; // a helper that hangs is a helper that failed
const EXISTS = "node exit 3"; // NODE_MKDIR: a file is already there under the change's name

export function applyPaths(appHome) {
  const secretsDir = slashPath(appHome).replace(/\/+$/, "") + "/herdr-dock/secrets";
  return { secretsDir, file: (ms, n) => `${secretsDir}/k8s-apply-${ms}-${n}.json` };
}

// node -e <script> <args…> -> null, or why it failed (never the file's text).
async function node(io, script, args) {
  try {
    const r = await io.exec("node", ["-e", script, ...args], { timeout: NODE_TIMEOUT_MS });
    return r && r.code === 0 ? null : `node exit ${r?.code}`;
  } catch {
    return "couldn't run node";
  }
}

const fileError = (text) => ({ ok: false, error: { kind: "file", text } });

// what = { kind: "configmap" | "secret", namespace, name, key, resourceVersion, text }; stamp = { ms, n } names the
// file. -> { ok: true } | { ok: false, error: { kind, text } }, with `leftover: <path>` when the file couldn't be
// deleted. kubectl runs once. A "conflict" error: the object changed since `resourceVersion`, and nothing was written.
export async function applyPatch(io, settings, cluster, what, stamp) {
  let body;
  try { body = patchBody(what.kind, what.resourceVersion, what.key, what.text); } catch (e) { return fileError(`this change can't be written (${e?.message ?? e})`); }
  const paths = applyPaths(io.appHome);
  const file = paths.file(stamp.ms, stamp.n);
  const made = await node(io, NODE_MKDIR, [paths.secretsDir, "private", file]);
  if (made === EXISTS) return fileError("a file with this change's name is already there; nothing was written. Apply again"); // not ours: left alone
  if (made) return fileError("couldn't make the private folder for the change; nothing was written");
  try { await io.writeTextFile(file, body, null); } catch {
    // The name was free a moment ago, so what is there now is this write's own part-written file.
    const failed = fileError("couldn't write the change's file; nothing was sent to the cluster");
    return (await node(io, NODE_RM, [file])) ? { ...failed, leftover: file } : failed;
  }
  let out;
  try {
    if (io.platform !== "windows" && (await node(io, NODE_CHMOD, [file]))) out = fileError("couldn't make the change's file private; nothing was sent to the cluster");
    else {
      const r = await runKubectl(io, settings, { ...cluster, namespace: what.namespace }, patchCall(what.kind, what.namespace, what.name, file), { object: what.name });
      out = r.ok ? { ok: true } : { ok: false, error: r.error };
    }
  } finally {
    if (await node(io, NODE_RM, [file])) out = { ...(out ?? fileError("the change failed")), leftover: file };
  }
  return out;
}

// Files a crash left behind (between write and delete), once they are 10 minutes old -> how many were deleted. Never throws.
export async function sweepApplyFiles(io) {
  try {
    const r = await io.exec("node", ["-e", NODE_SWEEP, applyPaths(io.appHome).secretsDir], { timeout: NODE_TIMEOUT_MS });
    const n = r && r.code === 0 ? Number.parseInt(String(r.stdout).trim(), 10) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}
