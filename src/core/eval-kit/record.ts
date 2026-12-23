/**
 * RECORD: what the eval lock keeps of a six-concept run, and how `--check`
 * reads it back.
 *
 * `--update` records the report as data: each statistic as everything a
 * claim reads of it (its result, coverage, per-case ledger and whether this
 * run planned it), the rest as plain data, all through the lock's one value
 * encoder (`../spec-encode.ts`). A function, a class instance (a Date
 * included), a cycle or a non-finite number is refused by its path, because
 * JSON would write each as something else and `--check` would judge a
 * report that never was. A run whose report does not exist (lost evidence, a
 * refusal, a report that broke the report rule) is not recorded: a lock claims
 * its numbers are a measurement. Nor is a report with a key of its own named
 * `$stat`, the marker a statistic is recorded under: it would come back as one.
 *
 * `--check` restores the statistics, and the engine judges the eval's CURRENT
 * `assert` over them rather than a recorded verdict. Whether a changed bar
 * reaches `--check` at all is the lock's call (`src/eval-kit-lock.ts`): it
 * leaves `assert` out of what it hashes and cuts it out of the eval file's
 * tracked code, so a bar edited inline in `defineEval({ … })` replays with no
 * run, while one read from elsewhere (a constant, an import) is tracked code
 * and goes stale.
 *
 * Pure.
 */
import { seal } from "../future.js";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  encodeSpecValue,
  specRefusalText,
  vocab,
  type SpecIO,
} from "../spec-encode.js";
import { noDiskIO, refusalAt } from "../spec-field.js";
import { unescapedKey } from "../spec-key.js";
import { restoredBill, type UsageSummary } from "./bill.js";
import type { KitOutcome } from "./outcome.js";
import { restoreStat } from "./stat.js";
import type { UnobservableWhy } from "../context-evidence.js";
import {
  innerOf,
  type CaseLedger,
  type Coverage,
  type CoverageCounts,
} from "./stat-store.js";

/** How many runs went unchecked for each reason: one count per {@link UnobservableWhy}. */
const UNCHECKED_COUNTS = {
  "no-request-body": Schema.optional(Schema.Number),
  "harness-has-no-channel": Schema.optional(Schema.Number),
  "opted-out": Schema.optional(Schema.Number),
  "replayed-without-evidence": Schema.optional(Schema.Number),
} satisfies Record<UnobservableWhy, unknown>;

/**
 * What a recorded run's trials showed of their context: how many carried
 * every expected instruction file, how many expected none, and how many could
 * not be checked, by why. Recorded data, not a hashed input: `--check` prints
 * the note it earned (`src/eval-kit-context.ts`). A run whose request lacked a
 * file was lost, so it is never counted here.
 */
const ContextTallySchema = Schema.Struct({
  delivered: Schema.Number,
  nothingExpected: Schema.Number,
  unobservable: Schema.Struct(UNCHECKED_COUNTS),
});

/** What a recorded run's trials showed of their context (see {@link ContextTallySchema}). */
export type ContextTally = typeof ContextTallySchema.Type;

/** A recorded run: what it spent and its report, as JSON holds them. */
const KitRecordSchema = Schema.Struct({
  bill: Schema.Struct({
    runs: Schema.Number,
    totalCostUsd: Schema.Number,
    costUnreportedRuns: Schema.Number,
    totalDurationMs: Schema.Number,
    totalInputTokens: Schema.Number,
    totalOutputTokens: Schema.Number,
    tokensUnreportedRuns: Schema.Number,
    /** Absent in a lock whose eval called no judge, or written before judges were billed. */
    judgeCostUsd: Schema.optional(Schema.Number),
  }),
  /** The report, each statistic marked `$stat`, escaped as every key is (see {@link restoredReport}). */
  report: Schema.Unknown,
  /** What its trials showed of their context; absent in a lock written before it was recorded. */
  context: Schema.optional(ContextTallySchema),
});

/** A recorded run: what it spent and its report, as JSON holds them. */
export type KitRecord = typeof KitRecordSchema.Type;

const LockEntrySchema = Schema.Struct({
  kind: Schema.Literal("recorded"),
  record: KitRecordSchema,
});

