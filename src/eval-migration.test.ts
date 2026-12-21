/**
 * An eval file written for an earlier testbud is refused with one line that
 * names the key or the import and the page with the rewrite; a mistake of the
 * file's own is never dressed up as one. The first half is the pure decision,
 * the second is `testbud eval` on real files, on every built-in harness. No
 * file here can reach a run: each stops at its declaration or its import.
 */
import { it, test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { EVAL_DEFINITION, defineEval } from "./eval-define.js";
import {
  EvalMigrationError,
  loadRefusal,
  MIGRATING,
  unreadKeyWhy,
  UNREAD_KEYS,
} from "./eval-migration.js";
import { runDefinition } from "./eval-run.js";
import { testRunOptions } from "./eval.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

// --- the decision ---------------------------------------------------------------

test.each(UNREAD_KEYS)(
  "defineEval refuses `%s` where it is declared",
  (key) => {
    // `Reflect.apply` is a JavaScript caller: the type refuses the key already.
    const declare = (): unknown =>
      Reflect.apply(defineEval, undefined, [{ [key]: { task: "t" } }]);
    // Guards: the author is told which key and where the rewrite is.
    assert.throws(
      declare,
      (e: unknown) =>
        e instanceof EvalMigrationError &&
        e.message.includes(`defineEval({ ${key}: … })`) &&
        e.message.includes(MIGRATING) &&
        // Guards: a file refused as it loads prints this line, not a stack.
        loadRefusal(e) === e.message,
    );
  },
);

test("a key set to undefined, and a current definition, are not refused", () => {
  assert.equal(
    unreadKeyWhy({ runEval: undefined, cases: () => [1] }),
    undefined,
  );
  assert.equal(unreadKeyWhy({ cases: () => [1], score: () => 1 }), undefined);
  assert.equal(unreadKeyWhy(undefined), undefined);
});

test("a description another copy of the package built is refused when it is run", async () => {
  const outcome = await runDefinition(
    { [EVAL_DEFINITION]: true, runEval: { task: "t" } },
    { label: "x.eval.mjs", ...testRunOptions() },
  );
  // Guards: an earlier copy's `defineEval` let the key through, so the run has
  // to refuse it: read as a description it would be an eval with no cases.
  assert.equal(outcome.kind, "refused");
  assert.match("message" in outcome ? outcome.message : "", /runEval/);
});

const missing = (from: string): SyntaxError =>
  new SyntaxError(
    `The requested module '${from}' does not provide an export named 'gone'`,
  );

test.each([
  ["another package's missing export", missing("other")],
  ["a package whose name starts like testbud's", missing("testbud-extra")],
  ["the file's own syntax error", new SyntaxError("Unexpected token ';'")],
  ["a throw in the module body", new Error("planted")],
  ["a value that is no error", "planted"],
])("loadRefusal leaves %s to the author", (_what, err) => {
  // Guards: an ordinary mistake is never explained as a migration.
  assert.equal(loadRefusal(err), undefined);
});

test.each(["testbud", "testbud/eval", "testbud/eval/score"])(
  "loadRefusal names the import `%s` no longer provides",
  (from) => {
    const why = loadRefusal(missing(from)) ?? "";
    assert.ok(why.includes(`\`${from}\` exports no \`gone\``), why);
    assert.ok(why.includes(MIGRATING), why);
  },
);

// --- `testbud eval` on real files -------------------------------------------------

const ROOT = resolve(import.meta.dirname, "..");

/** The rest of an eval a refused file never reaches. */
const PIECES = `cases: () => [1], trials: 1, task: () => ({ prompt: "t" }), score: () => 1, report: () => ({}), skipIf: () => "no model here"`;

interface Ran {
  readonly status: number | null;
  readonly out: string;
}

/** `testbud eval` on one file `name` in a project of `harness` with testbud installed. */
function evalOf(harness: string, name: string, source: string): Ran {
  const dir = mkdtempSync(join(tmpdir(), "testbud-migration-"));
  try {
    const at = (path: string, text: string): void => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    at("package.json", `{ "type": "module" }\n`);
    at(".testbudrc.json", JSON.stringify({ harnesses: { [harness]: {} } }));
    at(
      "node_modules/other/package.json",
      `{ "type": "module", "exports": "./i.js" }\n`,
    );
    at("node_modules/other/i.js", `export const here = 1;\n`);
    symlinkSync(ROOT, join(dir, "node_modules", "testbud"));
    at(name, source);
    const r = spawnSync("node", [join(ROOT, "dist", "cli.js"), "eval", name], {
      encoding: "utf8",
      cwd: dir,
    });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

sharedSuite(
  "testbud eval refuses a file for an earlier version",
  ({ name }) => {
    it.each(["old.eval.mjs", "old.eval.ts"])(
      "%s: an import testbud no longer has",
      (file) => {
        const r = evalOf(
          name,
          file,
          `import { defineEval, assertRates } from "testbud/eval";\n` +
            `export default defineEval({ ${PIECES}, assert: (r) => assertRates(r) });\n`,
        );
        // Guards: a file that never links fails the verb, never a silent skip.
        assert.equal(r.status, 1, r.out);
        assert.ok(
          r.out.includes("`testbud/eval` exports no `assertRates`"),
          r.out,
        );
        assert.ok(r.out.includes(MIGRATING), r.out);
        // Guards: the refusal is the whole story, not Node's stack above it.
        assert.doesNotMatch(r.out, /SyntaxError/);
      },
    );

    it("a key defineEval does not read, whatever its skipIf says", () => {
      const r = evalOf(
        name,
        "old.eval.mjs",
        `import { defineEval } from "testbud/eval";\n` +
          `export default defineEval({ measureTriggerRate: {}, skipIf: () => "no model" });\n`,
      );
      assert.equal(r.status, 1, r.out);
      assert.ok(r.out.includes("defineEval({ measureTriggerRate: … })"), r.out);
      assert.ok(r.out.includes(MIGRATING), r.out);
      assert.doesNotMatch(r.out, /SKIPPED/);
    });
  },
);

sharedSuite(
  "testbud eval leaves a file's own mistake as Node says it",
  ({ name }) => {
    it.each([
      ["a syntax error", `const = 1;\n`, /SyntaxError/],
      [
        "a missing export of another package",
        `import { gone } from "other";\nexport default gone;\n`,
        /'other' does not provide an export named 'gone'/,
      ],
    ])("%s", (_what, source, said) => {
      const r = evalOf(name, "own.eval.mjs", source);
      assert.equal(r.status, 1, r.out);
      // Guards: the refusal never swallows an error that is not about testbud.
      assert.match(r.out, said);
      assert.ok(!r.out.includes(MIGRATING), r.out);
    });
  },
);
