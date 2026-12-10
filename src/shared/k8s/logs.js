// The text of `kubectl logs` as the Logs tab shows it (pure: no host or Node imports).
export const LOG_MAX_BYTES = 262144; // 256 KiB of text at most
export const LOG_MAX_LINE = 2000; // a longer line is cut

// -> { lines, cut }: the last `lines` lines, within LOG_MAX_BYTES (older lines go first), each at most LOG_MAX_LINE
// characters; `cut` when anything was dropped or shortened, or when there may be older lines (as many came as were asked). Sizes count characters (a log is mostly ASCII).
export function logText(stdout, lines) {
  const all = String(stdout ?? "").replace(/\r/g, "").split("\n");
  if (all.at(-1) === "") all.pop();
  // kubectl --tail gives at most `lines` lines, so as many as were asked means there may be more above them.
  let cut = all.length >= lines;
  const kept = [];
  let size = 0;
  for (let i = all.length - 1; i >= 0 && kept.length < lines; i--) {
    let line = all[i];
    if (line.length > LOG_MAX_LINE) {
      line = line.slice(0, LOG_MAX_LINE) + "…";
      cut = true;
    }
    if (size + line.length + 1 > LOG_MAX_BYTES) {
      cut = true;
      break;
    }
    size += line.length + 1;
    kept.push(line);
  }
  return { lines: kept.reverse(), cut };
}
