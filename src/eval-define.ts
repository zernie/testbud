/**
 * `defineEval` — an eval file DESCRIBES its eval; `testbud eval` runs it.
 *
 * ## The defect this shape removes
 *
 * An eval file that does its work in the module body runs it on `import`,
 * because in ESM, `import` IS execution. So the cheapest imaginable question,
 * "does this file even parse?", answered with `import()`, launched a real, paid
 * run against a real model. That happened, and was paid for, on 2026-08-12.
 *
 * The fix is not a better warning. It is that the file HOLDS no runner:
 *
 *   export default defineEval({
 *     ...triggerRate({ … }),                           // ← data
 *     assert: (r) => [r.rate.atLeast(0.6, (v) => v.rate)],
 *   });
 *
 * `defineEval` builds a plain value. There is nothing in it to run, so importing
 * it starts nothing — not "is discouraged from starting"; there is no call. A
 * model is reached only by `eval-run.ts`, from the program `testbud eval`
 * spawns and from `paid_runEval`.
 *
 * ## Why data and not a callback
 *
 * `defineEval({ run: async ({ measure }) => … })` would also make importing
 * inert, and it was rejected on a measurable difference: with a callback the
 * runner cannot know WHAT a file declares without executing it, so "this file
 * declares no eval" becomes undecidable. With data it is a property of the
 * value, decided before a cent is spent. (See `eval-define.test.ts`, which
 * asserts exactly that on a fixture.)
 *
 * ## Running the file directly is a LOUD failure, not a no-op
 *
 * A pure description run as `node path/to/x.eval.mjs` would print nothing and
 * exit 0 — a silent no-op. So `defineEval` refuses when node was pointed
 * straight at an eval file (a POSITIVE identification from `process.argv[1]`,
 * the same fact and the same reasoning `foreign-runner.ts` uses; it cannot be
 * forged by configuration). `node --check <file>` — the free syntax check people
 * should be reaching for — never executes, so it is untouched.
 */
import { basename } from "node:path";
import { isKitDef, parseDef, type EvalDef } from "./core/eval-kit/def.js";
import { refuseUnreadKey } from "./eval-migration.js";
import { isEvalScript } from "./source-kinds.js";

/**
 * Brand marking a value as built by {@link defineEval}. A registered symbol, so
 * a descriptor still reads as one across two copies of the package on disk —
 * the shape a monorepo produces routinely.
 */
export const EVAL_DEFINITION = Symbol.for("testbud.eval.definition");

/**
 * An eval in the six-concept form: `cases`, `trials`, `task`, `score`,
 * `report` and an optional `assert`. Each piece is typed from the others, so
 * none needs an annotation: `score` gets the run and its case, `report` the
 * samples of what `score` returned, and `assert` the report `report` built.
 *
 * @public
 */
export type KitEvalInput<C, V, R> = EvalDef<C, V, R>;

/**
 * The branded value {@link defineEval} returns for an eval in the six-concept
 * form; `testbud eval` and `paid_runEval` run it.
 *
 * @public
 */
export type KitEvalDefinition<C, V, R> = EvalDef<C, V, R> & {
  readonly [EVAL_DEFINITION]: true;
};

/** Whether a value came from {@link defineEval}. */
export function isEvalDefinition(
  v: unknown,
): v is KitEvalDefinition<unknown, unknown, unknown> {
  return (
    typeof v === "object" &&
    v !== null &&
    (v as Record<symbol, unknown>)[EVAL_DEFINITION] === true
  );
}

/**
 * The definition a module namespace carries, through the CJS/ESM interop layer.
 *
 * 🔴 THE SECOND `.default` IS NOT DEFENSIVE — it is the only way a TypeScript
 * eval file works, and it was found by a test, not by reading. Three shapes
 * reach this function and they are genuinely different objects:
 *
 *   x.eval.mjs   real ESM        → `mod.default` IS the definition
 *   x.eval.cjs   `module.exports = defineEval(…)`
 *                                → `mod.default` is `module.exports`, the definition
 *   x.eval.ts    `export default …`, transpiled to CJS by tsx
 *                                → `mod.default` is `module.exports`, and the
 *                                  definition sits at `mod.default.default`
 *
 * Measured 2026-08-18: without the unwrap a `.eval.ts` file reported
 * "no `export default defineEval({…})` found" — a correct file, refused, with a
 * message that sent its author looking in the wrong place.
 *
 * Brand-directed rather than shape-directed: it reaches deeper ONLY when the
 * outer value is not a definition, so a definition that happens to carry a
 * `default` field of its own is never skipped over.
 */
export function moduleDefault(mod: unknown): unknown {
  const outer = (mod as { default?: unknown } | undefined)?.default;
  if (isEvalDefinition(outer)) return outer;
  const inner = (outer as { default?: unknown } | undefined)?.default;
  return isEvalDefinition(inner) ? inner : outer;
}

/**
 * Was node pointed STRAIGHT at an eval file? `argv1` is `process.argv[1]`: the
 * path node was started with, which no stray configuration can forge.
 *
 *   node x.eval.mjs                 → the file            → true
 *   testbud eval x.eval.mjs         → dist/eval-entry.js  → false
 *   node -e 'import("x.eval.mjs")'  → undefined           → false
 *   npx vitest run                  → …/vitest/…/forks.js → false
 *
 * Pure: a fact in, a boolean out.
 */
export function ranAsEntry(argv1: string | undefined): boolean {
  return (
    argv1 !== undefined &&
    isEvalScript(argv1.replaceAll("\\", "/").split("/").pop() ?? "")
  );
}

/** The words shown when someone runs an eval file directly. Asserted by a test:
 *  a refusal that stops a run without saying what to do instead is a ticket. */
export function ranAsEntryRefusal(argv1: string): string {
  const f = basename(argv1);
  return (
    `\`node ${f}\` no longer runs this eval — the file DESCRIBES one.\n` +
    `  An eval file that ran itself spent real money on a plain import, so the work moved\n` +
    `  into \`testbud eval\`, which is the only thing that runs a description.\n` +
    `  → run it:      npx testbud eval ${argv1}\n` +
    `  → check syntax without running anything: node --check ${argv1}`
  );
}

/**
 * Declare an eval in the six-concept form: `cases`, `trials`, a `task` per
 * case, a `score` per run, a `report` over the samples, and an `assert` over
 * the report's claims. It is parsed here, and `testbud eval` runs it on the
 * repository's harness.
 *
 * ```js
 * import { defineEval, triggerRate } from "testbud/eval";
 *
 * export default defineEval({
 *   ...triggerRate({ plugin, skill: "my:skill", prompts, irrelevant }),
 *   assert: (r) => [r.rate.atLeast(0.8, (v) => v.rate)],
 * });
 * ```
 *
 * @throws if node was pointed straight at the eval file (see the module doc):
 *   refused here rather than in each file, so that no author can forget it.
 * @throws a TypeError for a definition that does not parse (trials, the
 *   `missing` share, a piece that is not a function, an unknown key): it is
 *   refused where it is written, before any run.
 *
 * @public
 */
export function defineEval<C, V, R>(
  def: KitEvalInput<C, V, R>,
): KitEvalDefinition<C, V, R> {
  /* v8 ignore next 3 -- the entry-point branch is exercised through a child process (eval-define.test.ts) */
  const argv1 = process.argv[1];
  if (argv1 !== undefined && ranAsEntry(argv1))
    throw new Error(ranAsEntryRefusal(argv1));
  refuseUnreadKey(def);
  if (isKitDef(def)) parseDef(def);
  return { ...def, [EVAL_DEFINITION]: true };
}
