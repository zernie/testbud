/**
 * Type-level constraint: `passes` takes every check an eval's run can answer
 * and refuses the ones it cannot, and an assertion refuses a check that
 * answers through a promise.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import type { Run } from "../../dist/entries/eval.js";
import { passes } from "../../dist/entries/eval/score.js";
import {
  assertChecks,
  check,
  type Check,
  type CheckResult,
  type HarnessTestResult,
} from "../../dist/entries/index.js";

declare const run: Run;
declare const result: HarnessTestResult;

// Guards: no cast and no type argument between a check and an eval.
export const scorers = [
  passes(check.tool("Read")),
  passes(check.onlyTools(["Read"])),
  passes(check.turns({ max: 3 })),
  passes(check.writes({ include: ["a.txt"], none: ["b.txt"] })),
  passes(check.subagent("reviewer", [check.tool("Read")])),
  passes(check.hook("Stop")),
  passes(check.cost({ maxUsd: 1 })),
  passes(check.experimental_agentResult("ok")),
  passes(check("short", (r: Run) => r.output.length < 9)),
];

// Guards (P0): a check no eval's run can answer never reaches one.
// @ts-expect-error -- no eval records the requests a scripted model received.
passes(check.received("x"));
// @ts-expect-error -- it reads one hook run.
passes(check.delivered());
// @ts-expect-error -- it reads a hook or script run's connections.
passes(check.egress({ none: true }));
// @ts-expect-error -- "nothing but these" needs the list of every write.
passes(check.writes({ only: ["a.txt"] }));
// @ts-expect-error -- a pattern needs that list too.
passes(check.writes({ none: [/env/] }));

// Guards: on a harness test every check answers now, a file check among them.
const now: CheckResult = check.writes({ none: ["a.txt"] }).eval(result);
assertChecks(result, [
  check.tool("Read"),
  check.writes({ include: ["a.txt"] }),
  check.received("x"),
]);
const later: Promise<CheckResult> = check.writes({ none: ["a.txt"] }).eval(run);

// Guards (P0): an assertion cannot wait, so it does not take a pending answer.
// @ts-expect-error -- on an eval's run it answers through a promise.
assertChecks(run, [check.writes({ none: ["a.txt"] })]);
assertChecks(run, [check.tool("Read"), check.turns({ max: 3 })]);

// Guards: a user's helper typed over a harness test's result still takes both.
export const rules: readonly Check<HarnessTestResult>[] = [
  check.tool("Read"),
  check.writes({ none: ["a.txt"] }),
];
export { now, later };
