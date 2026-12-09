// Writes tests/fixtures/gpui-element-methods.json: every element method Herdr's gpui-kit.d.ts declares (see `shapes`
// below) with how many arguments it takes, `{ name: [required, most, defined] }` (`most` null: a rest parameter;
// `defined`: the required parameters, by index, whose type doesn't take undefined — `when`'s `condition: unknown`
// does). The tests' host stub accepts these methods and nothing else, and throws when a call has too few or too many
// arguments or passes undefined where it isn't taken (Herdr fails the whole draw on that: "expected a number, got
// nil").
// Run after a Herdr update: node scripts/gpui-element-methods.mjs [path/to/gpui-kit.d.ts]
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const home = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");
const source = process.argv[2] ?? join(home, "mods", "dock-core", "gpui-kit.d.ts");
const text = readFileSync(source, "utf8");
// Two shapes: `name<Self extends Element[, T]>(this: Self, …)` and `name(…): this;` (token, on_token_click, …).
const shapes = [/^\s+([a-z_][a-z_0-9]*)<Self extends Element[^>]*>\(this: Self/gm, /^\s+([a-z_][a-z_0-9]*)\(.*\):\s*this;$/gm];

// The parameter list starting at `open` (a "("), split at its top-level commas; "=>" is not a closing bracket.
function params(open) {
  const out = [];
  let depth = 0, start = open + 1;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if ("([{<".includes(ch)) depth++;
    else if (")]}".includes(ch) || (ch === ">" && text[i - 1] !== "=")) {
      depth--;
      if (depth === 0) { out.push(text.slice(start, i)); break; }
    } else if (ch === "," && depth === 1) { out.push(text.slice(start, i)); start = i + 1; }
  }
  return out.map((x) => x.trim()).filter((x) => x && !/^this\s*:/.test(x));
}

// [required, most, defined] for one declaration's parameters (required ones come first in TypeScript).
function arity(list) {
  const required = list.filter((x) => !x.startsWith("...") && !/^\w+\?/.test(x));
  const defined = required.flatMap((x, i) => (/:[\s\S]*\b(unknown|any|undefined)\b/.test(x) ? [] : [i]));
  return [required.length, list.some((x) => x.startsWith("...")) ? null : list.length, defined];
}

const methods = {};
for (const re of shapes) {
  for (const m of text.matchAll(re)) {
    const open = text.indexOf("(", m.index + m[0].indexOf(m[1]) + m[1].length);
    const [req, most, defined] = arity(params(open));
    const had = methods[m[1]];
    // Overloads: the fewest required, the most allowed, undefined refused only where every overload refuses it.
    methods[m[1]] = had
      ? [Math.min(had[0], req), had[1] === null || most === null ? null : Math.max(had[1], most), had[2].filter((i) => defined.includes(i))]
      : [req, most, defined];
  }
}
const names = Object.keys(methods).sort();
if (!names.length) throw new Error(`no element methods found in ${source}`);
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures", "gpui-element-methods.json");
writeFileSync(out, JSON.stringify(Object.fromEntries(names.map((n) => [n, methods[n]]))) + "\n");
console.log(`wrote ${names.length} element methods from ${source} to ${out}`);
