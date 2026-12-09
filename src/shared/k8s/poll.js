// Refresh scheduler: decides what a tick should do.
export const HIDDEN_MS = 60000;

export function dueAction({ shown, wasShown, now, lastFullAt, lastBadgeAt, refreshMs, checkHidden, busy }) {
  if (busy) return null;
  if (shown) return !wasShown || now - lastFullAt >= refreshMs ? "full" : null;
  if (checkHidden) return now - lastBadgeAt >= HIDDEN_MS ? "badge" : null;
  return wasShown ? "clear" : null;
}
