/**
 * The live run port on a fake runner, for the tests of `./eval-kit-live.ts`:
 * the adapter's own driver and parser, no binary, no model.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";
import type { PlannedRequest } from "./core/eval-kit/planned-request.js";
import type { Run } from "./core/eval-kit/run.js";
import { projectSkillsOf } from "./plugin-format.js";
import { servedLedger } from "./core/served-model.js";
import { liveRunPort, type LivePortOptions } from "./eval-kit-live.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";

/** The live driver of `adapter`. */
export async function liveOf(adapter: HarnessAdapter) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  return adapter.liveDriver();
}

/** The port of `adapter`, its runner replaced by `runner`. */
export async function portOf(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
  patch: Partial<LivePortOptions> = {},
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  return liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    skillsHomes: projectSkillsOf(adapter.layout),
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
    ...(adapter.layout.experimental_hookSwitches === undefined
      ? {}
      : { hookSwitches: adapter.layout.experimental_hookSwitches }),
    ...patch,
  });
}

export const silent = (): Promise<RunOut> =>
  Promise.resolve({ code: 0, stdout: "" });

/** Run `request` through `port` and keep what the scorer saw, read while live. */
export async function seen<T>(
  port: Awaited<ReturnType<typeof portOf>>,
  request: PlannedRequest,
  read: (run: Run) => T,
): Promise<T> {
  await port.begin?.(1, [request]);
  return port.run(request, (run) => Promise.resolve(read(run)), uncancelled());
}
