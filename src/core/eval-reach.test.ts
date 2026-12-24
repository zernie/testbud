/**
 * What an eval's lock hashes of its file. The table of edits is the contract:
 * for each, whether the eval `a` is asked for again. A shared part edited and
 * not noticed would show an old result as a current one, so every doubtful
 * file must hash whole.
 */
import { expect, test } from "vitest";
import type { ModuleFacts, ModuleView } from "./eval-module-facts.js";
import { builtinKind } from "./eval-names.js";
import { evalReach, readModule, type EvalReach } from "./eval-reach.js";

const unknown: ModuleFacts = {
  kind: "unknown",
  why: "which testbud cannot read",
};

const modules = ((specifier) => {
  if (specifier === "testbud/eval") return { kind: "testbud" };
  if (specifier.startsWith("./")) return { kind: "project" };
  const kind = specifier.startsWith("node:")
    ? builtinKind(specifier.slice(5))
    : "unknown";
  return kind === "unknown" ? unknown : { kind };
}) satisfies ModuleView;

const reach = (text: string, key = "a", name = "x.eval.ts"): EvalReach =>
  evalReach({ name, text }, key, modules);

const HEAD = `import { defineEval } from "testbud/eval";
import { readFileSync } from "node:fs";
import { shared } from "./shared.mjs";
import { onlyB } from "./only-b.mjs";
const BAR = 0.8;
const RULE = "always test first";
const ask = (what: string) => \`\${RULE}: \${what}\`;
`;

const A = `defineEval({
    cases: ["one", "two"],
    task: (c) => ({ prompt: ask(c) }),
    score: (run) => shared(run),
    assert: (r) => r.mean >= BAR,
  })`;

const B = `defineEval({
    cases: [readFileSync("b.md", "utf8")],
    task: (c) => ({ prompt: onlyB(c) }),
    score: () => 1,
  })`;

const FILE = `${HEAD}
export default {
  a: ${A},
  b: ${B},
};
`;

/** The file after `from` became `to`, which must be in it. */
const edit = (from: string, to: string, file = FILE): string => {
  expect(file).toContain(from);
  return file.replace(from, () => to);
};

const EDITS: readonly (readonly [string, "fresh" | "stale", string])[] = [
  ["its own assert", "fresh", edit("r.mean >= BAR", "r.mean > BAR")],
  ["the bar only its assert reads", "fresh", edit("0.8", "0.9")],
  [
    "its assert removed",
    "fresh",
    edit("    assert: (r) => r.mean >= BAR,\n", ""),
  ],
  ["its own cases", "stale", edit('"two"', '"three"')],
  ["its own prompt", "stale", edit("ask(c)", "ask(`${c}?`)")],
  ["its own score", "stale", edit("shared(run)", "shared(run) * 2")],
  ["a constant a helper it calls reads", "stale", edit("always", "never")],
  ["a helper it calls", "stale", edit("}: ${", "} - ${")],
  [
    "where a name it uses comes from",
    "stale",
    edit("./shared.mjs", "./other.mjs"),
  ],
  ["which name it imports", "stale", edit("{ shared }", "{ mean as shared }")],
  ["a neighbour's cases", "fresh", edit('"b.md"', '"c.md"')],
  ["a neighbour's score", "fresh", edit("() => 1", "() => 2")],
  ["a neighbour's import", "fresh", edit("./only-b.mjs", "./b2.mjs")],
  ["a neighbour removed", "fresh", edit(`  b: ${B},\n`, "")],
  [
    "a neighbour added",
    "fresh",
    edit("  b: d", "  c: defineEval({}),\n  b: d"),
  ],
  [
    "the evals reordered",
    "fresh",
    `${HEAD}\nexport default { b: ${B}, a: ${A} };\n`,
  ],
  [
    "a declaration nothing of it uses",
    "fresh",
    edit("const BAR", "const UNUSED = 1;\nconst BAR"),
  ],
  ["a type", "fresh", edit("const BAR", "type Case = string;\nconst BAR")],
  [
    "a neighbour that changes a shared value",
    "stale",
    edit("() => 1", "() => { ask.n = 1; return 1; }"),
  ],
  ["a statement that runs on load", "stale", `${FILE}\nconsole.log("hi");`],
  ["a neighbour's package", "stale", `import x from "some-package";\n${FILE}`],
];

