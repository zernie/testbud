/**
 * The selection matrix through the eval lock (testbud#1239). A declared
 * `measureSelectionMatrix` used to run whatever the lock mode: `testbud eval
 * --check` started the harness in CI, where nothing may spend a run. It now
 * goes through the same lock as the other two measurements: `--update`
 * records the report, `--check` replays it or fails stale, and only the
 * measurement passed in ever starts a run.
 *
 * Its spec has no `name`, so the lock is keyed by the eval FILE that declares
 * it (`evalLockName` in `./eval-run.ts`); run any other way, it has no lock.
 */
import { posix, relative, resolve, sep } from "node:path";

import type { EvalHost } from "./core/eval-host.js";
import type { ViewOf } from "./core/file-view.js";
import type { EvalLockOptions } from "./eval-lock.js";
import { resolveLock, withEvalLock } from "./eval-lock-run.js";
import type { EvalContext } from "./eval-process.js";
import { erroredInReport } from "./core/eval-report-failures.js";
import { servedIn } from "./core/served-tally.js";
import type { SelectionMatrixSpec } from "./eval-define.js";
import { SELECTION_MATRIX_LOCK_SPEC } from "./eval-spec-lock.js";
import { dirsOnlyIO } from "./core/spec-field.js";
import { hashDir } from "./dir-hash.js";
import {
  measureSelectionMatrix,
  type SelectionReport,
} from "./scan-behavioral.js";

/** What a locked selection run needs besides the spec. */
export interface SelectionLockRun extends EvalContext {
  /** The eval file's path from the working folder ({@link evalLockName}); none outside `testbud eval`. */
  readonly lockName: string | undefined;
  /** How the plugin directory is read: the same view the measurement scans. */
  readonly viewOf: ViewOf;
  /** The machine's sandbox port, for the measurement. */
  readonly host?: EvalHost;
  /** The measurement; called only when the lock does not replay. `measureSelectionMatrix` by default. */
  readonly measure?: (
    view: ReturnType<ViewOf>,
    opts: Omit<SelectionMatrixSpec, "pluginDir">,
  ) => Promise<SelectionReport>;
  /** Overrides the lock's mode and directory (tests); else the environment's. */
  readonly lock?: EvalLockOptions;
}

/**
 * The lock key of an eval file: its path from the working folder, `/`-separated,
 * so the same file keys the same lock on every machine. Pure.
 */
export function evalLockName(cwd: string, file: string): string {
  return relative(cwd, resolve(cwd, file)).split(sep).join(posix.sep);
}

const UNNAMED =
  "testbud eval --check: a selection matrix is locked by the eval file " +
  "that declares it; run it as `testbud eval <file> --check`.";

/**
 * What `--check` adds when a selection matrix has no lock: before the lock
 * covered it, `--check` ran it live, so an eval that passed then has none.
 */
const migrateHint = (name: string | undefined): string | undefined =>
  name === undefined
    ? undefined
    : `A selection matrix is replayed from a committed lock like every other eval ` +
      `(it used to run live under --check, so one that passed then has no lock): ` +
      `run \`testbud eval ${name} --update\` once and commit the lock it writes.`;

/** Why a report is not a measurement, so `--update` writes no lock for it. */
const unmeasured = (report: SelectionReport): string | undefined =>
  report.available
    ? erroredInReport(report)
    : `the harness could not run here (${report.note ?? "unavailable"}), so nothing was measured.`;

/** The matrix spec as the lock hashes it: a plugin dir by its contents. */
const lockedSpec = (spec: SelectionMatrixSpec, run: SelectionLockRun) => ({
  field: SELECTION_MATRIX_LOCK_SPEC,
  value: spec,
  io: dirsOnlyIO((dir) => hashDir(run.viewOf(dir).root), "a selection matrix"),
});

/** The matrix, measured where `run` places it: the default measurement. */
const matrixOn =
  (run: SelectionLockRun): NonNullable<SelectionLockRun["measure"]> =>
  (view, o) =>
    measureSelectionMatrix(view, { ...o, host: run.host, proc: run.proc });

/** A selection matrix measured, replayed or refused by the eval lock. */
export async function measureSelectionMatrixLocked(
  spec: SelectionMatrixSpec,
  run: SelectionLockRun,
): Promise<SelectionReport> {
  const { pluginDir, ...opts } = spec;
  const measure = run.measure ?? matrixOn(run);
  return withEvalLock(
    {
      name: run.lockName,
      unnamed: UNNAMED,
      // Everything is in the spec hash; the view names the measurement.
      inputs: { measurement: "measureSelectionMatrix" },
      spec: lockedSpec(spec, run),
      model: spec.model ?? "sonnet",
      effort: spec.effort,
      lock: resolveLock(run.lock, run.proc),
      refuse: unmeasured,
      served: servedIn,
      missing: migrateHint(run.lockName),
      notify: run.notify,
    },
    () => measure(run.viewOf(pluginDir), opts),
  );
}
