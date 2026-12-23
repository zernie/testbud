/**
 * `stat(meta, fn)`: the one way to build a statistic.
 *
 * It takes the ENGINE's Samples (never an array, never a copy), counts the
 * coverage from them (pooled, per stratum, per case), and calls `fn` only
 * when at least one run was scored. `fn` may return `info.cannotTell(why)`;
 * NaN, ±Infinity or `undefined` anywhere in its result makes the Stat
 * unmeasured, naming the path; a Stat inside the result is refused.
 *
 * `meta.show` says the value in words. The text is computed here, once, so the
 * eval lock records it and a replay prints what the run printed.
 */
import { seal } from "../future.js";
import type { NonEmpty } from "../harness-evidence.js";
import * as R from "remeda";
import { isCannotTell, type Scored } from "./cannot-tell.js";
import { withMeta, type PieceMeta, type WithMeta } from "./piece.js";
import {
  badLeaf,
  isSamples,
  rootOf,
  type Dropped,
  type Samples,
  type ReduceInput,
  type Sample,
} from "./samples.js";
import { StatHandle, STAT_MINT, type Stat } from "./stat.js";
import {
  isStat,
  type CaseLedger,
  type Coverage,
  type CoverageCounts,
  type StatResult,
} from "./stat-store.js";

/** At least one scored run: the core's one non-empty list type. */
export type { NonEmpty };

/**
 * What a statistic computes from.
 *
 * @public
 */
export type StatFn<C, V, T> = (
  scored: NonEmpty<Sample<C, V>>,
  from: Samples<C, V>,
  info: ReduceInput,
) => Scored<T>;

/**
 * A statistic's meta: a piece's, and how its value reads on the line
 * `testbud eval` prints.
 *
 * @public
 */
export type StatMeta<T> = PieceMeta & {
  /**
   * The value in a few words (`8/10`, `$0.0034`). Display only: no claim reads
   * it, and it is not part of the eval lock's key. Without it, or when it
   * throws, the value's fields are printed.
   */
  readonly show?: (value: T) => string;
};

type Show<T> = (value: T) => string;

const childPath = (x: object, path: string, k: string): string =>
  Array.isArray(x) ? `${path}[${k}]` : `${path}.${k}`;

/** The path of a Stat inside `x`, or undefined. */
export function statInside(
  x: unknown,
  path: string,
  depth = 0,
): string | undefined {
  if (typeof x !== "object" || x === null || depth > 16) return undefined;
  if (isStat(x)) return path;
  return Object.entries(x)
    .map(([k, v]) => statInside(v, childPath(x, path, k), depth + 1))
    .find((p) => p !== undefined);
}

type Run<C> = Sample<C, unknown> | Dropped<C>;

const reasonOf = <C>(x: Run<C>): string | undefined =>
  "reason" in x ? x.reason : undefined;

function countOf<C>(runs: readonly Run<C>[]): CoverageCounts {
  const by = (r: string): number =>
    runs.filter((x) => reasonOf(x) === r).length;
  const scored = runs.filter((x) => reasonOf(x) === undefined).length;
  return seal<CoverageCounts>({
    planned: runs.length,
    scored,
    errored: by("errored"),
    cannotTell: by("cannot-tell"),
    excluded: by("excluded"),
  });
}

function coverageOf<C>(
  runs: readonly Run<C>[],
  strata: ((c: C) => string) | undefined,
): Coverage {
  const all = countOf(runs);
  if (strata === undefined) return all;
  const groups = R.groupBy(runs, (x) => strata(x.case));
  return { ...all, strata: R.mapValues(groups, (xs) => countOf(xs)) };
}

const ledgerEntry = <C>(xs: readonly Run<C>[]): CaseLedger => ({
  planned: xs.length,
  lost: xs.filter(
    (x) => reasonOf(x) !== undefined && reasonOf(x) !== "excluded",
  ).length,
  excluded: xs.filter((x) => reasonOf(x) === "excluded").length,
});

