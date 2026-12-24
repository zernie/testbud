/**
 * What the landing page reads of a committed A/B eval lock.
 *
 * The lock (`.testbud/eval-locks/<name>.lock.json`) is the engine's record, not
 * the site's: its report holds statistics, each with a coverage and a result.
 * This is the one place the site opens it, at build time (`gen-eval-fixture.ts`),
 * through the engine's own readers (`readLock`, `recordOfEntry`, `restoredReport`)
 * and then one Effect Schema over the restored plain data. The page imports the
 * small {@link AbLockView} that comes out and never a lock or a stat.
 *
 * Only the recorded shape reads (`report.kind: "recorded"`, the lock version the
 * engine reads). A lock an older testbud recorded, or a field that is not measured in both arms,
 * is refused with the command that records it again: the page never prints a
 * number a lock did not measure.
 *
 * Pure apart from reading the lock file.
 */
import * as Schema from "effect/Schema";
import { readLock } from "../../dist/eval-lock.js";
import { billLine } from "../../dist/eval-kit-run.js";
import {
  billOfRecord,
  recordOfEntry,
} from "../../dist/core/eval-kit/record.js";
import { restoredReport } from "../../dist/core/eval-kit/restored-report.js";
import { reportLines } from "../../dist/core/eval-kit/report-lines.js";

const PASSES = Schema.Struct({
  state: Schema.Literal("measured"),
  value: Schema.Struct({ successes: Schema.Number, n: Schema.Number }),
});
const MEASURED = Schema.Struct({ state: Schema.Literal("measured") });
const ARM = Schema.Record(Schema.String, Schema.Unknown);

/** A restored A/B report; each field stays the engine's own statistic. */
const AB_REPORT = Schema.Struct({
  arms: Schema.Struct({ with: ARM, without: ARM }),
  deltas: ARM,
});
const decodeReport = Schema.decodeUnknownSync(AB_REPORT);
const decodePasses = Schema.decodeUnknownSync(PASSES);
const decodeMeasured = Schema.decodeUnknownSync(MEASURED);

/** How many of an arm's runs passed one field. */
export interface Passes {
  readonly passed: number;
  readonly runs: number;
}

/** What the page shows of one A/B lock: one field in both arms, and the bill. */
export interface AbLockView {
  readonly without: Passes;
  readonly with: Passes;
  /** The line the CLI prints for the field's delta (`reportLines`). */
  readonly deltaLine: string;
  /** In how many runs of the `with` arm the skill fired. */
  readonly fired: Passes;
  readonly usage: {
    readonly runs: number;
    /** The CLI's own line for this bill (`billLine`), as a run prints it. */
    readonly billLine: string;
  };
}

/** A statistic is a handle that never shows its value; `toJSON` is its plain form. */
const plain = (stat: unknown): unknown =>
  JSON.parse(JSON.stringify(stat ?? null));

const passes = (stat: unknown): Passes => {
  const { value } = decodePasses(plain(stat));
  return { passed: value.successes, runs: value.n };
};

/** The lock `name` under `dir` as the page shows its field `field`; throws with the fix when it is not a readable A/B lock. */
export function abLockView(
  dir: string,
  name: string,
  field: string,
): AbLockView {
  const fix = `record it again: \`node dist/cli.js eval <the ${name} eval file> --update\``;
  try {
    const lock = readLock(dir, name);
    if (lock === null) throw new Error(`no eval lock ${name} under ${dir}`);
    const record = recordOfEntry(lock.report);
    const r = decodeReport(restoredReport(record.report, {}));
    decodeMeasured(plain(r.deltas[field]));
    return {
      without: passes(r.arms.without[field]),
      with: passes(r.arms.with[field]),
      deltaLine: reportLines({ deltas: { [field]: r.deltas[field] } }).join(
        "\n",
      ),
      fired: passes(r.arms.with["fired"]),
      usage: {
        runs: record.bill.runs,
        billLine: billLine(billOfRecord(record)),
      },
    };
  } catch (e) {
    const why = e instanceof Error ? e.message.split("\n")[0] : String(e);
    throw new Error(
      `eval lock ${name} is not a measured A/B record (${why}): ${fix}`,
      {
        cause: e,
      },
    );
  }
}
