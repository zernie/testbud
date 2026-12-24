/**
 * The live run port holds a run to what its harness says it started with, on
 * every registered harness's own driver, with a fake runner in place of the
 * binary.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type {
  AgentRunArgs,
  AgentRunner,
  ModelOutputParser,
  StartedWith,
} from "./core/eval-driver.js";
import { LostRun } from "./core/eval-kit/execute.js";
import { onFake, TAKES_ALL } from "./core/eval-kit/fake-run.test-support.js";
import { resolveRequest } from "./core/eval-kit/resolve.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import { liveOf, portOf, seen, silent } from "./eval-kit-live.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** `adapter`'s port on a driver that takes every field and says it started with `value`. */
async function startingWith(
  adapter: HarnessAdapter,
  value: StartedWith,
  runner: AgentRunner = silent,
) {
  const live = await liveOf(adapter);
  const { evalDriver } = live;
  const parse: ModelOutputParser = (out) => ({
    ...evalDriver.parse(out),
    experimental_startedWith: { state: "reported", value },
  });
  return portOf(adapter, silent, {
    live: {
      ...live,
      evalDriver: { runner, parse },
      runDefaults: { ...live.runDefaults, ...TAKES_ALL },
    },
  });
}

const startedCases = (adapter: HarnessAdapter): void => {
  const request = { prompt: "p", tools: ["Read", "Bsah"], allowedTools: [] };
  it("loses a run whose harness started with other tools, as a setup failure", async () => {
    const port = await startingWith(adapter, { tools: ["Read"] });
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
    const port = await startingWith(adapter, {
      tools: ["Bsah", "Read", "mcp__a__b"],
    });
    // Guards: silent on correct.
    await expect(seen(port, request, () => "scored")).resolves.toBe("scored");
  });
};

/** `request` as the plan hands it to the port. */
function planned(request: RunRequest) {
  const r = resolveRequest(request, {}, onFake());
  if ("why" in r) throw new Error(r.why);
  return r;
}

const modeCases = (adapter: HarnessAdapter): void => {
  it("loses a run that started in another mode, also when nobody named one", async () => {
    const port = await startingWith(adapter, { permissionMode: "look" });
    const run = seen(port, planned({ prompt: "p" }), () => "scored");
    // Guards (P1, #1402): a mode from a file outside the request published a number for another setup.
    await expect(run).rejects.toMatchObject({
      cause: { kind: "setup-failed" },
    });
  });

  it.each([
    ["one its author named", { permissionMode: "ask" }, "ask"],
    ["none its settings name", { settings: { rights: { mode: "ask" } } }, null],
    ["none nobody named", {}, null],
  ])("tells the harness %s", async (_what, asked, told) => {
    const args: AgentRunArgs[] = [];
    const recording: AgentRunner = (a) => {
      args.push(a);
      return silent();
    };
    const port = await startingWith(
      adapter,
      { permissionMode: "ask" },
      recording,
    );
    await seen(port, planned({ prompt: "p", ...asked }), () => "scored");
    // Guards (#1402): a flag nobody asked for would win over the settings of the run.
    expect(args.map((a) => a.permissionMode ?? null)).toEqual([told]);
  });
};

sharedSuite("live run port: the mode a run starts in", modeCases);
sharedSuite("live run port: what the harness started with", startedCases);
