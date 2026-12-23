/**
 * The COMBINATORS: plain functions over plain functions that build one score
 * piece from others. A user could have written every one of them: they import
 * only the kit (`scorer`, `aggregator`), so a built-in has no privilege.
 *
 * - records under the user's names: `summary` (aggregators → one record
 *   report);
 * - scorers: `passes` (a check as a boolean scorer), `onCase` (re-key a scorer
 *   onto a wider case);
 * - cases: `cross` (cases × variants: an A/B is this, not a concept);
 * - aggregators: `over` (one field of a record score), `where` (a subset of
 *   cases), `groupBy` (one aggregate per label).
 *
 * "Cannot tell" passes THROUGH a combinator, never into a value.
 *
 * Pure.
 */
import { futureArm, seal } from "../future.js";
import * as Schema from "effect/Schema";
import { fromKeys, mapValues } from "remeda";
import {
  aggregator,
  scorer,
  type Aggregator,
  type ScoreContext,
  type Scorer,
} from "./def.js";
import {
  isKeyData,
  type KeyData,
  type ParsedMeta,
  type PieceMeta,
} from "./piece.js";
import type { Run, RunRequest } from "./run.js";
import { refuseTestOnly } from "../test-only-check.js";
import { syncOnly } from "./sync-only.js";
import type { Samples, InputReader } from "./samples.js";
import type { EvalCapability } from "../live-driver.js";

/**
 * Everything an eval is but its gate: what a battery returns and an author
 * spreads into `defineEval`.
 *
 * @public
 */
export interface EvalParts<C, V, R> {
  /** The cases the battery runs, read from the inputs. */
  readonly cases: (io: InputReader) => readonly C[];
  /** The run one case asks the harness for. */
  readonly task: (c: C, io: InputReader) => RunRequest;
  readonly score: Scorer<V, C>;
  readonly report: Aggregator<V, R, C>;
  /**
   * The model the battery measures on where neither a request nor the eval's
   * own `model` names one; never applied on a harness that picks its own.
   */
  readonly defaultModel?: string;
}

// ---------------------------------------------------------------- helpers

/** A combinator's key only folds the keys of pieces already built: nothing is left to parse. */
export const Derived = Schema.toStandardSchemaV1(Schema.Unknown);

/**
 * A member slot: any function with `meta`. Its call signature is the loosest
 * there is, so a generic built-in keeps its default case type; the extractors
 * below do the typing.
 */
type Piece = {
  readonly meta?: { readonly id?: string; readonly key?: unknown } & {
    readonly requires?: readonly EvalCapability[];
  };
} & ((...args: never) => unknown);

/** A child's parsed key, as lock data; a schema that turned it into something else is refused. */
function keyOf(id: string, child: string, key: unknown): KeyData {
  if (key === undefined) return null;
  if (isKeyData(key)) return key;
  throw new TypeError(
    `${id}: the options of ${child} parsed to something that is not lock data (a string, number, boolean, null, list or plain record): a piece's schema must not turn its options into another kind of value`,
  );
}

/** Fold the children's data into a combinator's own: ids and keys nest, capabilities union. */
export function fold(
  id: string,
  children: Readonly<Record<string, Piece>>,
  extra?: KeyData,
): PieceMeta {
  const metas = Object.entries(children).map(
    ([k, c]) => [k, c.meta ?? {}] as const,
  );
  const requires = [...new Set(metas.flatMap(([, m]) => m.requires ?? []))];
  const of = Object.fromEntries(
    metas.map(([k, m]) => [
      k,
      { id: m.id ?? "fn", key: keyOf(id, m.id ?? k, m.key) },
    ]),
  );
  return { id, key: { of, extra: extra ?? null }, requires, schema: Derived };
}

/** A built piece's meta, handed on to a wrapper of it: the same id, capabilities and (already parsed) key. */
export function sameMeta(meta: ParsedMeta = {}): PieceMeta {
  const { id, requires, key } = meta;
  const label = { id, requires };
  if (key === undefined) return label;
  const of = id ?? "a piece";
  return { ...label, key: keyOf(of, of, key), schema: Derived };
}

