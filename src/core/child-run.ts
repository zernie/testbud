/**
 * How a child process ended, as a {@link Termination}: never a bare exit code
 * with a default, because `code ?? 0` once turned a run the timeout killed into
 * a clean exit (testbud#416, testbud#743). The spawn itself is the host's
 * (`src/host/child-run.io.ts`); this module holds the port's types and the pure
 * mappings from the facts a spawn reports.
 */
import type { Known } from "./future.js";
import type { Termination } from "./confinement.js";

/** One child process to run: the program, its argv, where, with what env, for how long. */
export interface ChildRequest {
  readonly binary: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** testbud's own deadline: past it the child is killed and the run reads `timed-out`. */
  readonly timeoutMs: number;
  /**
   * The caller no longer needs the run: on abort the child's group is killed
   * as at the deadline, and the run reads `signalled`, never `timed-out`.
   */
  readonly signal?: AbortSignal;
}

/** What one child process run came to. */
export type ChildRun =
  | {
      readonly kind: "ran";
      readonly termination: Known<Termination>;
      readonly stdout: string;
      readonly stderr: string;
    }
  /** The program never started (`ENOENT`, `EACCES`, ...): there is no exit to read. */
  | {
      readonly kind: "not-started";
      readonly binary: string;
      /** The spawn error's code, e.g. `ENOENT`. */
      readonly code: string;
      readonly message: string;
    };

/** How a child we spawned and watched closed, as Node reports it at `close`. */
export interface ChildClose {
  readonly code: number | null;
  readonly signal: string | null;
  /** The signal testbud's own timer sent; absent when the timer never fired. */
  readonly timerSignal?: string;
}

/**
 * How a child we watched ended. Its own exit code wins, always: a child that
 * exited 0 just as the timer fired (the host was busy, so `close` came late)
 * finished, and reads `exited`. `timed-out` is only a child that ended by the
 * very signal our timer sent. Pure.
 */
export function terminationOfClose(
  c: ChildClose,
  timeoutMs: number,
): Known<Termination> {
  if (c.code !== null) return { kind: "exited", code: c.code };
  if (c.signal === null)
    throw new Error(
      "the child process closed with neither an exit code nor a signal",
    );
  if (c.signal === c.timerSignal)
    return { kind: "timed-out", afterMs: timeoutMs };
  return { kind: "signalled", signal: c.signal };
}

/** What a wrapper (`spawnSync`, the sandbox) reports of a run it stopped or saw end. */
export interface ReportedEnd {
  readonly status: number | null;
  readonly signal: string | null;
  /** The wrapper's own timer stopped the run. */
  readonly timedOut?: boolean;
  /** The spawn's own error, when it reported one (`ENOENT: ...`). */
  readonly error?: string;
}

/**
 * How a run a wrapper reports ended. The wrapper's timer wins: once it stops
 * the run, its status is the wrapper's, not the command's (srt exits 0 on the
 * SIGTERM that stops it). A report with neither a status nor a signal is a
 * command that never ran, and is refused rather than read as exit 0. Pure.
 */
export function terminationOfReport(
  r: ReportedEnd,
  timeoutMs: number,
): Known<Termination> {
  if (r.timedOut === true) return { kind: "timed-out", afterMs: timeoutMs };
  if (r.status !== null) return { kind: "exited", code: r.status };
  if (r.signal !== null) return { kind: "signalled", signal: r.signal };
  throw new Error(neverRanMessage(r.error));
}

/** The refusal of a run with no status and no signal, naming the spawn error when there is one. */
function neverRanMessage(error: string | undefined): string {
  const why = error === undefined ? "no error was reported" : error;
  return `the command never ran: it has no exit status and no signal (${why})`;
}

/**
 * What a spawn error's code says about the run it was for: whether every run
 * would meet it, only the runs of the same request, or only this one.
 *
 * - `unrunnable`: `ENOENT`, `EACCES`. The binary is missing or not runnable;
 *   every run meets it.
 * - `too-large`: `E2BIG`. The argument list or the environment is over the
 *   system's limit; the prompt is an argument, so every run of the same
 *   request meets it, and a shorter one starts.
 * - `overflowed`: `ENOBUFS`. A synchronous spawn's output passed its buffer:
 *   the process STARTED, ran and was billed, so it is not a failed start.
 * - `transient`: anything else (`EAGAIN`, `EMFILE`, ...): this machine at
 *   this moment.
 */
export type SpawnFailure =
  | { readonly kind: "unrunnable" }
  | { readonly kind: "too-large" }
  | { readonly kind: "overflowed" }
  | { readonly kind: "transient" };

const SPAWN_FAILURES: ReadonlyMap<string, SpawnFailure> = new Map([
  ["ENOENT", { kind: "unrunnable" }],
  ["EACCES", { kind: "unrunnable" }],
  ["E2BIG", { kind: "too-large" }],
  ["ENOBUFS", { kind: "overflowed" }],
] as const);

/** The spawn error `code` (`ENOENT`, `E2BIG`, ...), decoded. Pure. */
export const spawnFailure = (code: string): SpawnFailure =>
  SPAWN_FAILURES.get(code) ?? { kind: "transient" };
