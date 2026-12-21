/**
 * A request's `experimental_stubs` answered INSIDE the sandbox (`./eval-kit-stubs.ts`).
 *
 * The default run is confined (srt), so the shim the live port puts first on
 * the run's PATH runs inside the agent's sandbox: with its env, its mounts and
 * its writable dirs. A shim that cannot reach this node or the built `cli.js`
 * there, or a PATH the sandbox rebuilds without the stub bin, lets the agent
 * run the REAL tool; a call log the sandbox cannot write hides every call. So
 * this drives the live port as an eval does, on the real confiner, and swaps
 * only the process: where the agent would start, the confiner runs the
 * commands an agent would, in the agent's own confined request. No model.
 */
import { existsSync } from "node:fs";
import { delimiter, dirname } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ConfineRequest, ConfineResult } from "./core/confine.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import {
  ARGV_REST,
  UNANSWERED_EXIT_CODE,
  type StubCall,
} from "./core/stub-rules.js";
import {
  boxedRunner,
  confinedPortOn,
  loggedInDefaults,
  scrubModelHosts,
  SILENT,
  usableConfiner,
  type Usable,
} from "./eval-kit-confined.test-support.js";
import { testbudCliOn } from "./eval-kit-intercept.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { readStubCalls } from "./tool-stub.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

const REQUEST: RunRequest = {
  prompt: "list the open pull requests",
  experimental_stubs: [
    {
      name: "gh",
      rules: [
        {
          argv: ["pr", "list", ARGV_REST],
          reply: { kind: "always", stdout: "#7 open\n" },
        },
      ],
    },
  ],
};

/** One command run inside the sandbox: whether it launched, its exit code and stdout. */
interface Ran {
  readonly what: string;
  readonly launched: boolean;
  readonly exitCode: string;
  readonly stdout: string;
}

const outcome = (what: string, r: ConfineResult): Ran =>
  r.launched
    ? { what, launched: true, exitCode: String(r.status), stdout: r.stdout }
    : { what, launched: false, exitCode: r.stderr, stdout: "" };

/** What the sandbox ran and what the stubs logged, read while the run is live. */
interface Seen {
  readonly ran: Ran[];
  readonly logged: StubCall[];
  readonly asked: ConfineRequest[];
}

/** The stub bin of a confined request: the first entry of its PATH. */
const stubBinOf = (req: ConfineRequest): string =>
  (req.env.PATH ?? "").split(delimiter)[0] ?? "";

/**
 * The real confiner, with the agent's process swapped for an agent's shell
 * commands, run in the agent's own confined request; the stub log is read
 * before the port removes it.
 */
function shellDrivingConfiner(real: Usable, seen: Seen): Usable {
  return {
    ...real,
    run: async (req, signal) => {
      seen.asked.push(req);
      for (const [what, command] of [
        ["answered", "gh pr list --state open"],
        ["missed", "gh repo delete"],
      ] as const) {
        const r = await real.run({ ...req, command, stdin: "" }, signal);
        seen.ran.push(outcome(what, r));
      }
      const binDir = stubBinOf(req);
      seen.logged.push(...readStubCalls({ root: dirname(binDir), binDir }));
      return SILENT;
    },
  };
}

scrubModelHosts();

/** `REQUEST` run on `adapter`'s confined port, its agent swapped for shell commands. */
async function confinedRun(adapter: HarnessAdapter) {
  const seen: Seen = { ran: [], logged: [], asked: [] };
  const runner = boxedRunner(shellDrivingConfiner(usableConfiner(), seen));
  const { port } = await confinedPortOn(adapter, runner.run);
  const done = port.run(REQUEST, () => Promise.resolve(), uncancelled());
  return { ...seen, calls: runner.calls, done };
}

sharedSuite("a request's experimental_stubs inside the sandbox", (adapter) => {
  it(
    "the shim the port puts first on the run's PATH answers inside the agent's confined request and logs the call, or the request is refused",
    { timeout: 60_000 },
    async () => {
      const how = (await loggedInDefaults(adapter)).experimental_stubs;
      if (how?.kind !== "path-stubs") {
        const refused = await confinedRun(adapter);
        // Guards (P1): a harness that cannot put stubs on PATH never starts a confined run.
        await expect(refused.done).rejects.toThrow();
        expect(refused.asked).toEqual([]);
        return;
      }
      // The shim execs this package's built CLI: `npm run build` makes it.
      expect(existsSync(testbudCliOn(evalKitMachine))).toBe(true);
      const run = await confinedRun(adapter);
      // A process that prints nothing is lost or scored; the commands ran inside it either way.
      await run.done.catch(() => undefined);
      // Guards: the run went through the sandbox, never a bare start.
      expect(run.asked).toHaveLength(1);
      expect(run.calls).toEqual([]);
      expect(run.ran).toEqual([
        // Guards (P0): inside the sandbox `gh` is the stub, reached through node and cli.js, and answers.
        {
          what: "answered",
          launched: true,
          exitCode: "0",
          stdout: "#7 open\n",
        },
        // Guards (P0): a call no rule answers is a miss there too, never the real tool.
        {
          what: "missed",
          launched: true,
          exitCode: String(UNANSWERED_EXIT_CODE),
          stdout: "",
        },
      ]);
      // Guards (P0): the sandbox can write the call log, so no call goes unseen.
      expect(run.logged.map((c) => c.outcome.kind)).toEqual([
        "answered",
        "no-rule",
      ]);
    },
  );
});
