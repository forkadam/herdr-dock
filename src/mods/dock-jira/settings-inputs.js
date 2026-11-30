// The Settings tab's text inputs: one InputState per field the draft shows (draftFields), kept in a pool by the
// field's key ("views[0].name"). InputState.new needs a live host call, so syncInputs runs from event handlers only,
// never while drawing; drawing asks inputFor.
import { InputState } from "gpui-base";
import { DEFAULT_HIGH_PRIORITIES } from "../../shared/jira/settings.js";
import { draftFields, fieldText } from "../../shared/jira/settings-draft.js";

// What an empty field shows, by the field's key; a key inside a list ("filters[0].name") is looked up without its index.
const PLACEHOLDERS = {
  baseUrl: "https://jira.example.com",
  caFile: "Optional: path to the company CA file (curl)",
  startTask: "Work on Jira issue {key}: {summary}\\n{url}",
  highPriorities: DEFAULT_HIGH_PRIORITIES.join(", "),
  "filters[].name": "Name",
  "filters[].jql": "JQL",
};
const placeholderFor = (key) => PLACEHOLDERS[key.replace(/\[\d+\]/g, "[]")];

// What a list field's text says once read back ("P0, " and "P0" are the same list), so a field being typed is only
// set when it says something else.
const said = (field, text) => (field.list ? String(text).split(",").map((s) => s.trim()).filter(Boolean).join(", ") : text);

// Brings the pool in line with the draft: a state for each new field (its typing goes to onEdit), the draft's text
// into a state only when it says something else (so typing is never disturbed), and the states of fields that went
// released and dropped.
export function syncInputs(pool, draft, onEdit, make = (field) => InputState.new({ placeholder: placeholderFor(field.key) })) {
  const fields = draft ? draftFields(draft) : [];
  const keys = new Set(fields.map((f) => f.key));
  for (const [key, entry] of pool) {
    if (keys.has(key)) continue;
    entry.state.release();
    pool.delete(key);
  }
  for (const field of fields) {
    let entry = pool.get(field.key);
    if (!entry) {
      const state = make(field);
      entry = { state, field };
      // entry.field, not this field: it is refreshed on every sync.
      state.on("change", (_e, cx) => onEdit(entry.field, state.value(), cx));
      pool.set(field.key, entry);
    }
    entry.field = field;
    const text = fieldText(draft, field);
    if (said(field, entry.state.value()) !== text) entry.state.set_value(text);
  }
}

// The field's input for drawing; null when the draft has no such field.
export const inputFor = (pool, key) => pool.get(key)?.state ?? null;