type Meet<T> = { [K in keyof T]: (x: T[K]) => void }[keyof T] extends (
  x: infer I,
) => void
  ? I
  : never;
type ReportOf<A> = A extends (s: never, info: never) => infer R ? R : never;
type SampleValueOf<A> = [A] extends [
  (s: Samples<never, infer V>, info: never) => unknown,
]
  ? V
  : never;
type SampleCaseOf<A> = [A] extends [
  (s: Samples<infer C, never>, info: never) => unknown,
]
  ? C
  : never;
type MembersValue<F> = Meet<{ [K in keyof F]: SampleValueOf<F[K]> }>;
type MembersSampleCase<F> = Meet<{ [K in keyof F]: SampleCaseOf<F[K]> }>;

// ---------------------------------------------------------------- records

/* eslint-disable no-redeclare -- TypeScript function overloads (the base
   no-redeclare rule, unlike @typescript-eslint/no-redeclare, flags them) */
/**
 * Several aggregators under the user's names → one aggregator whose value is
 * the record.
 *
 * The typed signature is the contract; the implementation runs it over
 * members that all take the same samples.
 *
 * @param pieces - the aggregators, by field name
 *
 * @public
 */
export function summary<const F extends { readonly [k: string]: Piece }>(
  pieces: F,
): Aggregator<
  MembersValue<F>,
  { readonly [K in keyof F]: ReportOf<F[K]> },
  MembersSampleCase<F>
>;
export function summary(
  pieces: Readonly<Record<string, Aggregator<unknown, unknown>>>,
): Aggregator<unknown, Readonly<Record<string, unknown>>> {
  return aggregator(fold("testbud:summary", pieces), (samples, info) =>
    mapValues(pieces, (p) => p(samples, info)),
  );
}
/* eslint-enable no-redeclare */

// ---------------------------------------------------------------- scorers

/**
 * What a {@link PassCheck} decided: pass, fail, or "cannot tell" with the
 * reason. New verdicts may be added in a minor release: the `~future` arm,
 * which no value holds, stands for them.
 *
 * @public
 */
export type PassVerdict =
  | { readonly verdict: "pass" | "fail" }
  | { readonly verdict: "unknown"; readonly why: string }
  | { readonly verdict: "~future"; readonly "~unconstructible": never };

/**
 * A per-run check as `passes` reads it: the shape of `testbud`'s `check.*`,
 * and the capabilities it needs.
 *
 * @public
 */
export interface PassCheck<T> {
  /** What the check observes, as `check.*` names it (`"tool"`, `"skill"`, …). */
  readonly kind: string;
  /**
   * Capabilities every harness of the eval must offer, or the eval is refused
   * before any run: `"skillFiring"` (which skill fired, read off a selection
   * event), `"skillFiringInferred"` (whether it fired, possibly deduced), or
   * a `<vendor>:<name>` ({@link EvalCapability}).
   */
  readonly requires?: readonly EvalCapability[];
  /**
   * Pass, fail, or "cannot tell" (`unknown`) with the reason; a check that
   * reads the run's files or shell returns it as a promise.
   */
  readonly eval: (target: T) => PassVerdict | Promise<PassVerdict>;
  /** The check as data: the scorer's lock key. */
  toJSON(): unknown;
}

/** A check's verdict: what it decided, or why it cannot tell. */
function decided(
  r: PassVerdict,
): { readonly held: boolean } | { readonly why: string } {
  switch (r.verdict) {
    case "pass":
      return { held: true };
    case "fail":
      return { held: false };
    case "unknown":
      return { why: r.why };
    default:
      return futureArm(r);
  }
}

/**
 * A check as a boolean scorer: pass → true, fail → false, unknown → cannot
 * tell. The check's capabilities ride on the scorer. It takes the checks an
 * eval's run can answer: `check.received`, `check.delivered`, `check.egress`
 * and `check.writes` with `only` or a RegExp do not compile here, and in
 * JavaScript this call refuses them, before any run.
 *
 * @param c - the check
 *
 * @public
 */
