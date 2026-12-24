/**
 * The A/B battery: one eval's parts that run every case under each ARM and
 * compare two of them, field by field. Built only from the kit's public pieces
 * (`aggregator`, `stat`, `cross`, `onCase`, `abDelta`, `usage`), so a user's
 * battery has what this one has.
 *
 * WHY THE OPTIONS ARE PARSED HERE, WHEN `abTest(...)` IS CALLED: every part
 * (`cases`, `task`, `score`, `report`) reads one frozen copy of the parsed
 * options. A check that lived in one part would be skipped by a definition
 * that replaced that part, so there is none: a bad config throws before any
 * part exists. An arm (`./arm.ts`) is a STRICT struct of the request fields an
 * arm may set, so a typo (`modle`) cannot run both arms on one request, and
 * `prompt`, which is the case's, cannot be overridden by an arm.
 *
 * Missing evidence never becomes a verdict: an arm whose runs were lost is
 * unmeasured, a delta the test cannot tell from noise is "cannot tell", and a
 * harness that reported no cost loses only `usage.<arm>.cost`.
 *
 * Pure.
 */
import { seal } from "../future.js";
import * as Schema from "effect/Schema";
import { fromKeys, mapValues } from "remeda";
import {
  AB_TEST,
  abDelta,
  type AbDeltaValue,
  type Better,
} from "./ab-delta.js";
import { joinArm, parsedArm, type AbArm } from "./arm.js";
import { aggregator, type Aggregator, type Scorer } from "./def.js";
import { frozenCopy, isKeyData, regExpsAsData, type KeyData } from "./piece.js";
import { cross, Derived, onCase, type EvalParts } from "./pieces.js";
import { syncOnly } from "./sync-only.js";
import { requestAsKey } from "./request-key.js";
import type { RunRequest } from "./run.js";
import type { Samples, InputReader, ReduceInput } from "./samples.js";
import { stat } from "./stat-build.js";
import type { Stat } from "./stat.js";
import {
  isNumOrBool,
  metric,
  metricText,
  typed,
  usage,
  type MetricValue,
  type UsageValue,
} from "./statistics.js";

/**
 * One case under one arm: what the A/B's `cases` yield and its report groups
 * by. Data a user may write too, as a test of their own scorer over these
 * cases does, so it is not sealed.
 *
 * @public
 */
export interface ArmedCase<C, A extends string> {
  /** The case the author's `cases` returned. */
  readonly case: C;
  /** The arm it runs under. */
  readonly arm: A;
  /** The case's place in the author's list, the same under every arm: the runs of one case are compared by it. */
  readonly caseIndex: number;
}

/**
 * A scored field of a record score.
 *
 * @public
 */
export type Field<V> = keyof V & string;

/**
 * The A/B report: per arm, per scored field, its statistics; per field, where
 * the treatment stands against the baseline; per arm, its mean cost and
 * duration. Every number is a `Stat`, so a gate reads it with a claim.
 *
 * @public
 */
export interface AbReport<V, A extends string> {
  readonly "~unconstructible": never;
  /** Each arm's statistics, field by field. */
  readonly arms: Readonly<
    Partial<Record<A, Readonly<Partial<Record<Field<V>, Stat<MetricValue>>>>>>
  >;
  /** The treatment against the baseline, field by field; "cannot tell" without a signal. */
  readonly deltas: Readonly<Partial<Record<Field<V>, Stat<AbDeltaValue>>>>;
  /**
   * Each arm's mean cost and duration over its scored runs. Cost is not a
   * scored field, so a harness that reports none loses only this statistic.
   */
  readonly usage: Readonly<Partial<Record<A, UsageValue>>>;
}

const twoArms = Schema.makeFilter(
  (o: { readonly baseline: string; readonly treatment: string }) =>
    o.baseline === o.treatment
      ? `baseline and treatment are both "${o.baseline}": an A/B compares two arms`
      : undefined,
);
const declaredArms = Schema.makeFilter(
  (o: {
    readonly arms: Readonly<Record<string, unknown>>;
    readonly baseline: string;
    readonly treatment: string;
  }) => {
    const names = Object.keys(o.arms);
    const bad = [o.baseline, o.treatment].find((a) => !names.includes(a));
    return bad === undefined
      ? undefined
      : `"${bad}" is not one of the arms (${names.join(", ")})`;
  },
);
/** The data options: everything but the three functions. */
const OptionsSchema = Schema.Struct({
  // Each arm was read by `parsedArm`.
  arms: Schema.Record(Schema.String, Schema.Unknown),
  baseline: Schema.String,
  treatment: Schema.String,
  better: Schema.Record(Schema.String, Schema.Literals(["higher", "lower"])),
  alpha: Schema.optional(
    Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThan(1)),
  ),
}).check(twoArms, declaredArms);
type Parsed = Schema.Schema.Type<typeof OptionsSchema>;

