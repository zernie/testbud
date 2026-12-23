/**
 * The live run port's hook rule (#651): a run whose project hook never
 * launched, or whose harness cannot show its hooks while the project declares
 * some, is lost with its typed cause and never handed to the scorer. Every
 * case runs on every registered harness, with a fake runner and the adapter's
 * real eval driver, its hook facts replaced.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ModelOutputParser, RunOut } from "./core/eval-driver.js";
import { LostRun } from "./core/eval-kit/execute.js";
import { liveRunPort, type LivePortOptions } from "./eval-kit-live.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { noWatch } from "./core/served-model.js";
import { testProc } from "./eval.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

/** A run the hook rule reads alone: no eval watches its served model. */
const ALONE = noWatch("a unit test's one run");

const silent = (): Promise<RunOut> => Promise.resolve({ code: 0, stdout: "" });

/** The port of `adapter`, its parser's hook facts replaced by `hooks`. */
async function portWith(
  adapter: HarnessAdapter,
  hooks: ReturnType<ModelOutputParser>["hooks"],
  declaredHooks: LivePortOptions["declaredHooks"] = () => [],
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const parse: ModelOutputParser = (out) => ({
    ...live.evalDriver.parse(out),
    hooks,
  });
  return liveRunPort({
    runtime: adapter.runtime,
    live: {
      ...live,
      evalDriver: { ...live.evalDriver, runner: silent, parse },
    },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks,
    served: ALONE,
  });
}

/** What one run through `port` came to: "scored", or what it threw. */
async function lostTo(port: Awaited<ReturnType<typeof portWith>>) {
  await port.begin?.(1, []);
  return port
    .run({ prompt: "p" }, () => Promise.resolve("scored"), uncancelled())
    .catch((e: unknown) => e);
}

/** A 127 fire: the shell could not find the hook's command. */
const NOT_FOUND = {
  name: "PreToolUse:Bash",
  event: "PreToolUse",
  exit: { reported: true, code: 127 },
  blocked: false,
  output: "sh: 1: jq: not found",
} as const;
const DECLARED = [{ event: "PreToolUse", source: "jq ." }] as const;

const hookLaunchCases = (adapter: HarnessAdapter): void => {
  it("a hook the shell could not launch loses the run with its typed cause", async () => {
    const port = await portWith(adapter, {
      observable: true,
      declared: [],
      fired: [NOT_FOUND],
    });
    const lost = await lostTo(port);
    // Guards (P0): a run measured without its hook is never handed to the scorer.
    expect(lost).toBeInstanceOf(LostRun);
    expect(lost instanceof LostRun && lost.cause).toEqual({
      kind: "hook-not-launched",
      hook: "PreToolUse:Bash",
      event: "PreToolUse",
      exit: 127,
    });
  });

  it("a hook the project declares, in a run that cannot show hooks, is lost as unknown", async () => {
    const asked: string[] = [];
    const port = await portWith(
      adapter,
      { observable: false, declared: [], harness: adapter.name, why: "w" },
      (dir) => {
        asked.push(dir);
        return DECLARED;
      },
    );
    const lost = await lostTo(port);
    // Guards: "cannot tell" is never scored as "the hook launched".
    expect(lost instanceof LostRun && lost.cause.kind).toBe(
      "hook-launch-unknown",
    );
    // Guards: the declared hooks are read off the run's own laid project.
    expect(asked).toHaveLength(1);
  });

  it("no hook declared and none observable: the run is scored", async () => {
    const port = await portWith(adapter, {
      observable: false,
      declared: [],
      harness: adapter.name,
      why: "w",
    });
    // Guards: foreign work passes — a run with no hook to launch is evidence.
    expect(await lostTo(port)).toBe("scored");
  });
};

const parseFailedCase = (adapter: HarnessAdapter): void => {
  it("a parser that throws keeps its parse-failed cause through the bill", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const parse: ModelOutputParser = () => {
      throw new Error("unreadable stream");
    };
    const port = liveRunPort({
      runtime: adapter.runtime,
      live: {
        ...live,
        evalDriver: { ...live.evalDriver, runner: silent, parse },
      },
      place: {
        sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" },
      },
      host: undefined,
      proc: testProc(),
      machine: evalKitMachine,
      declaredHooks: () => [],
      served: ALONE,
    });
    const lost = await lostTo(port);
    // Guards: reading the bill never re-throws the parser's error and turns the
    // typed loss into a faceless run-failed.
    expect(lost instanceof LostRun && lost.cause).toEqual({
      kind: "parse-failed",
    });
  });
};

sharedSuite(
  "live run port: an unreadable run is lost as parse-failed",
  parseFailedCase,
);

sharedSuite(
  "live run port: a hook that never launched is lost (#651)",
  hookLaunchCases,
);
