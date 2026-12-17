// The agent a Jira launch runs (pure; no host imports): the agent pill's choices from Herdr's knownAgents(), the
// picked one, and a launch command (start-in.js openCommand's or page.js startWork's tab.new / space.new) with that
// agent's argv. Claude is the default and always listed.

export const CLAUDE = { key: "claude", name: "Claude", run: ["claude"], icon: null, tint: false };

// Words a command needs before a first message. Herdr adds the task as one more word after argv; agy refuses that
// unless -i comes first ("Prompts are read only from -p/--print, -i/--prompt-interactive"), and opencode takes a bare
// word as the project folder to open ("opencode [project]"; its first message is --prompt). Keyed by the command's
// last path part, without ".exe".
const TASK_ARGS = { agy: ["-i"], opencode: ["--prompt"] };

// `run` plus the words its command needs before a first message, each only when missing. A new array.
export function taskArgv(run) {
  const name = String(run[0] ?? "").split(/[\\/]/).pop().replace(/\.exe$/i, "");
  const more = (TASK_ARGS[name] ?? []).filter((w) => !run.includes(w));
  return [...run, ...more];
}

const runnable = (a) => a && a.installed === true && typeof a.key === "string" && a.key !== ""
  && Array.isArray(a.run) && a.run.length > 0 && a.run.every((w) => typeof w === "string");

// The pill's menu: Claude first (Herdr's own entry when it lists one, else CLAUDE), then the other installed agents
// that have a run, in knownAgents' order (most picked first), one per key.
export function agentChoices(known) {
  const list = (Array.isArray(known) ? known : []).filter(runnable)
    .map((a) => ({ key: a.key, name: a.name ?? a.key, run: taskArgv(a.run), icon: a.icon ?? null, tint: Boolean(a.tint) }));
  const seen = new Set();
  const unique = list.filter((a) => (seen.has(a.key) ? false : seen.add(a.key)));
  return [unique.find((a) => a.key === CLAUDE.key) ?? CLAUDE, ...unique.filter((a) => a.key !== CLAUDE.key)];
}

// The choice for the picked `key`; Claude when nothing is picked or the pick is no longer listed.
export const pickedAgent = (choices, key) => choices.find((a) => a.key === key) ?? choices[0];

// A launch command with `argv` in place of its own; null stays null. The command handed in is not changed.
export const withAgent = (c, argv) => (c ? { command: c.command, args: { ...c.args, argv } } : null);
