/**
 * `testbud eval` on a six-concept description (`cases`, `task`, `score`,
 * `report`): the engine (`src/core/eval-kit/`) plans, runs and gates it on the
 * harness's live run port (`./eval-kit-live.ts`), and this maps how it ended
 * to a run's outcome and the lines it prints. A claim that is false (`failed`,
 * exit 1) and one nothing could judge (`incomplete` or `inconclusive`, exit 3)
 * both fail the run, and stay apart so CI can tell them apart.
 *
 * Whatever started runs prints what they left, in ONE place ({@link runLines}
 * over the outcome's `run`): the bill, then a line per record of statistics.
 */
import * as R from "remeda";
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalHost } from "./core/eval-host.js";
import type { UsageSummary } from "./core/eval-kit/bill.js";
import { isKitDef, type EvalDef } from "./core/eval-kit/def.js";
import {
  runKitEval,
  type KitEnv,
  type KitOutcome,
  type RunFacts,
} from "./core/eval-kit/engine.js";
import { reportLines } from "./core/eval-kit/report-lines.js";
import { evalModel } from "./core/eval-kit/resolve.js";
import type { RunDefaults } from "./core/live-driver.js";
import type { KitRunMachine } from "./eval-kit-live.js";
import { kitRun, type KitRun } from "./eval-kit-adapter.js";
import { defaultJudge } from "./eval-kit-judge.js";
import { kitLock, type KitLockKey } from "./eval-kit-lock.js";
import { servedLedger, type ServedLedger } from "./core/served-model.js";
import type { EvalOutcome } from "./eval-outcome.js";
import { meteredText, type Billing } from "./eval-cost.js";
import { recordCheck } from "./check-count.js";
import type { EvalContext } from "./eval-process.js";
import { driverCaveat } from "./eval-notices.js";

/**
 * Whether `x` is written in the six-concept form. The engine parses it at its
 * own boundary (`parseDef`), so this only picks the door.
 */
export const isKitForm = (
  x: unknown,
): x is EvalDef<unknown, unknown, unknown> => isKitDef(x);

/**
 * Where a six-concept eval runs, and what the command line changed. Its
 * {@link EvalContext} carries the lock's notices, so a kit run's lock note
 * keeps its annotation.
 */
export interface KitWiring extends EvalContext {
  /** The harness the runs drive; without it the eval is refused. */
  readonly adapter?: HarnessAdapter;
  /** Why there is no `adapter`, when the caller knows: said in the refusal. */
  readonly unchosen?: string;
  readonly host: EvalHost | undefined;
  /** Where each run's tree is laid out; without it the eval is refused. */
  readonly machine?: KitRunMachine;
  /** `--trials`: replaces the description's `trials`. */
  readonly trials?: number;
  /** Names the eval in a failure. */
  readonly label: string;
  /** The eval lock's key when the eval has no `name`: its file's path. */
  readonly lockName?: string;
  /** The lock's file under the lock directory, when the name's slug is not it. */
  readonly lockFile?: string;
  /** The one of the eval's targets this run is for. */
  readonly target?: NonNullable<KitEnv["target"]>;
  /** Asked before the first run of a ready plan; see `KitEnv.gate`. */
  readonly gate?: NonNullable<KitEnv["gate"]>;
}

/**
 * How the run ended, the lines it prints to stdout before its verdict, and the
 * checks it made: each claim its gate judged, so the runner's summary tells a
 * gated pass from a file that checked nothing.
 */
export interface KitVerdict {
  readonly outcome: EvalOutcome;
  readonly lines: readonly string[];
  readonly checks: number;
  /** What it prints to stderr: a cap it could not hold, runs whose context went unchecked. */
  readonly warnings: readonly string[];
}

const UNWIRED =
  "no harness is wired to run a cases/task/score/report eval here: run it with testbud eval";

