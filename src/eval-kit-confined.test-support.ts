/**
 * The live run port on the real sandbox, with the agent's process swapped:
 * what the confined tests of the port's request fields share
 * (`./eval-kit-intercept.confined.test.ts`, `./eval-kit-stubs.confined.test.ts`).
 * Each test hands in a confiner wrapping the real one, which runs what the
 * agent would run inside the agent's own confined request. No model.
 */
import { afterEach, beforeEach, expect, vi } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ConfineResult, Confiner } from "./core/confine.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { noWatch } from "./core/served-model.js";
import { liveRunPort } from "./eval-kit-live.js";
import {
  registerAgentSandbox,
  registerAgentVersion,
} from "./eval-probe-place.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { realConfiner } from "./host/real-confiner.io.js";

/** The sandbox, when this machine has one. */
export type Usable = Extract<Confiner, { readonly kind: "usable" }>;

/** A finished confined process that printed nothing: the run is then lost, after what it ran. */
export const SILENT: ConfineResult = {
  launched: true,
  status: 0,
  signal: null,
  stdout: "",
  stderr: "",
  filesWritten: [],
  createdDangerous: [],
  timedOut: false,
  egress: [],
};

/** A runner testbud "starts": a version and a sandbox, never called once confined. */
export function boxedRunner(confiner: Usable) {
  const calls: AgentRunArgs[] = [];
  const run = (a: AgentRunArgs): Promise<RunOut> => {
    calls.push(a);
    return Promise.resolve({ code: 0, stdout: "" });
  };
  registerAgentVersion(run, () => "2.1.300 (agent)\n");
  registerAgentSandbox(run, {
    facts: () => ({
      availability: { kind: "usable" },
      platform: process.platform,
      release: { os: "linux", distro: "ubuntu", root: false },
      expectSandbox: false,
      githubHosted: false,
      inContainer: false,
    }),
    confiner: () => confiner,
    // The model hosts are never reached: the agent is never started.
    preflight: () => Promise.resolve(undefined),
  });
  return { run, calls };
}

/**
 * `adapter` with model hosts to confine to when its runtime names none, so a
 * test of confined delivery reaches the sandbox on a harness that declares no
 * hosts (whose default sandbox is otherwise refused before any run).
 */
export function withModelHosts<A extends HarnessAdapter>(adapter: A): A {
  if (adapter.runtime?.modelEgress !== undefined) return adapter;
  const modelEgress = () => ({ kind: "hosts", hosts: ["model.test"] }) as const;
  return { ...adapter, runtime: { ...adapter.runtime, modelEgress } };
}

/** `adapter`'s live run port, placed as an eval places it by default (no `sandbox` key). */
export async function confinedPortOn(
  given: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
) {
  const adapter = withModelHosts(given);
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const port = liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    place: {},
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: noWatch("a confined delivery test"),
    ...(adapter.shellHooks ? { hookProtocol: adapter.hookProtocol } : {}),
  });
  return { port, defaults: parsedRunDefaults(adapter.name, live.runDefaults) };
}

/** No model host chosen by the machine running the test: register in a test file. */
export function scrubModelHosts(): void {
  beforeEach(() => {
    for (const name of [
      // eslint-disable-next-line local/no-harness-names -- the variables the eval route's model hosts follow
      "ANTHROPIC_BASE_URL",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY",
    ])
      vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
}

/** The sandbox this machine offers; CI installs it on both platforms. */
export function usableConfiner(): Usable {
  const real = realConfiner();
  // Guards: without the sandbox the default path is untested here.
  expect(real.kind, real.kind === "unusable" ? real.reason : "").toBe("usable");
  if (real.kind !== "usable") throw new Error("no sandbox");
  return real;
}

/** `adapter`'s run defaults, its dummy login stubbed: a scrubbed run with none is refused before the sandbox. */
export async function loggedInDefaults(adapter: HarnessAdapter) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  for (const name of adapter.runtime.containerImage?.authEnv ?? [])
    vi.stubEnv(name, "test-dummy-token");
  const live = await adapter.liveDriver();
  return parsedRunDefaults(adapter.name, live.runDefaults);
}
