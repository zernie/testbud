/**
 * THE STATISTIC's handle: the one value a report may gate.
 *
 * Built only by `stat(meta, fn)` (`stat-build.ts`). Its value is never on the
 * handle: `value` and `kind` throw; a claim reads it and the engine judges the
 * claim; a script reads it with `need()`, which throws on a run with no
 * evidence unless the share is accepted by name, in every stratum. `toJSON`
 * writes `value` only for a MEASURED statistic, so a reader who takes `.value`
 * without `state` gets nothing over a subset of the runs.
 */
import { seal } from "../future.js";
import {
  equalsClaim,
  numericClaim,
  parseBar,
  type Claim,
  type ClaimOptions,
} from "./claim.js";
import { parseShare } from "./share.js";
import {
  inGate,
  isStat,
  registerStat,
  type Coverage,
  type CoverageCounts,
  type StatInner,
} from "./stat-store.js";

const sentence = (of: string): string =>
  `${of} is a Stat: gate it with a claim (s.atLeast(0.9, (v) => v.rate)), or read it in a script with s.need(); a run with no evidence never reads as a number`;

/** Only a lone statistic may leave its selector out: over several, the first would answer for all. */
const identity = (v: unknown): unknown => v;

/** The token only `stat()` holds. */
export const STAT_MINT = Symbol("stat");

/**
 * Several statistics under one claim (a ratio, a difference). `V` lists their
 * values in order: the selector gets one parameter for each, already typed.
 *
 * @public
 */
export interface Joint<V extends readonly unknown[] = readonly unknown[]> {
  readonly "~unconstructible": never;
  /** A claim that the number selected from the values is at least `min`. */
  atLeast(
    min: number,
    select: (...values: V) => number,
    opts?: ClaimOptions,
  ): Claim;
  /** A claim that the number selected from the values is at most `max`. */
  atMost(
    max: number,
    select: (...values: V) => number,
    opts?: ClaimOptions,
  ): Claim;
}

interface Sel {
  readonly select: unknown;
  readonly opts?: ClaimOptions;
}

const atLeastOf = (stats: readonly object[], min: unknown, s: Sel): Claim => {
  const bar = parseBar("atLeast", min);
  return numericClaim(stats, `at least ${String(bar)}`, {
    select: s.select,
    opts: s.opts,
    cmp: (x) => x >= bar,
  });
};

const atMostOf = (stats: readonly object[], max: unknown, s: Sel): Claim => {
  const bar = parseBar("atMost", max);
  return numericClaim(stats, `at most ${String(bar)}`, {
    select: s.select,
    opts: s.opts,
    cmp: (x) => x <= bar,
  });
};

const n = (x: number): string => String(x);

const countsText = (c: CoverageCounts): string =>
  `${n(c.planned - c.scored)} of ${n(c.planned)} planned runs (${n(c.errored)} errored, ${n(c.cannotTell)} cannot tell, ${n(c.excluded)} excluded)`;

const missingShare = (c: CoverageCounts): number =>
  (c.planned - c.scored) / c.planned;

function shortOf(inner: StatInner<unknown>, share: number): string | undefined {
  const parts: readonly (readonly [string, CoverageCounts])[] = [
    ["", inner.coverage],
    ...Object.entries(inner.coverage.strata ?? {}),
  ];
  const short = parts.find(([, c]) => missingShare(c) > share);
  if (short === undefined) return undefined;
  const [name, c] = short;
  const where = name === "" ? "" : ` in stratum "${name}"`;
  // Rounded UP: advice rounded down (1 of 3 → 0.33) would itself be refused.
  const accept = (Math.ceil(missingShare(c) * 100) / 100).toFixed(2);
  return `${inner.of} has no evidence for ${countsText(c)}${where}; need({ missing: ${accept} }) accepts that share by name`;
}

function needOf<T>(
  inner: StatInner<T>,
  tolerate: { readonly missing: number } | undefined,
): T {
  if (inGate())
    throw new TypeError(
      "need() returns a bare number; a gate states claims: r.rate.atLeast(0.9, (v) => v.rate)",
    );
  const share = parseShare("need({ missing })", tolerate?.missing ?? 0);
  const r = inner.result;
  if (r.state === "unmeasured")
    throw new Error(`${inner.of} is unmeasured: ${r.why}`);
  const short = shortOf(inner, share);
  if (short !== undefined) throw new Error(short);
  return r.value;
}

/**
 * A statistic: the one value a report may gate. Its value is never on the
 * handle: a claim reads it (`s.atLeast(0.9, (v) => v.rate)`) and the engine
 * judges the claim in three-valued logic, where a statistic with no evidence
 * is UNKNOWN and never passes; a script reads it with `need()`. Built only by
 * `stat(meta, fn)`: a value of this shape made any other way is refused.
 *
 * @public
 */
