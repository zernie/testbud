/**
 * A request's `experimental_workspace` INSIDE the sandbox (`./eval-kit-workspace.ts`).
 *
 * The default run is confined (srt), so the agent starts in whatever
 * directory the sandbox gives it and can write only where the sandbox lets
 * it. A copy laid outside the agent's working directory, or a directory the
 * sandbox does not make writable, would leave the agent in another tree or
 * its edits nowhere `run.experimental_changes()` looks. So this drives the
 * live port as an eval does, on the real confiner, and swaps only the
 * process: where the agent would start, the confiner runs the shell commands
 * an agent would, in the agent's own confined request. No model.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ConfineRequest } from "./core/confine.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import {
  boxedRunner,
  confinedPortOn,
  loggedInDefaults,
  scrubModelHosts,
  SILENT,
  usableConfiner,
  type Usable,
} from "./eval-kit-confined.test-support.js";
import { committedRepo } from "./eval-kit-workspace.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

/** What the agent's shell printed inside the sandbox: its dir, then a committed file. */
const AGENT_TURN = "pwd; cat b.txt; echo agent > a.txt; echo new > new.txt";

/** What the confined run was asked, and what its commands printed. */
interface Seen {
  readonly asked: ConfineRequest[];
  readonly printed: string[];
}

/** The real confiner, the agent's process swapped for {@link AGENT_TURN} in its own confined request. */
function shellDrivingConfiner(real: Usable, seen: Seen): Usable {
  return {
    ...real,
    run: async (req, signal) => {
      seen.asked.push(req);
      const r = await real.run(
        { ...req, command: AGENT_TURN, stdin: "" },
        signal,
      );
      seen.printed.push(r.launched ? r.stdout : `not launched: ${r.stderr}`);
      return SILENT;
    },
  };
}

/** A confined run of a workspace of `dir` on `adapter`: what it asked, printed, and its outcome. */
async function confinedRun(adapter: HarnessAdapter, dir: string) {
  const seen: Seen = { asked: [], printed: [] };
  const runner = boxedRunner(shellDrivingConfiner(usableConfiner(), seen));
  const { port } = await confinedPortOn(adapter, runner.run);
  const request: RunRequest = {
    prompt: "fix the bug",
    experimental_workspace: { dir },
  };
  const done = port.run(
    request,
    async (run) => ({
      cwd: run.cwd,
      changes: await run.experimental_changes(),
    }),
    uncancelled(),
  );
  return { ...seen, calls: runner.calls, done };
}

scrubModelHosts();

sharedSuite(
  "a request's experimental_workspace inside the sandbox",
  (adapter) => {
    it(
      "the agent's confined dir is the workspace copy, and what it writes there is what experimental_changes lists, or the request is refused",
      { timeout: 60_000 },
      async () => {
        const how = (await loggedInDefaults(adapter)).experimental_workspace;
        const repo = committedRepo({ "a.txt": "one\n", "b.txt": "bee\n" });
        try {
          const run = await confinedRun(adapter, repo.dir);
          if (how?.kind !== "in-cwd") {
            // Guards (P1): a harness that does not start in the copy never starts a confined run.
            await expect(run.done).rejects.toThrow("experimental_workspace");
            expect(run.asked).toEqual([]);
            return;
          }
          const read = await run.done;
          // Guards: the run went through the sandbox, never a bare start.
          expect(run.asked).toHaveLength(1);
          expect(run.calls).toEqual([]);
          // Guards (P0): inside the sandbox the agent starts in the copy, and the copy holds the commit.
          expect(run.printed).toEqual([`${read.cwd}\nbee\n`]);
          // Guards (P0): its writes land where the scorer reads them.
          expect(read.changes).toEqual({
            observable: true,
            items: [
              { path: "a.txt", kind: "modified", ignored: false },
              { path: "new.txt", kind: "added", ignored: false },
            ],
          });
        } finally {
          repo.drop();
        }
      },
    );
  },
);
