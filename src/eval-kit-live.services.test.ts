/**
 * The live run port with `experimental_services` (#1249): the sandbox lets a
 * run reach only its model's hosts, so an eval that declares services and
 * whose runs would go in the sandbox is refused before its first run, naming
 * the opt-out, instead of scoring every run as a skill that failed. The
 * sandbox here is a stand-in that confines by its facts and runs nothing, so
 * the case holds on a machine without srt; that a real sandboxed run cannot
 * open a local socket is `src/eval.test.ts` (#1247).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { Confiner } from "./core/confine.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import type { EvalDef } from "./core/eval-kit/def.js";
import { runKitEval } from "./core/eval-kit/engine.js";
import type { RouteFacts } from "./core/sandbox-route.js";
import { registerAgentSandbox } from "./eval-probe-place.js";
import { kitRun } from "./eval-kit-adapter.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { withModelHosts } from "./eval-kit-confined.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { servedLedger } from "./core/served-model.js";
import { testProc } from "./eval.test-support.js";

type Runner = (a: AgentRunArgs) => Promise<RunOut>;
type Def = EvalDef<object, number, number>;

/** A runner that counts its calls; every run prints nothing. */
function counted(): { readonly runner: Runner; readonly calls: () => number } {
  let calls = 0;
  return {
    runner: () => {
      calls += 1;
      return Promise.resolve({ code: 0, stdout: "" });
    },
    calls: () => calls,
  };
}

/**
 * `runner` confined by a sandbox that runs nothing: its facts say usable and
 * its check before the first run passes, so the place is `confined` with no
 * srt on the machine. A confined run never calls the runner.
 */
function confinedBy(runner: Runner): void {
  const none = () => ({ launched: false, stderr: "runs nothing" }) as const;
  const confiner: Confiner = {
    kind: "usable",
    name: "fake",
    runSync: none,
    run: () => Promise.resolve(none()),
  };
  const facts: RouteFacts = {
    availability: { kind: "usable" },
    platform: "linux",
    release: { os: "linux", distro: "ubuntu", root: false },
    expectSandbox: false,
    githubHosted: false,
    inContainer: false,
  };
  registerAgentSandbox(runner, {
    facts: () => facts,
    confiner: () => confiner,
    preflight: () => Promise.resolve(undefined),
  });
}

/** A one-run eval that declares a disposable Postgres. */
const serviceEval = (over: Partial<Def> = {}): Def => ({
  cases: () => [{}],
  trials: 1,
  task: () => ({ prompt: "apply the migration" }),
  score: () => 1,
  report: () => 1,
  // A session's other fields ride along and are not read.
  experimental_services: { endpoints: ["127.0.0.1:5432"], ...{ handles: {} } },
  ...over,
});

/** `def` through `kitRun` on `adapter`, its runner replaced: the port and the outcome. */
async function kitOf(given: HarnessAdapter, runner: Runner, def: Def) {
  const adapter = withModelHosts(given);
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const evalDriver = { ...live.evalDriver, runner };
  return kitRun(
    { ...adapter, liveDriver: () => Promise.resolve({ ...live, evalDriver }) },
    def,
    {
      host: undefined,
      proc: testProc(),
      machine: evalKitMachine,
      served: servedLedger(),
    },
  );
}

sharedSuite("the live run port with declared services", (adapter) => {
  beforeEach(() => {
    // The model hosts follow these: the machine running the test must not choose them.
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

  it("refuses, before any run, an eval in the sandbox that declares services, naming the opt-out", async () => {
    const r = counted();
    confinedBy(r.runner);
    const def = serviceEval();
    const outcome = await runKitEval(def, await kitOf(adapter, r.runner, def));
    // Guards (P0): a service the sandbox shuts out is never scored as a skill that failed.
    expect(outcome.kind).toBe("refused");
    const why = outcome.kind === "refused" ? outcome.why : "";
    expect(why).toContain("127.0.0.1:5432");
    // Guards: the refusal names both ways to run it outside the sandbox.
    expect(why).toContain('sandbox: { external: "<what isolates it>" }');
    expect(why).toContain('sandbox: { dangerouslyUnsandboxed: "<why>" }');
    expect(r.calls()).toBe(0);
  });

  it("readies a sandboxed eval that declares no services", async () => {
    const r = counted();
    confinedBy(r.runner);
    const def = serviceEval({ experimental_services: { endpoints: [] } });
    const kit = await kitOf(adapter, r.runner, def);
    // Guards: the refusal is about the services, not about the sandbox.
    await expect(kit.port.begin?.(1, [])).resolves.toBeUndefined();
  });

  it("runs an eval that declares services outside the sandbox, by name", async () => {
    const r = counted();
    confinedBy(r.runner);
    const sandbox = { dangerouslyUnsandboxed: "unit test: a disposable db" };
    const def = serviceEval({ sandbox });
    const outcome = await runKitEval(def, await kitOf(adapter, r.runner, def));
    // Guards: outside the sandbox the runs start and are scored.
    expect(outcome.kind).not.toBe("refused");
    expect(r.calls()).toBe(1);
  });
});
