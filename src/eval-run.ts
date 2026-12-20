/**
 * The ONE place an eval description runs. `testbud eval` spawns
 * `src/eval-program.ts`, which calls {@link main} here; the programmatic door
 * `paid_runEval(definition)` calls {@link runDefinition}. Both go through the same
 * function, so the two cannot disagree about a broken trial (testbud#416).
 *
 * ## What a run does, in order
 *
 *   1. `main` only: enters the runner and imports the file in its LOAD PHASE,
 *      so a leftover top-level runner call in a half-migrated file throws with a
 *      migration message instead of quietly billing (`core/eval-load-phase.ts`);
 *   2. reads the description — a pure function of a value, so "declares
 *      nothing" is answered before a cent is spent;
 *   3. refuses an `evalDriver` beside a measurement that cannot use it, before
 *      `skipIf`, so a file that skips here does not hide its misconfiguration;
 *   4. honours `skipIf` (exit 77, the runner's loud `SKIPPED`);
 *   5. runs the one declared measurement, overriding `trials` from
 *      `TESTBUD_TRIALS` — which is why no eval file parses env or argv;
 *   6. prints the report with the formatter that matches the measurement (and,
 *      for a `runEval` spec that names a `baseline` arm, one verdict per other arm);
 *   7. fails a run that executed ZERO trials or left a stub call unanswered,
 *      and ends `incomplete` (exit 3, no claim judged) one that missed its
 *      context, left a case trial unscored or lost a trial (`runFailure` in
 *      `./eval-entry.ts`);
 *   8. calls `assert(report)`; a throw is a failed run, a `CannotTellError`
 *      an incomplete one. With no `assert` the run ends `measured`, never
 *      `passed` (testbud#422).
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as Result from "effect/Result";

import { withEvalLoad, withTestbudRunner } from "./core/eval-load-phase.js";
import { withLockTracking, type LockTracking } from "./core/eval-tracked.js";
import type { EvalHost } from "./core/eval-host.js";
import type { ViewOf } from "./core/file-view.js";
import {
  declaredEval,
  isEvalDefinition,
  moduleDefault,
  type EvalDefinition,
  type EvalKind,
  type SelectionMatrixSpec,
} from "./eval-define.js";
import {
  checkCaseList,
  declarationProblem,
  driverMisplaced,
  notADescriptionMessage,
  refusalText,
  runFailure,
  type AnyReport,
} from "./eval-entry.js";
import {
  measureTriggerRate,
  runEval,
  type EvalSpec,
  type TriggerRateSpec,
} from "./eval.js";
import { reportText, ungatedLine } from "./eval-print.js";
import type { Paint } from "./term-render.js";
import { recordUngated } from "./check-count.js";
import { measureSelectionMatrixLocked } from "./eval-selection-lock.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import type { KitRunMachine } from "./eval-kit-live.js";
import { isKitForm, runKitForm } from "./eval-kit-run.js";
import { errorText, exitCodeOf, thrownOutcome } from "./eval-outcome.js";
import type { EvalOutcome } from "./eval-outcome.js";
import type { Printer } from "./core/notice.js";
import type { EvalProcess } from "./eval-process.js";
import { logLine } from "./eval-notices.js";

export {
  exitCodeOf,
  publicExitCodeOf,
  type EvalOutcome,
} from "./eval-outcome.js";

/** Run the one declared measurement. The only place the paid runners are called. */
async function runDeclared(
  { measures: kind, spec, def }: Ready,
  o: RunDefinitionOptions,
): Promise<AnyReport> {
  const { trials, host, proc, lockName, viewOf } = o;
  const { notify } = o.print;
  const withTrials = <T extends object>(s: T): T =>
    trials === undefined ? s : { ...s, trials };
  switch (kind) {
    case "runEval":
      return runEval(withTrials(spec as EvalSpec), { host, notify, proc });
    case "measureTriggerRate":
      return measureTriggerRate(withTrials(spec as TriggerRateSpec), {
        ...(def.evalDriver ? { evalDriver: def.evalDriver } : {}),
        host,
        notify,
        proc,
      });
    case "measureSelectionMatrix":
      // Through the eval lock, like the other two: `--check` replays or fails.
      return measureSelectionMatrixLocked(
        withTrials(spec as SelectionMatrixSpec),
        { lockName, viewOf, host, notify, proc },
      );
  }
}

