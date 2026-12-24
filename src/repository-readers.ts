/**
 * Every harness that may read a repository, for a caller that only reads and
 * may never fail: the recorder after a `testbud test` run, and the reminder
 * after an edit (#1438). An unknown name in the config, or no harness chosen, is
 * `lint`'s finding; here it widens the reading instead of stopping the edit.
 */
import {
  ADAPTERS,
  everyReader,
  resolveHarnessSelection,
  withoutRoots,
  type DeclaredHarness,
  type HarnessSelectionInput,
} from "./adapter-registry.js";
import {
  mapNonEmpty,
  nonEmpty,
  type NonEmpty,
} from "./core/harness-evidence.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { PluginLayout } from "./core/layout.js";
import {
  adapterTriggerRateRoute,
  type TriggerRateRoute,
} from "./core/trigger-rate-route.js";
import { harnessesLoading } from "./harness-of-path.js";
import { declaredAt, type ScannedAt } from "./scan-of-harnesses.js";
import type { HarnessToRead } from "./test-coverage.js";

/**
 * The harnesses to read `input.root` as; never throws, and never fewer than may
 * apply: every registered one when the config names a harness we do not know.
 */
export function readersAt(
  input: HarnessSelectionInput,
): NonEmpty<DeclaredHarness> {
  try {
    return everyReader(resolveHarnessSelection(input));
  } catch {
    return mapNonEmpty(ADAPTERS, withoutRoots);
  }
}

/** What a surface discovery reads: every harness's layout, and its roots. */
export interface DiscoveryLayouts {
  readonly layout: PluginLayout;
  readonly harnesses: NonEmpty<HarnessToRead>;
}

/** `harnesses` as `findUntestedSurfaces` reads `at.target` under them. */
export function discoveryLayouts(
  harnesses: NonEmpty<DeclaredHarness>,
  at: ScannedAt,
): DiscoveryLayouts {
  const read = mapNonEmpty(
    declaredAt(harnesses, at),
    ({ adapter: { layout }, roots }): HarnessToRead => ({ layout, roots }),
  );
  return { layout: read[0].layout, harnesses: read };
}

/**
 * How to measure whether the skill at `path` fires: a harness that loads it and
 * has a trigger-rate runner, else why the ones that load it have none.
 */
export async function triggerRouteFor(
  path: string,
  harnesses: NonEmpty<DeclaredHarness>,
): Promise<TriggerRateRoute> {
  const adapters = mapNonEmpty(harnesses, (h) => h.adapter);
  return triggerRouteOver(
    nonEmpty(harnessesLoading(path, adapters)) ?? adapters,
  );
}

/** The route of the first of `adapters` with a trigger-rate runner, else why not. */
export async function triggerRouteOver(
  adapters: NonEmpty<HarnessAdapter>,
): Promise<TriggerRateRoute> {
  const [first, ...rest] = await Promise.all(
    mapNonEmpty(adapters, adapterTriggerRateRoute),
  );
  return rest.reduce((best, r) => (best.kind === "current" ? best : r), first);
}
