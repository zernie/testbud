/**
 * `paid_judged`: the built-in scorer that grades a run's reply against a
 * rubric with a model, through the engine's judge (`ctx.judge`, `./judge.ts`).
 * The one built-in scorer that spends: each run it scores is one judge turn,
 * billed as the bill's `judgeCostUsd` and held inside `maxCostUsd`.
 *
 * Its options are its key, so a rubric, threshold or model that changes is a
 * new lock, never a replay of verdicts given against the old one; and it
 * requires the judge capability, so a harness that cannot run a judge refuses
 * the eval at plan, before any run spends.
 */
import * as Schema from "effect/Schema";
import { scorer, type Scorer } from "./def.js";
import { JUDGE_CAPABILITY } from "./judge.js";
import type { Run } from "./run.js";

const nonBlank = (field: string) =>
  Schema.String.check(
    Schema.makeFilter((s) =>
      s.trim().length > 0 ? undefined : `the ${field} must not be blank`,
    ),
  );

/** The key `paid_judged` records: what the verdict was given against. */
const JudgedKey = Schema.toStandardSchemaV1(
  Schema.Struct({
    rubric: nonBlank("rubric"),
    threshold: Schema.Finite.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(1),
    ),
    model: Schema.optionalKey(nonBlank("model")),
  }),
);

/**
 * How `paid_judged` grades.
 *
 * @public
 */
export interface JudgedOptions {
  /** The score in [0, 1] a reply needs to pass. Default 0.5. */
  readonly threshold?: number;
  /** The judge's model. Default: the harness's default model. */
  readonly model?: string;
}

/**
 * Whether a model judges the run's reply to meet `rubric`: `true` when its
 * score clears `threshold`, "cannot tell" when the judge gave no verdict (a
 * timeout, an unreadable reply, a budget already spent), never a 0. Each run
 * it scores is one judge turn on the eval's harness, with no tool approved,
 * billed and held inside `maxCostUsd`; a harness that cannot run one refuses
 * the eval before any run spends. Prior art: promptfoo's `llm-rubric`.
 *
 * Reach for it when what "good" means is prose; a fact a run records (a tool
 * call, a file, a skill) is a free check (`passes(check.*)`) instead.
 *
 * @param rubric - what a passing reply does, in words
 * @param options - the pass threshold and the judge's model
 *
 * @public
 */
export const paid_judged = <C = unknown>(
  rubric: string,
  options: JudgedOptions = {},
): Scorer<boolean, C, Pick<Run, "output">> => {
  const threshold = options.threshold ?? 0.5;
  const model = options.model === undefined ? {} : { model: options.model };
  return scorer<boolean, C, Pick<Run, "output">>(
    {
      id: "testbud:judged",
      key: { rubric, threshold, ...model },
      schema: JudgedKey,
      requires: [JUDGE_CAPABILITY],
    },
    async (run, ctx) =>
      (await ctx.judge({ output: run.output, rubric, threshold, ...model }))
        .pass,
  );
};
