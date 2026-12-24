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
import type { PluginLayout } from "./core/layout.js";
import {
  adapterTriggerRateRoute,
  type TriggerRateRoute,
} from "./core/trigger-rate-route.js";
import { harnessesLoading } from "./harness-of-path.js";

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

/** What a surface discovery reads: every harness's layout. */
export interface DiscoveryLayouts {
  readonly layout: PluginLayout;
  readonly harnessLayouts: NonEmpty<PluginLayout>;
}

/** The layouts of `harnesses`, as `findUntestedSurfaces` takes them. */
export function discoveryLayouts(
  harnesses: NonEmpty<DeclaredHarness>,
): DiscoveryLayouts {
  const layouts = mapNonEmpty(harnesses, (h) => h.adapter.layout);
  return { layout: layouts[0], harnessLayouts: layouts };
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
  const loading = harnessesLoading(path, adapters);
  const [first, ...rest] = await Promise.all(
    mapNonEmpty(nonEmpty(loading) ?? adapters, adapterTriggerRateRoute),
  );
  return rest.reduce((best, r) => (best.kind === "current" ? best : r), first);
}