const ledgerOf = <C>(
  runs: readonly Run<C>[],
): ReadonlyMap<number, CaseLedger> =>
  new Map(
    Object.entries(R.groupBy(runs, (x) => x.index)).map(([i, xs]) => [
      Number(i),
      ledgerEntry(xs),
    ]),
  );

const noScoreWhy = (c: CoverageCounts, first: string | undefined): string => {
  const tail = first === undefined ? "" : `: ${first}`;
  return `no planned run was scored (${String(c.errored)} errored, ${String(c.cannotTell)} cannot tell, ${String(c.excluded)} excluded${tail})`;
};

/**
 * What `show` says of `value`, or nothing: words that fail never cost a paid
 * run its verdict, and the reader prints the value's fields instead.
 */
function shownAs<T>(
  show: Show<T> | undefined,
  value: T,
): { readonly text?: string } {
  if (show === undefined) return {};
  try {
    const text: unknown = show(value);
    return typeof text === "string" ? { text } : {};
  } catch {
    return {};
  }
}

function resultOf<T>(
  { of, show }: Pick<Piece<never, never, T>, "of" | "show">,
  v: Scored<T>,
  c: CoverageCounts,
): StatResult<T> {
  const nested = statInside(v, "value");
  if (nested !== undefined)
    throw new TypeError(
      `${of}: ${nested} is a Stat; a statistic's value is data. Put the inner Stat beside it in the report, never inside`,
    );
  if (isCannotTell(v)) return { state: "unmeasured", why: v.why };
  const bad = badLeaf(v, "value");
  if (bad !== undefined)
    return {
      state: "unmeasured",
      why: `${bad}: the statistic has no value over these runs`,
    };
  return {
    state: c.scored < c.planned ? "partial" : "measured",
    value: v,
    ...shownAs(show, v),
  };
}

interface Piece<C, V, T> {
  readonly of: string;
  readonly show?: Show<T>;
  readonly strata?: (c: C) => string;
  readonly fn: StatFn<C, V, T>;
}

function refuseNonSamples(of: string, samples: unknown): void {
  if (isSamples(samples)) return;
  const got = Array.isArray(samples) ? "an array" : typeof samples;
  throw new TypeError(
    `${of} takes the engine's Samples, not ${got}: narrow them with samples.where(keep) or samples.filter(keep, why), never a copy`,
  );
}

function compute<C, V, T>(
  piece: Piece<C, V, T>,
  s: Samples<C, V>,
  info: ReduceInput,
): Stat<T> {
  refuseNonSamples(piece.of, s);
  const runs: readonly Run<C>[] = [...s.scored, ...s.dropped];
  const coverage = coverageOf(runs, piece.strata);
  const result: StatResult<T> = R.hasAtLeast(s.scored, 1)
    ? resultOf(piece, piece.fn(s.scored, s, info), coverage)
    : { state: "unmeasured", why: noScoreWhy(coverage, s.dropped[0]?.why) };
  return new StatHandle(STAT_MINT, {
    of: piece.of,
    root: rootOf(s),
    coverage,
    cases: ledgerOf(runs),
    result,
  });
}

/**
 * The one way to build a statistic; `strata` counts the coverage per stratum
 * too, and `meta.show` says its value in words where `testbud eval` prints it.
 *
 * @public
 */
export function stat<V, T, C = unknown>(
  meta: StatMeta<T>,
  fn: StatFn<C, V, T>,
  strata?: (c: C) => string,
): WithMeta<(samples: Samples<C, V>, info: ReduceInput) => Stat<T>> {
  const { show, ...piece } = meta;
  const of = piece.id ?? "a statistic";
  if (show !== undefined && typeof show !== "function")
    throw new TypeError(`${of}: meta.show must be a function of the value`);
  return withMeta(piece, (samples: Samples<C, V>, info: ReduceInput) =>
    compute({ of, show, strata, fn }, samples, info),
  );
}
