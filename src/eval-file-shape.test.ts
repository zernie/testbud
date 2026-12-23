/**
 * Corpus gate: every `*.eval.*` file in this repository is a DESCRIPTION.
 *
 * 🔴 STATIC ONLY — nothing here imports or runs an eval file. That import is the
 * defect under repair; the property is checked from the parsed source instead,
 * with TypeScript's own parser rather than a regex, because "is this `await` at
 * the top level or inside a function?" is a question about the syntax tree and a
 * regex has no way to ask it.
 *
 * Three properties, and each would have FAILED on every one of these files
 * before this change:
 *
 *   1. no `await` in the module body — the paid runners all return
 *      promises, so a module that awaits nothing cannot have run one;
 *   2. no import of a paid runner at all — after the migration the paid subpath
 *      is not part of an eval file's vocabulary;
 *   3. a `defineEval({…})` default export declaring the six-concept shape (a
 *      spread battery, or `cases`, `task`, `score` and `report` written out)
 *      and no key `defineEval` refuses.
 *
 * None is the whole property alone. (1) without (2) would pass a file that
 * called a runner and dropped the promise; (2) without (1) would pass a file
 * that awaited some other expensive thing; and (3) catches a typo'd key at test
 * time rather than at the moment somebody is trying to spend money.
 */
import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { globSync } from "glob";
import ts from "typescript";

import { UNREAD_KEYS } from "./eval-migration.js";

/** Does a name spend? The public runner says so itself; the inner ones are named. */
const isPaid = (name: string): boolean =>
  name.startsWith("paid_") || name === "measureTriggerRate" || name === "judge";

function parse(file: string, src: string): ts.SourceFile {
  return ts.createSourceFile(file, src, ts.ScriptTarget.ES2022, true);
}

/** `await` reached without crossing into a function body. Pure, exported shape. */
export function topLevelAwaits(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  const walk = (n: ts.Node): void => {
    if (
      ts.isFunctionDeclaration(n) ||
      ts.isFunctionExpression(n) ||
      ts.isArrowFunction(n) ||
      ts.isMethodDeclaration(n) ||
      ts.isClassDeclaration(n)
    )
      return; // a promise created in there is created when IT is called
    if (ts.isAwaitExpression(n))
      found.push(n.getText().split("\n")[0]?.slice(0, 60) ?? "");
    ts.forEachChild(n, walk);
  };
  ts.forEachChild(sf, walk);
  return found;
}

/** Names imported from anywhere, as written. Pure. */
export function importedNames(sf: ts.SourceFile): string[] {
  const out: string[] = [];
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s)) continue;
    const b = s.importClause?.namedBindings;
    if (b && ts.isNamedImports(b))
      for (const e of b.elements) out.push(e.propertyName?.text ?? e.name.text);
  }
  return out;
}

/** The `defineEval(…)` argument object of a default export, if there is one. */
function defineEvalArg(sf: ts.SourceFile): ts.ObjectLiteralExpression | null {
  for (const s of sf.statements) {
    if (
      ts.isExportAssignment(s) &&
      s.isExportEquals !== true &&
      ts.isCallExpression(s.expression) &&
      s.expression.expression.getText() === "defineEval"
    ) {
      const a = s.expression.arguments[0];
      return a && ts.isObjectLiteralExpression(a) ? a : null;
    }
    // `.cjs` files say `module.exports = defineEval({…})`.
    if (
      ts.isExpressionStatement(s) &&
      ts.isBinaryExpression(s.expression) &&
      ts.isCallExpression(s.expression.right) &&
      s.expression.right.expression.getText() === "defineEval"
    ) {
      const a = s.expression.right.arguments[0];
      return a && ts.isObjectLiteralExpression(a) ? a : null;
    }
  }
  return null;
}

/** Does the module default-export a `defineEval(…)` call? Pure. */
export function defaultExportsDefineEval(sf: ts.SourceFile): boolean {
  return defineEvalArg(sf) !== null;
}

