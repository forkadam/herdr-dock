// Parse `kubectl get events -o json` text.
const ms = (s) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
};

export function parseEvents(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error("events: not JSON");
  }
  const items = data && Array.isArray(data.items) ? data.items : [];
  const events = items.map((e) => {
    const kind = (e.involvedObject && e.involvedObject.kind) || "";
    const name = (e.involvedObject && e.involvedObject.name) || "";
    const time = (e.series && e.series.lastObservedTime) || e.lastTimestamp || e.eventTime || (e.metadata && e.metadata.creationTimestamp);
    return {
      type: e.type || "",
      reason: e.reason || "",
      kind,
      name,
      object: kind + "/" + name,
      message: e.message || "",
      count: (e.series && e.series.count) || e.count || 1,
      lastSeen: ms(time),
    };
  });
  return events.sort((a, b) => Number(b.type === "Warning") - Number(a.type === "Warning") || b.lastSeen - a.lastSeen);
}

export const WARNING_WINDOW_MS = 3600000;
export const isRecentWarning = (e, nowMs) => e.type === "Warning" && nowMs - e.lastSeen <= WARNING_WINDOW_MS;

export const warningsLastHour = (events, nowMs) => events.filter((e) => isRecentWarning(e, nowMs)).length;
