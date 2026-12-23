/**
 * The live run port (`./eval-kit-live.ts`) over a live driver a third party
 * built as a class: its members are prototype getters, which a copy of the
 * driver would lose. Every case runs on every registered harness, with a fake
 * runner in place of the binary.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { AgentRunArgs, EvalDriver, RunOut } from "./core/eval-driver.js";
import { liveRunPort, type LivePortOptions } from "./eval-kit-live.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { servedLedger } from "./core/served-model.js";
import { testProc } from "./eval.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

type Live = LivePortOptions["live"];

/** `live` rebuilt as a class whose every member is a prototype getter. */
function classDriver(live: Live, runner: EvalDriver["runner"]): Live {
  class Driver {
    get evalDriver(): EvalDriver {
      return { ...live.evalDriver, runner };
    }
    get installsStubs(): boolean {
      return live.installsStubs;
    }
    get firing(): Live["firing"] {
      return live.firing;
    }
    get costUsd(): Live["costUsd"] {
      return { kind: "reported" };
    }
    get runDefaults(): Live["runDefaults"] {
      return live.runDefaults;
    }
  }
  return new Driver();
}

/** The port of `adapter` over `live`. */
const portOver = (
  adapter: Extract<HarnessAdapter, { readonly harnessTesting: true }>,
  live: Live,
) =>
  liveRunPort({
    runtime: adapter.runtime,
    live,
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
  });

sharedSuite("the live run port over a class-built driver", (adapter) => {
  it("keeps the driver's getters: its runner runs, its firing and cost reach the port", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const tasks: string[] = [];
    const runner = (a: AgentRunArgs): Promise<RunOut> => {
      tasks.push(a.task);
      return Promise.resolve({ code: 0, stdout: "" });
    };
    const port = portOver(adapter, classDriver(live, runner));
    await port.begin?.(1, []);
    await port.run(
      { prompt: "hi" },
      () => Promise.resolve(undefined),
      uncancelled(),
    );
    // Guards: a third-party driver's prototype members are read, never lost
    // to a copy of it.
    expect(tasks).toEqual(["hi"]);
    expect(port.capabilities).toEqual(portOver(adapter, live).capabilities);
    expect(port.costUsd).toEqual({ kind: "reported" });
  });
});