/** The keys a `defineEval({…})` literal declares that it is refused for. Pure. */
export function refusedKeys(sf: ts.SourceFile): string[] {
  const refused: ReadonlySet<string> = new Set(UNREAD_KEYS);
  const arg = defineEvalArg(sf);
  return (arg?.properties ?? [])
    .map((pr) => pr.name?.getText().replace(/^["']|["']$/g, "") ?? "")
    .filter((n) => refused.has(n));
}

/** The batteries a six-concept eval spreads in, as `testbud/eval` exports them. */
const BATTERIES = [
  "triggerRate",
  "abTest",
  "experimental_selectionMatrix",
] as const;
const BATTERY_NAMES: ReadonlySet<string> = new Set(BATTERIES);

/** The four pieces a hand-written six-concept eval spells out. */
const SIX_CONCEPT = ["cases", "task", "score", "report"] as const;

/**
 * The forms a `defineEval({…})` literal declares: each refused key it
 * names, plus `"six-concept"` when it spreads a battery or spells out all of
 * cases, task, score and report. Pure. A correct file declares `"six-concept"` alone.
 */
export function declaredForms(sf: ts.SourceFile): string[] {
  const arg = defineEvalArg(sf);
  if (arg === null) return [];
  const names = arg.properties.map(
    (pr) => pr.name?.getText().replace(/^["']|["']$/g, "") ?? "",
  );
  const spreadsBattery = arg.properties.some(
    (pr) =>
      ts.isSpreadAssignment(pr) &&
      ts.isCallExpression(pr.expression) &&
      BATTERY_NAMES.has(pr.expression.expression.getText()),
  );
  const spelledOut = SIX_CONCEPT.every((k) => names.includes(k));
  return [
    ...refusedKeys(sf),
    ...(spreadsBattery || spelledOut ? ["six-concept"] : []),
  ];
}

const FILES = globSync("**/*.eval.{mjs,cjs,js,mts,cts,ts}", {
  ignore: ["node_modules/**", "dist/**"],
  dot: true,
  // `.testbud/eval-locks/` holds a folder named after each file of several evals.
  nodir: true,
}).sort();

describe("every eval file in this repo describes its eval", () => {
  test("there are eval files to check", () => {
    // A glob that silently matches nothing turns this whole gate green.
    assert.ok(FILES.length >= 19, `only found ${String(FILES.length)}`);
  });

  test.each(FILES)("%s", (f) => {
    const src = readFileSync(f, "utf8");
    const sf = parse(f, src);
    assert.ok(
      defaultExportsDefineEval(sf),
      `${f}: must \`export default defineEval({…})\``,
    );
    assert.deepEqual(
      topLevelAwaits(sf),
      [],
      `${f}: the module body awaits — importing this file does work`,
    );
    assert.deepEqual(
      declaredForms(sf),
      ["six-concept"],
      `${f}: must declare the six-concept form alone (found ${JSON.stringify(declaredForms(sf))})`,
    );
    const paid = importedNames(sf).filter(isPaid);
    assert.deepEqual(
      paid,
      [],
      `${f}: imports a paid runner (${paid.join(", ")})`,
    );
    // Free, and the thing people should reach for instead of `import()`.
    execFileSync("node", ["--check", f], { stdio: "pipe" });
  });
});

// --- fires on a planted defect ------------------------------------------------
//
// "Silent on a clean corpus" alone is indistinguishable from dead code. These
// plant each half of the old shape and assert the checks catch it.

describe("the gate fires on the shape it replaced", () => {
  test("a top-level await is caught, and one inside a function is NOT", () => {
    const bad = parse(
      "x.eval.mjs",
      `import { paid_runEval } from "testbud/eval";\nconst report = await paid_runEval({});\n`,
    );
    assert.equal(topLevelAwaits(bad).length, 1);

    // The quiet half: `assert` and `skipIf` are allowed to be async — that is
    // the entire point of moving the work into them.
    const good = parse(
      "x.eval.mjs",
      `export default defineEval({ ...abTest({}), assert: async (r) => { await check(r); } });\n`,
    );
    assert.deepEqual(topLevelAwaits(good), []);
  });

  test("a paid import is caught, and the free ones are not", () => {
    assert.deepEqual(
      importedNames(
        parse(
          "x.eval.mjs",
          `import { measureTriggerRate, formatTriggerRateReport } from "../../dist/eval.js";\n`,
        ),
      ).filter(isPaid),
      ["measureTriggerRate"],
    );
    assert.deepEqual(
      importedNames(
        parse(
          "x.eval.mjs",
          `import { check } from "testbud";\nimport { defineEval, triggerRate } from "testbud/eval";\n`,
        ),
      ).filter(isPaid),
      [],
    );
  });

  test("a file that runs its eval at top level fails the default-export check too", () => {
    assert.equal(
      defaultExportsDefineEval(
        parse(
          "x.eval.mjs",
          `const r = await paid_runEval({});\nexport default r;\n`,
        ),
      ),
      false,
    );
    assert.equal(
      defaultExportsDefineEval(
        parse("x.eval.mjs", `export default defineEval({ ...abTest({}) });\n`),
      ),
      true,
    );
  });
});

test("a refused key is caught in either module form, and a typo is not a key", () => {
  // Guards: an eval file of this repo never ships a key `testbud eval` refuses.
  const old = parse(
    "x.eval.mjs",
    `export default defineEval({ measureTriggerRate: {}, runEval: {} });\n`,
  );
  assert.deepEqual(refusedKeys(old), ["measureTriggerRate", "runEval"]);
  // `module.exports = defineEval({…})` — the .cjs spelling — is seen too.
  const cjs = parse(
    "x.eval.cjs",
    `module.exports = defineEval({ measureTriggerRate: {} });\n`,
  );
  assert.deepEqual(refusedKeys(cjs), ["measureTriggerRate"]);
  const typo = parse(
    "x.eval.mjs",
    `export default defineEval({ measureTrigerRate: {} });\n`,
  );
  assert.deepEqual(declaredForms(typo), []);
});

test("the exactly-one-form check accepts the six-concept shape and refuses a mix", () => {
  // Guards: a battery spread is one form, so a rewritten example passes.
  assert.deepEqual(
    declaredForms(
      parse(
        "x.eval.mjs",
        `export default defineEval({ ...triggerRate({}), trials: 3 });\n`,
      ),
    ),
    ["six-concept"],
  );
  // Guards: the four pieces written out are the same form.
  assert.deepEqual(
    declaredForms(
      parse(
        "x.eval.mjs",
        `export default defineEval({ cases, trials: 1, task, score, report });\n`,
      ),
    ),
    ["six-concept"],
  );
  // Guards: three of the four pieces is not a form, so a dropped piece fails.
  assert.deepEqual(
    declaredForms(
      parse(
        "x.eval.mjs",
        `export default defineEval({ cases, task, score });\n`,
      ),
    ),
    [],
  );
  // Guards: a refused key beside a battery is still seen.
  assert.deepEqual(
    declaredForms(
      parse(
        "x.eval.mjs",
        `export default defineEval({ runEval: {}, ...abTest({}) });\n`,
      ),
    ),
    ["runEval", "six-concept"],
  );
  // Guards: a spread of something that is not a battery declares nothing.
  assert.deepEqual(
    declaredForms(
      parse("x.eval.mjs", `export default defineEval({ ...other() });\n`),
    ),
    [],
  );
});

test("the battery list here names what testbud/eval exports", async () => {
  // Guards: a renamed battery would make every file that spreads it fail here.
  const entry: Record<string, unknown> = await import("./entries/eval.js");
  for (const b of BATTERIES) assert.equal(typeof entry[b], "function", b);
});
