/**
 * RECORD: what the eval lock keeps of a six-concept run; `./restored-report.ts`
 * reads its report back.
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
 * Beside the report is one row per run (`./rows.ts`); `--check` reads none of them.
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
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  encodeSpecValue,
  specRefusalText,
  vocab,
  type SpecIO,
} from "../spec-encode.js";
import { noDiskIO, refusalAt } from "../spec-field.js";
import { restoredBill, type UsageSummary } from "./bill.js";
import type { KitOutcome } from "./outcome.js";
import { RunRowSchema, type RunRow } from "./rows.js";
import type { UnobservableWhy } from "../context-evidence.js";
import { innerOf } from "./stat-store.js";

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

/** What graded a recorded run with `ctx.judge`: the harness, and the model asked for there. */
const JudgedBySchema = Schema.Struct({
  harness: Schema.String,
  /** Absent where the harness picked its own. */
  model: Schema.optional(Schema.String),
});

/** Which harness and model a judge ran on (see {@link JudgedBySchema}). */
export type JudgedBy = typeof JudgedBySchema.Type;

/** A recorded run: what it spent, its report and its runs, as JSON holds them. */
const KitRecordSchema = Schema.Struct({
  bill: Schema.Struct({
    runs: Schema.Number,
    totalCostUsd: Schema.Number,
    costUnreportedRuns: Schema.Number,
    totalDurationMs: Schema.Number,
    totalInputTokens: Schema.Number,
    totalOutputTokens: Schema.Number,
    tokensUnreportedRuns: Schema.Number,
    /** Absent in a lock whose eval called no judge. */
    judgeCostUsd: Schema.optional(Schema.Number),
  }),
  /** The report, each statistic marked `$stat`, escaped as every key is (see `./restored-report.ts`). */
  report: Schema.Unknown,
  /** One row per planned run (`./rows.ts`). */
  rows: Schema.Array(RunRowSchema),
  /** What its trials showed of their context; absent when the lock's caller tallied none. */
  context: Schema.optional(ContextTallySchema),
  /** Each judge that graded a run; absent when none did. */
  judges: Schema.optional(Schema.Array(JudgedBySchema)),
});

/** A recorded run: what it spent, its report and its runs, as JSON holds them. */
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

/** The key the lock marks a statistic by. */
export const STAT_KEY = "$stat";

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

/** What a fresh run left for its record beside its outcome. */
export interface RanUnder {
  /** The plan its statistics were computed over. */
  readonly root: object;
  /** One row per planned run; none when no run was scored soundly. */
  readonly rows: readonly RunRow[];
}

/**
 * What the lock records of `outcome`: only a run that was judged, or that
 * nothing gates. One whose claims could not be judged is not a result, though
 * it may have a report to print.
 */
export function lockEntryOf(
  outcome: KitOutcome<unknown>,
  { root, rows }: RanUnder,
): LockEntry {
  switch (outcome.kind) {
    case "passed":
    case "measured":
    case "failed": {
      const { bill, report } = outcome.run;
      return outcome.kind === "failed" && report === undefined
        ? { kind: "unrecorded", why: `${UNMEASURED}: ${outcome.why}` }
        : recorded({ bill, rows }, markedOrWhy(report, root));
    }
    case "inconclusive":
      return { kind: "unrecorded", why: `${UNDECIDED}: ${outcome.why}` };
    case "incomplete":
    case "refused":
    case "skipped":
      return { kind: "unrecorded", why: `${UNMEASURED}: ${outcome.why}` };
  }
}

function recorded(
  { bill, rows }: { readonly bill: UsageSummary } & Pick<RanUnder, "rows">,
  marking: Marking,
): LockEntry {
  if ("why" in marking) return { kind: "unrecorded", why: marking.why };
  return Result.match(
    Result.mapError(
      encodeSpecValue(vocab.data(), marking.report, NO_DIRS),
      (r) => refusalAt(r, "report"),
    ),
    {
      onSuccess: (json): LockEntry => ({
        kind: "recorded",
        record: { bill: { ...bill }, report: json, rows },
      }),
      onFailure: (refusal): LockEntry => ({
        kind: "unrecorded",
        why: `${specRefusalText(refusal)}: JSON cannot hold this value faithfully, so --check could not replay it`,
      }),
    },
  );
}

/** How a lock that cannot be read is repaired. */
export const FIX = "delete it and re-run `testbud eval --update`";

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

/**
 * What `--update` compares a lock entry with the one it replaces by: all of it
 * but its rows, which the report already sums up. Anything else as it is.
 */
export const comparedEntry = (raw: unknown): unknown =>
  Result.match(decodeEntry(raw), {
    onSuccess: ({ record: { rows: _, ...record } }): unknown => ({ record }),
    onFailure: () => raw,
  });

/** A recorded bill, as the engine's own. */
export const billOfRecord = (r: KitRecord): UsageSummary =>
  restoredBill(r.bill);