/** What {@link runDefinition} needs besides the description. */
export interface RunDefinitionOptions {
  /** Names the run in every line it prints: the file, or the door. */
  readonly label: string;
  /** Overrides the description's own `trials`. */
  readonly trials: number | undefined;
  /** The machine side of `experimental_workspace` and the cases; without it those keys are refused. */
  readonly host: EvalHost | undefined;
  /** How a plugin directory is read (the selection matrix scans one): the disk view, from the root. */
  readonly viewOf: ViewOf;
  /** The message for a value that is not a description. */
  readonly notADescription?: (why: string) => string;
  /** How the report's verdicts and marks are coloured; plain when absent. */
  readonly paint?: Paint;
  /**
   * The eval lock's key for a measurement whose spec has no `name` (the
   * selection matrix): the eval file's path, from `evalLockName`.
   * Without it such a measurement has no lock, and `--check` refuses it.
   */
  readonly lockName?: string;
  /** The harness a six-concept eval runs on; without it that form is refused. */
  readonly adapter?: HarnessAdapter;
  /** The machine a six-concept eval's runs lay their trees out on; without it that form is refused. */
  readonly machine?: KitRunMachine;
  /** Where the run's lines and notices go: the terminal, from the root. */
  readonly print: Printer;
  /** The process the run starts from, as the root read it. */
  readonly proc: EvalProcess;
}

/**
 * Run one eval DESCRIPTION — the value an eval file default-exports — and say
 * how it ended. THE ONE place an eval runs: `testbud eval` (through {@link main})
 * and the programmatic door `paid_runEval(definition)` both call it, so the two
 * cannot disagree about a broken trial (testbud#416: the old direct call returned
 * a report and exited 0 where the CLI exited 1). It prints what the CLI always
 * printed; it never exits the process and never throws on a failed run.
 */
export async function runDefinition(
  exported: unknown,
  o: RunDefinitionOptions,
): Promise<EvalOutcome<unknown>> {
  try {
    return await runReady(exported, o);
  } catch (err) {
    // A spec, a workspace or a case refused before any trial: a refusal
    // names what to change, not a stack (exit 1 either way).
    const refusal = refusalText(err);
    if (refusal !== undefined) return refused(o, `✗ ${o.label}: ${refusal}`);
    // A throwing `skipIf`, a measurement that rejects (a model below
    // `minModel`, a failed start guard): a failed run, exit 1, as `testbud eval`
    // exits on it — never a rejection a caller could catch and exit 0 on.
    const message = `✗ ${o.label}: ${errorText(err)}`;
    return warned(o, { kind: "failed", code: 1, message, report: undefined });
  }
}

/** The run of a description, any throw left to {@link runDefinition}. */
async function runReady(
  exported: unknown,
  o: RunDefinitionOptions,
): Promise<EvalOutcome<unknown>> {
  if (isEvalDefinition(exported) && isKitForm(exported))
    return runKit(exported, o);
  const ready = preflight(exported, o);
  if (ready.kind !== "ready") return ready;
  const { def, measures: kind, spec } = ready;
  const report = await runDeclared(ready, o);
  o.print.say(reportText(report, spec, o.paint));
  const failure = runFailure(o.label, kind, report, spec);
  if (failure === undefined) return asserted(def, report, o);
  return warned(
    o,
    failure.kind === "incomplete" ? failure : { ...failure, report },
  );
}

/** A description that passed every check made before a cent is spent. */
interface Ready {
  readonly kind: "ready";
  readonly def: EvalDefinition;
  readonly measures: EvalKind;
  readonly spec: unknown;
}

/**
 * Everything decided before the run: is it a description, is its driver where
 * it can be used, does it skip here. A malformed declaration is reported BEFORE
 * `skipIf` runs, or a file that skips on this machine (no `claude` installed,
 * say) would hide its misconfiguration until someone ran it where it does not.
 */
function preflight(
  exported: unknown,
  o: RunDefinitionOptions,
): EvalOutcome | Ready {
  const declared = declaredEval(exported);
  // `declaredEval` already answers "not a definition"; the guard is how the
  // type learns it too, without a cast.
  if (Result.isFailure(declared) || !isEvalDefinition(exported)) {
    return notADescription(
      Result.isFailure(declared)
        ? declared.failure
        : { why: "not-a-definition" },
      o,
    );
  }
  const { kind, spec } = declared.success;
  const misplaced = misdeclared(kind, exported, spec);
  if (misplaced !== undefined) return refused(o, `✗ ${o.label}: ${misplaced}`);
  return (
    skipped(exported, o) ?? {
      kind: "ready",
      def: exported,
      measures: kind,
      spec,
    }
  );
}

