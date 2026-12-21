/**
 * What `testbud eval` decides around a run, all pure: how many trials
 * `TESTBUD_TRIALS` asks for, and the words of each refusal. `./eval-run.ts` runs
 * a description and asks these; the tests ask them directly.
 */
import {
  describeWorkspaceRefusal,
  WorkspaceRefusalError,
} from "./core/workspace.js";
import { ContainerRefusalError, EvalSpecRefusalError } from "./eval-refusal.js";

/**
 * How many trials this run should use, or `undefined` to leave the spec alone.
 * `testbud eval --trials=N` arrives as `TESTBUD_TRIALS`; a spec's own `trials` is
 * the default. Pure — exported for the tests.
 *
 * A non-numeric or non-positive value is IGNORED rather than treated as zero: a
 * typo'd `--trials=` must not silently turn a measurement into a no-op.
 */
export function trialsOverride(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/**
 * The line of a refusal thrown before any trial — a malformed spec or a
 * workspace that cannot be run — or undefined for any other throw.
 */
export function refusalText(err: unknown): string | undefined {
  if (err instanceof EvalSpecRefusalError)
    return `spec refused —\n${err.message}`;
  if (err instanceof WorkspaceRefusalError)
    return `workspace refused — ${describeWorkspaceRefusal(err.refusal)}`;
  if (err instanceof ContainerRefusalError) return err.message;
  return undefined;
}

/**
 * The message for a file that is not a description. Separate from the flow so a
 * test can assert the WORDS — this is the ONLY thing an author sees when their
 * pre-migration eval file stops working, so it has to teach the new shape.
 */
export function notADescriptionMessage(file: string, why: string): string {
  const head = `✗ ${file}: ${why}`;
  return (
    `${head}\n` +
    `  An eval file must default-export a description:\n` +
    `      import { defineEval } from "testbud/eval";\n` +
    `      export default defineEval({ cases, task, score, report, assert: (r) => … });\n` +
    `  It must NOT run the eval in the module body — importing such a file spends real\n` +
    `  money, which is why that shape was removed. See docs/evals.md § Eval files.`
  );
}
