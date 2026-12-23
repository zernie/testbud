/**
 * A request's `experimental_stubs` on the live run port (`./eval-kit-stubs.ts`):
 * the stub root a run's PATH finds first, the calls it records read back as
 * `run.experimental_stubCalls`, a call no rule answered lost as
 * `stub-unanswered`, and on a harness that cannot put the stubs on the run's
 * PATH a refusal before any run. A fake runner stands in for the agent and
 * runs the shell command an agent would; no model.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import { LostRun } from "./core/eval-kit/execute.js";
import { resolveRequest } from "./core/eval-kit/resolve.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { noWatch } from "./core/served-model.js";
import type { RunStubsDefault } from "./core/live-driver.js";
import {
  ARGV_REST,
  unsupportedLine,
  type StubCall,
} from "./core/stub-rules.js";
import { testbudCliOn } from "./eval-kit-intercept.js";
import { liveRunPort } from "./eval-kit-live.js";
import {
  laidStubs,
  stubVerdict,
  unansweredWhy,
  withLaidStubs,
  type StubsAt,
} from "./eval-kit-stubs.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

const GH: NonNullable<RunRequest["experimental_stubs"]> = [
  {
    name: "gh",
    rules: [
      {
        argv: ["pr", /^(list|ls)$/u, ARGV_REST],
        reply: { kind: "always", stdout: "#7 open\n" },
      },
    ],
  },
];

const LAUNCHER = { node: process.execPath, cli: "/pkg/cli.js" };

/** Where stubs go on a harness that answers them `how`. */
const at = (how: RunStubsDefault | undefined): StubsAt => ({
  harness: "h",
  defaults: { experimental_stubs: how },
  launcher: LAUNCHER,
});
const PATH_STUBS = at({ kind: "path-stubs" });

it("laidStubs: lays nothing for a request without stubs, and refuses a harness that cannot answer one", async () => {
  expect(laidStubs({}, at(undefined))).toBeUndefined();
  const refused = at({ kind: "refused", why: "its shell ignores PATH" });
  // Guards (P1): an undeclared or refused harness never runs against the real tools.
  expect(() => laidStubs({ experimental_stubs: GH }, at(undefined))).toThrow();
  expect(() => laidStubs({ experimental_stubs: GH }, refused)).toThrow(
    "its shell ignores PATH",
  );
  const root = await withLaidStubs(
    { experimental_stubs: GH },
    PATH_STUBS,
    (laid) => {
      expect(laid === undefined ? false : existsSync(laid.dir.binDir)).toBe(
        true,
      );
      return Promise.resolve(laid?.dir.root ?? "");
    },
  );
  // Guards: the stub root is gone once the run is.
  expect(existsSync(root)).toBe(false);
});

it("stubVerdict: no stubs is no log; a miss the log could not hold is still unanswered", async () => {
  // Guards (P1): a run that stubbed nothing is not a run whose stubs saw no call.
  expect(stubVerdict("h", undefined, [])).toMatchObject({
    kind: "answered",
    calls: { observable: false },
  });
  const miss = {
    name: "Bash",
    input: {},
    resultText: unsupportedLine("gh"),
    outcome: { state: "failed" as const },
  };
  const verdicts = await withLaidStubs(
    { experimental_stubs: GH },
    PATH_STUBS,
    (laid) =>
      Promise.resolve([[], [miss]].map((c) => stubVerdict("h", laid, c))),
  );
  expect(verdicts).toEqual([
    { kind: "answered", calls: { observable: true, items: [] } },
    // Guards (P0): a shell that could not write the log still loses the run on its miss line.
    {
      kind: "unanswered",
      call: { tool: "gh", argv: [], outcome: { kind: "unlogged" } },
    },
  ]);
  const call: StubCall = {
    tool: "gh",
    argv: ["repo", "delete"],
    outcome: { kind: "no-rule" },
  };
  expect(unansweredWhy("h", call)).toContain("gh repo delete");
});

/** A runner that runs `script` in the run's own env, as the agent's shell would. */
const shellRunner =
  (script: string, ran: AgentRunArgs[]) =>
  (a: AgentRunArgs): Promise<RunOut> => {
    ran.push(a);
    const env = a.replaceEnv === true ? a.env : { ...process.env, ...a.env };
    try {
      execFileSync("sh", ["-c", script], { cwd: a.cwd, env, stdio: "pipe" });
    } catch {
      // A stub's miss exits non-zero; the agent would read it and go on.
    }
    return Promise.resolve({ code: 0, stdout: "" });
  };

/** `adapter`'s live run port, its runner replaced. */
async function portOn(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const port = liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: noWatch("a stubs test"),
  });
  return { port, defaults: parsedRunDefaults(adapter.name, live.runDefaults) };
}

const ASK: RunRequest = {
  prompt: "list the open pull requests",
  experimental_stubs: GH,
};

sharedSuite(
  "a request's experimental_stubs on the live run port",
  (adapter) => {
    it("answers a stubbed command first on the run's PATH and reports the call, loses a run on a call no rule answered, or refuses before any run", async () => {
      const ran: AgentRunArgs[] = [];
      const answered = await portOn(adapter, shellRunner("gh pr ls", ran));
      const how = answered.defaults.experimental_stubs;
      if (how?.kind !== "path-stubs") {
        // Guards (P1): a harness that cannot put the stubs on PATH refuses at plan, by name...
        const on = { harness: adapter.name, defaults: answered.defaults };
        expect(resolveRequest(ASK, {}, on)).toHaveProperty("why");
        // ...and a request that reaches its port anyway never starts a run.
        await expect(
          answered.port.run(ASK, () => Promise.resolve(), uncancelled()),
        ).rejects.toThrow();
        expect(ran).toEqual([]);
        return;
      }
      // The shim execs this package's built CLI: `npm run build` makes it.
      expect(existsSync(testbudCliOn(evalKitMachine))).toBe(true);
      const calls = await answered.port.run(
        ASK,
        (run) => Promise.resolve(run.experimental_stubCalls),
        uncancelled(),
      );
      // Guards (P0): the agent's `gh` is the stub, and the run reports what it answered.
      expect(calls).toEqual({
        observable: true,
        items: [
          {
            tool: "gh",
            argv: ["pr", "ls"],
            outcome: { kind: "answered", rule: 0, answer: 0 },
          },
        ],
      });
      const missed = await portOn(adapter, shellRunner("gh repo delete", ran));
      const lost = await missed.port
        .run(ASK, () => Promise.resolve("scored"), uncancelled())
        .catch((e: unknown) => e);
      // Guards (P0): a call no rule answered is a lost run, never a scored one.
      expect(lost).toBeInstanceOf(LostRun);
      expect(lost instanceof LostRun ? lost.cause : undefined).toEqual({
        kind: "stub-unanswered",
        tool: "gh",
      });
    });
  },
);