/** Run `def` on `w.adapter`'s harness. */
export async function runKitForm(
  def: EvalDef<unknown, unknown, unknown>,
  w: KitWiring,
): Promise<KitVerdict> {
  if (w.adapter === undefined || w.machine === undefined)
    return kitVerdict({ kind: "refused", why: w.unchosen ?? UNWIRED }, w.label);
  const served = servedLedger();
  const run = await kitRun(w.adapter, def, {
    host: w.host,
    machine: w.machine,
    served,
    proc: w.proc,
  });
  const lock = lockFor(def, w, { adapter: w.adapter, served, run });
  const outcome = await runKitEval(
    w.trials === undefined ? def : { ...def, trials: w.trials },
    { ...R.pick(run, ["port", "io"]), lock, ...R.pick(w, ["target", "gate"]) },
  );
  // Above the report: a number whose firing was inferred never prints bare.
  caveatsTo(w.notify, w.adapter.name, run.caveats());
  const verdict = kitVerdict(outcome, w.label);
  // Each claim the gate judged is a check the file made.
  recordCheck(verdict.checks);
  return { ...verdict, warnings: warningsOf(w, { def, outcome, run }) };
}

/** Each caveat of `harness`'s runs, said once. */
const caveatsTo = (
  notify: KitWiring["notify"],
  harness: string,
  caveats: readonly string[],
): void => {
  caveats.forEach((c) => {
    notify(driverCaveat(harness, c));
  });
};

/** What a kit run prints to stderr: its real HOME, a metered key, a cap it could not hold, then the context note. */
const warningsOf = (
  w: KitWiring,
  {
    def,
    outcome,
    run,
  }: {
    readonly def: EvalDef<unknown, unknown, unknown>;
    readonly outcome: KitOutcome<unknown>;
    readonly run: KitRun;
  },
): readonly string[] => [
  ...inheritNote(def, outcome),
  ...meteredWarning(w.proc.billing, w.adapter?.runtime?.runEnv?.keep, outcome),
  ...budgetWarning(def.maxCostUsd, outcome),
  ...run.context.notes(),
];

/**
 * The lock of `def`'s run on `at.adapter`'s harness: the model the eval names there,
 * the context check its runs ran under, and which model served them.
 */
const lockFor = (
  def: EvalDef<unknown, unknown, unknown>,
  w: KitWiring,
  at: {
    readonly adapter: Pick<HarnessAdapter, "name" | "runtime">;
    readonly served: ServedLedger;
    readonly run: KitRun;
  },
) =>
  kitLock(
    {
      def,
      name: def.name ?? w.lockName,
      ...(w.lockFile === undefined ? {} : { file: w.lockFile }),
      harness: at.adapter.name,
      runtime: at.adapter.runtime,
      ...judgesOf(at.adapter.name, at.run),
      model: lockModel(def, at.run.port.defaults),
      served: at.served.tally,
      ...R.pick(at.run, ["contextCheck", "context"]),
      machine: w.machine,
    },
    w,
  );

/** What the lock keeps of judging on `harness`: the judge there, and the ones that graded. */
const judgesOf = (
  harness: string,
  { port, judges }: Pick<KitRun, "port" | "judges">,
): Pick<KitLockKey, "judge" | "judges"> => ({
  judge: defaultJudge(harness, port.defaults),
  judges,
});

/**
 * The model the eval itself names, as resolved on this harness: none where
 * the harness picks its own, so the lock never claims one. Pure.
 */
const lockModel = (
  def: EvalDef<unknown, unknown, unknown>,
  defaults: RunDefaults,
): string | undefined => evalModel(def, defaults);

/**
 * What this process spent: the bill of the runs `outcome` started. None when
 * it started none, a replay included: its bill is the recorded one. Pure.
 */
const spentHere = (outcome: KitOutcome<unknown>): UsageSummary | undefined =>
  "run" in outcome && outcome.run.replayed !== true
    ? outcome.run.bill
    : undefined;

/**
 * The line that says `maxCostUsd` did not count a run whose harness reported
 * no cost: the cap holds only over what was reported. None for a replay. Pure.
 */
export function budgetWarning(
  maxCostUsd: number | undefined,
  outcome: KitOutcome<unknown>,
): readonly string[] {
  const n = spentHere(outcome)?.costUnreportedRuns ?? 0;
  if (maxCostUsd === undefined || n === 0) return [];
  return [
    `⚠ maxCostUsd ${String(maxCostUsd)}: ${String(n)} run(s) reported no cost, so the cap did not count them and the spend may be above it`,
  ];
}

/**
 * The note that the runs used the author's real HOME and environment, and the
 * reason the eval gives: such a number measures one machine. None for a
 * replay, which started no run. Pure.
 */
