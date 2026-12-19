/**
 * Parser conformance: the eval driver's `parse` checked on a run that printed
 * nothing, for the driver conformance kit (`./driver-conformance.ts`).
 *
 * - `parse`'s own result decodes as the parser port describes it. An adapter
 *   that wraps the parser hands that result back, so it is decoded without the
 *   driver's registered richer read; a result that does not decode loses
 *   every run as parse-failed (`./core/run-loss.ts`).
 * - The run reports no cost, tokens, turns or served model: an empty stream
 *   is `unreported`, never 0 and never the model it asked for.
 */
import type { EvalDriver, RunOut } from "./core/eval-driver.js";
import { readModelRun, reportedModelRun } from "./core/parsed-model-run.js";
import { servedOf } from "./core/served-model.js";

/** What the parser check found: its result decodes and these are wrong, or it does not decode. */
export type ParserVerdict =
  | { readonly kind: "decodes"; readonly problems: readonly string[] }
  | { readonly kind: "undecodable"; readonly problem: string };

const SILENT: Readonly<RunOut> = { code: 0, stdout: "" };

/** Each fact the silent run reported, as a problem. */
function invented(evalDriver: EvalDriver, harness: string): readonly string[] {
  const run = readModelRun(evalDriver.parse, SILENT, harness);
  const facts = {
    "usage.costUsd": run.usage.costUsd,
    "usage.tokens": run.usage.tokens,
    "usage.cacheTokens": run.usage.cacheTokens,
    turns: run.turns,
    experimental_servedModel: servedOf(run, harness),
  };
  return Object.entries(facts).flatMap(([name, fact]) =>
    fact.state === "reported"
      ? [
          `evalDriver.parse reported ${name} from a run that printed nothing; a fact the harness did not report is "unreported", never a number`,
        ]
      : [],
  );
}

/** The parser check of `evalDriver` on a silent run (exit 0, no output). */
export function parserVerdict(evalDriver: EvalDriver): ParserVerdict {
  const harness = evalDriver.harness ?? "the eval driver";
  try {
    reportedModelRun(evalDriver.parse(SILENT), harness);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return {
      kind: "undecodable",
      problem: `evalDriver.parse returned a result the parser port does not describe: ${why}`,
    };
  }
  return { kind: "decodes", problems: invented(evalDriver, harness) };
}