test.each(EDITS)(
  "editing %s leaves the result %s",
  (_what, expected, after) => {
    const before = reach(FILE);
    expect(before.kind).toBe("part");
    expect(reach(after).text === before.text ? "fresh" : "stale").toBe(
      expected,
    );
  },
);

test("an entry kept in variables reaches the same part, and the modules it does not are named", () => {
  const kept = `${HEAD}
const a = ${A};
const b = ${B};
const evals = { a, "b": b } satisfies object;
export default evals;
`;
  const found = reach(kept);
  expect(found).toMatchObject({ kind: "part" });
  expect(found.kind === "part" ? [...found.unreached] : []).toEqual([
    "node:fs",
    "./only-b.mjs",
  ]);
  const after = edit('"b.md"', '"c.md"', kept);
  expect(reach(after).text).toBe(found.text);
  expect(reach(after, "b").text).not.toBe(reach(kept, "b").text);
  expect(reach(edit("always", "never", kept)).text).not.toBe(found.text);
});

test("a CommonJS file is read the same way", () => {
  const file = `const { defineEval } = require("testbud/eval");
const { readFileSync } = require("node:fs");
const ask = () => "x";
module.exports = {
  a: defineEval({ task: () => ({ prompt: ask() }) }),
  b: defineEval({ cases: () => [readFileSync("b.md")] }),
};
`;
  const found = reach(file, "a", "x.eval.cjs");
  expect(found.kind).toBe("part");
  expect(reach(edit("b.md", "c.md", file), "a", "x.eval.cjs").text).toBe(
    found.text,
  );
  expect(reach(edit('"x"', '"y"', file), "a", "x.eval.cjs").text).not.toBe(
    found.text,
  );
});

test("an assert that changes what a run sees is hashed with the eval", () => {
  const file = edit("r.mean >= BAR", "(seen.push(r), true)").replace(
    "const BAR",
    "const seen = [];\nconst BAR",
  );
  expect(reach(edit("(seen.push(r), true)", "true", file)).text).not.toBe(
    reach(file).text,
  );
});

/** Files whose code does not say which eval a piece of it is for. */
const WHOLE: readonly (readonly [string, string, RegExp])[] = [
  [
    "evals built in a loop",
    `export default Object.fromEntries(["a", "b"].map((k) => [k, defineEval({})]));`,
    /line 1 builds the default export/u,
  ],
  [
    "a computed key",
    `const k = "a"; export default { [k]: defineEval({}) };`,
    /line 1 adds evals/u,
  ],
  [
    "a spread",
    `import { more } from "./more.mjs"; export default { ...more };`,
    /line 1 adds evals/u,
  ],
  [
    "a key made by a getter",
    `export default { get a() { return 1; } };`,
    /adds evals/u,
  ],
  [
    "a statement on load",
    `globalThis.x = 1; export default { a: 1, b: 2 };`,
    /line 1 runs a statement/u,
  ],
  ["a class", `class X {} export default { a: 1, b: 2 };`, /runs a statement/u],
  [
    "an import for its effect",
    `import "dotenv/config"; export default { a: 1 };`,
    /imports "dotenv\/config", which testbud cannot read/u,
  ],
  ["a syntax error", `export default { a: `, /cannot parse/u],
  [
    "`export … from` an unread package",
    `export * from "pkg"; export default { a: 1 };`,
    /imports "pkg"/u,
  ],
];

test.each(WHOLE)("%s hashes the whole file", (_what, text, why) => {
  const found = reach(text);
  expect(found).toMatchObject({ kind: "whole", text });
  expect(found.kind === "whole" ? found.why : "").toMatch(why);
});

