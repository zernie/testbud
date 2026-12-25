// 🔴 PUBLIC ENTRY POINT `testbud/eval/testing` — every export here is a promise to users. The
// default for a symbol is INTERNAL. It is exported only if (a) a NAMED external consumer uses it, or
// (b) it is a deliberate extension point listed in docs/contributing/api-stability.md. Review point: the diff of
// `api-surface/testbud-eval-testing.api.md`, which `npm run api:check` fails on.
/**
 * `testbud/eval/testing` — testing an eval's own pieces without a model run:
 * `runReport` reduces recorded runs through a statistic or a whole report
 * exactly as the engine does, and `fakeRun` stands in for a run, `fakeTrace` for
 * the trace a check reads, `fakeIo` for the declared inputs, so a user can
 * unit-test what they wrote.
 *
 * The name follows the `@angular/core/testing` convention: "X and its tests"
 * is a second level under X.
 */
export { runReport } from "../../core/eval-kit/run-report.js";
export {
  fakeContext,
  fakeIo,
  fakeRun,
  fakeSample,
  fakeTrace,
} from "../../core/eval-kit/fake.js";
export type {
  FakeContextStubs,
  FakeIoInput,
  FakeRunInput,
  FakeSampleInput,
  FakeTraceInput,
} from "../../core/eval-kit/fake.js";
export { fakeJudgeResult } from "../../core/judge-result.js";
export type { FakeJudgeInput } from "../../core/judge-result.js";
