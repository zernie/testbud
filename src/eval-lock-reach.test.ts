/**
 * Which evals of a file an edit asks for again, through the built CLI: two
 * evals recorded with `--update`, one edit, then `--check`. What an eval
 * reaches is decided in `src/core/eval-reach.ts`; this holds that the lock
 * uses it, for the code, the modules and the files each eval read.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  EvalProjects,
  evalText,
  IMPORTS,
  type EvalProject,
} from "./eval-project.test-support.js";

const projects = new EvalProjects();
afterAll(() => {
  projects.remove();
});

const A = evalText({ prompt: "ask(OF_A)" });
const B = evalText({ prompt: `ask(onlyB(readFileSync("b.txt", "utf8")))` });

/** A file of two evals: they share `ask` and `rule.*`, and each has code of its own. */
const fileOf = (ext: string): string => `${IMPORTS}
import { readFileSync } from "node:fs";
import { rule } from "./rule.${ext}";
import { onlyB } from "./only-b.${ext}";
const OF_A = "a";
const ask = (what${ext === "ts" ? ": string" : ""}) => rule + what;
const a = ${A};
export default {
  a,
  b: ${B},
};
`;

const projectOf = (ext: string): EvalProject =>
  projects.project({
    [`x.eval.${ext}`]: fileOf(ext),
    [`rule.${ext}`]: `export const rule = "test first: ";\n`,
    [`only-b.${ext}`]: `export const onlyB = (x) => x.trim();\n`.replace(
      "(x)",
      ext === "ts" ? "(x: string)" : "(x)",
    ),
    "b.txt": "b",
  });

type Files = (read: (path: string) => string) => Record<string, string>;

const inFile =
  (from: string, to: string, path = "x.eval.mjs"): Files =>
  (read) => {
    const text = read(path);
    expect(text).toContain(from);
    return { [path]: text.replace(from, () => to) };
  };

/** Each edit, and the evals `--check` then calls stale. */
const EDITS: readonly (readonly [string, readonly string[], Files])[] = [
  ["nothing", [], () => ({})],
  ["a's assert", [], inFile("atLeast(1)", "atLeast(0.5)")],
  ["what only a uses", ["a"], inFile(`OF_A = "a"`, `OF_A = "c"`)],
  ["a's score", ["a"], inFile(`"ok" ? 1`, `"ok" ? 1.0`)],
  ["the helper both use", ["a", "b"], inFile("rule + what", "what + rule")],
  ["the module both import", ["a", "b"], inFile("first", "last", "rule.mjs")],
  ["the module only b imports", ["b"], inFile("x.trim()", "x", "only-b.mjs")],
  ["the file only b reads", ["b"], () => ({ "b.txt": "c" })],
  ["b's prompt", ["b"], inFile("ask(onlyB", "(onlyB")],
  [
    "a third eval added",
    ["c"],
    inFile("  a,\n", `  c: ${evalText({ prompt: "rule" })},\n  a,\n`),
  ],
  ["b removed", [], inFile(`  b: ${B},\n`, "")],
  [
    "the evals reordered",
    [],
    inFile(`  a,\n  b: ${B},\n`, `  b: ${B},\n  a,\n`),
  ],
  [
    "a neighbour that changes what a sees",
    ["a", "b"],
    inFile("ask(onlyB", "(process.env.X = onlyB"),
  ],
  [
    "the module only b imports, now keeping state",
    ["a", "b"],
    () => ({
      "only-b.mjs": `const kept = [];\nexport const onlyB = (x) => { kept.push(x); return x; };\n`,
    }),
  ],
  [
    "the evals built in a loop",
    ["a", "b"],
    inFile(
      "export default {",
      "export default Object.fromEntries(Object.entries({",
    ),
  ],
];

/** The evals of `x.eval.*` a check found stale or with no lock, by name. */
async function staleAfter(
  recorded: EvalProject,
  files: Readonly<Record<string, string>>,
): Promise<readonly string[]> {
  const p = projects.copy(recorded, files);
  const { out, code } = await p.run("eval", "--check", "x.eval.*");
  const stale = [
    ...out.matchAll(/eval lock (?:STALE|missing) for "[^":]*::(\w+)"/gu),
  ];
  const names = [...new Set(stale.map((m) => m[1] ?? ""))].sort((x, y) =>
    x.localeCompare(y),
  );
  // Guards: a run that died says nothing about staleness.
  expect(code, out).toBe(names.length === 0 ? 0 : 1);
  return names;
}

describe("editing an eval file", () => {
  let recorded = projects.project({});
  beforeAll(async () => {
    recorded = projectOf("mjs");
    const r = await recorded.run("eval", "--update", "x.eval.mjs");
    expect(r.code, r.out).toBe(0);
    // Guards: this file is one testbud can split, or every row below is vacuous.
    expect(r.out).not.toContain("tracks the whole eval file");
  });

  test.each(EDITS)("%s asks again for %j", async (_what, stale, files) => {
    const next = files((path) => recorded.read(path));
    const looped = next["x.eval.mjs"]?.includes("fromEntries") ?? false;
    const text = looped
      ? {
          "x.eval.mjs": (next["x.eval.mjs"] ?? "").replace(/\};\n$/u, "}));\n"),
        }
      : next;
    expect(await staleAfter(recorded, text)).toEqual(stale);
  });
});

test("a TypeScript eval file is split the same way", async () => {
  const p = projectOf("ts");
  const r = await p.run("eval", "--update", "x.eval.ts");
  expect(r.code, r.out).toBe(0);
  const edited = (from: string, to: string): Record<string, string> =>
    inFile(from, to, "x.eval.ts")((path) => p.read(path));
  expect(await staleAfter(p, edited(`OF_A = "a"`, `OF_A = "c"`))).toEqual([
    "a",
  ]);
  expect(await staleAfter(p, edited("rule + what", "what"))).toEqual([
    "a",
    "b",
  ]);
  expect(await staleAfter(p, { "b.txt": "c" })).toEqual(["b"]);
});

test("evals imported from another file are tracked whole, and say so", async () => {
  const p = projects.project({
    "more.mjs": `${IMPORTS}export const more = { b: ${evalText()} };\n`,
    "x.eval.mjs": `${IMPORTS}import { more } from "./more.mjs";\nexport default { a: ${evalText()}, ...more };\n`,
  });
  const r = await p.run("eval", "--update", "x.eval.mjs");
  expect(r.code, r.out).toBe(0);
  expect(r.out).toMatch(
    /x\.eval\.mjs::a": tracks the whole eval file.*line \d+ adds evals/u,
  );
  const more = p.read("more.mjs").replace('"task"', '"other"');
  expect(await staleAfter(p, { "more.mjs": more })).toEqual(["a", "b"]);
});

test("a file both evals read through one helper is tracked by each", async () => {
  const p = projects.project({
    "read.mjs": `import { readFileSync } from "node:fs";\nexport const rule = () => readFileSync("rule.txt", "utf8");\n`,
    "rule.txt": "test first",
    "x.eval.mjs": `${IMPORTS}import { rule } from "./read.mjs";
export default { a: ${evalText({ prompt: "rule()" })}, b: ${evalText({ prompt: "rule()" })}, c: ${evalText()} };\n`,
  });
  const r = await p.run("eval", "--update", "x.eval.mjs");
  expect(r.code, r.out).toBe(0);
  // Guards (P0): the second eval's read of a file the first already read still counts.
  expect(await staleAfter(p, { "rule.txt": "never" })).toEqual(["a", "b"]);
});
