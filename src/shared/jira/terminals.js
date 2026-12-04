// A ticket's terminals (pure; no host imports): Herdr's agents() grouped by the ticket key their tab is named after.
// Start work names its tab KEY and Finish "KEY finish" (page.js startWork / finishWork), so the tab name is the link;
// nothing is stored. A renamed tab drops out; a tab someone named "KEY …" by hand shows up.
import { URGENCY } from "../agent-rows.js";

// A tab name's ticket key: upper-case project, "-", number, then a space or the end ("TEM61510-12x" has none).
const KEY = /^([A-Z][A-Z0-9_]*-\d+)(?= |$)/;

const WORDS = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };

// One agents() read -> Map<key, { pane, name (the tab's), space (its name), status }[]>, each list most urgent first
// (blocked, done, working, idle), then by name.
export function ticketTerminals(list) {
  const byKey = new Map();
  for (const a of Array.isArray(list) ? list : []) {
    const key = KEY.exec(typeof a?.tab_name === "string" ? a.tab_name : "")?.[1];
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ pane: a.pane, name: a.tab_name, space: a.space_name, status: a.status });
  }
  for (const terms of byKey.values()) {
    terms.sort((x, y) => (URGENCY[y.status] ?? 0) - (URGENCY[x.status] ?? 0) || x.name.localeCompare(y.name));
  }
  return byKey;
}

// A status as the page says it; an unknown one as it is.
export const statusWord = (status) => WORDS[status] ?? status;

// A marker's tooltip: one line per terminal, "<tab> · <space> · <status word>".
export const terminalsTip = (terms) => terms.map((x) => `${x.name} · ${x.space} · ${statusWord(x.status)}`).join("\n");
