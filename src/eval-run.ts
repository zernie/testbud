/**
 * The ONE place an eval description runs. `testbud eval` reaches it through a
 * file's own run (`./eval-file-run.ts`), the programmatic door
 * `paid_runEval(definition)` calls it directly. Both go through the same
 * function, so the two cannot disagree about a broken trial (testbud#416).
 *
 * ## What a run does, in order
 *
 *   1. the file's run only: enters the runner and imports the file in its LOAD
 *      PHASE, so a top-level runner call in the file throws with a migration
 *      message instead of quietly billing (`core/eval-load-phase.ts`), and a
 *      file written for an earlier testbud is refused in one line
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
import type { EvalHost } from "./core/eval-host.js";
import { isEvalDefinition } from "./eval-define.js";
import { notADescriptionMessage, refusalText } from "./eval-entry.js";
import { unreadKeyWhy } from "./eval-migration.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import type { KitEnv } from "./core/eval-kit/engine.js";
import type { NamedTarget } from "./core/eval-kit/targets.js";
import type { KitRunMachine } from "./eval-kit-live.js";
import { isKitForm, runKitForm } from "./eval-kit-run.js";
import { errorText } from "./eval-outcome.js";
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
  /** The lock's file under the lock directory, where it is not the slug of its name: one of several evals in a file. */
  readonly lockFile?: string;
  /** The harness the eval runs on; without it the run is refused. */
  readonly adapter?: HarnessAdapter;
  /** The machine the runs lay their trees out on; without it the run is refused. */
  readonly machine?: KitRunMachine;
  /** Where the run's lines and notices go: the terminal, from the root. */
  readonly print: Printer;
  /** The process the run starts from, as the root read it. */
  readonly proc: EvalProcess;
  /** The one of the eval's targets this run is for (`./eval-targets.ts`). */
  readonly target?: NamedTarget;
  /** Asked before the first run of a ready plan; see `KitEnv.gate`. */
  readonly gate?: NonNullable<KitEnv["gate"]>;
}

/**
 * Run one eval DESCRIPTION — the value an eval file default-exports — and say
 * how it ended. THE ONE place an eval runs: `testbud eval` (through a file's run)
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
