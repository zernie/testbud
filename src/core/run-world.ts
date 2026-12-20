/**
 * What a run's world registers, as the loss rule (`./run-loss.ts`) reads it:
 * the hooks the harness was to load, and where the run sits for the
 * served-model check (`./served-model.ts`). Its own module so the loss rule
 * stays one rule; `./run-loss.ts` re-exports it for every caller.
 */
import type { DeclaredHook } from "./harness-driver.js";
import { noWatch, type ServedScope } from "./served-model.js";

/**
 * What the run's world registers, read by the caller that built it: the hooks
 * the harness was to load. A run whose hooks the harness did not report is
 * lost only when this is not empty. `served` places the run in its eval: the
 * model that served the eval's first runs, which this one must match, or
 * the reason it is in no eval (`noWatch`). Required, so a new caller cannot
 * leave the drift check out by forgetting it.
 */
export interface RunWorld {
  readonly declared: readonly DeclaredHook[];
  readonly served: ServedScope;
}

/**
 * A world that registers no hook: a throwaway directory testbud made empty.
 * The caller still says where its run sits (`served`): in an eval's watch,
 * or in none (`noWatch`).
 */
export function emptyWorld(served: ServedScope): RunWorld {
  return { declared: [], served };
}

/** An empty world whose one run is in no eval, for the reason `why`. */
export const noEval = (why: string): RunWorld => emptyWorld(noWatch(why));