/**
 * What is wrong with a well-formed description, read before `skipIf`: a
 * driver where it cannot be used, or (thrown) a malformed case list.
 */
function misdeclared(
  kind: EvalKind,
  def: EvalDefinition,
  spec: unknown,
): string | undefined {
  checkCaseList(kind, spec);
  return driverMisplaced(kind, def.evalDriver !== undefined);
}

/** The refusal for a value that is not a well-formed description. */
function notADescription(
  problem: Readonly<Parameters<typeof declarationProblem>[0]>,
  o: RunDefinitionOptions,
): EvalOutcome {
  const why = declarationProblem(problem);
  return refused(
    o,
    o.notADescription?.(why) ?? notADescriptionMessage(o.label, why),
  );
}

/** The description's `skipIf`, answered: a reason skips loudly, nothing runs on. */
function skipped(def: EvalDefinition, o: Says): EvalOutcome | undefined {
  const reason = def.skipIf?.();
  if (typeof reason !== "string" || reason === "") return undefined;
  o.print.say(`SKIPPED: ${reason}`);
  return { kind: "skipped", reason };
}

/**
 * Run the description's own `assert`; a throw ends the run as
 * `thrownOutcome` says (`failed`, or `incomplete` when it could not tell).
 * With no `assert` the run is `measured`: said under the report,
 * and told to the runner so its summary does not count it as passed
 * (testbud#422).
 */
async function asserted(
  def: EvalDefinition,
  report: AnyReport,
  o: Pick<RunDefinitionOptions, "label" | "print">,
): Promise<EvalOutcome> {
  const assert = def.assert as
    | ((r: AnyReport) => void | Promise<void>)
    | undefined;
  if (assert === undefined) {
    o.print.say(ungatedLine(report));
    recordUngated();
    return { kind: "measured", report };
  }
  try {
    await assert(report);
  } catch (err) {
    return warned(o, thrownOutcome(err, o.label, report));
  }
  return { kind: "passed", report };
}

/** Run a six-concept description on `o.adapter`'s harness. */
async function runKit(
  def: EvalDef<unknown, unknown, unknown>,
  o: RunDefinitionOptions,
): Promise<EvalOutcome<unknown>> {
  const kit = await runKitForm(def, { ...o, notify: o.print.notify });
  kit.lines.forEach(o.print.say);
  kit.warnings.map(logLine).forEach(o.print.notify);
  const end = kit.outcome;
  if (end.kind === "measured") recordUngated();
  return "message" in end ? warned(o, end) : end;
}

/** Where an ending is said: the run's printer. */
type Says = Pick<RunDefinitionOptions, "print">;

/** Say an ending's message on stderr, and end with it. */
function warned<const E extends { readonly message: string }>(
  o: Says,
  end: E,
): E {
  o.print.notify(logLine(end.message));
  return end;
}

function refused(o: Says, message: string): EvalOutcome<never> {
  return warned(o, { kind: "refused", message });
}

/**
 * What `testbud eval` does with one file: import it inside the runner (its
 * module body in the load phase, where no model may be spawned), run the
 * description it exports, and answer with the exit code. The program root,
 * `src/eval-program.ts`, reads `argv` and the environment and exits with it.
 */
export async function main(
  file: string,
  o: Omit<RunDefinitionOptions, "label" | "proc"> & {
    /** The lock's view of the machine for this file: what its code reads. */
    readonly tracking: (file: string) => LockTracking;
    /**
     * Read the process the run starts from. Called once, AFTER the file is
     * imported: an eval file may set its environment or working directory at
     * import time (`import "dotenv/config"`), and the billing line, the lock
     * mode, the epoch and the cache directory must see what it set.
     */
    readonly readProcess: () => EvalProcess;
  },
): Promise<number> {
  const { tracking, readProcess, ...run } = o;
  return withLockTracking(tracking(file), () =>
    withTestbudRunner("eval-cli", async () => {
      const mod: unknown = await withEvalLoad(
        () => import(pathToFileURL(resolve(file)).href),
      );
      return exitCodeOf(
        await runDefinition(moduleDefault(mod), {
          ...run,
          proc: readProcess(),
          label: file,
        }),
      );
    }),
  );
}