/** What `--update` hands the lock: a record, or why there is none to write. */
export type LockEntry =
  | { readonly kind: "recorded"; readonly record: KitRecord }
  | { readonly kind: "unrecorded"; readonly why: string };

/** A report holds no directory: none is ever read while encoding it. */
const NO_DIRS: SpecIO = noDiskIO("a report");

const STAT_KEY = "$stat";

function isPlainObject(x: unknown): x is object {
  if (typeof x !== "object" || x === null) return false;
  const proto: unknown = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
}

/**
 * The report with each statistic as everything a claim reads of it; `own`
 * says whether it was computed over this run's plan (`root`), since a claim
 * refuses a statistic of another plan on replay as it did live.
 */
function marked(x: unknown, root: object): unknown {
  const inner = innerOf(x);
  if (inner !== undefined)
    return {
      [STAT_KEY]: {
        of: inner.of,
        own: inner.root === root,
        coverage: inner.coverage,
        result: inner.result,
        cases: [...inner.cases.entries()],
      },
    };
  if (Array.isArray(x)) return x.map((v: unknown) => marked(v, root));
  if (!isPlainObject(x)) return x;
  if (Object.hasOwn(x, STAT_KEY)) throw new OwnStatKey();
  return Object.fromEntries(
    Object.entries(x).map(([k, v]): readonly [string, unknown] => [
      k,
      marked(v, root),
    ]),
  );
}

/** A report that spells the statistic marker as a key of its own. */
class OwnStatKey extends Error {
  constructor() {
    super(
      `the report has a key named \`${STAT_KEY}\`, which the lock reserves for a statistic; rename it`,
    );
  }
}

/** What marking a report gave: the marked report, or why it cannot be marked. */
type Marking = { readonly report: unknown } | { readonly why: string };

/** `report` marked, or why not: a key of its own would read as a statistic. */
function markedOrWhy(report: unknown, root: object): Marking {
  try {
    return { report: marked(report, root) };
  } catch (e) {
    if (e instanceof OwnStatKey) return { why: e.message };
    throw e;
  }
}

const UNMEASURED = "the run measured nothing, so there is no result to record";

const UNDECIDED = "the run decided nothing, so there is no verdict to replay";

/**
 * What the lock records of `outcome`, whose statistics were planned under
 * `root`: only a run that was judged, or that nothing gates. One whose claims
 * could not be judged is not a result, though it may have a report to print.
 */
export function lockEntryOf(
  outcome: KitOutcome<unknown>,
  root: object,
): LockEntry {
  switch (outcome.kind) {
    case "passed":
    case "measured":
      return recorded(outcome.run.bill, markedOrWhy(outcome.run.report, root));
    case "failed":
      return outcome.run.report === undefined
        ? { kind: "unrecorded", why: `${UNMEASURED}: ${outcome.why}` }
        : recorded(outcome.run.bill, markedOrWhy(outcome.run.report, root));
    case "inconclusive":
      return { kind: "unrecorded", why: `${UNDECIDED}: ${outcome.why}` };
    case "incomplete":
    case "refused":
    case "skipped":
      return { kind: "unrecorded", why: `${UNMEASURED}: ${outcome.why}` };
  }
}

function recorded(bill: UsageSummary, marking: Marking): LockEntry {
  if ("why" in marking) return { kind: "unrecorded", why: marking.why };
  return Result.match(
    Result.mapError(
      encodeSpecValue(vocab.data(), marking.report, NO_DIRS),
      (r) => refusalAt(r, "report"),
    ),
    {
      onSuccess: (json): LockEntry => ({
        kind: "recorded",
        record: { bill: { ...bill }, report: json },
      }),
      onFailure: (refusal): LockEntry => ({
        kind: "unrecorded",
        why: `${specRefusalText(refusal)}: JSON cannot hold this value faithfully, so --check could not replay it`,
      }),
    },
  );
}

const FIX = "delete it and re-run `testbud eval --update`";

const decodeEntry = Schema.decodeUnknownResult(LockEntrySchema);

/** A lock entry read back from disk; anything else throws with the fix. */
export function recordOfEntry(raw: unknown): KitRecord {
  return Result.getOrThrowWith(
    Result.map(decodeEntry(raw), (e) => e.record),
    () =>
      new Error(
        `eval lock: the committed lock does not hold a recorded cases/task/score/report run — ${FIX}`,
      ),
  );
}

