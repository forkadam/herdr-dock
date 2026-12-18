// Loader hooks for tests/fixtures/host-stubs.mjs: the Herdr host modules (gpui-kit, gpui-base, herdr)
// resolve to stubs, so a mod's real class loads under node --test. Elements chain; `.when(c, f)` runs f
// when c holds, every string handed to `.child()` is kept in globalThis.__texts (see texts()), and an
// element's handlers are kept by "<id>:<on_x>[:<button>]" (see handlers()), its last .bg() by id (see bgs());
// scroll_to_item calls go to scrolls(). theme() names each token after itself (t.selected === "selected").
// InputState / EditorState keep their text and their on(event) handlers (state._on[event]); every set_value goes to
// globalThis.__setValues. TextView.markdown's text goes to globalThis.__markdown.
import { readFileSync } from "node:fs";

// Element methods gpui-kit.d.ts declares, with their argument counts (scripts/gpui-element-methods.mjs). Anything
// else on a chain throws, so a typo in a drawn row fails the test that draws it; so does a call with too few or too
// many arguments, or undefined where its type doesn't take it (`.flex_shrink()`, `.w(col.w)` with no w), which Herdr refuses at draw
// time ("expected a number, got nil") and shows the page's last good version.
const METHODS_SOURCE = `const ARITY = ${readFileSync(new URL("./gpui-element-methods.json", import.meta.url), "utf8").trim()}; const METHODS = new Set(Object.keys(ARITY));
const check = (k, a) => { const [req, most, defined] = ARITY[k]; if (a.length < req || (most !== null && a.length > most) || defined.some((i) => a[i] === undefined)) throw new TypeError(k + " takes " + (most === req ? req : req + ".." + (most ?? "any")) + " argument(s) in gpui-kit.d.ts, got (" + a.map((x) => (x === undefined ? "undefined" : typeof x)).join(", ") + ")"); };`;

