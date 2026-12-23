/**
 * `testbud eval` on ONE eval file: the program `src/eval-program.ts` calls
 * {@link main}, which imports the file, reads the evals it holds
 * (`./eval-file.ts`) and runs each, or the ones the command picked.
 *
 * Several evals run one after another in the file's own process, each through
 * the same {@link runDefinition} a lone eval goes through, under its own label
 * and its own lock. One that fails, or whose evidence is lost, stops none of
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
import { withLockTracking, type LockTracking } from "./core/eval-tracked.js";
import {
  evalFileOf,
  type AnyEval,
  type DeclaredEval,
  type EvalFile,
} from "./eval-file.js";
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
  type EvalOutcome,
} from "./eval-outcome.js";
import type { EvalProcess } from "./eval-process.js";
import { runDefinition, type RunDefinitionOptions } from "./eval-run.js";

/** What the program hands a file's run besides what each eval's run needs. */
export interface EvalFileOptions extends Omit<
  RunDefinitionOptions,
  "label" | "proc" | "lockFile"
> {
  /** The keys the command picked, or undefined for the whole file. */
  readonly picks?: readonly string[];
  /**
   * The lock's view of the machine for this file: what its code reads. Called
   * once, after the file is imported; what it returns is called before each
   * eval, with its key when it has one.
   */
  readonly tracking: (file: string) => (key?: string) => LockTracking;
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

/** One eval to run: its key when it has one, and the description, or whatever the file exports in its place. */
interface Chosen {
  readonly key?: string;
  readonly def: AnyEval | undefined;
}

/** The evals a command runs of a file, or why none can be. */
type Choice =
  | { readonly kind: "evals"; readonly evals: readonly Chosen[] }
  | { readonly kind: "refused"; readonly why: string };

/** The evals of `held` that `picks` name: every one without picks. Pure. */
export function chosenOf(
  held: EvalFile,
  picks: readonly string[] | undefined,
): Choice {
  switch (held.kind) {
    case "refused":
      return held;
    case "none":
      return { kind: "evals", evals: [{ def: undefined }] };
    case "lone":
      return picks === undefined
        ? { kind: "evals", evals: [{ def: held.def }] }
        : {
            kind: "refused",
            why: `the file holds one eval, with no name: run it without \`${KEY_MARK}${picks[0] ?? ""}\``,
          };
    case "named":
      return pickedOf(held.evals, picks);
  }
}

function pickedOf(
  evals: readonly { readonly key: string; readonly def: AnyEval }[],
  picks: readonly string[] | undefined,
): Choice {
  if (picks === undefined) return { kind: "evals", evals };
  const missing = picks.find((p) => !evals.some((e) => e.key === p));
  return missing === undefined
    ? { kind: "evals", evals: evals.filter((e) => picks.includes(e.key)) }
    : {
        kind: "refused",
        why: `the file has no eval "${missing}": it has ${evals.map((e) => e.key).join(", ")}`,
      };
}

/** How one eval of a file ended. */
export interface EvalEnd {
  readonly label: string;
  readonly outcome: EvalOutcome;
}

/** How a file ended: its exit code, and what it reports when it judged no claim. */
export interface FileEnd {
  readonly code: number;
  readonly end?: RunEnd;
}

const SKIP = 77;

/** The exit code of a file whose evals exited with `codes`: a failure, then an unjudged claim, then a pass, then a skip. */
function worstOf(codes: readonly number[]): number {
  const failed = codes.find(
    (c) => ![0, INCOMPLETE_EXIT_CODE, SKIP].includes(c),
  );
  if (failed !== undefined) return failed;
  return [INCOMPLETE_EXIT_CODE, 0].find((c) => codes.includes(c)) ?? SKIP;
}

/**
 * How a file ends when its evals ended as `outcomes`. A false claim outranks
 * lost evidence, which outranks a pass, so no eval hides a worse one; a file is
 * skipped only when every eval was, and reads as ungated only when every eval
 * that ran declared no `assert`. Pure.
 */
export function fileEnd(outcomes: readonly EvalOutcome[]): FileEnd {
  const code = worstOf(outcomes.map(exitCodeOf));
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
        `\n${String(ends.length)} evals:`,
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

/** The lock a named eval keeps, in place of the file's own. */
function lockOf(
  { lockName }: EvalFileOptions,
  key: string | undefined,
): Pick<RunDefinitionOptions, "lockName" | "lockFile"> {
  if (lockName === undefined || key === undefined) return {};
  const { name, file } = namedLockId(lockName, key);
  return { lockName: name, lockFile: file };
}

/** Run one eval of a file, under its own label, lock and view of what its code reads. */
async function runOne(
  { key, def }: Chosen,
  { file, o, proc }: FileRun,
  tracking: LockTracking,
): Promise<EvalEnd> {
  const label = labelOf(file, key);
  const outcome = await withLockTracking(tracking, () =>
    runDefinition(def, { ...o, ...lockOf(o, key), proc, label }),
  );
  return { label, outcome };
}

/** Run the evals in order, each to its end, whatever the one before it did. */
async function runEach(
  evals: readonly Chosen[],
  run: FileRun,
): Promise<readonly EvalEnd[]> {
  const trackingOf = run.o.tracking(run.file);
  const announce = (key: string | undefined): void => {
    if (evals.length > 1) run.o.print.say(`\n▶ ${labelOf(run.file, key)}`);
  };
  return evals.reduce<Promise<readonly EvalEnd[]>>(async (before, one) => {
    const ends = await before;
    announce(one.key);
    return [...ends, await runOne(one, run, trackingOf(one.key))];
  }, Promise.resolve([]));
}

/** What `held` holds, as its locks see it; undefined for a file that holds no eval. */
function evalsNow(held: EvalFile): EvalsNow | undefined {
  if (held.kind === "lone") return { kind: "lone" };
  return held.kind === "named"
    ? { kind: "named", keys: held.evals.map((e) => e.key) }
    : undefined;
}

/** Warn about each lock of the file that no eval in it claims. */
function warnOrphans(held: EvalFile, { o, proc }: FileRun): void {
  const now = evalsNow(held);
  if (proc.lockMode === "off" || now === undefined || o.lockName === undefined)
    return;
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
