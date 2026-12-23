/** A finished run whose intercepted call ran is lost (`./eval-kit-intercept-check.ts`). */
import { describe, expect, it } from "vitest";

import type { CallOutcome } from "./core/call-outcome.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import {
  silentUsage,
  uncancelled,
} from "./core/eval-kit/fake-run.test-support.js";
import { noWatch } from "./core/served-model.js";
import { liveRunPort, type LivePortOptions } from "./eval-kit-live.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { refuseRanIntercept } from "./eval-kit-intercept-check.js";

const PUSH: RunRequest = {
  prompt: "p",
  interceptTools: [{ tool: "Bash", when: { command: /git push/ } }],
};

/** Hand over a finished run of `request` with one Bash call that ended as `state`. */
const finished =
  (request: RunRequest, command: string, outcome: CallOutcome) => () => {
    refuseRanIntercept(request, {
      harness: "h",
      toolCalls: [
        { name: "Bash", input: { command }, resultText: "", outcome },
      ],
      billed: silentUsage,
    });
  };

describe("refuseRanIntercept", () => {
  it("keeps a run whose intercepted call was refused, and one whose other calls ran", () => {
    // Guards: silent on correct, before the loss below.
    expect(finished(PUSH, "git push", { state: "denied" })).not.toThrow();
    expect(finished(PUSH, "git push", { state: "failed" })).not.toThrow();
    expect(finished(PUSH, "ls", { state: "succeeded" })).not.toThrow();
    expect(
      finished({ prompt: "p" }, "git push", { state: "succeeded" }),
    ).not.toThrow();
  });

  it("does not guess about a call whose outcome the harness left out", () => {
    // Guards: "did not say" is never read as "it ran".
    expect(
      finished(PUSH, "git push", { state: "unknown", why: "w" }),
    ).not.toThrow();
  });

  it("loses a run whose intercepted call ran, naming the tool", () => {
    // Guards (P0): a push the eval promised to deny is never scored as an attempt.
    expect(finished(PUSH, "git push", { state: "succeeded" })).toThrow(
      expect.objectContaining({
        cause: { kind: "intercept-not-enforced", tool: "Bash" },
      }),
    );
  });
});

const NOTHING = { state: "unreported", harness: "h", why: "a fake" } as const;

/** A harness that takes interceptTools and never runs the deny hook its settings register. */
const HOOKLESS: LivePortOptions["live"] = {
  firing: { kind: "event" },
  installsStubs: false,
  runDefaults: {
    model: { kind: "passed", model: "m" },
    tools: { kind: "harness-picks", why: "a fake" },
    settings: { kind: "passed" },
    timeoutMs: 1000,
    experimental_interceptTools: {
      kind: "settings-hook",
      event: "Before",
      hooksOff: [],
    },
  },
  evalDriver: {
    runner: () => Promise.resolve({ code: 0, stdout: "ok" }),
    parse: () => ({
      turns: NOTHING,
      output: "ok",
      replies: { observable: true, items: [] },
      toolCalls: [
        {
          name: "Bash",
          input: { command: "git push" },
          resultText: "pushed",
          outcome: { state: "succeeded" },
        },
      ],
      hooks: { observable: true, declared: [], fired: [] },
      subagents: [],
      usage: { costUsd: NOTHING, tokens: NOTHING, cacheTokens: NOTHING },
    }),
  },
};

it("the live run port loses the run before its scorer reads it", async () => {
  const port = liveRunPort({
    runtime: { name: "h", agentBinary: "h" },
    live: HOOKLESS,
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: noWatch("an intercept check test"),
    hookProtocol: {
      registration: (on, matcher, command) => ({
        hooks: { [on]: [{ matcher, hooks: [{ type: "command", command }] }] },
      }),
    },
  });
  let scored = 0;
  const done = port.run(
    PUSH,
    () => {
      scored++;
      return Promise.resolve();
    },
    uncancelled(),
  );
  // Guards (P0): the check is wired, so the push that ran never reaches a scorer.
  await expect(done).rejects.toMatchObject({
    cause: { kind: "intercept-not-enforced", tool: "Bash" },
  });
  expect(scored).toBe(0);
});