const decode = Schema.decodeUnknownSync(OptionsSchema);
/**
 * Parse the data options from a frozen copy, so nothing the parts read is the
 * caller's object; an unknown option is refused, not stripped.
 */
function parseOptions(data: unknown): Parsed {
  try {
    return decode(frozenCopy(data), { onExcessProperty: "error" });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new TypeError(`abTest: ${why.replace(/\n\s*/g, " ")}`, {
      cause: e,
    });
  }
}

/** Each arm, read from a frozen copy. */
const armsOf = (
  raw: Readonly<Record<string, unknown>>,
): Readonly<Record<string, AbArm>> =>
  mapValues(raw, (arm, name) =>
    parsedArm(frozenCopy(arm), `abTest: arm ${JSON.stringify(name)}`),
  );

/**
 * The options as the report's lock key: data only, or a `TypeError`. A RegExp
 * (an arm's `interceptTools` `when`) is written as the lock writes one, and a
 * directory an arm names as the lock reads one, by content. The A/B's test is
 * in it, so a lock recorded under another test is stale.
 */
function keyOfOptions(data: {
  readonly arms: Readonly<Record<string, object>>;
}): KeyData {
  const withDirs = {
    ...data,
    arms: mapValues(data.arms, requestAsKey),
    test: AB_TEST,
  };
  const key = frozenCopy(regExpsAsData(withDirs));
  if (isKeyData(key)) return key;
  throw new TypeError(
    "abTest: the options must be data (strings, numbers, booleans, null, lists, plain records): they key the eval's lock",
  );
}

const FUNCTIONS = ["cases", "task", "score"] as const;
/** A JavaScript caller can pass anything: the three parts must be functions. */
function refuseNonFunctions(o: {
  readonly [F in (typeof FUNCTIONS)[number]]: unknown;
}): void {
  const bad = FUNCTIONS.find((f) => typeof o[f] !== "function");
  if (bad !== undefined)
    throw new TypeError(
      `abTest: ${bad} must be a function, got ${typeof o[bad]}`,
    );
}

/** The own keys of `o`, typed as the keys its type names. */
const keysOf = <K extends string>(o: {
  readonly [k in K]: unknown;
}): readonly K[] => Object.keys(o).filter((k): k is K => Object.hasOwn(o, k));

/** Each scored field's statistics: mean, spread and counts. */
const stats = <C>(): Aggregator<number | boolean, Stat<MetricValue>, C> =>
  typed(
    isNumOrBool,
    "a number or a boolean",
    stat<number | boolean, MetricValue, C>(
      { id: "testbud:stats", show: metricText },
      (s) => metric(s),
    ),
  );

/** `agg` over one field of each record score; a run missing the field is lost evidence. */
const field = <V extends Readonly<Record<string, number | boolean>>, R, C>(
  name: Field<V>,
  agg: Aggregator<number | boolean, R, C>,
): Aggregator<V, R, C> =>
  aggregator<V, R, C>(
    { id: "testbud:field", key: { field: name }, schema: Derived },
    (s, info) =>
      agg(
        s.map((v): number | boolean => v[name]),
        info,
      ),
  );

/** What the report needs from the parsed options. */
interface Plan<V, A extends string> {
  readonly names: readonly A[];
  readonly fields: readonly Field<V>[];
  readonly baseline: A;
  readonly treatment: A;
  readonly better: Readonly<Record<string, Better>>;
  readonly alpha?: number;
}

/** The report's plan: the arm and field names typed, the rest from the parse. */
function planOf<V, A extends string>(
  o: {
    readonly arms: { readonly [K in A]: unknown };
    readonly better: { readonly [K in keyof V]: Better };
    readonly baseline: A;
    readonly treatment: A;
  },
  p: Parsed,
): Plan<V, A> {
  return {
    names: keysOf<A>(o.arms),
    fields: keysOf<Field<V>>(o.better),
    baseline: o.baseline,
    treatment: o.treatment,
    better: p.better,
    ...(p.alpha === undefined ? {} : { alpha: p.alpha }),
  };
}

