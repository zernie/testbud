/**
 * `testbud eval` on ONE eval file: the program `src/eval-program.ts` calls
 * {@link main}, which imports the file, reads the evals it holds
 * (`./eval-file.ts`) and runs each, or the ones the command picked.
 *
 * Several evals run one after another in the file's own process, each through
 * the same step a lone eval goes through ({@link runEval}), under its own label
 * and its own lock; an eval with `targets` runs once per target the same way
 * (`./eval-targets.ts`). One that fails, or whose evidence is lost, stops none of
 * the others and is never hidden by them: the exit code is the worst of theirs
 * ({@link fileEnd}), and a summary names how each one ended.
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

import { recordEnd, type RunEnd } from "./check-count.js";
import {
  withEvalLoad,
  withTestbudRunner,
  type CallSite,
} from "./core/eval-load-phase.js";
import {
  withLockTracking,
  type LockTracking,
  type TrackedEval,
} from "./core/eval-tracked.js";
import { evalFileOf, type DeclaredEval, type EvalFile } from "./eval-file.js";
import {
  KEY_MARK,
  namedLockId,
  orphansOfFile,
  type EvalsNow,
} from "./eval-lock-files.js";
import { storedLocks } from "./eval-lock.js";
import { lockDirOf } from "./eval-lock-run.js";
import { loadRefusal } from "./eval-migration.js";
import { lockWarning, logLine } from "./eval-notices.js";
import {
  exitCodeOf,
  INCOMPLETE_EXIT_CODE,
  worstExitOf,
  type EvalOutcome,
} from "./eval-outcome.js";
import type { EvalProcess } from "./eval-process.js";
import { chosenOf, type Chosen } from "./eval-chosen.js";
import type { EvalPick } from "./eval-pick.js";
import { runEval, targetNames, type EvalRunOptions } from "./eval-targets.js";

/** What the program hands a file's run besides what each eval's run needs. */
export interface EvalFileOptions extends Omit<
  EvalRunOptions,
  "label" | "proc" | "lockFile" | "only"
> {
  /** What the command picked, or undefined for the whole file. */
  readonly picks?: readonly EvalPick[];
  /**
   * The lock's view of the machine for this file: what its code reads. Called
   * once, after the file is imported; what it returns is called before each
   * eval, and its answer serves every target of that eval.
   */
  readonly tracking: (file: string) => (of: TrackedEval) => LockTracking;
  /** Whether the running call was made from `file`'s own code. */
  readonly calledFrom: (file: string) => CallSite | undefined;
  /**
   * Read the process the run starts from. Called once, AFTER the file is
   * imported: an eval file may set its environment or working directory at
   * import time (`import "dotenv/config"`), and the lock mode and the epoch
   * must see what it set.
   */
  readonly readProcess: () => EvalProcess;
}

/** The evals each file's import built in the file itself, by the options of its run. */
const DECLARED = new WeakMap<EvalFileOptions, readonly DeclaredEval[]>();

/** Import `file` in the load phase, where no model may be spawned, noting each eval its own code builds. */
const importNoting = (file: string, o: EvalFileOptions): Promise<unknown> =>
  withEvalLoad(
    () => import(pathToFileURL(resolve(file)).href),
    (def) => {
      const at = o.calledFrom(file);
      if (at !== undefined)
        DECLARED.set(o, [...(DECLARED.get(o) ?? []), { def, ...at }]);
    },
  );

/**
 * What `file` holds. Only a file written for an earlier testbud is refused
 * here; every other error of the import is the file's own, and is thrown as
 * Node raised it.
 */
async function load(file: string, o: EvalFileOptions): Promise<EvalFile> {
  try {
    return evalFileOf(await importNoting(file, o), DECLARED.get(o));
  } catch (err) {
    const why = loadRefusal(err);
    if (why === undefined) throw err;
    return { kind: "refused", why };
  }
}

/** How one eval of a file, or one target of it, ended. */
export interface EvalEnd {
  readonly label: string;
  readonly outcome: EvalOutcome;
}

/** How a file ended: its exit code, and what it reports when it judged no claim. */
export interface FileEnd {
  readonly code: number;
  readonly end?: RunEnd;
}

/**
 * How a file ends when its evals ended as `outcomes`. A false claim outranks
 * lost evidence, which outranks a pass, so no eval hides a worse one; a file is
 * skipped only when every eval was, and reads as ungated only when every eval
 * that ran declared no `assert`. Pure.
 */
export function fileEnd(outcomes: readonly EvalOutcome[]): FileEnd {
  const code = worstExitOf(outcomes);
  const kinds = outcomes.map((o) => o.kind).filter((k) => k !== "skipped");
  if (code === INCOMPLETE_EXIT_CODE)
    return {
      code,
      end: kinds.includes("incomplete") ? "incomplete" : "inconclusive",
    };
  const ungated = code === 0 && kinds.every((k) => k === "measured");
  return ungated ? { code, end: "measured" } : { code };
}

/** How an ending reads in the summary. */
const ENDING: Readonly<Record<EvalOutcome["kind"], string>> = {
  passed: "✓ passed",
  measured: "✓ measured, no `assert` to fail it",
  failed: "✗ failed",
  incomplete: "✗ incomplete, no claim judged",
  inconclusive: "✗ inconclusive, no claim judged",
  skipped: "⊘ SKIPPED",
  refused: "✗ refused",
  "~future": "ended",
};

