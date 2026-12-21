/**
 * Where a measurement's agent runs and how each run is placed there: the
 * parsed `env`/`sandbox` (`probePlan`), the place readied before the first
 * run (`readyProbe`), and the runner that gives each call its throwaway HOME
 * and the sandbox (`placedRunner`, `placedConfinedRunner`). Also the registries
 * a test uses to give its runner a version and a sandbox. Shared by the older
 * eval shapes (`./eval.ts`), the audit's trigger tier and the eval kit's live
 * runs (`./eval-kit-live.ts`).
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { Mount } from "./core/container.js";
import {
  CONTAINER_MARKER_FILES,
  envRouteFacts,
} from "./core/env-route-facts.js";
import type { AgentRunArgs, AgentRunner } from "./core/eval-driver.js";
import type { EvalHost } from "./core/eval-host.js";
import { inTestbudRunner } from "./core/eval-load-phase.js";
import { parseEvalSandbox } from "./core/eval-sandbox.js";
import { ownFields } from "./core/own-fields.js";
import { parseRunEnv } from "./core/run-env-parse.js";
import { keptHomePaths, type LocalRunEnv } from "./core/run-env.js";
import type { HarnessRuntime } from "./core/runtime.js";
import { makeTmpDir, removeTrees } from "./core/tmp-root.js";
import {
  buildAgentArgs,
  closedRun,
  EVAL_RUNTIME,
  localTrialEnv,
  rawHarnessVersion,
  spawnAgent,
  spawnEnvOf,
  withEffortGuard,
  withStartGuard,
  type HostEnv,
} from "./eval-agent-spawn.js";
import { confinedPreflight, confinedRunner } from "./eval-confined-attempt.js";
import { containerRunner } from "./eval-container-attempt.js";
import {
  planExecution,
  readyExecution,
  type ExecutionPlan,
  type ReadyMachine,
  type TrialExecution,
} from "./eval-container.js";
import type {
  ConfinedExecution,
  MachineSandbox,
  MachineSandboxSlot,
} from "./eval-host-ready.js";
import type { EvalProcess } from "./eval-process.js";
import { ContainerRefusalError } from "./eval-refusal.js";

/**
 * The raw `--version` output of each real runner's binary — what a container
 * image installs the same version of. An injected runner (a test's fake) has
 * none unless it registers one, and a container run then refuses to start.
 */
const AGENT_VERSIONS = new WeakMap<AgentRunner, () => string>();

/** Give `runner` the raw version of the binary it drives. */
export function registerAgentVersion(
  runner: AgentRunner,
  version: () => string,
): void {
  AGENT_VERSIONS.set(runner, version);
}

/* v8 ignore start -- the real binary's version; a test registers its own */
registerAgentVersion(spawnAgent, rawHarnessVersion);
/* v8 ignore stop */

/**
 * A sandbox a test gives the runner it registers. testbud's own runner gets
 * the machine's from the host port (`ownSandbox`); a runner passed in starts
 * its own agent, so it has none and its runs say so.
 */
const AGENT_SANDBOXES = new WeakMap<AgentRunner, MachineSandbox>();

/** Give `runner` the sandbox its attempts run in (a test registers a fake). */
export function registerAgentSandbox(
  runner: AgentRunner,
  sandbox: MachineSandbox,
): void {
  AGENT_SANDBOXES.set(runner, sandbox);
}

/**
 * One attempt's runner: the injected one on the host; on a container run, one
 * `ContainerHost.run` per call, under the same guards the real spawn has.
 */
export function attemptRunner(
  ex: TrialExecution,
  runner: AgentRunner,
  mounts: readonly Mount[] | undefined,
): AgentRunner {
  switch (ex.kind) {
    case "host":
      return runner;
    case "confined":
      return guarded(confinedRunner(ex, mounts ?? [], CONFINED_PARTS));
    case "container":
      return guarded(containerRunner(ex, mounts ?? [], CONTAINER_PARTS));
  }
}

/** A runner testbud starts, under the same guards the real spawn has. */
function guarded(run: AgentRunner): AgentRunner {
  return withEffortGuard(withStartGuard(run));
}

/**
 * How a sandboxed attempt starts the agent and reads its result. Claude Code
 * only: the sandbox starts testbud's own runner alone (`sandboxCanStart`),
 * and that runner drives Claude Code (testbud#1172).
 */
const CONFINED_PARTS = {
  binary: EVAL_RUNTIME.agentBinary,
  argv: buildAgentArgs,
  env: spawnEnvOf,
  closed: closedRun,
};

/** How a container attempt starts the agent and reads its hooks. */
const CONTAINER_PARTS = {
  argv: buildAgentArgs,
  env: spawnEnvOf,
};

/**
 * What the container preflight asks of this machine: the binary's version (the
 * runner's own), the platform and env, and directories of the kinds trial 1
 * mounts, so a mount the engine refuses fails before any trial.
 */
/**
 * The real runner refuses at its spawn door outside a testbud runner, so a
 * host run there skips the login check: the caller reads that refusal, not a
 * cure for a login the run would never have reached.
 */
