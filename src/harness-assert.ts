/**
 * testbud — runner-agnostic helpers for harness tests / evals.
 *
 * `runHarnessTest` is a plain async function that returns data, so
 * it already works inside any runner (node:test, vitest, jest, mocha). These
 * helpers remove the last bit of boilerplate without coupling to a runner:
 *
 *   - `skip` — end a `*.harness.*` / `*.eval.*` script as a loud SKIPPED.
 *   Every assertion about a run is a check (src/check.ts):
 *   `assertChecks(r, [check.tool("Bash"), check.delivered()])`. The flat
 *   `assertToolUsed`-style forms, the boolean predicates and the last throwing
 *   assertions (`assertDelivered`, `assertEgressOnly`, `assertNoWrite`,
 *   `assertWroteOnly`) became `check.*` members in v50.
 *   - `testbudMatchers` — register with `expect.extend(testbudMatchers)` for
 *     `expect(...).toHaveCreated(...)` sugar. The signature is identical for
 *     vitest and jest, so the same object supports both.
 */
import { SKIP_EXIT_CODE } from "./core/exit-code.js";
import { known, seal } from "./core/future.js";
import type { HarnessTestResult } from "./harness-test.js";
import type { HookRunResult } from "./run-hook.js";
import {
  CannotTellError,
  evalChecks,
  evalNow,
  failuresOf,
  type Check,
} from "./check.js";
import { isEvalRun, notCaptured } from "./core/run-facts.js";
import { filesNow } from "./core/run-files.js";

/**
 * Mark the current `*.harness.*` / `*.eval.*` SCRIPT as SKIPPED and exit, so
 * `testbud test` / `testbud eval` report a loud `⊘ SKIPPED` instead of a silent
 * `✓` — e.g. the deterministic tier when the `claude` CLI isn't installed. A skip
 * never fails the run. Exit 77 is the runner's `SKIP_EXIT_CODE` (core/exit-code.ts).
 *
 * For standalone CLI-fallback scripts only — inside a runner (vitest / jest /
 * node:test) use that runner's own skip, not a process exit.
 *
 * @public
 */
/* v8 ignore start -- process.exit can't be exercised in-process (tested via a child in cli.test.ts / run-scripts.test.ts) */
export function skip(reason?: string): never {
  console.log(`SKIPPED${reason ? `: ${reason}` : ""}`);
  process.exit(SKIP_EXIT_CODE);
}
/* v8 ignore stop */

// --- jest / vitest matchers (expect.extend) --------------------------------

/**
 * What each matcher in {@link testbudMatchers} returns: the `{ pass, message }`
 * pair `expect.extend` reads.
 *
 * @public
 */
export interface MatcherOutput {
  readonly "~unconstructible": never;
  /** Whether the assertion held. */
  readonly pass: boolean;
  /** The failure text the runner prints, built only when it is shown. */
  readonly message: () => string;
}

/** The one maker of a {@link MatcherOutput}. */
const matched = (pass: boolean, message: () => string): MatcherOutput =>
  seal<MatcherOutput>({ pass, message });

/** Whether a hook run blocked, or a throw when it decided nothing either way. */
function decidedBlock(r: HookRunResult): boolean {
  switch (known(r.verdict)) {
    case "blocked":
      return true;
    case "allowed":
      return false;
    case "timed-out":
    case "inconclusive":
      throw new CannotTellError([
        {
          verdict: "unknown",
          message: `the hook run is ${r.verdict}, so it neither blocked nor allowed (exit ${String(r.exitCode)})`,
          harness: "runHook",
          why: `the hook run is ${r.verdict}`,
        },
      ]);
  }
}

/**
 * Whether a harness test left a file at `path`. An eval's run is refused: its
 * `file` answers through a promise, which reads as a file that is there. A
 * path that cannot be read throws, so neither form of the matcher is green.
 */
function leftFile(received: HarnessTestResult, path: string): boolean {
  if (isEvalRun(received))
    throw new TypeError(
      "toHaveCreated reads a harness test's result: in an eval, score passes(check.writes({ include: [...] })) or await run.file(path)",
    );
  return filesNow(received, [path]).every((f) =>
    f.state === "unreadable"
      ? notCaptured(`the file ${path} is`, { harness: "disk", why: f.why })
      : f.state === "present",
  );
}

/**
 * Custom matchers compatible with both vitest and jest. Register once:
 *
 *   import { expect } from "vitest"; // or "@jest/globals"
 *   import { testbudMatchers } from "testbud";
 *   expect.extend(testbudMatchers);
 *
 *   expect(result).toHaveCreated("RESULT");
 *
 * @public
 */
export const testbudMatchers = {
  /** Assert a harness-test run left a file at `path` in its world, e.g. the artifact a skill should produce. */
  toHaveCreated(received: HarnessTestResult, path: string): MatcherOutput {
    const pass = leftFile(received, path);
    return matched(
      pass,
      () => `expected the run ${pass ? "not " : ""}to create ${path}`,
    );
  },
  /**
   * Assert a `runHook` result blocked the event, the one-line check for a gate
   * hook. A run that decided nothing (timed out, or inconclusive) throws
   * {@link CannotTellError}, so neither `.toBlock()` nor `.not.toBlock()` is green.
   */
  toBlock(received: HookRunResult): MatcherOutput {
    const pass = decidedBlock(received);
    return matched(
      pass,
      () =>
        `expected the hook ${pass ? "not " : ""}to block (exit ${String(received.exitCode)}, decision ${String(received.decision)})`,
    );
  },
  // The check-vocabulary veneer (Phase 1): ONE matcher works for EVERY check,
  // carrying the check's own failure message. `expect(r).toPass(tool("Bash"))`.
  // A check that cannot tell THROWS: a thrown matcher fails the assertion
  // whatever `.not` says, so "cannot tell" never reads as green.
  /** Assert one check passes on the value, failing with the check's own message; a check that cannot tell throws. */
  toPass<T>(received: T, check: Check<T>): MatcherOutput {
    const r = evalNow(received, check);
    if (r.verdict === "unknown") throw new CannotTellError([r]);
    return matched(r.verdict === "pass", () => r.message);
  },
  /** Assert every check in a list passes, listing each failed one; any check that cannot tell throws. */
  toPassAll<T>(received: T, checks: readonly Check<T>[]): MatcherOutput {
    const results = evalChecks(received, checks);
    const unknown = results.filter((x) => x.verdict === "unknown");
    if (unknown.length > 0) throw new CannotTellError(unknown);
    const failed = failuresOf(results);
    return matched(failed.length === 0, () =>
      failed.length === 0
        ? "all checks passed"
        : failed.map((f) => `  ✗ ${f.message}`).join("\n"),
    );
  },
};
