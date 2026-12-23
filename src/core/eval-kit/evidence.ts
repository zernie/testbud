/**
 * When a statistic is EVIDENCE for a claim. A claim reads a statistic only
 * when all of these hold, else it is UNKNOWN with the reason:
 * - it was computed over the runs this report planned (not a copy, not a
 *   report built inside the aggregator);
 * - it is measured (at least one run was scored);
 * - its lost share is within the eval's `missing`, and its excluded share
 *   within the claim's `excluded`, pooled, per stratum AND per case: a field
 *   lost in every run of one case is that case's evidence gone, whatever the
 *   pooled share says;
 * - its value is data (an allow-list: a finite number, a boolean, a string,
 *   null, an array or plain record of those; `null` and `[]` are data).
 * The value is then handed to the selector behind a strict view: a read of a
 * field or an item the value does not have throws, and the claim is UNKNOWN.
 *
 * An UNKNOWN also says which of two different things happened: the evidence
 * was LOST (runs that left none), or the runs are there and gave no answer.
 * It is read off the coverage a statistic carries, which the eval lock has
 * always recorded, so an older lock replays with the same cause.
 */
import {
  innerOf,
  type CaseLedger,
  type CoverageCounts,
  type StatInner,
} from "./stat-store.js";

/** Why a claim could not be judged: its runs were lost, or they are there and gave no answer. */
export type UnknownCause = "lost" | "inconclusive";

/** A Kleene truth value and why it is not TRUE. */
export type K3 =
  | { readonly v: "true" | "false"; readonly why: string }
  | {
      readonly v: "unknown";
      readonly why: string;
      readonly cause: UnknownCause;
    };

type Unknown = Extract<K3, { readonly v: "unknown" }>;

/** What the engine knows when it judges a claim. */
export interface ClaimCtx {
  /** The plan the report was reduced from. */
  readonly root: object | undefined;
  /** The eval's accepted share of lost runs per case (0 when none is declared). */
  readonly missing: number;
}

/** UNKNOWN, for `why`. */
export const unknownK3 = (why: string, cause: UnknownCause): Unknown => ({
  v: "unknown",
  why,
  cause,
});

/** The UNKNOWN that answers for `ks`, or undefined: lost evidence outranks no answer. */
export function unknownOf(
  ks: readonly (K3 | { readonly value: unknown })[],
): Unknown | undefined {
  const unknowns = ks.flatMap((k) =>
    "v" in k && k.v === "unknown" ? [k] : [],
  );
  return unknowns.find((k) => k.cause === "lost") ?? unknowns.at(0);
}

const n = (x: number): string => String(x);

const counts = (c: CoverageCounts): string =>
  `${n(c.planned - c.scored)} of ${n(c.planned)} planned runs (${n(c.errored)} errored, ${n(c.cannotTell)} cannot tell, ${n(c.excluded)} excluded)`;

interface Shares {
  readonly missing: number;
  readonly excluded: number;
}

/** Why a statistic is no evidence, or undefined. */
type Check = (
  inner: StatInner<unknown>,
  ctx: ClaimCtx,
  excluded: number,
) => string | undefined;

const lineage: Check = (inner, ctx) =>
  inner.root === ctx.root
    ? undefined
    : `${inner.of} was computed over runs this report did not plan`;

const measured: Check = (inner) =>
  inner.result.state === "unmeasured"
    ? `${inner.of} is unmeasured: ${inner.result.why}`
    : undefined;

function stratum(
  of: string,
  part: readonly [string, CoverageCounts],
  s: Shares,
): string | undefined {
  const [name, c] = part;
  const where = name === "" ? "" : ` in stratum "${name}"`;
  if ((c.errored + c.cannotTell) / c.planned > s.missing)
    return `${of} has no evidence for ${counts(c)}${where}`;
  if (c.excluded / c.planned > s.excluded)
    return `${of} excludes ${n(c.excluded)} of ${n(c.planned)} planned runs${where}; accept the share with { excluded }`;
  return undefined;
}

/** The pooled counts, named "", then each stratum's. */
const partsOf = (
  inner: StatInner<unknown>,
): readonly (readonly [string, CoverageCounts])[] => [
  ["", inner.coverage],
  ...Object.entries(inner.coverage.strata ?? {}),
];

const shares: Check = (inner, ctx, excluded) =>
  partsOf(inner)
    .map((p) => stratum(inner.of, p, { missing: ctx.missing, excluded }))
    .find((r) => r !== undefined);