export function inheritNote(
  { env }: Pick<EvalDef<unknown, unknown, unknown>, "env">,
  outcome: KitOutcome<unknown>,
): readonly string[] {
  if (env?.kind !== "local" || env.inherit !== "all") return [];
  if (spentHere(outcome) === undefined) return [];
  return [`  env: inherited your HOME and environment — ${env.reason}`];
}

/**
 * The warning that the runs were paid per token: the environment holds a
 * metered key and the harness passes it to its runs (its
 * `runEnv.keep`). None for a replay, which started no run. Pure.
 */
export function meteredWarning(
  billing: Billing,
  keep: readonly string[] = [],
  outcome: KitOutcome<unknown>,
): readonly string[] {
  const { keyVar } = billing;
  if (keyVar === null || !keep.includes(keyVar)) return [];
  const bill = spentHere(outcome);
  if (bill === undefined) return [];
  const { runs, costUnreportedRuns, totalCostUsd, judgeCostUsd } = bill;
  const known = costUnreportedRuns < runs || judgeCostUsd !== undefined;
  return [
    meteredText(keyVar, known ? totalCostUsd + (judgeCostUsd ?? 0) : undefined),
  ];
}

const UNGATED = "ungated: this eval declares no assert, so nothing failed it";

/**
 * How the engine's outcome reads as a run's. Every outcome that has a `run`
 * prints it here, whatever its kind. Pure.
 */
export function kitVerdict(
  outcome: KitOutcome<unknown>,
  label: string,
): KitVerdict {
  const checks =
    outcome.kind === "passed" || outcome.kind === "failed" ? outcome.claims : 0;
  const ran = "run" in outcome ? runLines(outcome.run) : [];
  return {
    outcome: endOf(outcome, label),
    lines: [...ran, ...ownLines(outcome)],
    checks,
    warnings: [],
  };
}

/** What a kind says besides its run and its message. */
const ownLines = (outcome: KitOutcome<unknown>): readonly string[] => {
  if (outcome.kind === "skipped") return [`SKIPPED: ${outcome.why}`];
  return outcome.kind === "measured" ? [UNGATED] : [];
};

/** The engine's ending as the public one. */
function endOf(outcome: KitOutcome<unknown>, label: string): EvalOutcome {
  switch (outcome.kind) {
    case "skipped":
      return { kind: "skipped", reason: outcome.why };
    case "refused":
      return { kind: "refused", message: `✗ ${label}: ${outcome.why}` };
    case "incomplete":
    case "inconclusive":
      return {
        kind: outcome.kind,
        message: `✗ ${label}: ${outcome.kind}, not a failed claim: ${outcome.why}`,
        report: outcome.run.report,
      };
    case "failed":
      return {
        kind: "failed",
        code: 1,
        message: `✗ ${label}: ${outcome.why}`,
        report: outcome.run.report,
      };
    case "measured":
    case "passed":
      return { kind: outcome.kind, report: outcome.run.report };
  }
}

const REPLAYED = "replayed from the eval lock: no run started";

/** What the runs left: what they spent, or that the eval lock answered and nothing ran, then the report's scores. */
const runLines = (run: RunFacts<unknown>): readonly string[] => [
  run.replayed === true ? REPLAYED : billLine(run.bill),
  ...reportLines(run.report),
];

const usd = (cost: number): string => `$${cost.toFixed(4)}`;

/** What no run reported a cost for: the judge's part is all there is to print. */
const judgeOnly = (judge: number | undefined): string =>
  judge === undefined
    ? "cost not reported"
    : `${usd(judge)} for the judge, the runs' cost not reported`;

/** What an eval cost, its runs and its judge, naming each part that is missing. */
function costText(b: UsageSummary): string {
  const { costUnreportedRuns: silent, judgeCostUsd: judge } = b;
  if (silent === b.runs) return judgeOnly(judge);
  const notes = [
    ...(judge === undefined ? [] : [`${usd(judge)} of it the judge`]),
    ...(silent > 0 ? [`${String(silent)} run(s) reported no cost`] : []),
  ].join(", ");
  const total = usd(b.totalCostUsd + (judge ?? 0));
  return notes === "" ? total : `${total} (${notes})`;
}

/** What the eval spent, its judge included, as the harness reported it: never a cost it did not print. Pure. */
export function billLine(b: UsageSummary): string {
  return `${String(b.runs)} run(s) · ${costText(b)} · ${String(Math.round(b.totalDurationMs / 1000))}s`;
}
