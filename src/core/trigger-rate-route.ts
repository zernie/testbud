/**
 * Which trigger-rate eval runs on a harness, derived from what its adapter can
 * do, and the one sentence every remedy prints for it.
 *
 * 🔴 THE ROUTE IS A CAPABILITY, NOT A STRING EACH CALLER KEEPS. Four remedies
 * (the audit's `Evaluated` ring, the audit's firing nudge, and the edit-time
 * test reminders) used to spell the trigger-rate API as a literal each, and
 * three of them went on naming the older `measureTriggerRate` key after it was
 * deprecated. The literals could not agree with the harness either: the current
 * battery (`triggerRate` from `testbud/eval`) measures over stub skill bodies,
 * and a harness whose live driver cannot install them
 * (`HarnessLiveDriver.installsStubs: false`) refuses that request before any
 * run. So the route is DERIVED here from `installsStubs`, and the only fact an
 * adapter adds is the name of its own driver export, which no runtime value can
 * recover.
 *
 * Pure apart from {@link adapterTriggerRateRoute}, which only awaits the
 * adapter's live-driver thunk.
 */
import type { HarnessAdapter } from "./adapter.js";
import type { HarnessLiveDriver } from "./live-driver.js";

/**
 * How a trigger-rate eval is written for one harness.
 *
 * `current` — the harness installs stub skill bodies, so the current battery
 * runs: spread `triggerRate(...)` into `defineEval`.
 *
 * `older-shape` — it cannot, and its adapter names its driver export: the older
 * `measureTriggerRate` key with that driver is the route that runs until
 * `triggerRate` can measure over real bodies (testbud#1331).
 *
 * `none` — no trigger-rate eval runs on this harness; `why` says which fact is
 * missing.
 */
export type TriggerRateRoute =
  | { readonly kind: "current" }
  | {
      readonly kind: "older-shape";
      readonly driver: NonNullable<HarnessLiveDriver["evalDriverExport"]>;
    }
  | { readonly kind: "none"; readonly why: string };

/** The issue that tracks `triggerRate` on a harness that installs real skill bodies. */
export const TRIGGER_RATE_REAL_BODIES_ISSUE = "testbud#1331";

/**
 * The trigger-rate route of a harness, from its live driver, or `null` for a
 * harness with no live driver. `harness` only names it in a `none` reason.
 */
export function triggerRateRoute(
  live: Pick<HarnessLiveDriver, "installsStubs" | "evalDriverExport"> | null,
  harness: string,
): TriggerRateRoute {
  if (live === null)
    return {
      kind: "none",
      why: `the ${harness} adapter has no live eval driver`,
    };
  if (live.installsStubs) return { kind: "current" };
  return live.evalDriverExport === undefined
    ? {
        kind: "none",
        why: `the ${harness} harness installs the real skill bodies, \`triggerRate\` measures over stubs (${TRIGGER_RATE_REAL_BODIES_ISSUE}), and its adapter names no eval driver export for the older shape`,
      }
    : { kind: "older-shape", driver: live.evalDriverExport };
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
    case "older-shape":
      return `\`measureTriggerRate\` with \`${route.driver.name}\``;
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
    case "older-shape":
      return (
        "add a `*.eval.mjs` with " +
        `\`defineEval({ measureTriggerRate: spec, evalDriver: ${route.driver.name} })\`, ` +
        `\`${route.driver.name}\` from \`${route.driver.from}\`: this harness ` +
        "installs the real skill bodies, and `triggerRate` measures over " +
        `stubs, so the older shape is its route until ${TRIGGER_RATE_REAL_BODIES_ISSUE}`
      );
    case "none":
      return `no trigger-rate eval runs here yet: ${route.why}`;
  }
}
