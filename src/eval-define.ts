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
import type { EvalTargets } from "./core/eval-kit/targets.js";
import { seal } from "./core/future.js";
import { noteDeclared } from "./core/eval-load-phase.js";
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
export type KitEvalInput<C, V, R, T extends EvalTargets = never> = EvalDef<
  C,
  V,
  R
> &
  On<T>;

/** One harness, the one the eval is started on, or `targets` that name theirs: never a model or effort beside targets. */
type On<T extends EvalTargets> =
  | { readonly targets?: undefined }
  | {
      readonly targets: T;
      readonly model?: undefined;
      readonly effort?: undefined;
    };

/** The names of an eval's targets, none for an eval without any. */
type NamesOf<T extends EvalTargets> = [T] extends [never]
  ? never
  : Extract<keyof T, string>;

/**
 * An eval, as {@link defineEval} returns it: what an eval file exports, and
 * what `testbud eval` and `paid_runEval` run. `R` is the report its runs give;
 * `T` is the names of its `targets`, and `never` for an eval without any.
 *
 * @public
 */
export interface Eval<out R = unknown, out T extends string = never> {
  readonly "~unconstructible": never;
  /** Carries `R`; never set. */
  readonly "~report"?: R;
  /** Carries `T`; never set. */
  readonly "~targets"?: T;
}

/** The same value as testbud reads it: the definition, under its brand. */
export type KitEvalDefinition = EvalDef<unknown, unknown, unknown> & {
  readonly [EVAL_DEFINITION]: true;
};

/** Whether a value came from {@link defineEval}. */
export function isEvalDefinition(v: unknown): v is KitEvalDefinition {
  return (
    typeof v === "object" &&
    v !== null &&
    (v as Record<symbol, unknown>)[EVAL_DEFINITION] === true
  );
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
export function defineEval<C, V, R, const T extends EvalTargets = never>(
  def: KitEvalInput<C, V, R, T>,
): Eval<R, NamesOf<T>> {
  /* v8 ignore next 3 -- the entry-point branch is exercised through a child process (eval-define.test.ts) */
  const argv1 = process.argv[1];
  if (argv1 !== undefined && ranAsEntry(argv1))
    throw new Error(ranAsEntryRefusal(argv1));
  refuseUnreadKey(def);
  if (isKitDef(def)) parseDef(def);
  const definition: object = { ...def, [EVAL_DEFINITION]: true };
  noteDeclared(definition);
  return seal<Eval<R, NamesOf<T>>>(definition);
}
