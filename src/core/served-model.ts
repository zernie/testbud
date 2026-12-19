/**
 * Which model served a run, read off what its parser reported.
 *
 * A run's parser may report `experimental_servedModel`: the ids that answered
 * the run's main-agent turns. A parser that leaves it out says nothing, which
 * reads here as `unreported` naming the harness, so every reader below sees
 * one shape and never treats "the parser said nothing" as "the model matched".
 *
 * Pure: no I/O.
 */
import type { ReportedModelRun, ServedModel } from "./eval-driver.js";
import { type Reported, unreported } from "./reported.js";

/** Why a run whose parser left the field out has no served model. */
export const NO_SERVED_FIELD = "the parser reports no served model";

/**
 * The served model `run`'s parser reported, or `unreported` for `harness`
 * when it reported none.
 */
export function servedOf(
  run: Pick<ReportedModelRun, "experimental_servedModel">,
  harness: string,
): Reported<ServedModel> {
  return (
    run.experimental_servedModel ??
    unreported<ServedModel>(harness, NO_SERVED_FIELD)
  );
}