/** What a neighbour may not do and stay out of the hash: each can change what `a` sees. */
const LEAKS: readonly string[] = [
  "() => { n += 1; }",
  "() => n++",
  "() => { state.x = 1; }",
  "() => { state.deep.x = 1; }",
  "() => state.list.push(1)",
  "() => [...state.list].map((x) => x.push(1))",
  "() => { const alias = state.list; alias.push(1); }",
  "() => { let own = []; own = state.list; own.push(1); }",
  "(own) => { own.x = 1; }",
  "() => { [state.x] = [1]; }",
  "() => { for (state.x of [1]) {} }",
  "() => { delete state.x; }",
  "() => Object.assign(state, { x: 1 })",
  "() => { const { assign } = Object; assign(state, {}); }",
  "() => [Object.assign].map((f) => f(state, {}))",
  "() => Object.freeze(state)",
  "() => Object.defineProperty(state, 'x', {})",
  "() => Reflect.set(state, 'x', 1)",
  "() => state.list['push'](1)",
  "() => [].push.call(state.list, 1)",
  "() => { const { push } = state.list; }",
  "() => [1].map(state.fn, state.list)",
  "() => { Array.prototype.x = 1; }",
  "() => state.constructor",
  "() => { process.env.X = '1'; }",
  "() => process.chdir('/')",
  "() => { process.env = {}; }",
  "() => { globalThis.x = 1; }",
  "() => fetch('http://x')",
  "() => eval('n = 1')",
  "() => new Function('return 1')",
  "() => writeFileSync('x', '')",
  "() => fs.writeFileSync('x', '')",
  "() => { const w = fs; }",
  "() => spawnSync('x')",
  "() => import(state.name)",
  "() => import('pkg')",
  "() => require('pkg')",
  "() => sticky.test('x')",
  "() => iterator.next()",
  "() => hash.update('x')",
  "function* () { yield 1; }",
  "function () { this.x = 1; }",
  "() => { class X {} }",
  "() => counter()",
];

test.each(LEAKS)(
  "a neighbour with `%s` makes the eval hash the whole file",
  (leak) => {
    const uses = [
      ["writeFileSync(", `import { writeFileSync } from "node:fs";`],
      ["fs", `import fs from "node:fs";`],
      ["spawnSync", `import { spawnSync } from "node:child_process";`],
      [
        "hash",
        `import { createHash } from "node:crypto";\nconst hash = createHash("md5");`,
      ],
      ["sticky", `const sticky = /x/g;`],
      ["iterator", `const iterator = [1].values();`],
      [
        "counter",
        `const counter = (() => { let c = 0; return () => { c = 1; return c; }; })();`,
      ],
    ];
    const needs = uses
      .filter(([word]) => leak.includes(word ?? ""))
      .map(([, l]) => l);
    const file = `${needs.join("\n")}
let n = 0;
const state = { x: 0, list: [], deep: {}, fn: null, name: "x" };
export default { a: String(state), b: { task: ${leak} } };
`;
    expect(reach(file).kind).toBe("whole");
  },
);

/** Ordinary code of a neighbour, which leaves nothing behind. */
const HARMLESS: readonly string[] = [
  "() => { let sum = 0; for (const x of state.list) sum += x; return sum; }",
  "() => { const out = []; state.list.forEach((x) => { out.push(x); }); return out; }",
  "() => { const out = {}; out.a = state.x; out['b'] = 1; return out; }",
  "() => { const seen = new Set(state.list); seen.add(1); return [...seen].sort(); }",
  "() => state.list.map((x) => x + 1).sort().reverse()",
  "() => [...state.list].sort()",
  "() => Object.assign({}, state)",
  "() => Object.keys(state).filter((k) => /^x/g.test(k) === false)".replace(
    "/g",
    "/",
  ),
  "() => 'a b'.replace(/ /g, '-').split(/,/)",
  "() => createHash('md5').update('x').digest('hex')",
  "() => join(process.cwd(), process.env.HOME ?? '', 'x')",
  "async () => { try { await fs.promises; } catch { return null; } }".replace(
    "fs.promises",
    "Promise.all([])",
  ),
  "() => fs.readFileSync(new URL('./x', import.meta.url), 'utf8')",
  "async () => (await import('./only-b.mjs')).x",
  "({ a, b: [c] }, ...rest) => { switch (a) { case 1: return c; default: throw new Error(`${rest}`); } }",
];

