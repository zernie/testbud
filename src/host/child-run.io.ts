/**
 * The machine's one child-process primitive: spawn a program, read both
 * streams, kill it at testbud's deadline, and say how it ended as a
 * `Termination` (the mapping is pure, in `src/core/child-run.ts`). A program
 * that never starts is a `not-started` result, never an unhandled `error`
 * event and never an exit code.
 *
 * The deadline and the kill come from Effect: the child is an
 * `acquireUseRelease` resource whose release kills what is left of it, so an
 * interrupted run never leaves it behind, and the wait for `close` runs under
 * `timeoutOrElse`, whose fallback kills the child and waits for its `close`.
 *
 * The child leads its own process group (`detached`), and every kill goes to
 * the whole group: `close` waits for every holder of the child's pipes, so a
 * grandchild that keeps stdout open would otherwise keep a timed-out run
 * pending (testbud#1190). A grandchild that left the group still holds the
 * pipes, so past the deadline `close` gets a grace, then our ends of the pipes
 * are cut. Out of the terminal's group, the child would miss a Ctrl-C, so
 * while it runs SIGINT, SIGTERM and SIGHUP to this process kill its group
 * first (`stopOnSignal`, the confined path's relay). A worker thread gets no
 * signals to relay, so there the child stays in the terminal's group: a
 * Ctrl-C still ends it, and past the deadline the pipe cut still ends the run.
 *
 * The same holds at the two other ends a run has. An abort (`req.signal`)
 * stops the child as the deadline does, but the run reads `signalled`, never
 * `timed-out` (testbud#1285). A child that exited on its own gets the grace
 * for its `close`, then the pipes a grandchild still holds are cut.
 */
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { isMainThread } from "node:worker_threads";

import {
  terminationOfClose,
  type ChildClose,
  type ChildRequest,
  type ChildRun,
} from "../core/child-run.js";
import { runEffect } from "../core/effect-run.js";
import { abortOf } from "./abort.io.js";
import { stopOnSignal } from "./srt-launch.io.js";

/** The signal testbud's timer sends: the one a child cannot catch. */
const KILL_SIGNAL = "SIGKILL";

/** How long `close` may lag the kill before our ends of the pipes are cut. */
const CLOSE_GRACE_MS = 1000;

type Child = ChildProcessByStdio<null, Readable, Readable>;

/** Effect's `Effect` namespace, as `runEffect` hands it in (a type only: no load). */
type EffectApi = (typeof import("effect"))["Effect"];
type Effect<A> = import("effect").Effect.Effect<A>;

/** How the child's life ended: it closed, or it never started. */
type Settled =
  | {
      readonly kind: "closed";
      readonly code: number | null;
      readonly signal: string | null;
    }
  | {
      readonly kind: "not-started";
      readonly code: string;
      readonly message: string;
    };

/** A started child, with its end and its two streams as promises. */
interface Started {
  readonly child: Child;
  readonly settled: Promise<Settled>;
  /** Resolves when the child itself exits, which can come before `close`. */
  readonly exited: Promise<void>;
  /** Resolves when the caller aborts the run; never, without a signal. */
  readonly aborted: Promise<void>;
  readonly stdout: Promise<string>;
  readonly stderr: Promise<string>;
  /** Stop relaying this process's signals to the child's group, and stop listening for the abort. */
  readonly release: () => void;
}

/** The facts the run ended with, before they are read into a {@link ChildRun}. */
interface Ended {
  readonly started: Started;
  readonly settled: Settled;
  readonly timerSignal?: string;
}

/**
 * Run `req` to its end. Resolves, never rejects, for a program that ran or
 * never started; the deadline kills the child and the result says
 * `timed-out` only when the child died of that kill.
 */
export async function runChild(req: ChildRequest): Promise<ChildRun> {
  const ended = await runEffect(({ Effect }) =>
    Effect.acquireUseRelease(
      Effect.sync(() => start(req)),
      (started) => watched(Effect, req, started),
      (started) =>
        Effect.sync(() => {
          stop(started.child);
          started.release();
        }),
    ),
  );
  return childRunOf(req, ended);
}

/** One watched child: Effect, the child, and its end as an effect. */
interface Watch {
  readonly Effect: Readonly<EffectApi>;
  readonly started: Started;
  readonly settled: Readonly<Effect<Settled>>;
}

/**
 * The child's end: its `close`, or the grace after its exit; past the
 * deadline, the kill and then the end it caused. An abort only kills the
 * group: the end still comes through `close` or the grace after the exit,
 * so an aborted run never carries the timer's signal and reads `signalled`.
 */
function watched(
  Effect: Readonly<EffectApi>,
  req: ChildRequest,
  started: Started,
): Readonly<Effect<Ended>> {
  const w: Watch = {
    Effect,
    started,
    settled: Effect.promise(() => started.settled),
  };
  const timed = closed(w).pipe(
    Effect.map((s): Ended => ({ started, settled: s })),
    Effect.timeoutOrElse({
      duration: req.timeoutMs,
      orElse: () => pastDeadline(w),
    }),
  );
  const abort = Effect.promise(() => started.aborted).pipe(
    Effect.flatMap(() => Effect.sync(() => stop(started.child))),
    Effect.flatMap(() => Effect.never),
  );
  return Effect.raceFirst(timed, abort);
}

