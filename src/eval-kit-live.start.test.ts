/**
 * The live run port holds a run to what its harness says it started with, on
 * every registered harness's own driver, with a fake runner in place of the
 * binary.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ModelOutputParser } from "./core/eval-driver.js";
import { LostRun } from "./core/eval-kit/execute.js";
import { TAKES_ALL } from "./core/eval-kit/fake-run.test-support.js";
import { liveOf, portOf, seen, silent } from "./eval-kit-live.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** `adapter`'s port on a driver that takes tool lists and says it started with `tools`. */
async function startingWith(adapter: HarnessAdapter, tools: readonly string[]) {
  const live = await liveOf(adapter);
  const { evalDriver } = live;
  const parse: ModelOutputParser = (out) => ({
    ...evalDriver.parse(out),
    experimental_startedWith: { state: "reported", value: { tools } },
  });
  return portOf(adapter, silent, {
    live: {
      ...live,
      evalDriver: { runner: silent, parse },
      runDefaults: { ...live.runDefaults, ...TAKES_ALL },
    },
  });
}

const startedCases = (adapter: HarnessAdapter): void => {
  const request = { prompt: "p", tools: ["Read", "Bsah"], allowedTools: [] };
  it("loses a run whose harness started with other tools, as a setup failure", async () => {
    const port = await startingWith(adapter, ["Read"]);
    const lost = await seen(port, request, () => "scored").catch(
      (e: unknown) => e,
    );
    // Guards (P1, #1401): a dropped tool name published a number for a run without it.
    expect(lost).toBeInstanceOf(LostRun);
    expect(lost instanceof LostRun && lost.cause).toEqual({
      kind: "setup-failed",
    });
    expect(lost instanceof LostRun && lost.message).toContain("Bsah");
  });

  it("scores a run that started with what it asked for", async () => {
    const port = await startingWith(adapter, ["Bsah", "Read", "mcp__a__b"]);
    // Guards: silent on correct.
    await expect(seen(port, request, () => "scored")).resolves.toBe("scored");
  });
};

sharedSuite("live run port: what the harness started with", startedCases);