test.each(HARMLESS)("a neighbour with `%s` stays out of the hash", (code) => {
  const file = `import fs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
const state = { x: 0, list: [1] };
export default { a: String(state), b: { task: ${code} } };
`;
  const found = reach(file);
  expect(found.kind === "whole" ? found.why : found.kind).toBe("part");
});

test("code the eval shares with a neighbour, when it keeps state, hashes the whole file", () => {
  const file = `let n = 0;
const next = () => ++n;
export default { a: { x: next }, b: { x: next } };
`;
  expect(reach(file).kind).toBe("whole");
  // The state is the eval's own, so all of it is in the part.
  expect(reach(file.replace("b: { x: next }", "b: 1")).kind).toBe("part");
});

test("a module is read for what it leaves behind, its default export included", () => {
  const effect = (text: string): string | undefined =>
    readModule({ name: "m.mjs", text }, modules).effect;
  expect(
    effect(`import { x } from "./y.mjs"; export const f = () => x;`),
  ).toBeUndefined();
  expect(
    effect(`const kept = new Map(); export const f = (k) => kept.set(k, 1);`),
  ).toMatch(/line 1 uses `kept.set`/u);
  expect(effect(`export default () => fetch("x");`)).toMatch(/uses `fetch`/u);
  expect(effect(`export const map = () => 1;`)).toMatch(/its own `map`/u);
  expect(effect(`export * from "pkg";`)).toMatch(/imports "pkg"/u);
  expect(effect(`export { writeFileSync } from "node:fs";`)).toMatch(
    /the disk/u,
  );
  expect(effect(`import fs from "node:fs"; export { fs };`)).toMatch(
    /the disk/u,
  );
  expect(
    effect(`import { readFileSync } from "node:fs"; export { readFileSync };`),
  ).toBeUndefined();
  expect(effect(`const {`)).toMatch(/cannot parse/u);
});

/** The one eval of a file on targets, `targets` as written; its key is absent. */
const loneReach = (targets: string, more = "") =>
  evalReach(
    {
      name: "x.eval.ts",
      text: `${HEAD}import { agent } from "testbud/harness";
${more}export default defineEval({
  cases: ["one"],
  task: (c) => ({ prompt: ask(c) }),
  score: (run) => shared(run),
  targets: ${targets},
  assert: (r) => r.mean >= BAR,
});
`,
    },
    undefined,
    (specifier) =>
      specifier === "testbud/harness"
        ? { kind: "testbud" }
        : modules(specifier),
  );

test("an eval's targets are left out of what every target hashes, in a file of one eval too", () => {
  const one = loneReach("{ a: { harness: agent() } }");
  expect(one.kind).toBe("part");
  // Guards: editing or adding a target asks for none of the others again.
  expect(loneReach('{ a: { harness: agent(), model: "m" } }')).toEqual(one);
  const named = edit(
    "score: (run) => shared(run),",
    "score: (run) => shared(run),\n    targets: { a: { harness: { of: 1 } } },",
  );
  expect(reach(named).text).toBe(reach(FILE).text);
});

test("targets that read another module, or change something, stay in what is hashed", () => {
  const helper = 'import { mine } from "./my-harness.mjs";\n';
  const at = (m: string) => loneReach(`{ a: { harness: mine(${m}) } }`, helper);
  // Guards (P0): no lock names a project's own harness, so an edit there must ask again.
  expect(at("1").text).not.toBe(at("2").text);
  const one = at("1");
  expect(one.kind === "part" ? [...one.unreached] : []).not.toContain(
    "./my-harness.mjs",
  );
  const effect = loneReach("(globalThis.x = 1, { a: { harness: agent() } })");
  expect(effect.text).toContain("globalThis.x");
});
