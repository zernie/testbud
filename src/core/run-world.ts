/**
 * What a run's world registers, as the loss rule (`./run-loss.ts`) reads it:
 * the hooks the harness was to load, what the run asked it to start with
 * (`./started-with.ts`), and where the run sits for the served-model check
 * (`./served-model.ts`). Its own module so the loss rule
 * stays one rule; `./run-loss.ts` re-exports it for every caller.
 */
import type { PlannedRequest } from "./eval-kit/planned-request.js";
import type { DeclaredHook } from "./harness-driver.js";
import type { RunDefaults } from "./live-driver.js";
import { noWatch, scopeOf, type ServedScope } from "./served-model.js";
import { askedStart, type AskedStart } from "./started-with.js";

/**
 * What the run's world registers, read by the caller that built it: the hooks
 * the harness was to load. A run whose hooks the harness did not report is
 * lost only when this is not empty. `served` places the run in its eval: the
 * model that served the eval's first runs, which this one must match, or
 * the reason it is in no eval (`noWatch`). `asked` is what the run told the
 * harness to start with, compared with what the harness says it started with.
 * Both are required, so a new caller cannot leave a check out by forgetting it.
 */
export interface RunWorld {
  readonly declared: readonly DeclaredHook[];
  readonly served: ServedScope;
  readonly asked: AskedStart;
}

/**
 * A world that registers no hook: a throwaway directory testbud made empty.
 * The caller still says where its run sits (`served`), in an eval's watch or
 * in none (`noWatch`), and what it asked the harness to start with (`asked`).
 */
export const emptyWorld = (
  served: ServedScope,
  asked: AskedStart,
): RunWorld => ({ declared: [], served, asked });

/** An empty world whose one run is in no eval, for the reason `why`. */
export const noEval = (why: string, asked: AskedStart): RunWorld =>
  emptyWorld(noWatch(why), asked);

/** What a run is held against beside the hooks its directory declares. */
export type RunExpectation = Omit<RunWorld, "declared">;

/**
 * What the run of `request` is held against: its place in the eval `served`
 * watches, and what it asked a harness that declares `defaults` to start with.
 */
export const expectedOf = (
  served: Parameters<typeof scopeOf>[0],
  request: PlannedRequest,
  defaults: RunDefaults,
): RunExpectation => ({
  served: scopeOf(served, request.model),
  asked: askedStart(request, defaults),
});
