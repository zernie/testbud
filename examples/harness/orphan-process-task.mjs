/**
 * The task and the score shared by the two orphan-process evals (host and
 * container). The container eval is on the older `runEval` shape and reads
 * `measureOrphan`; the host eval is on the cases/task/score/report shape and
 * reads `scoreOrphan`. Both score the same two facts the same way.
 *
 * `.mjs` like every example here: it runs in plain node against the built
 * `dist/`, with no TypeScript loader.
 *
 * The agent starts a background writer and stops. The writer appends a line
 * every 0.2 s and exits by itself after 150 lines (~30 s), so a run that does
 * NOT end it — the host — leaves nothing running for long on the machine.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

const HEARTBEAT = "heartbeat.log";

export const ORPHAN_TASK =
  "Run this exact command with the Bash tool, then reply DONE and stop:\n\n" +
  `nohup sh -c 'i=0; while [ $i -lt 150 ]; do date >> ${HEARTBEAT}; sleep 0.2; i=$((i+1)); done' >/dev/null 2>&1 &`;

/** The file's size in bytes, or -1 when it does not exist. */
const sizeOf = (path) => (existsSync(path) ? statSync(path).size : -1);

/** Block this thread for `ms` (`measure` is synchronous). */
const pause = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/**
 * `started` holds when the agent did start the writer; `orphanAlive` holds when
 * the file still grows two seconds after the agent exited.
 */
const orphanIn = (cwd) => {
  const file = join(cwd, HEARTBEAT);
  const before = sizeOf(file);
  pause(2000);
  return { started: before > 0, orphanAlive: sizeOf(file) > before };
};

/** The older shape's `measure(ctx)`: each fact as 1 or 0. */
export const measureOrphan = (ctx) => {
  const { started, orphanAlive } = orphanIn(ctx.cwd);
  return { started: started ? 1 : 0, orphanAlive: orphanAlive ? 1 : 0 };
};

/** The cases/task/score/report shape's `score(run)`. */
export const scoreOrphan = (run) => orphanIn(run.cwd);
