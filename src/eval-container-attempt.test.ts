/**
 * One container attempt (`./eval-container-attempt.ts`) over a fake
 * `ContainerHost`: what it asks the host to run, and an attempt whose
 * container could not be confirmed stopped.
 */
import { expect, it } from "vitest";

import type {
  ContainerAttempt,
  ContainerHost,
  ContainerRunArgs,
} from "./core/container.js";
import type { AgentRunArgs } from "./core/eval-driver.js";
import { containerRunner, interceptCommand } from "./eval-container-attempt.js";
import { planExecution } from "./eval-container.js";
import { evalHost } from "./host/workspace-host.io.js";

const RUN: AgentRunArgs = {
  task: "t",
  cwd: "/w",
  model: "m",
  allowedTools: [],
  timeoutMs: 1,
  env: { STALE: "1" },
};
const RECIPE = { base: "b", npmPackages: [], binary: "acme" };

/** The runner of a container attempt the fake host answers with `attempt`. */
function runnerOf(attempt: ContainerAttempt) {
  const asked: ContainerRunArgs[] = [];
  const container: ContainerHost = {
    preflight: () => Promise.reject(new Error("not asked")),
    run: (a) => {
      asked.push(a);
      return Promise.resolve(attempt);
    },
  };
  const runtime = {
    name: "acme",
    agentBinary: "acme",
    containerImage: {
      experimental_recipe: () => RECIPE,
      experimental_egressProbe: () => undefined,
      authEnv: [],
      authCure: "login",
    },
  };
  const plan = planExecution({ kind: "docker" }, runtime, {
    host: { ...evalHost, container },
  });
  if (plan.kind !== "container") throw new Error("planned on the host");
  const run = containerRunner(
    { kind: "container", plan, recipe: RECIPE },
    [{ path: "/w", mode: "rw" }],
    { argv: (a) => ["-p", a.task], env: () => ({ HOME: "/h" }) },
  );
  return { run, asked };
}

it("a container attempt is one run of the image, with the complete env and the mounts", async () => {
  const out = { code: 0, stdout: "done" };
  const { run, asked } = runnerOf({ kind: "ran", out });
  await expect(run(RUN)).resolves.toEqual(out);
  // Guards: the attempt's env replaces the caller's, so nothing of this
  // process's reaches the image, and only the attempt's dirs are mounted.
  expect(asked).toEqual([
    expect.objectContaining({
      run: { ...RUN, env: { HOME: "/h" }, replaceEnv: true },
      argv: ["-p", "t"],
      mounts: [{ path: "/w", mode: "rw" }],
      recipe: RECIPE,
    }),
  ]);
});

it("an attempt whose container could not be confirmed stopped is never scored", async () => {
  const { run } = runnerOf({
    kind: "stop-failed",
    out: { code: 0, stdout: "" },
    detail: "daemon gone",
  });
  // Guards: a process still writing must not end up in a score or a lock.
  await expect(run(RUN)).rejects.toThrow(/daemon gone[\s\S]*not scored/);
});

it("the intercept command calls back into the launcher's node and CLI", () => {
  expect(
    interceptCommand({ node: "/usr/bin/node", cli: "/pkg/dist/cli.js" }),
  ).toBe('"/usr/bin/node" "/pkg/dist/cli.js" hook-runtime intercept-tool');
});