export function passes<C = unknown>(c: PassCheck<Run>): Scorer<boolean, C> {
  refuseTestOnly(c);
  return scorer<boolean, C>(
    {
      id: "testbud:passes",
      key: keyOf("testbud:passes", c.kind, c.toJSON()),
      requires: c.requires ?? [],
      schema: Derived,
    },
    async (run, ctx) => {
      const d = decided(await c.eval(run));
      return "why" in d ? ctx.cannotTell(d.why) : d.held;
    },
  );
}

/**
 * Re-key a scorer onto a wider case (an A/B wraps each case with its arm).
 *
 * @param s - the scorer over the narrow case
 * @param f - reads the narrow case from the wide one
 *
 * @public
 */
export function onCase<V, In, C, D>(
  s: Scorer<V, C, In>,
  f: (d: D) => C,
): Scorer<V, D, In> {
  return scorer(
    fold("testbud:onCase", { s }),
    (run: In, ctx: ScoreContext<D>) =>
      s(
        run,
        seal<ScoreContext<C>>({
          trial: ctx.trial,
          case: f(ctx.case),
          cannotTell: (why) => ctx.cannotTell(why),
          judge: (o) => ctx.judge(o),
        }),
      ),
  );
}

// ---------------------------------------------------------------- cases

/**
 * Cases × variants: every case once per variant, with the case's place in the
 * list, so the runs of one case can be matched across variants.
 *
 * @param cases - the cases
 * @param variants - the variant labels (an A/B's arms)
 *
 * @public
 */
export function cross<C, const A extends string>(
  cases: (io: InputReader) => readonly C[],
  variants: readonly A[],
): (io: InputReader) => readonly {
  readonly case: C;
  readonly arm: A;
  readonly caseIndex: number;
}[] {
  return (io) =>
    syncOnly(cases(io), "cases").flatMap((c, caseIndex) =>
      variants.map((arm) => ({ case: c, arm, caseIndex })),
    );
}

// ---------------------------------------------------------------- aggregators

/** Untyped callers reach here too: a score may be null, or lack the field. */
const holds = (score: unknown, field: string): boolean =>
  typeof score === "object" && score !== null && field in score;

/**
 * Aggregate one field of a record score. A run whose score lacks the field is
 * "cannot tell", never a value.
 *
 * @param field - the field's name in the score
 * @param agg - the aggregator over that field's values
 *
 * @example
 * ```ts
 * report: summary({ solved: over("solved", rate()), cost: over("cost", median()) })
 * ```
 *
 * @public
 */
export function over<const K extends string, W, R, C = unknown>(
  field: K,
  agg: Aggregator<W, R, C>,
): Aggregator<{ readonly [P in K]: W }, R, C> {
  return aggregator(
    fold("testbud:over", { agg }, field),
    (samples: Samples<C, { readonly [P in K]: W }>, info) =>
      agg(
        samples.map((score) =>
          holds(score, field)
            ? score[field]
            : info.cannotTell(`the score has no field "${field}"`),
        ),
        info,
      ),
  );
}

/**
 * Aggregate only the cases `keep` keeps; their dropped runs go with them.
 *
 * @param keep - which cases the aggregate is over
 * @param agg - the aggregator
 *
 * @public
 */
export function where<V, R, C>(
  keep: (c: C) => boolean,
  agg: Aggregator<V, R, C>,
): Aggregator<V, R, C> {
  return aggregator(
    fold("testbud:where", { agg }),
    (samples: Samples<C, V>, info) => agg(samples.where(keep), info),
  );
}

/**
 * One aggregate per group, keyed by a label of the case. A group no case
 * carries is an aggregate over no run (unmeasured), never left out.
 *
 * @param key - the case's group label
 * @param groups - every group the report holds
 * @param agg - the aggregator per group
 *
 * @public
 */
export function groupBy<V, R, C, const K extends string>(
  key: (c: C) => K,
  groups: readonly K[],
  agg: Aggregator<V, R, C>,
): Aggregator<V, Readonly<Partial<Record<K, R>>>, C> {
  return aggregator(
    fold("testbud:groupBy", { agg }, [...groups]),
    (samples: Samples<C, V>, info) =>
      fromKeys(groups, (g) =>
        agg(
          samples.where((c) => key(c) === g),
          info,
        ),
      ),
  );
}
