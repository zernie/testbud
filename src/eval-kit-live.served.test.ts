/**
 * The live run port's served-model rule: a run answered by another model
 * than the port's first run under the same request is lost as
 * `model-substituted`, and each port (one per eval) starts its own memory.
 * Every case runs on every registered harness, with a fake runner and the
 * adapter's real eval driver, its served model replaced.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ModelOutputParser, RunOut } from "./core/eval-driver.js";
import { LostRun } from "./core/eval-kit/execute.js";
import { liveRunPort } from "./eval-kit-live.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { servedLedger } from "./core/served-model.js";
import { testProc } from "./eval.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

const silent = (): Promise<RunOut> => Promise.resolve({ code: 0, stdout: "" });

/** A port of `adapter` whose parser reports each run served by the next of `ids`. */
async function portServing(adapter: HarnessAdapter, ids: readonly string[]) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  let runs = 0;
  const parse: ModelOutputParser = (out) => ({
    ...live.evalDriver.parse(out),
    experimental_servedModel: {
      state: "reported",
      value: { answered: [{ model: ids[runs++] ?? "none" }] },
    },
  });
  const port = liveRunPort({
    runtime: adapter.runtime,
    live: {
      ...live,
      evalDriver: { ...live.evalDriver, runner: silent, parse },
    },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
  });
  await port.begin?.(ids.length, []);
  return port;
}

/** What one run through `port` came to: "scored", or what it threw. */
const outcome = (
  port: Awaited<ReturnType<typeof portServing>>,
  model = "m",
): Promise<unknown> =>
  port
    .run({ prompt: "p", model }, () => Promise.resolve("scored"), uncancelled())
    .catch((e: unknown) => e);

const servedCases = (adapter: HarnessAdapter): void => {
  it("a run answered by another model than the port's first is lost as model-substituted", async () => {
    const port = await portServing(adapter, ["m-1", "m-1", "m-2"]);
    expect(await outcome(port)).toBe("scored");
    expect(await outcome(port)).toBe("scored");
    const lost = await outcome(port);
    // Guards (P0): a served model that changed mid-eval is never scored.
    expect(lost instanceof LostRun && lost.cause).toEqual({
      kind: "model-substituted",
    });
  });

  it("each request keeps its own first model, and each port its own memory", async () => {
    const port = await portServing(adapter, ["a", "b"]);
    // Guards: two arms on two models are two requests, never a drift.
    expect(await outcome(port, "x")).toBe("scored");
    expect(await outcome(port, "y")).toBe("scored");
    const next = await portServing(adapter, ["c"]);
    // Guards: a new eval's port does not remember another eval's model.
    expect(await outcome(next, "x")).toBe("scored");
  });
};

sharedSuite("the live port's served-model rule", servedCases);