export interface Stat<T> {
  readonly "~unconstructible": never;
  /** The piece that computed it. */
  readonly of: string;
  /** How many planned runs it stands on, counted by the engine. */
  readonly coverage: Coverage;
  /** Throws: a statistic's value is read by a claim, never directly. */
  readonly value: never;
  /** Throws, like `value`. */
  readonly kind: never;
  /** The plain form: `value` only when every planned run was scored. */
  toJSON(): Readonly<Record<string, unknown>>;
  /** The selected number is at least `min`; a numeric statistic needs no selector. */
  atLeast(min: number, select?: (v: T) => number, opts?: ClaimOptions): Claim;
  /** The selected number is at most `max`. */
  atMost(max: number, select?: (v: T) => number, opts?: ClaimOptions): Claim;
  /** The selected label equals `expected`. */
  equals(
    expected: string,
    select: (v: T) => string,
    opts?: ClaimOptions,
  ): Claim;
  /** One claim over this statistic and `others`. */
  with<V extends readonly unknown[]>(
    ...others: { readonly [I in keyof V]: Stat<V[I]> }
  ): Joint<readonly [T, ...V]>;
  /**
   * The value, for a SCRIPT, never for a gate: it throws unless every planned
   * run was scored; `tolerate.missing` accepts a share by name.
   */
  need(tolerate?: { readonly missing: number }): T;
}

/** The handle behind {@link Stat}; only `stat()` holds the token that builds one. */
export class StatHandle<T> implements Stat<T> {
  declare readonly "~unconstructible": never;
  /** The piece that computed it. */
  readonly of: string;
  readonly coverage: Coverage;
  readonly #inner: StatInner<T>;

  constructor(token: typeof STAT_MINT, inner: StatInner<T>) {
    if (token !== STAT_MINT)
      throw new TypeError("a Stat is built by stat() only");
    this.of = inner.of;
    this.coverage = inner.coverage;
    this.#inner = inner;
    Object.freeze(this);
    registerStat(this, inner);
  }

  /** Throws: a statistic's value is read by a claim, never directly. */
  get value(): never {
    throw new TypeError(sentence(this.of));
  }

  /** Throws, like `value`. */
  get kind(): never {
    throw new TypeError(sentence(this.of));
  }

  /** The plain form: `value` only when every planned run was scored. */
  toJSON(): Readonly<Record<string, unknown>> {
    const r = this.#inner.result;
    const head = { of: this.of, state: r.state, coverage: this.coverage };
    if (r.state === "unmeasured") return { ...head, why: r.why };
    return r.state === "partial"
      ? { ...head, valueOverScored: r.value }
      : { ...head, value: r.value };
  }

  /** The selected number is at least `min`; a numeric statistic needs no selector. */
  atLeast(min: number, select?: (v: T) => number, opts?: ClaimOptions): Claim {
    return atLeastOf([this], min, { select: select ?? identity, opts });
  }

  /** The selected number is at most `max`. */
  atMost(max: number, select?: (v: T) => number, opts?: ClaimOptions): Claim {
    return atMostOf([this], max, { select: select ?? identity, opts });
  }

  /** The selected label equals `expected`. */
  equals(
    expected: string,
    select: (v: T) => string,
    opts?: ClaimOptions,
  ): Claim {
    return equalsClaim(this, expected, { select, opts });
  }

  /** One claim over this statistic and `others`. */
  with<V extends readonly unknown[]>(
    ...others: { readonly [I in keyof V]: Stat<V[I]> }
  ): Joint<readonly [T, ...V]> {
    const stray = others.findIndex((o) => !isStat(o));
    if (stray >= 0)
      throw new TypeError(
        `with() argument ${n(stray)} is not a Stat built by stat()`,
      );
    const all = [this, ...others];
    return Object.freeze(
      seal<Joint<readonly [T, ...V]>>({
        atLeast: (min: number, select: unknown, opts?: ClaimOptions) =>
          atLeastOf(all, min, { select, opts }),
        atMost: (max: number, select: unknown, opts?: ClaimOptions) =>
          atMostOf(all, max, { select, opts }),
      }),
    );
  }

  /**
   * The value, for a SCRIPT, never for a gate: it throws unless every planned
   * run was scored; `tolerate.missing` accepts a share by name.
   */
  need(tolerate?: { readonly missing: number }): T {
    return needOf(this.#inner, tolerate);
  }
}

/**
 * A statistic the eval lock recorded, restored under `root` so the gate
 * judges claims over it as it judged the run's.
 */
export const restoreStat = (inner: StatInner<unknown>): Stat<unknown> =>
  new StatHandle(STAT_MINT, inner);
