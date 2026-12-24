/**
 * The always-loaded context of every scored bundle, as each harness counts it:
 * what `lint`, `compile` and `init` compare with the baseline store. One route,
 * the one `scan` reports, so no two verbs arrive at different numbers.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { AlwaysLoadedContext } from "./core/always-loaded.js";
import type { ViewOf } from "./core/file-view.js";
import type { InstructionWeight } from "./core/instruction-weight.js";
import { measureAlwaysLoaded } from "./scan.js";

/**
 * One bundle's measurement: where it is, and either nothing to weigh or its
 * weight WITH the always-loaded context around it.
 */
export type MeasuredBundle =
  | readonly [at: string, weight: null]
  | readonly [
      at: string,
      weight: InstructionWeight,
      loaded: AlwaysLoadedContext,
    ];

/** Every scored bundle as one harness counts it. */
export interface HarnessBundles {
  /** The harness's name: whose entries of the store these compare with. */
  readonly harness: string;
  readonly measured: readonly MeasuredBundle[];
}

/** A scored bundle: its key in the store, and its directory. */
export interface BundleAt {
  readonly at: string;
  readonly abs: string;
}

/** One bundle as one harness counts it; nothing to weigh when it has no budget. */
function measuredBundle(
  viewOf: ViewOf,
  { at, abs }: BundleAt,
  adapter: HarnessAdapter,
): MeasuredBundle {
  const m = measureAlwaysLoaded(viewOf(abs), adapter);
  return m.instructionWeight === null
    ? [at, null]
    : [at, m.instructionWeight, m.alwaysLoaded];
}

/** Every bundle under every harness, in the order the harnesses came. */
export const measuredPerHarness = (
  viewOf: ViewOf,
  harnesses: readonly { readonly adapter: HarnessAdapter }[],
  bundles: readonly BundleAt[],
): readonly HarnessBundles[] =>
  harnesses.map(({ adapter }) => ({
    harness: adapter.name,
    measured: bundles.map((b) => measuredBundle(viewOf, b, adapter)),
  }));
