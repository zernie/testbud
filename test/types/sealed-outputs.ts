/**
 * Type-level constraint: an object the eval API only hands out is SEALED (a
 * required `"~unconstructible": never` member), so no literal of it compiles
 * and a later release may add a required member without breaking a user.
 * A test that needs one builds it with the doubles in `testbud/eval/testing`,
 * which get a default for every member a release adds.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import type {
  CoverageCounts,
  Interval,
  JudgeResult,
  Run,
  Sample,
} from "../../dist/entries/eval.js";
import {
  check,
  type CheckVocabulary,
  type PathWritesCheck,
  type Trace,
} from "../../dist/entries/index.js";
import {
  fakeJudgeResult,
  fakeRun,
  fakeSample,
  fakeTrace,
} from "../../dist/entries/eval/testing.js";

const usage = fakeRun().usage;

// Guards: a literal of a sealed output does not compile, so a member added later breaks no user.
// @ts-expect-error -- Sample is sealed: build it with fakeSample.
export const literalSample: Sample<null, number> = {
  case: null,
  index: 0,
  trial: 0,
  value: 1,
  usage,
};

// Guards: the same for the counts, the interval and the judge's verdict.
// @ts-expect-error -- CoverageCounts is sealed.
export const counts: CoverageCounts = {
  planned: 1,
  scored: 1,
  errored: 0,
  cannotTell: 0,
  excluded: 0,
};
// @ts-expect-error -- Interval is sealed.
export const interval: Interval = { lo: 0, hi: 1, k: 1, n: 1 };
// @ts-expect-error -- JudgeResult is sealed: build it with fakeJudgeResult.
export const verdict: JudgeResult = { score: 1, pass: true, reason: "" };

// @ts-expect-error -- Trace is sealed: build it with fakeTrace.
export const trace: Trace = {
  toolCalls: [],
  hooks: { observable: true, declared: [], fired: [] },
  output: "",
  replies: { observable: true, items: [] },
  modelRequests: [],
  turns: 1,
  file: () => null,
};

// Guards: the doubles build each one, so a user's test has a way that compiles.
export const built: readonly [Sample<null, number>, Run, JudgeResult, Trace] = [
  fakeSample({ case: null, value: 1 }),
  fakeRun(),
  fakeJudgeResult({ score: 1, pass: true }),
  fakeTrace({ output: "done" }),
];

// Guards: a sealed value read back keeps every field a user reads.
export const read = (s: Sample<null, number>): number => s.value + s.index;

// Guards: the vocabulary is sealed, so a check added later breaks no literal
// of it; and what check.writes returns may gain a member.
const { tool, writes } = check;
// @ts-expect-error -- CheckVocabulary is sealed.
export const vocabulary: CheckVocabulary = Object.assign(
  () => tool("Read"),
  Object.fromEntries([["tool", tool]]),
);
const { kind, eval: look, toJSON } = writes({ none: ["a"] });
// @ts-expect-error -- PathWritesCheck is sealed: check.writes returns one.
export const writesCheck: PathWritesCheck = { kind, eval: look, toJSON };
