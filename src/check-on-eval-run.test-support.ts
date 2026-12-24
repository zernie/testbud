/**
 * What the tests of `check.*` on an eval's run share: a table with one row
 * per check, so a check added later does not compile until it says what it
 * answers there, and the one way to ask it, through `passes`, as an eval does.
 */
import type { check } from "./check.js";
import type { ReportedModelRun } from "./core/eval-driver.js";
import { isCannotTell } from "./core/eval-kit/cannot-tell.js";
import {
  fakeContext,
  fakeRun,
  type FakeRunInput,
} from "./core/eval-kit/fake.js";
import { passes, type PassCheck } from "./core/eval-kit/pieces.js";
import type { Run } from "./core/eval-kit/run.js";
import type { Unsealed } from "./core/future.js";
import { capturedFacts } from "./eval-timed-run.js";

/** One row per member of `check`, and one for a check of the caller's own. */
export type PerCheck<Row> = {
  readonly [K in keyof Unsealed<typeof check> | "(custom)"]: Row;
};

/** What an eval reads from a check. */
export type Answer = "pass" | "fail" | "cannot tell";

/** What `c` scores `run` as in an eval. */
export async function answerOf(c: PassCheck<Run>, run: Run): Promise<Answer> {
  const value = await passes(c)(run, fakeContext({}));
  if (isCannotTell(value)) return "cannot tell";
  return value ? "pass" : "fail";
}

/** The run a scorer gets for output `harness`'s parser read as `p`. */
export function evalRunOf(
  harness: string,
  p: ReportedModelRun,
  more: FakeRunInput = {},
): Run {
  return fakeRun({
    ...capturedFacts(harness, p),
    output: p.output,
    replies: p.replies,
    turns: p.turns,
    usage: { ...p.usage, durationMs: 20 },
    ...(p.skills === undefined ? {} : { skills: p.skills }),
    ...more,
  });
}
