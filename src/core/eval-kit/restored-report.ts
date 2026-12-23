/**
 * A recorded report read back (`./record.ts` writes it): each statistic as the
 * engine's own handle, so the gate judges the eval's current claims over the
 * recorded numbers, and every other value as the report had it.
 *
 * Pure.
 */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { seal } from "../future.js";
import { unescapedKey } from "../spec-key.js";
import { FIX, STAT_KEY } from "./record.js";
import { restoreStat } from "./stat.js";
import type { CaseLedger, Coverage, CoverageCounts } from "./stat-store.js";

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
      /** The value in the statistic's words; absent without a `show`. */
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
  const fields: readonly (readonly [string, unknown])[] = Object.entries(json);
  // The marker went through the encoder's key escape like every key; a report
  // key of that name was refused at record time, so this is a statistic.
  const marker =
    fields.length === 1
      ? fields.find(([k]) => unescapedKey(k) === STAT_KEY)
      : undefined;
  if (marker !== undefined) return statOf(marker[1], root, path);
  return Object.fromEntries(
    fields.map(([k, v]): readonly [string, unknown] => [
      unescapedKey(k),
      restoredReport(v, root, `${path}.${unescapedKey(k)}`),
    ]),
  );
}
