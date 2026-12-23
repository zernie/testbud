/**
 * The live run port's context check (`./eval-kit-context.ts`): the channel's
 * env reaches the runner, and a run whose first request lacks the project's
 * instruction file is lost. Every case runs on every registered harness,
 * with a fake runner and a fake channel: no model, no key.
 */
import { expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import { LostRun } from "./core/eval-kit/execute.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import type { RequestCapture } from "./core/runtime.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { liveRunPort } from "./eval-kit-live.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { servedLedger } from "./core/served-model.js";
import { testProc } from "./eval.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

const silent = (): Promise<RunOut> => Promise.resolve({ code: 0, stdout: "" });

/** The port of `adapter`, its runner replaced by `runner`, reading `capture`. */
async function portOf(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
  capture?: RequestCapture,
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  return liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
    ...(capture === undefined ? {} : { requestCapture: capture }),
  });
}

/** What the port did with one run: the scorer's answer, or what it threw. */
async function seen(
  port: Awaited<ReturnType<typeof portOf>>,
  request: RunRequest,
): Promise<unknown> {
  await port.begin?.(1, []);
  return port
    .run(request, () => Promise.resolve("scored"), uncancelled())
    .catch((e: unknown) => e);
}

/** A request channel in a temp dir: the run writes its request into `REQUEST_DIR`. */
function fileChannel(adapter: HarnessAdapter): RequestCapture {
  return {
    layout: adapter.layout,
    open: () => {
      const dir = makeTmpDir("fake-channel");
      const file = join(dir, "request.txt");
      return {
        env: { REQUEST_DIR: dir },
        dir,
        reset: () => undefined,
        firstRequest: () =>
          existsSync(file) ? readFileSync(file, "utf8") : undefined,
        close: () => undefined,
      };
    },
  };
}

/** A runner that sends the model `request` through the channel its env names. */
const sending =
  (request: string) =>
  (a: AgentRunArgs): Promise<RunOut> => {
    const dir = a.env?.REQUEST_DIR;
    if (dir !== undefined) writeFileSync(join(dir, "request.txt"), request);
    return silent();
  };

const contextCases = (adapter: HarnessAdapter): void => {
  const file = adapter.layout.instructionFile;
  const rule = "Prefix every commit with APP-1.";
  const request: RunRequest = {
    prompt: "p",
    project: { files: { [file]: rule } },
  };

  it("loses a run whose first request did not carry the project's instruction file", async () => {
    const port = await portOf(
      adapter,
      sending("no rules"),
      fileChannel(adapter),
    );
    const lost = await seen(port, request);
    // Guards (P0): on by default, a run measured without its instructions is never scored.
    expect(lost instanceof LostRun && lost.cause).toEqual({
      kind: "instructions-missing",
      files: [file],
    });
  });

  it("scores a run that carried it, and one whose harness cannot show its request", async () => {
    const carried = await portOf(adapter, sending(rule), fileChannel(adapter));
    // Guards: the channel's env reaches the runner, and a delivered file passes.
    expect(await seen(carried, request)).toBe("scored");
    const blind = await portOf(adapter, sending("no rules"));
    // Guards: no channel is "not checked", never a loss.
    expect(await seen(blind, request)).toBe("scored");
  });
};

sharedSuite("live run port: the context check", contextCases);
