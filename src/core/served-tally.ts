/**
 * Which model served an eval's evidence runs, per requested model: the record
 * a report carries (`experimental_served`) and the eval lock writes.
 *
 * One group per requested model, each naming ONE served model or none, so a
 * record that mixes two models under one request cannot be spelled: a tally
 * that would need it is `mixed`, which makes the report incomplete and writes
 * no lock. The served ids are the harness's own output; the requested model is
 * recorded beside them and never compared with them (`./served-model.ts`
 * says why).
 *
 * Pure.
 */
import * as R from "remeda";

import type { ServedModel } from "./eval-driver.js";
import type { Reported } from "./reported.js";

/**
 * The model a run was asked for: one the eval passed, or none where the
 * harness picks its own.
 *
 * @beta
 */
export type ServedRequested =
  | { readonly kind: "passed"; readonly model: string }
  | { readonly kind: "harness-picks" };

/**
 * The model that served a group's runs: one the harness reported (with how
 * many of the group's runs reported none), or none, and why.
 *
 * @beta
 */
export type ServedState =
  | {
      readonly kind: "reported";
      readonly model: string;
      readonly unreportedRuns: number;
    }
  | { readonly kind: "unreported"; readonly why: string };

/**
 * The evidence runs asked for one model, and the one model that served them.
 *
 * @beta
 */
export interface ServedGroup {
  /** The model these runs were asked for. */
  readonly requested: ServedRequested;
  /** How many evidence runs were asked for it. */
  readonly runs: number;
  /** The one model that served them, or why none was reported. */
  readonly served: ServedState;
}

/**
 * Which model served an eval's evidence runs: one group per requested model,
 * or `mixed` when two models served the runs of one request, so the eval
 * measured neither and is incomplete.
 *
 * @beta
 */
export type ServedTally =
  | { readonly kind: "recorded"; readonly groups: readonly ServedGroup[] }
  | { readonly kind: "mixed"; readonly why: string };

/** One evidence run: the model it was asked for and the model that served it. */
export interface ServedRun {
  readonly requested: string | undefined;
  readonly served: Reported<ServedModel>;
}

/** How a request reads in a sentence. */
export const requestedName = (r: ServedRequested): string =>
  r.kind === "passed" ? `"${r.model}"` : "the harness's default model";

const requestedOf = (model: string | undefined): ServedRequested =>
  model === undefined ? { kind: "harness-picks" } : { kind: "passed", model };

const keyOf = (model: string | undefined): string =>
  model === undefined ? "" : `model:${model}`;

/** What one request's runs were served by: one state, or two ids. */
type GroupState =
  | { readonly kind: "one"; readonly state: ServedState }
  | { readonly kind: "mixed"; readonly ids: readonly string[] };

/** The ids a run's parser reported, none when it reported none. */
const idsOf = (r: ServedRun): readonly string[] =>
  r.served.state === "reported"
    ? r.served.value.answered.map((id) => id.model)
    : [];

/** The one model that served `runs`, or the ids when two did. */
function stateOf(runs: readonly [ServedRun, ...ServedRun[]]): GroupState {
  const ids = R.unique(runs.flatMap(idsOf));
  if (ids.length > 1) return { kind: "mixed", ids };
  const unreported = runs.flatMap((r) =>
    r.served.state === "unreported" ? [r.served.why] : [],
  );
  if (R.hasAtLeast(ids, 1))
    return {
      kind: "one",
      state: {
        kind: "reported",
        model: ids[0],
        unreportedRuns: unreported.length,
      },
    };
  return {
    kind: "one",
    state: { kind: "unreported", why: unreported.join("; ") },
  };
}

/** One request's runs, tallied. */
interface Tallied {
  readonly requested: ServedRequested;
  readonly runs: number;
  readonly state: GroupState;
}

/** Why `t`'s runs are mixed, or undefined. */
const mixedWhy = (t: Tallied): string | undefined =>
  t.state.kind === "mixed"
    ? `the runs asked for ${requestedName(t.requested)} were served by ` +
      `${t.state.ids.join(", ")}, so the eval measured none of them`
    : undefined;

/** `runs` grouped by requested model, in a stable order. */
function tallyEach(runs: readonly ServedRun[]): readonly Tallied[] {
  const byRequest = R.groupBy(runs, (r) => keyOf(r.requested));
  return R.sortBy(R.values(byRequest), (g) => keyOf(g[0].requested)).map(
    (group) => ({
      requested: requestedOf(group[0].requested),
      runs: group.length,
      state: stateOf(group),
    }),
  );
}

/** The record of `runs`, grouped by requested model in a stable order. */
export function tallyServed(runs: readonly ServedRun[]): ServedTally {
  const tallied = tallyEach(runs);
  const why = tallied.map(mixedWhy).find((w) => w !== undefined);
  if (why !== undefined) return { kind: "mixed", why };
  return {
    kind: "recorded",
    groups: tallied.flatMap((t) =>
      t.state.kind === "one"
        ? [{ requested: t.requested, runs: t.runs, served: t.state.state }]
        : [],
    ),
  };
}

const NONE_SERVED: ServedTally = { kind: "recorded", groups: [] };

/**
 * The served tally a report carries, or an empty record for a report that
 * carries none (one recorded before the tally, or one with no runs).
 */
export const servedIn = (report: {
  readonly experimental_served?: ServedTally;
}): ServedTally => report.experimental_served ?? NONE_SERVED;

/** The runs of `items` that carry a served model, for {@link tallyServed}. */
export const servedRuns = (
  items: readonly { readonly served?: ServedRun }[],
): readonly ServedRun[] =>
  items.flatMap((i) => (i.served === undefined ? [] : [i.served]));
