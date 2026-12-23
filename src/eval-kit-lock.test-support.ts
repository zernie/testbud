/**
 * What the tests of the six-concept eval's lock (`./eval-kit-lock.ts`) share:
 * one eval, a scratch folder with the lock in a mode, and a run of the eval
 * there as `testbud eval` runs a file.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EVAL_DEFINITION } from "./eval-define.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { GateView } from "./core/eval-kit/gate-types.js";
import type { Run } from "./core/eval-kit/run.js";
import type { Samples, ReduceInput } from "./core/eval-kit/samples.js";
import type { Stat } from "./core/eval-kit/stat.js";
import { stat } from "./core/eval-kit/stat-build.js";
import { runDefinition } from "./eval-run.js";
import type { Printer } from "./core/notice.js";
import { testRunOptions } from "./eval.test-support.js";

export const NAME = "evals/kit.eval.mjs";

const fired = stat<number, number, { readonly n: number }>(
  { id: "t:fired" },
  (xs) => xs.filter((x) => x.value === 1).length / xs.length,
);

/** A should-not eval: it passes while the skill fires on at most 10% of runs. */
export const shouldNot = (patch: object = {}) => ({
  [EVAL_DEFINITION]: true,
  cases: () => [{ n: 0 }],
  trials: 2,
  sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
  task: () => ({ prompt: "do not fire" }),
  score: (run: Run) => (run.output.includes("fired") ? 1 : 0),
  report: (s: Samples<{ readonly n: number }, number>, i: ReduceInput) => ({
    fired: fired(s, i),
  }),
  assert: (r: GateView<{ readonly fired: Stat<number> }>) =>
    r.fired.atMost(0.1),
  ...patch,
});

/** Run `body` in a scratch folder with the lock in `mode`, then put both back. */
export async function inScratch(
  mode: "check" | "update",
  body: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "tb-kit-lock-"));
  const saved = { cwd: process.cwd(), mode: process.env["TESTBUD_EVAL_LOCK"] };
  process.chdir(dir);
  process.env["TESTBUD_EVAL_LOCK"] = mode;
  try {
    await body(dir);
  } finally {
    process.chdir(saved.cwd);
    if (saved.mode === undefined) delete process.env["TESTBUD_EVAL_LOCK"];
    else process.env["TESTBUD_EVAL_LOCK"] = saved.mode;
    rmSync(dir, { recursive: true, force: true });
  }
}

export const locked = (
  definition: object,
  adapter: HarnessAdapter,
  print: Printer = testRunOptions().print,
) =>
  runDefinition(definition, {
    label: NAME,
    ...testRunOptions(),
    print,
    lockName: NAME,
    adapter,
    machine: evalKitMachine,
  });