const LedgerSchema = Schema.Struct({
  planned: Schema.Number,
  lost: Schema.Number,
  excluded: Schema.Number,
});
const CountsSchema = Schema.Struct({
  planned: Schema.Number,
  scored: Schema.Number,
  errored: Schema.Number,
  cannotTell: Schema.Number,
  excluded: Schema.Number,
});
const StatRecordSchema = Schema.Struct({
  of: Schema.String,
  own: Schema.Boolean,
  coverage: Schema.Struct({
    ...CountsSchema.fields,
    strata: Schema.optional(Schema.Record(Schema.String, CountsSchema)),
  }),
  result: Schema.Union([
    Schema.Struct({
      state: Schema.Literals(["measured", "partial"]),
      value: Schema.Unknown,
      /** The value in the statistic's words; absent without a `show`, and in an older lock. */
      text: Schema.optional(Schema.String),
    }),
    Schema.Struct({ state: Schema.Literal("unmeasured"), why: Schema.String }),
  ]),
  cases: Schema.Array(Schema.Tuple([Schema.Number, LedgerSchema])),
});
const decodeStat = Schema.decodeUnknownResult(StatRecordSchema);

/**
 * A statistic's recorded value with the encoder's key escape undone, as plain
 * data: inside a value no key is a marker, so `$$score` is the caller's `$score`.
 */
function unescapedData(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(unescapedData);
  if (typeof x !== "object" || x === null) return x;
  return Object.fromEntries(
    Object.entries(x).map(([k, v]): readonly [string, unknown] => [
      unescapedKey(k),
      unescapedData(v),
    ]),
  );
}

type RecordedResult = typeof StatRecordSchema.Type.result;

const unescapedResult = (r: RecordedResult): RecordedResult =>
  r.state === "unmeasured" ? r : { ...r, value: unescapedData(r.value) };

type RecordedCoverage = typeof StatRecordSchema.Type.coverage;

/** A recorded coverage, as the engine's own: its counts and each stratum's. */
const restoredCoverage = ({ strata, ...counts }: RecordedCoverage): Coverage =>
  seal<Coverage>({
    ...counts,
    ...(strata === undefined
      ? {}
      : {
          strata: Object.fromEntries(
            Object.entries(strata).map(([k, c]) => [
              k,
              seal<CoverageCounts>(c),
            ]),
          ),
        }),
  });

/** One recorded statistic, restored under `root`. */
function statOf(raw: unknown, root: object, path: string): unknown {
  const rec = Result.getOrThrowWith(
    decodeStat(raw),
    () => new Error(`eval lock: ${path} is not a recorded statistic — ${FIX}`),
  );
  return restoreStat({
    of: rec.of,
    coverage: restoredCoverage(rec.coverage),
    result: unescapedResult(rec.result),
    root: rec.own ? root : undefined,
    cases: new Map<number, CaseLedger>(rec.cases),
  });
}

/**
 * A recorded report with its statistics restored under `root`, so the gate
 * judges claims over them as it judged the run's; anything malformed throws.
 */
export function restoredReport(
  json: unknown,
  root: object,
  path = "report",
): unknown {
  if (Array.isArray(json))
    return json.map((v: unknown, i) =>
      restoredReport(v, root, `${path}[${String(i)}]`),
    );
  if (typeof json !== "object" || json === null) return json;
  const keys = Object.keys(json);
  // The marker went through the encoder's key escape like every key; a report
  // key of that name was refused at record time, so this is a statistic.
  const marker =
    keys.length === 1
      ? keys.find((k) => unescapedKey(k) === STAT_KEY)
      : undefined;
  if (marker !== undefined)
    return statOf(Reflect.get(json, marker), root, path);
  return Object.fromEntries(
    keys.map((k): readonly [string, unknown] => [
      unescapedKey(k),
      restoredReport(Reflect.get(json, k), root, `${path}.${unescapedKey(k)}`),
    ]),
  );
}

/** A recorded bill, as the engine's own. */
export const billOfRecord = (r: KitRecord): UsageSummary =>
  restoredBill(r.bill);