export function readyOrDeferred(
  plan: ExecutionPlan,
  runner: AgentRunner,
  machine: () => ReadyMachine,
): Promise<TrialExecution> {
  if (plan.kind === "host" && runner === spawnAgent && !inTestbudRunner())
    return Promise.resolve({ kind: "host", why: DEFERRED });
  return readyExecution(plan, machine());
}

/** Outside a testbud runner the real runner refuses before it starts anything. */
const DEFERRED = {
  kind: "opted-out",
  reason: "outside a testbud runner the agent is never started",
} as const;

/** This machine, as readiness reads it for `runner`. */
export function machineFor(
  runner: AgentRunner,
  at: Pick<ReadyMachine, "budgetMs" | "probeMounts"> & {
    readonly host: EvalHost | undefined;
    readonly proc: Pick<EvalProcess, "platform" | "env">;
  },
): ReadyMachine {
  const { platform, env } = at.proc;
  return {
    rawVersion: AGENT_VERSIONS.get(runner),
    platform,
    env,
    envFacts: envRouteFacts(
      env,
      CONTAINER_MARKER_FILES.filter((p) => existsSync(p)),
    ),
    readHomeFile: (rel) => readHomeFile(join(homedir(), rel)),
    nowMs: Date.now(),
    budgetMs: at.budgetMs,
    sandbox: sandboxSlot(runner, at.host),
    probeMounts: at.probeMounts,
  };
}

/**
 * Where a measurement's agent runs (`measureTriggerRate`, the selection
 * matrix, the audit's gate attacks), decided as a local `runEval` decides it:
 * by default a throwaway HOME and a scrubbed env, in the sandbox, and refused
 * where there is none. The spec's `inherit: "all"` or a `sandbox` opt-out
 * (`{ dangerouslyUnsandboxed }`, `{ external }`) runs it without the sandbox.
 */
export interface ProbePlace {
  readonly env: LocalRunEnv;
  /** The runtime of the harness whose agent runs: each run gets its login, no other. */
  readonly runtime: ProbeRuntime;
  readonly execution: TrialExecution;
  /** This process's env, as the root read it: what a run's own env is built from. */
  readonly parentEnv: HostEnv;
}

/** A measurement's `env` and `sandbox`, parsed at the boundary. */
export interface ProbePlan {
  readonly env: LocalRunEnv;
  readonly plan: ExecutionPlan;
  /** The runtime it was planned with, carried to every run placed there. */
  readonly runtime: ProbeRuntime;
}

const PROBE_ENV = { kind: "local", inherit: "none" } as const;

/** The slice of a harness's runtime that plans where its runs go and how a scrubbed run logs in. */
export type ProbeRuntime = Parameters<typeof planExecution>[1];

/**
 * The runtime a measurement of `harness`'s agent is planned with: its own,
 * or, for a harness that declares none, one that keeps no login at all, never
 * another harness's.
 */
export const probeRuntimeOf = (harness: {
  readonly name: string;
  readonly runtime?: ProbeRuntime;
}): ProbeRuntime =>
  harness.runtime ?? { name: harness.name, agentBinary: harness.name };

/**
 * Parse a measurement's `env` (default `PROBE_ENV`) and `sandbox` before a
 * token is spent, planned with the runtime of the harness whose agent runs.
 */
export function probePlan(
  given: { readonly env?: unknown; readonly sandbox?: unknown },
  caller: string,
  runtime: ProbeRuntime,
): ProbePlan {
  const spec = ownFields(given);
  const { env } = parseRunEnv(
    spec.env ?? PROBE_ENV,
    caller,
    keptHomePaths(runtime.runEnv?.keepHomeFiles ?? []),
  );
  // TODO(#1343): run env: { kind: "docker" } here through src/eval-container.ts.
  if (env.kind !== "local")
    throw new ContainerRefusalError(
      `${caller}: env: { kind: "docker" } is not supported here. Use env: { kind: "local", inherit: "none" } (the default), which runs in the sandbox.`,
    );
  const sandbox = parseEvalSandbox(spec.sandbox, caller);
  return { env, plan: planExecution(env, runtime, { sandbox }), runtime };
}

/** Where a measurement is readied: the machine's sandbox port, its time budget, and the process it runs in. */
export interface ProbeAt {
  readonly host: EvalHost | undefined;
  readonly budgetMs: number;
  readonly proc: EvalProcess;
}

/** Ready a measurement's place before its first run; a refusal throws. */
export async function readyProbe(
  p: ProbePlan,
  runner: AgentRunner,
  at: ProbeAt,
): Promise<ProbePlace> {
  const machine = (): ReadyMachine =>
    machineFor(runner, { ...at, probeMounts: NO_PROBE_MOUNTS });
  return {
    env: p.env,
    runtime: p.runtime,
    parentEnv: at.proc.env,
    execution: await readyOrDeferred(p.plan, runner, machine),
  };
}