function oneCase(
  of: string,
  entry: readonly [number, CaseLedger],
  s: Shares,
): string | undefined {
  const [i, c] = entry;
  if (c.excluded / c.planned > s.excluded)
    return `${of} excludes ${n(c.excluded)} of the ${n(c.planned)} planned runs of case ${n(i)} (accepted share ${n(s.excluded)} per case)`;
  if (c.lost / c.planned > s.missing)
    return `${of} has no evidence for case ${n(i)}: ${n(c.lost)} of its ${n(c.planned)} planned runs lost what this statistic reads (declared share ${n(s.missing)})`;
  return undefined;
}

const perCase: Check = (inner, ctx, excluded) =>
  [...inner.cases]
    .map((e) => oneCase(inner.of, e, { missing: ctx.missing, excluded }))
    .find((r) => r !== undefined);

const isData = (x: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(x);
  return Array.isArray(x) || proto === Object.prototype || proto === null;
};

const childPath = (x: object, path: string, k: string): string =>
  Array.isArray(x) ? `${path}[${k}]` : `${path}.${k}`;

function leafProblem(x: unknown, path: string): string | undefined {
  if (typeof x === "boolean" || typeof x === "string" || x === null)
    return undefined;
  if (typeof x === "number")
    return Number.isFinite(x) ? undefined : `${path} is ${String(x)}`;
  return `${path} is ${typeof x}`;
}

/** The first part of `x` that is not data, or undefined. A cycle is not data. */
export function notAllowed(
  x: unknown,
  path: string,
  seen: ReadonlySet<object> = new Set(),
): string | undefined {
  if (typeof x !== "object" || x === null) return leafProblem(x, path);
  if (seen.has(x)) return `${path} is a cycle`;
  if (!isData(x))
    return `${path} is a class instance (${x.constructor.name}), not data`;
  const inside = new Set([...seen, x]);
  return Object.entries(x)
    .map(([k, v]) => notAllowed(v, childPath(x, path, k), inside))
    .find((f) => f !== undefined);
}

const valueData: Check = (inner) => {
  if (inner.result.state === "unmeasured") return undefined;
  const bad = notAllowed(inner.result.value, "value");
  return bad === undefined ? undefined : `${inner.of}: ${bad}`;
};

const passThrough = (k: string | symbol): boolean =>
  typeof k === "symbol" || k === "toJSON" || k === "then";

/**
 * A read of a field or an item the value does not have throws: a signaling read.
 * The view sits over a shallow copy of each level, since a frozen value's
 * non-configurable fields would break the Proxy get invariant on a nested
 * read. A write lands on the copy, never on the statistic's value.
 */
export function strictView(x: unknown, path: string): unknown {
  if (typeof x !== "object" || x === null) return x;
  const level: object = Array.isArray(x) ? Array.from<unknown>(x) : { ...x };
  return new Proxy(level, {
    get(t, k, r): unknown {
      const v: unknown = Reflect.get(t, k, r);
      if (passThrough(k)) return v;
      if (!(k in t))
        throw new TypeError(
          `${path} has no ${Array.isArray(t) ? "item" : "field"} ${String(k)}`,
        );
      return strictView(v, childPath(t, path, String(k)));
    },
  });
}

const CHECKS: readonly Check[] = [
  lineage,
  measured,
  shares,
  perCase,
  valueData,
];

/**
 * Whether `inner` lost the evidence a claim needs: more runs than `missing`
 * accepts, or every scored run of the whole or of one stratum. A run an
 * aggregator excluded is not lost.
 */
function lostEvidence(inner: StatInner<unknown>, missing: number): boolean {
  const short = ([, c]: readonly [string, CoverageCounts]): boolean => {
    const lost = c.errored + c.cannotTell;
    return lost > 0 && (c.scored === 0 || lost / c.planned > missing);
  };
  return (
    partsOf(inner).some(short) ||
    [...inner.cases.values()].some((c) => c.lost / c.planned > missing)
  );
}

/** One statistic as a claim sees it: its value behind a strict view, or why it is not evidence. */
export function statFor(
  s: unknown,
  ctx: ClaimCtx,
  excluded: number,
): { readonly value: unknown } | Unknown {
  const inner = innerOf(s);
  if (inner === undefined)
    return unknownK3(
      `a claim reads statistics, got ${typeof s === "object" ? "a plain value" : typeof s}`,
      "inconclusive",
    );
  // One place says the cause, from the coverage alone, whichever check spoke first.
  const unknown = (why: string): Unknown =>
    unknownK3(why, lostEvidence(inner, ctx.missing) ? "lost" : "inconclusive");
  const problem = CHECKS.reduce<string | undefined>(
    (found, check) => found ?? check(inner, ctx, excluded),
    undefined,
  );
  if (problem !== undefined) return unknown(problem);
  const r = inner.result;
  return r.state === "unmeasured"
    ? unknown(r.why)
    : { value: strictView(r.value, `${inner.of} value`) };
}
