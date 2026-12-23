/**
 * Where a statistic's data lives: in a WeakMap keyed by its handle, never on
 * the handle. A spread, `structuredClone` or JSON of a Stat copies nothing a
 * gate could read as a number, and only this module's readers reach the value.
 *
 * Also the one flag a gate sets while it runs: `need()` refuses inside a gate,
 * since a gate states claims and never holds a bare number.
 */

/**
 * How many planned runs a statistic stands on, counted by the engine.
 *
 * @public
 */
export interface CoverageCounts {
  readonly "~unconstructible": never;
  readonly planned: number;
  readonly scored: number;
  readonly errored: number;
  readonly cannotTell: number;
  /** Runs an aggregator removed with `samples.filter`: still planned. */
  readonly excluded: number;
}

/**
 * The counts, and per stratum (an A/B arm) when the statistic has strata.
 *
 * @public
 */
export interface Coverage extends CoverageCounts {
  readonly "~unconstructible": never;
  readonly strata?: Readonly<Record<string, CoverageCounts>>;
}

/** One case's planned runs, the ones lost, and the ones an aggregator excluded. */
export interface CaseLedger {
  readonly planned: number;
  readonly lost: number;
  readonly excluded: number;
}

/**
 * A statistic's result: a value over every planned run, over some, or none.
 * `text` is the value in the statistic's own words (its `show`); without it a
 * reader prints the value's fields. No claim reads it.
 */
export type StatResult<T> =
  | { readonly state: "measured"; readonly value: T; readonly text?: string }
  | { readonly state: "partial"; readonly value: T; readonly text?: string }
  | { readonly state: "unmeasured"; readonly why: string };

/** Everything a claim reads of a statistic. */
export interface StatInner<T> {
  /** The piece that computed it, for messages. */
  readonly of: string;
  readonly coverage: Coverage;
  /** The Samples it was planned from: a claim refuses a statistic of another plan. */
  readonly root: object | undefined;
  readonly cases: ReadonlyMap<number, CaseLedger>;
  readonly result: StatResult<T>;
}

const STATS = new WeakMap<object, StatInner<unknown>>();

/** Record `handle` as a statistic with `inner`. */
export const registerStat = <T>(handle: object, inner: StatInner<T>): void => {
  STATS.set(handle, inner);
};

/** The statistic behind `x`, or undefined when `x` is not one. */
export const innerOf = (x: unknown): StatInner<unknown> | undefined =>
  typeof x === "object" && x !== null ? STATS.get(x) : undefined;

/** Whether `x` is a statistic built by `stat()`. */
export const isStat = (x: unknown): boolean => innerOf(x) !== undefined;

const GATE = {};
const DEPTH = new WeakMap<object, number>();
const depth = (): number => DEPTH.get(GATE) ?? 0;

/** Whether a gate is running. */
export const inGate = (): boolean => depth() > 0;

/** Run `f` as a gate: `need()` refuses until it returns. */
export function whileGating<T>(f: () => T): T {
  DEPTH.set(GATE, depth() + 1);
  try {
    return f();
  } finally {
    DEPTH.set(GATE, depth() - 1);
  }
}