/** A host plan never probes container mounts. */
/* v8 ignore start -- probePlan refuses every docker env, so readiness never asks a probe for mounts */
const NO_PROBE_MOUNTS = (): ReturnType<ReadyMachine["probeMounts"]> => ({
  mounts: [],
  dispose: () => undefined,
});
/* v8 ignore stop */

/**
 * What a placed run may write (its cwd, its own dir and each of `extraRw`)
 * and read (its plugins).
 */
const placedMounts = (
  a: AgentRunArgs,
  runDir: string,
  extraRw: readonly string[],
): readonly Mount[] => [
  { path: a.cwd, mode: "rw" },
  { path: runDir, mode: "rw" },
  ...extraRw.map((path) => ({ path, mode: "rw" }) as const),
  ...(a.pluginDirs ?? []).map((path) => ({ path, mode: "ro" }) as const),
];

/**
 * What one placed run adds to its place: env on top of the trial env, the
 * host directories it writes besides its cwd (a request-body channel, a stub
 * root's call log), and a stub bin dir put first on its PATH.
 */
export interface PlacedExtras {
  readonly overlay?: Readonly<Record<string, string>>;
  readonly rwDirs?: readonly string[];
  readonly stubBin?: string;
}

/**
 * `runner`, placed: each call gets its own throwaway HOME (for `inherit:
 * "none"`), the env that points at it, and the sandbox when the place has
 * one, writing only its cwd and that HOME.
 */
export function placedRunner(
  place: ProbePlace,
  runner: AgentRunner,
  extras: PlacedExtras = {},
): AgentRunner {
  return async (a) => {
    const runDir = makeTmpDir("probe-home");
    const home = join(runDir, "home");
    try {
      const env = await localTrialEnv(place.env, {
        runtime: place.runtime,
        home,
        overlay: extras.overlay,
        stubBin: extras.stubBin,
        parentEnv: place.parentEnv,
      });
      const mounts = placedMounts(a, runDir, extras.rwDirs ?? []);
      const run = attemptRunner(place.execution, runner, mounts);
      return await run({ ...a, env: env.env, replaceEnv: env.replaceEnv });
    } finally {
      // The credential copy goes first, so it is gone even if the rest stays.
      removeTrees([...credentialCopies(home, place.runtime), runDir]);
    }
  };
}

/** Marks a runner {@link placedConfinedRunner} built; only it can mint one. */
const CONFINED_RUNNER: unique symbol = Symbol("testbud.confined-runner");

/**
 * A runner whose every call starts the agent in the sandbox: built only from
 * a `confined` execution by {@link placedConfinedRunner}, so a host,
 * opted-out or `external` place cannot produce one.
 */
export type ConfinedAgentRunner = AgentRunner & {
  readonly [CONFINED_RUNNER]: true;
};

/** A measurement's place whose execution is the sandbox. */
export interface ConfinedProbePlace extends ProbePlace {
  readonly execution: ConfinedExecution;
}

/** `runner`, placed in the sandbox (as {@link placedRunner}), and branded so. */
export function placedConfinedRunner(
  place: ConfinedProbePlace,
  runner: AgentRunner,
): ConfinedAgentRunner {
  const placed = placedRunner(place, runner);
  return Object.assign((a: AgentRunArgs) => placed(a), {
    [CONFINED_RUNNER]: true as const,
  });
}

/**
 * Whether the sandbox can start `runner`'s agent. A confined attempt never
 * calls the runner: it starts the agent binary testbud drives itself, so only
 * testbud's own runner (or a test's stand-in with a registered sandbox) can
 * run there. A runner passed in, such as another harness's, starts its own.
 */
export function sandboxCanStart(runner: AgentRunner): boolean {
  return runner === spawnAgent || AGENT_SANDBOXES.has(runner);
}

/** The login files a throwaway HOME of `runtime`'s harness may hold, by path. */
export const credentialCopies = (
  home: string,
  runtime: Pick<HarnessRuntime, "runEnv">,
): readonly string[] =>
  keptHomePaths(runtime.runEnv?.keepHomeFiles ?? []).map((rel) =>
    join(home, rel),
  );

/**
 * Where the runner's sandbox comes from: one a test registered, the machine's
 * port for the runner testbud starts, none for a runner passed in, and none
 * for testbud's runner when no root wired the port (routed as no sandbox,
 * so "strict" and TESTBUD_EXPECT_SANDBOX refuse).
 */
function sandboxSlot(
  runner: AgentRunner,
  host: EvalHost | undefined,
): MachineSandboxSlot {
  const registered = AGENT_SANDBOXES.get(runner);
  if (registered !== undefined) return { kind: "port", port: registered };
  if (runner !== spawnAgent) return { kind: "passed-in" };
  const box = host?.sandbox;
  if (box === undefined) return { kind: "unwired" };
  return {
    kind: "port",
    port: {
      facts: box.facts,
      confiner: box.confiner,
      preflight: confinedPreflight(box.nodeBinary),
    },
  };
}

/** A login file's text, or undefined when there is none to read. */
function readHomeFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return undefined;
  }
}
