/**
 * Cancelling a live run (#1335): interrupting the eval's Effect fires the
 * run's signal, the live port hands it to its runner, and the agent's real
 * process is stopped, run directly or inside the sandbox. The agent is a
 * `sleep`, never a model: no key, nothing billed.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ConfineResult } from "./core/confine.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import { runEffect } from "./core/effect-run.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import { executing, type RunPort } from "./core/eval-kit/execute.js";
import type { Plan } from "./core/eval-kit/plan.js";
import { servedLedger } from "./core/served-model.js";
import { cleanupTmpDir, makeTmpDir } from "./core/tmp-root.js";
import {
  boxedRunner,
  confinedPortOn,
  loggedInDefaults,
  scrubModelHosts,
  usableConfiner,
  type Usable,
} from "./eval-kit-confined.test-support.js";
import { liveRunPort } from "./eval-kit-live.js";
import { testProc } from "./eval.test-support.js";
import { runChild } from "./host/child-run.io.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** Long past any wait here: a run still going when the test ends was never stopped. */
const SLEEP_S = 30;
/** How soon a stopped run must end: a fraction of `SLEEP_S`. */
const STOPPED_WITHIN_MS = 10_000;

const PLAN: Plan<null> = {
  cases: [null],
  requests: [{ prompt: "p" }],
  trials: 1,
};

/** An eval that counts what its scorer was handed. */
function counted() {
  const scored: unknown[] = [];
  const def: EvalDef<null, number, unknown> = {
    cases: () => [null],
    trials: 1,
    task: () => ({ prompt: "p" }),
    score: (run) => {
      scored.push(run);
      return 1;
    },
    report: () => ({}),
  };
  return { def, scored };
}

/** Resolves once `path` exists. */
async function appeared(path: string): Promise<void> {
  while (!existsSync(path)) await new Promise((r) => setTimeout(r, 20));
}

/**
 * Run `port`'s one request through the engine, interrupt the eval once
 * `running` resolves, and say how the port's run ended and how long after
 * the interrupt.
 */
async function interruptedRun(port: RunPort, running: Promise<void>) {
  const { def, scored } = counted();
  let settled: Promise<unknown> = Promise.resolve("never ran");
  const watched: RunPort = {
    ...port,
    run: (request, use, call) => {
      const p = port.run(request, use, call);
      settled = p.then(
        () => "scored",
        (e: unknown) => e,
      );
      return p;
    },
  };
  await port.begin?.(1, []);
  const program = executing(def, watched, PLAN);
  const at = await runEffect((fx) =>
    fx.Effect.gen(function* () {
      const fiber = yield* fx.Effect.forkChild(program(fx));
      yield* fx.Effect.promise(() => running);
      const at = performance.now();
      yield* fx.Fiber.interrupt(fiber);
      return at;
    }),
  );
  const end = await settled;
  return { end, afterMs: performance.now() - at, scored };
}

/** A runner whose agent is a `sleep`, started as the built-in runner starts one: through `runChild`, with the run's signal. */
function sleepingRunner(pidFile: string) {
  return (a: AgentRunArgs): Promise<RunOut> =>
    runChild({
      binary: "sh",
      args: [
        "-c",
        `echo $$ > "$1"; exec sleep ${String(SLEEP_S)}`,
        "sh",
        pidFile,
      ],
      cwd: a.cwd,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      timeoutMs: a.timeoutMs,
      ...(a.signal === undefined ? {} : { signal: a.signal }),
    }).then(() => ({ code: -1, stdout: "", signal: "SIGTERM" }));
}

/**
 * A `sleep` of `SLEEP_S` and a fraction no other process uses, so a search
 * of the process table finds only this run's agent.
 */
const uniqueSleep = (): string =>
  `${String(SLEEP_S)}.${String(process.pid)}${String(Math.floor(Math.random() * 1e6))}`;

/** Whether a process whose command line holds `sleep <arg>` still exists. */
function sleeping(arg: string): boolean {
  try {
    execFileSync("pgrep", ["-f", `sleep ${arg}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Whether process `pid` still exists. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** `adapter`'s live port on the host, its agent replaced by `runner`. */
async function directPort(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
): Promise<RunPort> {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  return liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a sleep" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
  });
}

/**
 * The real sandbox, the agent's process swapped for a `sleep` in the agent's
 * own confined request; it records the signal it was handed and what the
 * sandbox returned.
 */
function sleepingConfiner(real: Usable, arg: string) {
  const seen: {
    signal?: AbortSignal;
    marker?: string;
    result?: ConfineResult;
  } = {};
  const confiner: Usable = {
    ...real,
    run: async (req, signal) => {
      // The agent's request starts in its project copy, where it may write.
      if (req.cwd === undefined) throw new Error("a confined run with no cwd");
      seen.signal = signal;
      seen.marker = join(req.cwd, ".started");
      const command = `echo up > .started; exec sleep ${arg}`;
      seen.result = await real.run({ ...req, command, stdin: "" }, signal);
      return seen.result;
    },
  };
  return { confiner, seen };
}

scrubModelHosts();

sharedSuite("cancelling a live run (#1335)", (adapter) => {
  it(
    "interrupting the eval kills the agent's process on the host, and the run is never scored",
    { timeout: 60_000 },
    async () => {
      const dir = makeTmpDir("cancel");
      try {
        const pidFile = join(dir, "pid");
        const port = await directPort(adapter, sleepingRunner(pidFile));
        const r = await interruptedRun(port, appeared(pidFile));
        const pid = Number(readFileSync(pidFile, "utf8").trim());
        // Guards (P0): the interrupt reaches the agent's process and kills it,
        // well before its own end: a run nobody reads stops spending.
        expect(r.afterMs).toBeLessThan(STOPPED_WITHIN_MS);
        expect(alive(pid)).toBe(false);
        // Guards: the cancelled run is lost, never handed to its scorer.
        expect(r.end).toBeInstanceOf(Error);
        expect(r.scored).toEqual([]);
      } finally {
        cleanupTmpDir(dir);
      }
    },
  );

  it(
    "interrupting the eval stops the agent's confined process, and the run is never scored",
    { timeout: 60_000 },
    async () => {
      await loggedInDefaults(adapter);
      const arg = uniqueSleep();
      const { confiner, seen } = sleepingConfiner(usableConfiner(), arg);
      const runner = boxedRunner(confiner);
      const { port } = await confinedPortOn(adapter, runner.run);
      const running = (async () => {
        while (seen.marker === undefined)
          await new Promise((r) => setTimeout(r, 20));
        await appeared(seen.marker);
      })();
      const r = await interruptedRun(port, running);
      // Guards (P0): the sandbox got the run's signal, it fired, and the
      // confined `sleep` ended well before its own end.
      expect(seen.signal?.aborted).toBe(true);
      expect(r.afterMs).toBeLessThan(STOPPED_WITHIN_MS);
      // Guards: a cancel is never charged as the run's own timeout (#1295).
      expect(seen.result).toMatchObject({ launched: true, timedOut: false });
      // Guards (P0): no confined agent process outlives the cancel.
      expect(sleeping(arg)).toBe(false);
      expect(r.end).toBeInstanceOf(Error);
      // Guards: the run went through the sandbox, never a bare start, and was not scored.
      expect(runner.calls).toEqual([]);
      expect(r.scored).toEqual([]);
    },
  );
});
