/**
 * What the landing page reads of a committed trigger-rate eval lock.
 *
 * The lock (`.testbud/eval-locks/<name>.lock.json`) is the engine's record, not
 * the site's: its report holds statistics, each with a coverage and a result.
 * This is the one place the site opens it, at build time (`gen-eval-fixture.ts`),
 * through the engine's own readers (`readLock`, `recordOfEntry`, `restoredReport`)
 * and then one Effect Schema over the restored plain data. The page imports the
 * small {@link TriggerLockView} that comes out and never a lock or a stat.
 *
 * Only the recorded shape reads (`report.kind: "recorded"`, the lock version the engine reads). A
 * lock an older testbud recorded, or a trigger-rate report whose rate is not
 * measured, is refused with the command that records it again: the page never
 * prints a number a lock did not measure.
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

const MEASURED_RATE = Schema.Struct({
  state: Schema.Literal("measured"),
  value: Schema.Struct({
    rate: Schema.Number,
    k: Schema.Number,
    n: Schema.Number,
  }),
});

/** A recorded trigger-rate report as `toJSON` of its restored statistics writes it. */
const TRIGGER_REPORT = Schema.Struct({
  rate: MEASURED_RATE,
  perPrompt: Schema.Array(
    Schema.Struct({ label: Schema.String, value: MEASURED_RATE }),
  ),
  competitors: Schema.Array(Schema.String),
  namespace: Schema.String,
});
const decodeReport = Schema.decodeUnknownSync(TRIGGER_REPORT);

/** What the page shows of one trigger-rate lock. */
export interface TriggerLockView {
  /** Recall over the relevant prompts, and one row per prompt. */
  readonly report: {
    readonly rate: number;
    readonly n: number;
    readonly perPrompt: readonly {
      readonly prompt: string;
      readonly fired: number;
      readonly trials: number;
      readonly rate: number;
    }[];
    /** How many other skills of the plugin were installed beside the one measured. */
    readonly competitors: number;
    readonly namespace: string;
  };
  /** The recorded bill: the cost and what it spent. */
  readonly usage: {
    readonly totalCostUsd: number;
    readonly runs: number;
    readonly totalDurationMs: number;
    /** The CLI's own line for this bill (`billLine`), as a run prints it. */
    readonly billLine: string;
  };
}

/** The lock `name` under `dir` as the page shows it; throws with the fix when it is not a readable trigger-rate lock. */
export function triggerLockView(dir: string, name: string): TriggerLockView {
  const fix = `record it again: \`node dist/cli.js eval <the ${name} eval file> --update\``;
  try {
    const lock = readLock(dir, name);
    if (lock === null) throw new Error(`no eval lock ${name} under ${dir}`);
    const record = recordOfEntry(lock.report);
    // A recorded statistic is a handle that never shows its value; `toJSON` is its plain form.
    const plain: unknown = JSON.parse(
      JSON.stringify(restoredReport(record.report, {})),
    );
    const r = decodeReport(plain);
    return {
      report: {
        rate: r.rate.value.rate,
        n: r.rate.value.n,
        perPrompt: r.perPrompt.map((p) => ({
          prompt: p.label,
          fired: p.value.value.k,
          trials: p.value.value.n,
          rate: p.value.value.rate,
        })),
        competitors: r.competitors.length,
        namespace: r.namespace,
      },
      usage: {
        totalCostUsd: record.bill.totalCostUsd,
        runs: record.bill.runs,
        totalDurationMs: record.bill.totalDurationMs,
        billLine: billLine(billOfRecord(record)),
      },
    };
  } catch (e) {
    const why = e instanceof Error ? e.message.split("\n")[0] : String(e);
    throw new Error(
      `eval lock ${name} is not a measured trigger-rate record (${why}): ${fix}`,
      { cause: e },
    );
  }
}
