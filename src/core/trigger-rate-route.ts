/**
 * Which trigger-rate eval runs on a harness, derived from what its adapter can
 * do, and the one sentence every remedy prints for it.
 *
 * The route is a capability, not a string each caller keeps. Four remedies
 * (the audit's `Evaluated` ring, the audit's firing nudge, and the edit-time
 * test reminders) print it, and the battery (`triggerRate` from `testbud/eval`)
 * measures over stub skill bodies: a harness whose live driver cannot install
 * them (`HarnessLiveDriver.installsStubs: false`) refuses that request before
 * any run. So the route is derived here from `installsStubs`.
 *
 * Pure apart from {@link adapterTriggerRateRoute}, which only awaits the
 * adapter's live-driver thunk.
 */
import type { HarnessAdapter } from "./adapter.js";
import type { HarnessLiveDriver } from "./live-driver.js";

/**
 * How a trigger-rate eval is written for one harness.
 *
 * `current` — the harness installs stub skill bodies, so the battery runs:
 * spread `triggerRate(...)` into `defineEval`.
 *
 * `none` — no trigger-rate eval runs on this harness; `why` says which fact is
 * missing.
 */
export type TriggerRateRoute =
  | { readonly kind: "current" }
  | { readonly kind: "none"; readonly why: string };

/**
 * The trigger-rate route of a harness, from its live driver, or `null` for a
 * harness with no live driver. `harness` only names it in a `none` reason.
 */
export function triggerRateRoute(
  live: Pick<HarnessLiveDriver, "installsStubs"> | null,
  harness: string,
): TriggerRateRoute {
  if (live === null)
    return {
      kind: "none",
      why: `the ${harness} adapter has no live eval driver`,
    };
  if (live.installsStubs) return { kind: "current" };
  return {
    kind: "none",
    why: `the ${harness} harness installs the real skill bodies, and \`triggerRate\` measures over stubs`,
  };
}

/**
 * The trigger-rate route of `adapter`'s harness. Awaits the live-driver thunk,
 * so it loads the real-model graph: call it only where a remedy is printed.
 */
export async function adapterTriggerRateRoute(
  adapter: HarnessAdapter,
): Promise<TriggerRateRoute> {
  return triggerRateRoute(
    adapter.harnessTesting ? await adapter.liveDriver() : null,
    adapter.name,
  );
}

/** The trigger-rate API of a route, as a tier list names it. */
export function triggerRateApi(route: TriggerRateRoute): string {
  switch (route.kind) {
    case "current":
      return "`triggerRate`";
    case "none":
      return "a trigger-rate eval (none runs on this harness yet)";
  }
}

/**
 * The eval file a remedy tells the user to add, for a route: one clause that
 * starts with "add" or, for `none`, says why there is none.
 */
export function triggerRateEvalRemedy(route: TriggerRateRoute): string {
  switch (route.kind) {
    case "current":
      return (
        "add a `*.eval.mjs` that spreads " +
        "`triggerRate({ plugin, skill, prompts, irrelevant })` from " +
        "`testbud/eval` into `defineEval` (`irrelevant` measures the " +
        "precision side)"
      );
    case "none":
      return `no trigger-rate eval runs here yet: ${route.why}`;
  }
}
