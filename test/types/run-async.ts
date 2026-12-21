/**
 * Type-level constraint: `run.sh` and `run.file` return a Promise, so a
 * scorer that reads a result field without `await` does not compile, and an
 * awaited one narrows on `state` as before.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import { defineEval } from "../../dist/entries/eval.js";
import type { Run } from "../../dist/entries/eval.js";

// Awaited, the result narrows: only an exited command has an exit code.
export const awaited = defineEval({
  cases: () => [{ want: "ok" }],
  trials: 1,
  task: (c) => ({ prompt: c.want }),
  score: async (run) => {
    const tests = await run.sh("node --test");
    const read = await run.file("OUT.txt");
    return (
      tests.state === "exited" &&
      tests.exitCode === 0 &&
      read.state === "present" &&
      read.text.length > 0
    );
  },
  report: () => ({}),
});

export function unawaitedSh(run: Run): boolean {
  // @ts-expect-error -- `state` is on the awaited result, not on the promise.
  return run.sh("true").state === "exited";
}

export function unawaitedFile(run: Run): boolean {
  // @ts-expect-error -- `state` is on the awaited result, not on the promise.
  return run.file("a").state === "present";
}