/** The lines that say how each eval of a file ended; none for a file that ran one. Pure. */
export function summaryLines(ends: readonly EvalEnd[]): readonly string[] {
  return ends.length < 2
    ? []
    : [
        `\n${String(ends.length)} results:`,
        ...ends.map((e) => `  ${ENDING[e.outcome.kind]}: ${e.label}`),
      ];
}

/** One file's run: the file, the program's options, and the process as the file left it. */
interface FileRun {
  readonly file: string;
  readonly o: EvalFileOptions;
  readonly proc: EvalProcess;
}

const labelOf = (file: string, key: string | undefined): string =>
  key === undefined ? file : `${file}${KEY_MARK}${key}`;

type LockWords = Readonly<Record<"lockName" | "lockFile", string>>;

/** The lock a named eval keeps, in place of the file's own. */
function lockOf(
  { lockName }: EvalFileOptions,
  key: string | undefined,
): Partial<LockWords> {
  if (lockName === undefined || key === undefined) return {};
  const { name, file } = namedLockId(lockName, key);
  return { lockName: name, lockFile: file };
}

/** Run one eval of a file, under its own label, lock and view of what its code reads: how it ended, on each target it has. */
async function runOne(
  { key, def, only }: Chosen,
  { file, o, proc }: FileRun,
  tracking: LockTracking,
): Promise<readonly EvalEnd[]> {
  const label = labelOf(file, key);
  const picked = only === undefined ? {} : { only };
  const ended = await withLockTracking(tracking, () =>
    runEval(def, { ...o, ...lockOf(o, key), ...picked, proc, label }),
  );
  return ended.kind === "one"
    ? [{ label, outcome: ended.outcome }]
    : ended.ends.map(({ name, outcome }) => ({
        label: labelOf(label, name),
        outcome,
      }));
}

/** What the lock tracks of the eval `one`. */
const trackedAs = ({ key, def }: Chosen): TrackedEval => ({
  ...(key === undefined ? {} : { key }),
  onTargets: targetNames(def).length > 0,
});

/** Run the evals in order, each to its end, whatever the one before it did. */
async function runEach(
  evals: readonly Chosen[],
  run: FileRun,
): Promise<readonly EvalEnd[]> {
  const trackingOf = run.o.tracking(run.file);
  // An eval with targets heads each target's own lines instead.
  const announce = ({ key, def }: Chosen): void => {
    if (evals.length > 1 && targetNames(def).length === 0)
      run.o.print.say(`\n▶ ${labelOf(run.file, key)}`);
  };
  return evals.reduce<Promise<readonly EvalEnd[]>>(async (before, one) => {
    const ends = await before;
    announce(one);
    const tracking = trackingOf(trackedAs(one));
    return [...ends, ...(await runOne(one, run, tracking))];
  }, Promise.resolve([]));
}

/** What the file named `lockName` holds, as its locks see it; undefined for a file that holds no eval. */
function evalsNow(held: EvalFile, lockName: string): EvalsNow | undefined {
  if (held.kind === "lone")
    return {
      kind: "lone",
      name: held.def.name ?? lockName,
      targets: targetNames(held.def),
    };
  return held.kind === "named"
    ? {
        kind: "named",
        evals: Object.fromEntries(
          held.evals.map((e) => [e.key, targetNames(e.def)]),
        ),
      }
    : undefined;
}

/** Warn about each lock of the file that no eval in it claims. */
function warnOrphans(held: EvalFile, { o, proc }: FileRun): void {
  if (proc.lockMode === "off" || o.lockName === undefined) return;
  const now = evalsNow(held, o.lockName);
  if (now === undefined) return;
  orphansOfFile(storedLocks(lockDirOf(undefined, proc)), o.lockName, now)
    .map(lockWarning)
    .forEach(o.print.notify);
}

/** Say why the file runs nothing, and the code it exits with. */
function refuse(why: string, { file, o }: Pick<FileRun, "file" | "o">): number {
  const message = `✗ ${file}: ${why}`;
  o.print.notify(logLine(message));
  return exitCodeOf({ kind: "refused", message });
}

/**
 * What `testbud eval` does with one file: import it inside the runner (its
 * module body in the load phase, where no model may be spawned), run the evals
 * it holds, and answer with the exit code. The program root,
 * `src/eval-program.ts`, reads `argv` and the environment and exits with it.
 *
 * How the file ended without a judged claim is reported beside the code, which
 * says neither that nothing was gated nor why nothing was decided. Only the
 * file's own run reports it, never a `paid_runEval` inside a script, whose end
 * is that script's.
 */
export async function main(file: string, o: EvalFileOptions): Promise<number> {
  return withTestbudRunner("eval-cli", async () => {
    const held = await load(file, o);
    const choice = chosenOf(held, o.picks);
    if (choice.kind === "refused") return refuse(choice.why, { file, o });
    const run = { file, o, proc: o.readProcess() };
    const ends = await runEach(choice.evals, run);
    warnOrphans(held, run);
    summaryLines(ends).forEach(o.print.say);
    const { code, end } = fileEnd(ends.map((e) => e.outcome));
    if (end !== undefined) recordEnd(end);
    return code;
  });
}