/** The child's `close`, or, once it exited on its own, at most the grace for it. */
function closed({
  Effect,
  started,
  settled,
}: Watch): Readonly<Effect<Settled>> {
  return Effect.raceFirst(
    settled,
    Effect.promise(() => started.exited).pipe(
      Effect.flatMap(() => graced(Effect, started.child, settled)),
    ),
  );
}

/** At the deadline: kill the child's group, then wait (bounded) for its end. */
function pastDeadline({
  Effect,
  started,
  settled,
}: Watch): Readonly<Effect<Ended>> {
  return Effect.sync(() => stop(started.child)).pipe(
    Effect.flatMap((killed) =>
      graced(Effect, started.child, settled).pipe(
        Effect.map(
          (s): Ended => ({
            started,
            settled: s,
            ...(killed ? { timerSignal: KILL_SIGNAL } : {}),
          }),
        ),
      ),
    ),
  );
}

/**
 * The child's end once its group is killed. A grandchild that left the group
 * can still hold the pipes; past the grace our ends are cut, which lets
 * `close` come (the child itself is dead by then).
 */
function graced(
  Effect: Readonly<EffectApi>,
  child: Readonly<Child>,
  settled: Readonly<Effect<Settled>>,
): Readonly<Effect<Settled>> {
  return settled.pipe(
    Effect.timeoutOrElse({
      duration: CLOSE_GRACE_MS,
      orElse: () =>
        Effect.sync(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }).pipe(Effect.flatMap(() => settled)),
    }),
  );
}

/**
 * Spawn the child, leading its own group where this thread can relay a
 * signal to it, and start reading its end and its streams.
 */
function start(req: ChildRequest): Started {
  const child = spawn(req.binary, [...req.args], {
    cwd: req.cwd,
    env: req.env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: isMainThread,
  });
  const unrelay = stopOnSignal(killGroup.bind(undefined, child.pid));
  const abort = abortOf(req.signal);
  return {
    child,
    settled: settledOf(child),
    exited: exitOf(child),
    aborted: abort.aborted,
    stdout: textOf(child.stdout),
    stderr: textOf(child.stderr),
    release: () => {
      unrelay();
      abort.unlisten();
    },
  };
}

/** Resolves when the child exits, before its `close` when a grandchild holds its pipes. */
const exitOf = (child: Readonly<Child>): Promise<void> =>
  new Promise((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });

/**
 * The text a stream gave before it ended, broke or was cut, never a
 * rejection: a stream read early and awaited only on some paths must never
 * reject unhandled, since that would end the process, the crash this module
 * exists to prevent. A run cut at its deadline keeps what it printed.
 */
export function textOf(stream: Readonly<Readable>): Promise<string> {
  // eslint-disable-next-line functional/prefer-immutable-types -- a capture buffer accumulates by nature.
  const chunks: Buffer[] = [];
  return new Promise((resolve) => {
    stream.on("data", (chunk: Buffer | string) => {
      // eslint-disable-next-line functional/immutable-data -- the read's own buffer, local to this call.
      chunks.push(Buffer.from(chunk));
    });
    // `close` follows an error, so the error itself needs only a listener.
    stream.on("error", () => undefined);
    stream.on("close", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
  });
}

/**
 * The child's end, settled once. `error` with no pid is a spawn that failed;
 * an `error` on a started child (a kill that failed) is not its end, and its
 * `close` still comes. The listener stays on, so no `error` goes unhandled.
 */
function settledOf(child: Readonly<Child>): Promise<Settled> {
  return new Promise((resolve) => {
    child.on("error", (e: Readonly<NodeJS.ErrnoException>) => {
      if (child.pid === undefined)
        resolve({
          kind: "not-started",
          code: e.code ?? "",
          message: e.message,
        });
    });
    child.on("close", (code, signal) => {
      resolve({ kind: "closed", code, signal });
    });
  });
}

/**
 * Kill the child's whole group, the child itself first if it has not exited;
 * true only when this call killed the child, so a child that died before the
 * deadline is never read as timed out. The group goes even when the child is
 * gone: its grandchildren may still hold the pipes.
 */
function stop(child: Readonly<Child>): boolean {
  const running = child.exitCode === null && child.signalCode === null;
  const killed = running && child.kill(KILL_SIGNAL);
  killGroup(child.pid);
  return killed;
}

/** SIGKILL the process group `pid` leads; a group already gone is fine. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, KILL_SIGNAL);
  } catch {
    // ESRCH: every process of the group has exited.
  }
}

/** The run's result, once both streams are read. */
async function childRunOf(req: ChildRequest, e: Ended): Promise<ChildRun> {
  if (e.settled.kind === "not-started")
    return {
      kind: "not-started",
      binary: req.binary,
      code: e.settled.code,
      message: e.settled.message,
    };
  const close: ChildClose = {
    code: e.settled.code,
    signal: e.settled.signal,
    ...(e.timerSignal === undefined ? {} : { timerSignal: e.timerSignal }),
  };
  const [stdout, stderr] = await Promise.all([
    e.started.stdout,
    e.started.stderr,
  ]);
  return {
    kind: "ran",
    termination: terminationOfClose(close, req.timeoutMs),
    stdout,
    stderr,
  };
}
