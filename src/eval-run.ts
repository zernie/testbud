/**
 * The ONE place an eval description runs. `testbud eval` spawns
 * `src/eval-program.ts`, which calls {@link main} here; the programmatic door
 * `paid_runEval(definition)` calls {@link runDefinition}. Both go through the same
 * function, so the two cannot disagree about a broken trial (testbud#416).
 *
 * ## What a run does, in order
 *
 *   1. `main` only: enters the runner and imports the file in its LOAD PHASE,
 *      so a top-level runner call in the file throws with a migration message
 *      instead of quietly billing (`core/eval-load-phase.ts`), and a file
 *      written for an earlier testbud is refused in one line
 *      (`./eval-migration.ts`);
 *   2. reads the description — a pure function of a value, so "this is not a
 *      description" is answered before a cent is spent;
 *   3. hands it to the engine (`./eval-kit-run.ts`), which honours `skipIf`
 *      (exit 77, the runner's loud `SKIPPED`), plans, runs and gates it,
 *      overriding `trials` from `TESTBUD_TRIALS`;
 *   4. says how it ended: a FALSE claim is a failed run (exit 1), lost evidence
 *      an `incomplete` one and evidence with no answer an `inconclusive` one
 *      (exit 3). With no `assert` the run ends `measured`, never `passed`
 *      (testbud#422).
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

import { withEvalLoad, withTestbudRunner } from "./core/eval-load-phase.js";
import { withLockTracking, type LockTracking } from "./core/eval-tracked.js";
import type { EvalHost } from "./core/eval-host.js";
import { isEvalDefinition, moduleDefault } from "./eval-define.js";
import { notADescriptionMessage, refusalText } from "./eval-entry.js";
import { loadRefusal, unreadKeyWhy } from "./eval-migration.js";
import { recordEnd, runEndOf } from "./check-count.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import type { KitRunMachine } from "./eval-kit-live.js";
import { isKitForm, runKitForm } from "./eval-kit-run.js";
import { errorText, exitCodeOf } from "./eval-outcome.js";
import type { EvalOutcome } from "./eval-outcome.js";
import type { Printer } from "./core/notice.js";
import type { EvalProcess } from "./eval-process.js";
import { logLine } from "./eval-notices.js";

export { exitCodeOf, type EvalOutcome } from "./eval-outcome.js";

/** What {@link runDefinition} needs besides the description. */
export interface RunDefinitionOptions {
  /** Names the run in every line it prints: the file, or the door. */
  readonly label: string;
  /** Overrides the description's own `trials`. */
  readonly trials: number | undefined;
  /** The machine side of a placed run: the sandbox port and the container engine. */
  readonly host: EvalHost | undefined;
  /** The message for a value that is not a description. */
  readonly notADescription?: (why: string) => string;
  /**
   * The eval lock's key for a description with no `name`: the eval file's
   * path, from `evalLockName`. Without it such an eval has no lock, and
   * `--check` refuses it.
   */
  readonly lockName?: string;
  /** The harness the eval runs on; without it the run is refused. */
  readonly adapter?: HarnessAdapter;
  /** The machine the runs lay their trees out on; without it the run is refused. */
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
): Promise<EvalOutcome> {
  try {
    return await runParsed(exported, o);
  } catch (err) {
    // A spec or a workspace refused before any trial: a refusal names what
    // to change, not a stack (exit 1 either way).
    const refusal = refusalText(err);
    if (refusal !== undefined) return refused(o, `✗ ${o.label}: ${refusal}`);
    // A throwing `skipIf`, a run that rejects (a failed start guard): a failed
    // run, exit 1, as `testbud eval` exits on it — never a rejection a caller
    // could catch and exit 0 on.
    const message = `✗ ${o.label}: ${errorText(err)}`;
    return warned(o, { kind: "failed", code: 1, message, report: undefined });
  }
}

/** The run of a description, any throw left to {@link runDefinition}. */
async function runParsed(
  exported: unknown,
  o: RunDefinitionOptions,
): Promise<EvalOutcome> {
  if (!isEvalDefinition(exported))
    return notADescription("no `export default defineEval({…})` found.", o);
  // `defineEval` refused it where it was written; another installed copy of
  // the package, of an earlier version, builds it without a word.
  const unread = unreadKeyWhy(exported);
  if (unread !== undefined) return refused(o, `✗ ${o.label}: ${unread}`);
  return isKitForm(exported)
    ? runKit(exported, o)
    : notADescription(
        "`defineEval({…})` declares no measurement (it is empty).",
        o,
      );
}

/** The refusal for a value that is not a well-formed description. */
function notADescription(why: string, o: RunDefinitionOptions): EvalOutcome {
  return refused(
    o,
    o.notADescription?.(why) ?? notADescriptionMessage(o.label, why),
  );
}

/** Run a six-concept description on `o.adapter`'s harness. */
async function runKit(
  def: EvalDef<unknown, unknown, unknown>,
  o: RunDefinitionOptions,
): Promise<EvalOutcome> {
  const kit = await runKitForm(def, { ...o, notify: o.print.notify });
  kit.lines.forEach(o.print.say);
  kit.warnings.map(logLine).forEach(o.print.notify);
  const end = kit.outcome;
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

/** What importing an eval file gave: its module, or the one line that refuses it. */
type Loaded =
  | { readonly kind: "module"; readonly module: unknown }
  | { readonly kind: "refused"; readonly why: string };

/**
 * Import `file` in the load phase, where no model may be spawned. Only a file
 * written for an earlier testbud is refused here; every other error is the
 * file's own, and is thrown as Node raised it.
 */
async function load(file: string): Promise<Loaded> {
  try {
    const module: unknown = await withEvalLoad(
      () => import(pathToFileURL(resolve(file)).href),
    );
    return { kind: "module", module };
  } catch (err) {
    const why = loadRefusal(err);
    if (why === undefined) throw err;
    return { kind: "refused", why };
  }
}

/**
 * Tell `testbud eval` how the file ended when no claim was judged: its exit
 * code says neither that nothing was gated nor why nothing was decided. Only
 * the file's own run reports it, never a `paid_runEval` inside a script, whose
 * end is that script's.
 */
function reportEnd(outcome: EvalOutcome): void {
  const end = runEndOf(outcome.kind);
  if (end !== undefined) recordEnd(end);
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
     * import time (`import "dotenv/config"`), and the lock mode and the epoch
     * must see what it set.
     */
    readonly readProcess: () => EvalProcess;
  },
): Promise<number> {
  const { tracking, readProcess, ...run } = o;
  return withLockTracking(tracking(file), () =>
    withTestbudRunner("eval-cli", async () => {
      const loaded = await load(file);
      if (loaded.kind === "refused")
        return exitCodeOf(refused(run, `✗ ${file}: ${loaded.why}`));
      const outcome = await runDefinition(moduleDefault(loaded.module), {
        ...run,
        proc: readProcess(),
        label: file,
      });
      reportEnd(outcome);
      return exitCodeOf(outcome);
    }),
  );
}