const STUBS = {
  "gpui-kit": `${METHODS_SOURCE} const chain = () => { let id = null; const p = new Proxy(function () {}, { get: (_t, k) => k === "child" ? (...a) => { check(k, a); const x = a[0]; if (typeof x === "string") globalThis.__texts.push(x); return p; } : k === "when" ? (...a) => { check(k, a); return a[0] ? a[1](p) : p; } : k === "id" ? (...a) => { check(k, a); id = a[0]; (globalThis.__ids ??= new Set()).add(id); return p; } : k === "bg" ? (...a) => { check(k, a); if (id != null) globalThis.__bgs[id] = a[0]; return p; } : typeof k === "string" && k.startsWith("on_") && METHODS.has(k) ? (...a) => { check(k, a); if (id != null) globalThis.__handlers[[id, k, ...a.slice(0, -1)].join(":")] = a.at(-1); return p; } : typeof k === "string" && !METHODS.has(k) ? () => { throw new TypeError(k + " is not an element method in gpui-kit.d.ts"); } : (...a) => { check(k, a); return p; }, apply: () => p }); return p; };
    export class View {} export const div = () => chain(); export const svg = () => chain(); export const image = () => chain();`,
  "gpui-base": `${METHODS_SOURCE} const chain = () => { let id = null; const p = new Proxy(function () {}, { get: (_t, k) => k === "child" ? (...a) => { check(k, a); const x = a[0]; if (typeof x === "string") globalThis.__texts.push(x); return p; } : k === "when" ? (...a) => { check(k, a); return a[0] ? a[1](p) : p; } : k === "id" ? (...a) => { check(k, a); id = a[0]; (globalThis.__ids ??= new Set()).add(id); return p; } : k === "bg" ? (...a) => { check(k, a); if (id != null) globalThis.__bgs[id] = a[0]; return p; } : typeof k === "string" && k.startsWith("on_") && METHODS.has(k) ? (...a) => { check(k, a); if (id != null) globalThis.__handlers[[id, k, ...a.slice(0, -1)].join(":")] = a.at(-1); return p; } : typeof k === "string" && !METHODS.has(k) ? () => { throw new TypeError(k + " is not an element method in gpui-kit.d.ts"); } : (...a) => { check(k, a); return p; }, apply: () => p }); return p; };
    export const h_flex = () => chain(); export const Scrollbar = { vertical: () => chain(), horizontal: () => chain(), new: () => chain() }
export const v_flex = () => chain();
    export const ScrollHandle = { new: () => ({ scroll_to_item: (i) => globalThis.__scrolls.push(i) }) };
    const textState = (o) => ({ _v: o?.value ?? "", value() { return this._v; }, set_value(v) { this._v = v; (globalThis.__setValues ??= []).push(v); }, on(ev, f) { (this._on ??= {})[ev] = f; return true; }, set_masked() {}, focus() {}, blur() {}, release() { this.released = true; return true; } });
    export const InputState = { new: (o) => textState(o) }; export const EditorState = { new: (o) => textState(o) };
    export const TextView = { markdown: (_id, md) => { (globalThis.__markdown ??= []).push(md); return chain(); } };
    export const TextareaState = { new: (o) => textState(o) };
    export const Input = { new: () => chain() }; export const Textarea = { new: () => chain() }; export const Editor = { new: () => chain() }; export const Popover = { new: () => chain() };`,
  // Every herdr function reads globalThis.__herdr (set by host-stubs.mjs), which tests change freely.
  herdr: `const d = () => globalThis.__herdr;
    export const data = d();
    export const spaces = () => d().spaces; export const agents = () => d().agents; export const panes = () => d().panes;
    export const terminals = () => d().terminals; export const machines = () => d().machines;
    export const layout = () => d().layout; export const props = () => d().props; export const theme = () => new Proxy({}, { get: (_t, k) => String(k) }); // every token is its own name
    export const shared = (k) => d().shared.get(k); export const setShared = (k, v) => d().shared.set(k, v);
    export const checking = () => d().checking; export const home = () => "C:/home"; export const appHome = () => "C:/home/app";
    export const readTextFile = async (p) => (d().files.has(p) ? d().files.get(p) : null);
    export const writeTextFile = async (p, text, expected) => { d().writes.push([p, text, expected]); await d().writeGate; }; // kept, not applied to files; a test can hold it on writeGate
    export const hc = async (args) => d().hc(args);
    export const exec = async (c, a, o) => (d().exec ? d().exec(c, a, o) : { code: 1, stdout: "", stderr: "not a git repository" }); // a test sets herdr.data.exec to answer
    export const run = (c, a) => { if (d().runThrows) throw new Error(d().runThrows); d().runs.push([c, a]); }; // a test sets herdr.data.runThrows to a message to refuse
    export const window = () => ({ active: false, platform: "macos" });
    export const watchFolder = (p) => (d().watchFolder ? d().watchFolder(p) : new Promise(() => {})); // a test sets herdr.data.watchFolder to drive it
    const noop = () => {};
    export const focused = () => null; export const setAgentOrder = noop; export const openOverlay = noop;
    export const closeOverlay = (id) => d().closedOverlays.push(id);
    export const pickFolder = async () => d().pickFolder ?? null; export const knownAgents = async () => { const k = d().knownAgents; if (k instanceof Error) throw k; return k ?? []; }; // a test sets herdr.data.knownAgents (an Error rejects)
    export const pickFiles = async () => d().pickFiles ?? null;
    export const notify = noop; export const playSound = noop; export const nextCommand = () => new Promise(() => {});`,
  // No sockets in tests: a test hands a Stream its fake socket (stream.ws) instead of connecting.
  websocket: `export const WebSocket = { connect: async () => { throw new Error("no websocket in tests"); } };`,
};
export async function resolve(specifier, context, next) {
  if (specifier in STUBS) return { url: `stub:${specifier}`, shortCircuit: true };
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (url.startsWith("stub:")) return { format: "module", source: STUBS[url.slice(5)], shortCircuit: true };
  return next(url, context);
}