/** One field's delta, treatment against baseline. */
const deltaOf =
  <V extends Readonly<Record<string, number | boolean>>, A extends string, C>(
    p: Plan<V, A>,
  ) =>
  (f: Field<V>): Aggregator<V, Stat<AbDeltaValue>, ArmedCase<C, A>> =>
    field(
      f,
      abDelta(
        {
          arm: (c: ArmedCase<C, A>): A => c.arm,
          case: (c) => c.caseIndex,
        },
        {
          baseline: p.baseline,
          treatment: p.treatment,
          better: p.better[f],
          ...(p.alpha === undefined ? {} : { alpha: p.alpha }),
        },
      ),
    );

/** The report: per arm and field its statistics, per field the delta, per arm its usage. */
function abReport<
  V extends Readonly<Record<string, number | boolean>>,
  A extends string,
  C,
>(
  p: Plan<V, A>,
): (s: Samples<ArmedCase<C, A>, V>, info: ReduceInput) => AbReport<V, A> {
  const delta = deltaOf<V, A, C>(p);
  return (s, info) => {
    const of = (a: A) => s.where((c) => c.arm === a);
    return seal<AbReport<V, A>>({
      arms: fromKeys(p.names, (a) =>
        fromKeys(p.fields, (f) => field(f, stats())(of(a), info)),
      ),
      deltas: fromKeys(p.fields, (f) => delta(f)(s, info)),
      usage: fromKeys(p.names, (a) => usage<ArmedCase<C, A>>()(of(a), info)),
    });
  };
}

/**
 * abTest's options. `baseline` and `treatment` must name two different
 * declared arms, and `better` a direction for every scored field.
 *
 * @public
 */
export interface AbTestOptions<C, A extends string, V, B extends string = A> {
  /** The cases, read from the eval's inputs. */
  readonly cases: (io: InputReader) => readonly C[];
  /** Each arm's request fields, by arm name. */
  readonly arms: { readonly [K in A]: AbArm };
  /** A case's run request; an arm's fields go over it, as `joinArm` joins them. */
  readonly task: (c: C, io: InputReader) => RunRequest;
  /** One run's record of fields. */
  readonly score: Scorer<V, C>;
  /** The arm compared against. */
  readonly baseline: B & NoInfer<A>;
  /** The arm compared; never the baseline. */
  readonly treatment: Exclude<NoInfer<A>, NoInfer<B>>;
  /** For each scored field, which direction is better. */
  readonly better: { readonly [K in keyof NoInfer<V>]: Better };
  /** The test's level, 0.05 when left out. */
  readonly alpha?: number;
}

/** The task of an armed case: the case's own request with its arm joined on. */
const armedTask =
  <C, A extends string>(
    task: AbTestOptions<C, A, unknown>["task"],
    arms: Readonly<Record<string, AbArm>>,
  ) =>
  (c: ArmedCase<C, A>, io: InputReader): RunRequest =>
    joinArm(syncOnly(task(c.case, io), "task"), arms[c.arm] ?? {}, c.arm);

/**
 * Compare two arms of a run request over the same cases, field by field. The
 * options are parsed now: an arm against itself, an arm that is not declared,
 * an arm field that is not a request field, an `alpha` outside (0, 1) or an
 * option `abTest` does not know is a `TypeError` here, before any eval exists.
 *
 * Each case runs once per arm: the arm's fields go over the request `task`
 * returns, as {@link joinArm} joins them. `better` names the direction of EVERY scored field.
 *
 * @param o - the cases, the arms, the task and the score, which two arms to
 *   compare, which way each field is better, and the test's level
 *
 * @public
 */
export function abTest<
  C,
  const A extends string,
  V extends Readonly<Record<string, number | boolean>>,
  const B extends string = A,
>(o: AbTestOptions<C, A, V, B>): EvalParts<ArmedCase<C, A>, V, AbReport<V, A>> {
  refuseNonFunctions(o);
  const { cases, task, score, ...data } = o;
  const p = parseOptions(data);
  const arms = armsOf(p.arms);
  const plan = planOf<V, A>(o, p);
  return {
    cases: cross(cases, plan.names),
    task: armedTask(task, arms),
    score: onCase(score, (d: ArmedCase<C, A>) => d.case),
    report: aggregator(
      {
        id: "testbud:abTest",
        key: keyOfOptions({ ...data, arms }),
        schema: Derived,
      },
      abReport<V, A, C>(plan),
    ),
  };
}
