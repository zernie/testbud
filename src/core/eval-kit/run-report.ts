/**
 * The author test kit: reduce recorded samples and dropped runs through an
 * aggregator exactly as the engine does, so a user can unit-test a statistic
 * or a report without a model run.
 *
 * It builds the engine's `Samples` (a sample whose value holds NaN, ±Infinity
 * or `undefined` becomes an errored run), hands the aggregator the engine's
 * bill over every planned run (a dropped run reported nothing, never 0), and
 * applies the engine's report rule: a number or a boolean outside a Stat
 * throws, because a number with no coverage beside it can be a number
 * invented from runs that left no evidence.
 *
 * Pure.
 */
import { seal } from "../future.js";
import type { RunUsage } from "../eval-driver.js";
import { unreported } from "../reported.js";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import type { Aggregator } from "./def.js";
import { bareNumberPath } from "./report-rule.js";
import {
  makeSamples,
  rootOf,
  type Dropped,
  type InputReader,
  type ReduceInput,
  type Sample,
} from "./samples.js";

const NO_INPUTS = seal<InputReader>({
  skillNames: () => [],
  pluginName: () => "",
  read: () => "",
  skills: () => [],
  instructionFile: "",
});

const HARNESS = "runReport";

/** A dropped run's usage: it reported nothing, and the engine timed nothing. */
const lostUsage = (why: string): RunUsage => ({
  costUsd: unreported(HARNESS, why),
  tokens: unreported(HARNESS, why),
  cacheTokens: unreported(HARNESS, why),
  durationMs: 0,
});

/** A reduced report and the plan its statistics belong to. */
export interface Reduced<R> {
  readonly report: R;
  /** The plan a claim over the report's statistics is judged against. */
  readonly root: object | undefined;
}

/** {@link runReport}, with the plan's root a test judges claims against. */
export function reduceRecorded<V, R, C>(
  agg: Aggregator<V, R, C>,
  samples: readonly Sample<C, V>[],
  dropped: readonly Dropped<C>[],
): Reduced<R> {
  const all = makeSamples(samples, dropped, undefined);
  const usage = billOf([
    ...samples.map((x) => x.usage),
    ...dropped.map((x) => lostUsage(x.why)),
  ]);
  const report = agg(
    all,
    seal<ReduceInput>({ trials: 0, usage, io: NO_INPUTS, cannotTell }),
  );
  const bad = bareNumberPath(report, "report");
  if (bad !== undefined)
    throw new TypeError(
      `${bad} is a number outside a Stat: build it with stat(meta, fn), which reads "unmeasured" when no run left evidence`,
    );
  return { report, root: rootOf(all) };
}

/**
 * Reduce recorded samples and dropped runs through `agg` as the engine does.
 * A number or a boolean in the report outside a Stat throws.
 * The aggregator reads no declared inputs here (`info.io` reads nothing).
 *
 * @param agg - the aggregator (a statistic, or a whole report)
 * @param samples - the scored runs
 * @param dropped - the planned runs that produced no sample
 *
 * @public
 */
export function runReport<V, R, C>(
  agg: Aggregator<V, R, C>,
  samples: readonly Sample<C, V>[],
  dropped: readonly Dropped<C>[],
): R {
  return reduceRecorded(agg, samples, dropped).report;
}
